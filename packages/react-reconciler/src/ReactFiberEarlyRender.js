/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Thenable} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';
import {
  mergeLanes,
  getLanesForFiber,
  NoLanes,
  includesDeferredWork,
  includesSomeLane,
  intersectLanes,
  removeLanes,
} from './ReactFiberLane';

import {enableProfilerTimer} from 'shared/ReactFeatureFlags';

import shallowEqual from 'shared/shallowEqual';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {createUnconnectedWork} from './ReactFiber';
import {
  DidBailOut,
  renderClassComponent,
  renderContextConsumer,
  renderForwardRef,
  prepareToRenderEarly,
  renderFunctionComponent,
} from './ReactFiberBeginWork';
import {getQueuedLanes} from './ReactFiberConcurrentUpdates';
import {canPassThrough} from './ReactFiberDirectUpdates';
import {forgetChildrenWithWork} from './ReactFiberPermanentFiber';
import {
  DirectUpdate,
  NeedsPropagation,
  NoFlags,
  Passive,
  PerformedWork,
  Snapshot,
  StaticMask,
  StoreConsistency,
  Update,
} from './ReactFiberFlags';
import {
  checkDidRenderIdHook,
  getThenablesUsedBeforeThrow,
  resetHooksAfterThrow,
  resetHooksOnUnwind,
} from './ReactFiberHooks';
import {
  currentRenderId,
  currentRootRenderLanes,
  hasChildToReuse,
  isMountOutdated,
  isPausedRenderId,
  isRenderOutdated,
  rememberReplacedWork,
  lastChange,
} from './ReactFiberPausedRender';
import {
  SuspenseActionException,
  SuspenseException,
  SuspenseyCommitException,
  getSuspendedThenable,
} from './ReactFiberThenable';
import {
  shouldPauseRender,
  markDeferredWorkInBoundary,
} from './ReactFiberWorkLoop';
import {excludeFromProfilerTimer, getProfilerTime} from './ReactProfilerTimer';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextConsumer,
  ForwardRef,
  FunctionComponent,
  SimpleMemoComponent,
} from './ReactWorkTags';

// If a component only returns elements that changed, all that an update has to
// remember is its next state. So it's rendered while the children of its parent are
// compared, and what it returned is compared as well. If that's all there is to do,
// its fiber doesn't become a part of the tree, so nothing visits, completes or
// commits it. ReactFiberDirectUpdates moves its state to the permanent fiber.
//
// It renders like every other component. If it turns out that there's more to do, for
// example because it suspended, or something in it needs a fiber, then the same
// fiber is used for that. It begins with the result, so that the component isn't
// called again.

type EarlyFailure = {
  error: mixed,
  // What it waits for if it suspended. Then there's no error.
  thenables: Array<Thenable<any>> | null,
};

// There's one for each component in each update, so everything in here adds up.
export type EarlyRender = {
  // DidBailOut if nothing changed, or shouldComponentUpdate returned false.
  children: any,
  // If it didn't return.
  failure: EarlyFailure | null,
  // The lanes of updates that it skipped. Its fiber loses them when it begins.
  lanes: Lanes,
  // The lanes that it rendered with. Their updates are done once this commits.
  renderedLanes: Lanes,
  // The number of the last change to anything when it rendered.
  change: number,
  // A class only has one place for this, so it says which fiber it belongs to.
  work: Fiber,
  // Whether it's in updatedEarly.
  isKept: boolean,
};

export function isEarlyRenderedType(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
    case ClassComponent:
    case ContextConsumer:
      return true;
    default:
      return false;
  }
}

export function canRenderEarly(fiber: Fiber): boolean {
  if (fiber.tag === ClassComponent) {
    const instance = fiber.stateNode;
    return (
      // These can update the state while it renders.
      typeof instance.componentWillReceiveProps !== 'function' &&
      typeof instance.UNSAFE_componentWillReceiveProps !== 'function' &&
      typeof instance.componentWillUpdate !== 'function' &&
      typeof instance.UNSAFE_componentWillUpdate !== 'function'
    );
  }
  return true;
}

function setEarlyRender(work: Fiber, render: EarlyRender | null): void {
  if (work.tag === ClassComponent) {
    if (work.stateNode === null) {
      // Its constructor threw, so there's nothing to keep.
      return;
    }
    work.stateNode.__reactInternalEarlyRender = render;
  } else {
    work.stateNode = render;
  }
}

export function getEarlyRender(work: Fiber): EarlyRender | null {
  if (!isEarlyRenderedType(work)) {
    // It keeps something else there, like the container of a portal.
    return null;
  }
  if (work.tag === ClassComponent) {
    // It's null before the first render.
    const instance = work.stateNode;
    const renderOfInstance =
      instance !== null ? instance.__reactInternalEarlyRender : null;
    return renderOfInstance != null && renderOfInstance.work === work
      ? renderOfInstance
      : null;
  }
  // It has a list of direct updates once it began.
  const render = work.stateNode;
  return (work.flags & DirectUpdate) === NoFlags ? render : null;
}

// Returns the fiber if it was already rendered with these props, or if it's memoized,
// with equal ones.
export function getEarlyRenderedWork(
  current: Fiber,
  nextProps: any,
): Fiber | null {
  const work = current.alternate;
  if (work === null || work.renderId !== currentRenderId) {
    return null;
  }
  // It's null for everything that isn't a component.
  const render = getEarlyRender(work);
  return render !== null &&
    (work.pendingProps === nextProps ||
      (current.tag === SimpleMemoComponent &&
        shallowEqual(work.pendingProps, nextProps))) &&
    !isRenderOutdated(current, work, render.change)
    ? work
    : null;
}

// Returns the props that it was already rendered with, or null if it wasn't.
export function getEarlyRenderedProps(current: Fiber): any {
  const work = current.alternate;
  if (
    !isEarlyRenderedType(current) ||
    work === null ||
    getEarlyRenderedWork(current, work.pendingProps) === null
  ) {
    return null;
  }
  return work.pendingProps;
}

// Whether a component ever did. Nothing does while a page opens, and then a component that
// begins does not have to look for it.
let didRenderEarly = false;

// The last component that didn't return.
export const lastFailure: {component: Fiber | null} = {component: null};

function createFailure(work: Fiber, thrownValue: mixed): EarlyFailure {
  lastFailure.component = work;
  if (thrownValue === SuspenseException) {
    // The fiber waits for the same one.
    getSuspendedThenable();
    return {error: null, thenables: getThenablesUsedBeforeThrow()};
  }
  return {
    error:
      thrownValue === SuspenseActionException
        ? getSuspendedThenable()
        : thrownValue,
    thenables: null,
  };
}

// Called if a component threw while it mounted, and its parent needs a fiber first. When it
// begins again, it goes on with that and isn't called again.
export function keepFailure(work: Fiber, thrownValue: mixed): void {
  if (thrownValue === SuspenseyCommitException) {
    getSuspendedThenable();
    return;
  }
  const failure = createFailure(work, thrownValue);
  if (isEarlyRenderedType(work)) {
    work.memoizedProps = work.pendingProps;
    didRenderEarly = true;
    setEarlyRender(work, {
      children: null,
      failure,
      lanes: work.lanes,
      renderedLanes: getLanesForFiber(currentRootRenderLanes),
      change: lastChange,
      work,
      isKept: false,
    });
  }
}

export function hasUsableFailure(work: Fiber): boolean {
  const render = getEarlyRender(work);
  return render !== null && !isMountOutdated(work, render.change);
}

function renderWork(
  current: Fiber,
  work: Fiber,
  renderLanes: Lanes,
): EarlyRender {
  const render: EarlyRender = {
    children: null,
    failure: null,
    lanes: NoLanes,
    renderedLanes: getLanesForFiber(renderLanes),
    change: lastChange,
    work,
    isKept: false,
  };
  const isProfiling =
    enableProfilerTimer && (work.mode & ProfileMode) !== NoMode;
  const startTime = isProfiling ? getProfilerTime() : 0;
  const renderComponent =
    work.tag === ClassComponent
      ? renderClassComponent
      : work.tag === ForwardRef
        ? renderForwardRef
        : work.tag === ContextConsumer
          ? renderContextConsumer
          : renderFunctionComponent;
  prepareToRenderEarly(current, work);
  try {
    render.children = __DEV__
      ? runWithFiberInDEV(
          work,
          renderComponent,
          current,
          work,
          work.type,
          work.pendingProps,
          renderLanes,
        )
      : renderComponent(
          current,
          work,
          work.type,
          work.pendingProps,
          renderLanes,
        );
  } catch (thrownValue) {
    render.failure = createFailure(work, thrownValue);
    resetHooksAfterThrow();
    resetHooksOnUnwind(work);
  }
  render.lanes = work.lanes;
  checkDidRenderIdHook();
  if (isProfiling) {
    const duration = getProfilerTime() - startTime;
    work.actualStartTime = startTime;
    work.actualDuration = work.selfBaseDuration = duration;
    excludeFromProfilerTimer(duration);
  }
  if (render.children !== DidBailOut) {
    // React DevTools reads this flag.
    work.flags |= PerformedWork;
  }
  didRenderEarly = true;
  setEarlyRender(work, render);
  return render;
}

// The components that rendered and need their fiber after all. Their permanent fibers point to
// these, until another render works on them.
let updatedEarly: Array<Fiber> = [];
let keptEarlyId = 0;

function startKeeping(): void {
  if (keptEarlyId !== currentRenderId) {
    forgetKeptEarlyRenders();
    keptEarlyId = currentRenderId;
  }
}

export function keepUpdate(work: Fiber): void {
  startKeeping();
  const render = getEarlyRender(work);
  if (render !== null && !render.isKept) {
    render.isKept = true;
    updatedEarly.push(work);
  }
}

// Called when a render is done, or gives up.
export function forgetKeptEarlyRenders(): void {
  if (updatedEarly.length !== 0) {
    // V8 calls C++ to set a length, also if it stays the same.
    updatedEarly.length = 0;
  }
}

// Called when a render is paused. Other renders come before it continues.
export function takeKeptEarlyRenders(id: number): Array<Fiber> | null {
  if (keptEarlyId !== id) {
    return null;
  }
  // Without those that began, or that rendered again since.
  const kept = updatedEarly.filter(work => {
    const render = getEarlyRender(work);
    return (
      render !== null &&
      render.isKept &&
      work.alternate !== null &&
      work.alternate.alternate === work
    );
  });
  forgetKeptEarlyRenders();
  return kept;
}

// Called when it continues, after the fibers in its tree are connected.
export function continueWithEarlyRenders(kept: Array<Fiber>): void {
  updatedEarly = kept;
  keptEarlyId = currentRenderId;
  for (let i = 0; i < updatedEarly.length; i++) {
    const work = updatedEarly[i];
    const permanent = work.alternate;
    if (
      permanent !== null &&
      (permanent.alternate === null ||
        permanent.alternate.renderId !== currentRenderId)
    ) {
      // Another paused render may still need that one.
      rememberReplacedWork(permanent.alternate);
      permanent.alternate = work;
      work.childLanes = permanent.childLanes;
    }
  }
}

// Returns null if it can't render yet.
export function renderEarly(
  current: Fiber,
  nextProps: any,
  nextRef: any,
  renderLanes: Lanes,
  canRenderNow: boolean,
): Fiber | null {
  const existing = getEarlyRenderedWork(current, nextProps);
  if (existing !== null) {
    return existing;
  }
  if (!canRenderNow || hasChildToReuse(current) || shouldPauseRender()) {
    return null;
  }
  // Usually its fiber isn't a part of the tree, so it's only connected if it is.
  const work = createUnconnectedWork(current, nextProps);
  // For component stacks. It gets the real one if it needs its fiber.
  work.return = current.return;
  work.ref = nextRef;
  renderWork(current, work, renderLanes);
  return work;
}

// Called when it needs its fiber after all. The next time that it's compared, or when the
// fiber begins, it finds what it rendered.
export function connectEarlyWork(permanent: Fiber, work: Fiber): void {
  const previousWork = permanent.alternate;
  if (previousWork === work) {
    return;
  }
  rememberReplacedWork(previousWork);
  permanent.alternate = work;
}

// Called when what it rendered goes in the list.
export function disconnectEarlyWork(permanent: Fiber, work: Fiber): void {
  const previousWork = permanent.alternate;
  if (previousWork === work) {
    permanent.alternate = null;
  } else if (
    previousWork !== null &&
    // It's still a part of that one.
    !isPausedRenderId(previousWork.renderId)
  ) {
    releaseWork(permanent);
  }
}

// Nothing uses this work anymore. The instance of a class stays, so it has to forget it.
export function releaseWork(permanent: Fiber): void {
  const work = permanent.alternate;
  const render = work !== null ? getEarlyRender(work) : null;
  permanent.alternate = null;
  if (work !== null && render !== null && work.tag === ClassComponent) {
    setEarlyRender(work, null);
  }
  if (work !== null && work.renderId !== currentRenderId) {
    releaseWorkInside(permanent, work.renderId);
  }
}

// The components inside of an abandoned one may have rendered as well. Nothing visits
// them if this one has nothing to do now. It only looks at what's in between, so
// it's not more than what that render did.
function releaseWorkInside(parent: Fiber, abandonedId: number): void {
  let child = parent.child;
  while (child !== null) {
    const work = child.alternate;
    if (work !== null) {
      if (work.renderId === abandonedId) {
        releaseWork(child);
      }
    } else if (canPassThrough(child)) {
      releaseWorkInside(child, abandonedId);
    }
    child = child.sibling;
  }
}

// Effects and componentDidUpdate don't need a fiber in the tree. The parent runs them in
// the same phases and order, see commitDirectUpdates.
export function needsFiberForEffects(work: Fiber): boolean {
  // If something in it has to look for a context that changed, it has a fiber anyway.
  // So it doesn't matter whether this one read a context.
  const flags = work.flags & ~(StaticMask | PerformedWork | NeedsPropagation);
  if (flags === NoFlags) {
    return false;
  }
  return (
    (flags & ~(Update | Passive | Snapshot | StoreConsistency)) !== NoFlags
  );
}

// Whether there's more to do than to move its state.
export function needsFiberAfterRender(
  work: Fiber,
  render: EarlyRender,
  // The lane of a deferred render that the commit adds to what's around it.
  laneToLeave: Lane,
): boolean {
  const permanent: Fiber = work.alternate as any;
  const otherLanes = removeLanes(permanent.lanes, render.renderedLanes);
  return (
    render.failure !== null ||
    // It scheduled a deferred render. What's around it has to know about that.
    removeLanes(render.lanes, mergeLanes(otherLanes, laneToLeave)) !==
      NoLanes ||
    // This render replaces an earlier deferred one. Without a fiber, it would render too. Or
    // a context has marked this component in a render that was given up. Then this one can
    // have asked for the same lane, but the parents don't know about it.
    includesDeferredWork(otherLanes) ||
    needsFiberForEffects(work)
  );
}

// Its updates are done, so neither it nor what's around it has these lanes anymore. If
// something else in there does, it's in the list as well, and comes later. An update that
// arrived since the render started is only added to the parents after this.
function finishLanes(
  permanent: Fiber,
  lanes: Lanes,
  parentWithFiber: Fiber | null,
): void {
  // It can be a render that was kept from a try with more lanes. The parents still need those
  // for what else is in them, so only the ones that this had are finished.
  const finishedLanes = intersectLanes(permanent.lanes, lanes);
  if (finishedLanes === NoLanes) {
    return;
  }
  permanent.lanes = removeLanes(
    permanent.lanes,
    removeLanes(finishedLanes, getQueuedLanes(permanent)),
  );
  let parent = permanent.return;
  while (
    parent !== null &&
    parent !== parentWithFiber &&
    // Otherwise something else in it did this already.
    includesSomeLane(parent.childLanes, finishedLanes)
  ) {
    forgetChildrenWithWork(parent);
    parent.childLanes = removeLanes(parent.childLanes, finishedLanes);
    parent = parent.return;
  }
}

// Moves the result to the permanent fiber. The other fields can't have changed. This
// fiber gets what was there before, because DevTools compares both.
export function commitEarlyRender(
  permanent: Fiber,
  work: Fiber,
  parentWithFiber: Fiber | null,
): void {
  if (enableProfilerTimer && (work.mode & ProfileMode) !== NoMode) {
    const difference =
      (work.selfBaseDuration as any) - (permanent.selfBaseDuration as any);
    permanent.actualDuration = work.actualDuration;
    permanent.actualStartTime = work.actualStartTime;
    permanent.selfBaseDuration = work.selfBaseDuration;
    // Up to the one that has this in its list, which included it already.
    let node: Fiber | null = permanent;
    while (node !== null && node !== parentWithFiber) {
      (node as any).treeBaseDuration += difference;
      node = node.return;
    }
  }
  if (permanent.lanes !== NoLanes) {
    const {renderedLanes} = getEarlyRender(work) as any;
    finishLanes(permanent, renderedLanes, parentWithFiber);
  }
  if (work.tag === ClassComponent) {
    setEarlyRender(work, null);
  }
  const {type, memoizedState, updateQueue, dependencies} = permanent;
  permanent.type = work.type;
  permanent.memoizedState = work.memoizedState;
  permanent.updateQueue = work.updateQueue;
  permanent.dependencies = work.dependencies;
  permanent.flags = work.flags;
  work.type = type;
  work.memoizedProps = permanent.memoizedProps;
  work.memoizedState = memoizedState;
  work.updateQueue = updateQueue;
  work.dependencies = dependencies;
}

// Called when the fiber begins after all.
export function takeEarlyRender(workInProgress: Fiber): EarlyRender | null {
  if (!didRenderEarly) {
    return null;
  }
  const render = getEarlyRender(workInProgress);
  if (render !== null) {
    setEarlyRender(workInProgress, null);
    markDeferredWorkInBoundary(render.lanes);
    if (enableProfilerTimer && (workInProgress.mode & ProfileMode) !== NoMode) {
      // The timer that's running now is for the same component. So it's as if that had
      // started earlier.
      const duration: number = workInProgress.selfBaseDuration as any;
      (workInProgress as any).actualDuration -= duration;
      excludeFromProfilerTimer(-duration);
    }
  }
  return render;
}

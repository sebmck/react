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
import {isDevToolsPresent} from './ReactFiberDevToolsHook';
import {continueToReadContext} from './ReactFiberNewContext';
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
  createFiberOfComponent,
  currentlyRenderingFiber,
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

function createEarlyRender(
  work: Fiber,
  children: any,
  failure: EarlyFailure | null,
  renderLanes: Lanes,
  change: number,
): EarlyRender {
  const render: EarlyRender = {
    children,
    failure,
    lanes: work.lanes,
    renderedLanes: getLanesForFiber(renderLanes),
    change,
    work,
    isKept: false,
  };
  didRenderEarly = true;
  setEarlyRender(work, render);
  return render;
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
    createEarlyRender(work, null, failure, currentRootRenderLanes, lastChange);
  }
}

export function hasUsableFailure(work: Fiber): boolean {
  const render = getEarlyRender(work);
  return render !== null && !isMountOutdated(work, render.change);
}

// Returns null if the component needed no fiber. Then childrenWithoutFiber is what it returned.
function renderWork(
  current: Fiber,
  // It's null for a component without a fiber. If it uses a hook, that creates one.
  workOrNull: Fiber | null,
  props: any,
  renderLanes: Lanes,
): EarlyRender | null {
  const change = lastChange;
  const fiber: Fiber = workOrNull || current;
  let children = null;
  let failure: EarlyFailure | null = null;
  const isProfiling =
    enableProfilerTimer && (fiber.mode & ProfileMode) !== NoMode;
  const startTime = isProfiling ? getProfilerTime() : 0;
  // Only function components render without a fiber.
  const renderComponent: any =
    fiber.tag === ClassComponent
      ? renderClassComponent
      : fiber.tag === ForwardRef
        ? renderForwardRef
        : fiber.tag === ContextConsumer
          ? renderContextConsumer
          : renderFunctionComponent;
  prepareToRenderEarly(current, workOrNull, props);
  try {
    children = __DEV__
      ? runWithFiberInDEV(
          fiber,
          renderComponent,
          current,
          workOrNull,
          fiber.type,
          props,
          renderLanes,
        )
      : renderComponent(current, workOrNull, fiber.type, props, renderLanes);
  } catch (thrownValue) {
    if (currentlyRenderingFiber === componentWithoutFiber) {
      // The error has to be kept in one.
      createFiberOfComponent();
    }
    const failed = workOrNull || currentlyRenderingFiber;
    failure = createFailure(failed, thrownValue);
    resetHooksAfterThrow();
    resetHooksOnUnwind(failed);
  }
  checkDidRenderIdHook();
  const work: Fiber = workOrNull || currentlyRenderingFiber;
  if (work === current) {
    // In the list, undefined means that a node has a fiber or isn't a component.
    childrenWithoutFiber = children === undefined ? null : children;
    return null;
  }
  if (isProfiling) {
    const duration = getProfilerTime() - startTime;
    work.actualStartTime = startTime;
    work.actualDuration = work.selfBaseDuration = duration;
    excludeFromProfilerTimer(duration);
  }
  if (children !== DidBailOut) {
    // React DevTools reads this flag.
    work.flags |= PerformedWork;
  }
  return createEarlyRender(work, children, failure, renderLanes, change);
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

// Most components have no state, no effects and read no context. Those render without a fiber,
// and the list has what they returned. If one of them starts to use a hook, that creates it. So
// nothing is written to the permanent fiber before the commit, and it isn't called again.
function mayRenderWithoutFiber(permanent: Fiber): boolean {
  return (
    (permanent.tag === FunctionComponent ||
      permanent.tag === SimpleMemoComponent) &&
    permanent.memoizedState === null &&
    permanent.updateQueue === null &&
    permanent.dependencies === null &&
    permanent.lanes === NoLanes &&
    permanent.alternate === null &&
    // They look at the fiber to find out what rendered. That's always so in development.
    !isDevToolsPresent &&
    !(enableProfilerTimer && (permanent.mode & ProfileMode) !== NoMode)
  );
}

// The last component that rendered without a fiber. While it's also the last one with hooks, a
// hook or a context creates one for it.
export let componentWithoutFiber: Fiber | void = undefined;
let propsWithoutFiber: any = null;
export let childrenWithoutFiber: any = null;
// Generators in what a component returned, compare functions of `memo` and init functions of
// `lazy` run after the component. If those read a context, it needs a fiber after all. These
// are by the permanent fibers.
export let lateReaders: Map<Fiber, Fiber> | null = null;

// These would stay in memory.
export function forgetComponentWithoutFiber(): void {
  componentWithoutFiber = undefined;
  lateReaders = propsWithoutFiber = childrenWithoutFiber = null;
}

// Called by the first hook of a component that has no fiber.
export function createFiberForHook(isLate: boolean): Fiber {
  const permanent: Fiber = componentWithoutFiber as any;
  const work = createUnconnectedWork(permanent, propsWithoutFiber);
  continueToReadContext(work);
  if (isLate) {
    lateReaders = lateReaders || new Map();
    lateReaders.set(permanent, work);
  }
  return work;
}

// Called if something needs the fiber after all, so that the component isn't called again.
export function createWorkWithChildren(
  permanent: Fiber,
  props: any,
  children: any,
  renderLanes: Lanes,
): EarlyRender {
  if (currentlyRenderingFiber === permanent) {
    // Something can still read a context for it, and that has to be in the same fiber.
    createFiberOfComponent();
  }
  const late = lateReaders !== null && lateReaders.get(permanent);
  const work =
    // With other props, it's from another render, that was thrown away while this one was
    // paused.
    late && late.pendingProps === props
      ? late
      : createUnconnectedWork(permanent, props);
  return createEarlyRender(work, children, null, renderLanes, lastChange);
}

// Returns null if it can't render yet, and the permanent fiber if it needed no other one.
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
  let work: Fiber | null = null;
  if (mayRenderWithoutFiber(current)) {
    componentWithoutFiber = current;
    propsWithoutFiber = nextProps;
    if (lateReaders !== null) {
      // From a render that was thrown away.
      lateReaders.delete(current);
    }
  } else {
    // Usually its fiber isn't a part of the tree, so it's only connected if it is.
    work = createUnconnectedWork(current, nextProps);
    work.ref = nextRef;
  }
  const render = renderWork(current, work, nextProps, renderLanes);
  return render !== null ? render.work : current;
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

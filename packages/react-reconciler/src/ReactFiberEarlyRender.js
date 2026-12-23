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
import type {ReactElement} from 'shared/ReactElementType';
import type {TypeOfMode} from './ReactTypeOfMode';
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
import {createUnconnectedWork, isSimpleFunctionComponent} from './ReactFiber';
import {resolveTypeForHotReloading} from './ReactFiberHotReloading';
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
  getSuspendedThenable,
} from './ReactFiberThenable';
import {
  shouldPauseRender,
  markDeferredWorkInBoundary,
} from './ReactFiberWorkLoop';
import {excludeFromProfilerTimer, getProfilerTime} from './ReactProfilerTimer';
import {NoMode, ProfileMode, StrictEffectsMode} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextConsumer,
  ForwardRef,
  FunctionComponent,
  MemoComponent,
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
  // How many components mounted before it. They render in the order of the page.
  order: number,
  // A class only has one place for this, so it says which fiber it belongs to.
  work: Fiber,
  // Whether it's in mountedEarly or updatedEarly.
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

// What's left to do in it.
export function getLanesOfRender(
  work: Fiber,
  render: EarlyRender | null,
): Lanes {
  return render !== null ? render.lanes : work.lanes;
}

function getRenderedLanes(work: Fiber, render: EarlyRender | null): Lanes {
  return render !== null ? render.renderedLanes : work.childLanes;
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

let mountCount = 0;
// Whether a component ever did. Nothing does while a page opens, and then a component that
// begins does not have to look for it.
let didRenderEarly = false;

// If a component didn't return, this says why, until createEarlyRender takes it.
let failureOfComponent: EarlyFailure | null = null;

// Returns what the component returned.
function callComponent(
  // It's null for a component that's added.
  current: Fiber | null,
  work: Fiber,
  renderLanes: Lanes,
): any {
  let children = null;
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
    children = __DEV__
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
    if (thrownValue === SuspenseException) {
      // The fiber waits for the same one.
      getSuspendedThenable();
      failureOfComponent = {
        error: null,
        thenables: getThenablesUsedBeforeThrow(),
      };
    } else {
      failureOfComponent = {
        error:
          thrownValue === SuspenseActionException
            ? getSuspendedThenable()
            : thrownValue,
        thenables: null,
      };
    }
    resetHooksAfterThrow();
    resetHooksOnUnwind(work);
  }
  checkDidRenderIdHook();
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
  return children;
}

function createEarlyRender(
  work: Fiber,
  children: any,
  renderedLanes: Lanes,
  change: number,
  order: number,
): EarlyRender {
  const render: EarlyRender = {
    children,
    failure: failureOfComponent,
    lanes: work.lanes,
    renderedLanes: getLanesForFiber(renderedLanes),
    change,
    order,
    work,
    isKept: false,
  };
  // It would keep the error or the promise in memory.
  failureOfComponent = null;
  didRenderEarly = true;
  setEarlyRender(work, render);
  return render;
}

// Most updates commit right after they rendered. So what a component returned stays in
// fields of its fiber that have no other use before it's a part of the tree, and there's only
// an object for it if it has to wait. Then these fields get their own values.
function keepInFiber(
  work: Fiber,
  children: any,
  renderedLanes: Lanes,
  change: number,
): void {
  work.deletions = children;
  work.childLanes = getLanesForFiber(renderedLanes);
  work.subtreeFlags = change;
}

// This also gets a class that had an object already, if another render used its instance
// during a pause. Then there are no children here, but nothing reads them: that render's
// commit marks the component as changed, so it renders again.
function takeOutOfFiber(permanent: Fiber, work: Fiber): void {
  createEarlyRender(
    work,
    work.deletions,
    work.childLanes,
    work.subtreeFlags,
    0,
  );
  work.deletions = null;
  work.childLanes = permanent.childLanes;
  work.subtreeFlags = NoFlags;
}

// Renders a component that an update adds. Returns null if there's more to do than to
// create what it returned.
export function mountEarly(
  fiber: Fiber,
  renderLanes: Lanes,
): EarlyRender | null {
  const existing = getEarlyRender(fiber);
  if (existing !== null) {
    return isMountComplete(fiber, existing) ? existing : null;
  }
  fiber.flags = NoFlags;
  let type = fiber.type;
  if (fiber.tag === MemoComponent) {
    if (type.compare !== null || !isSimpleFunctionComponent(type.type)) {
      return null;
    }
    type = type.type;
  }
  if (
    shouldPauseRender() ||
    (__DEV__ &&
      fiber.tag !== ForwardRef &&
      fiber.tag !== ClassComponent &&
      needsMountWarning(type))
  ) {
    return null;
  }
  if (fiber.tag === MemoComponent) {
    // The same as when it mounts with a fiber.
    fiber.tag = SimpleMemoComponent;
    fiber.type = __DEV__ ? resolveTypeForHotReloading(type) : type;
  }
  const order = mountCount++;
  const change = lastChange;
  const render = createEarlyRender(
    fiber,
    callComponent(null, fiber, renderLanes),
    renderLanes,
    change,
    order,
  );
  return isMountComplete(fiber, render) ? render : null;
}

// Whether all that's left is to create what it returned.
function isMountComplete(fiber: Fiber, render: EarlyRender): boolean {
  return !(
    render.failure !== null ||
    render.lanes !== NoLanes ||
    needsFiberForEffects(fiber) ||
    // Those run twice when they mount.
    (__DEV__ &&
      (fiber.mode & StrictEffectsMode) !== NoMode &&
      (fiber.flags & (Update | Passive)) !== NoFlags)
  );
}

// The normal way to mount a function component warns about these.
function needsMountWarning(type: any): boolean {
  return (
    type.contextTypes != null ||
    type.childContextTypes != null ||
    type.contextType != null ||
    typeof type.getDerivedStateFromProps === 'function' ||
    (type.prototype != null && typeof type.prototype.render === 'function')
  );
}

// If something that was added needs a fiber after all, its components don't have to
// render again. These are the ones that did, by their props. Each element has its own,
// but it can be used more than once. Then they're taken in the order in which they
// rendered, which is the one of the page. What created the element can render again before
// that, so nothing in here keeps these in memory.
type EarlyMounts = WeakMap<any, Array<EarlyRender>>;
export let mountedEarly: EarlyMounts | null = null;
// The same for components that were there already. Their permanent fibers point to these,
// until another render works on them.
let updatedEarly: Array<Fiber> = [];
let keptEarlyId = 0;

export type KeptEarlyRenders = {
  mounts: EarlyMounts | null,
  updates: Array<Fiber>,
};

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
  mountedEarly = null;
  if (updatedEarly.length !== 0) {
    // V8 calls C++ to set a length, also if it stays the same.
    updatedEarly.length = 0;
  }
}

// Called when a render is paused. Other renders come before it continues.
export function takeKeptEarlyRenders(id: number): KeptEarlyRenders | null {
  if (keptEarlyId !== id) {
    return null;
  }
  const kept = {
    mounts: mountedEarly,
    // Without those that began, or that rendered again since.
    updates: updatedEarly.filter(work => {
      const render = getEarlyRender(work);
      return (
        render !== null &&
        render.isKept &&
        work.alternate !== null &&
        work.alternate.alternate === work
      );
    }),
  };
  forgetKeptEarlyRenders();
  return kept;
}

// Called when it continues, after the fibers in its tree are connected.
export function continueWithEarlyRenders(kept: KeptEarlyRenders): void {
  mountedEarly = kept.mounts;
  updatedEarly = kept.updates;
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

export function keepMounts(fiber: Fiber): void {
  startKeeping();
  const render = getEarlyRender(fiber);
  if (render !== null && !render.isKept) {
    render.isKept = true;
    const props = fiber.pendingProps;
    const allMounts: EarlyMounts = mountedEarly || new WeakMap();
    mountedEarly = allMounts;
    const mounts = allMounts.get(props);
    if (mounts === undefined) {
      allMounts.set(props, [render]);
    } else {
      // The one that needs a fiber is kept before those that were added in front of it.
      let index = mounts.length;
      while (index > 0 && mounts[index - 1].order > render.order) {
        index--;
      }
      mounts.splice(index, 0, render);
    }
  }
  let child = fiber.child;
  while (child !== null) {
    keepMounts(child);
    child = child.sibling;
  }
}

// What it rendered with isn't needed anymore.
export function finishEarlyMount(fiber: Fiber): void {
  if (isEarlyRenderedType(fiber)) {
    setEarlyRender(fiber, null);
  }
}

export function takeMount(
  element: ReactElement,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber | null {
  if (mountedEarly === null || keptEarlyId !== currentRenderId) {
    return null;
  }
  const mounts = mountedEarly.get(element.props);
  if (mounts === undefined || mounts.length === 0) {
    return null;
  }
  const render: EarlyRender = mounts.shift() as any;
  const fiber = render.work;
  if (getEarlyRender(fiber) !== render) {
    return null;
  }
  render.isKept = false;
  if (
    fiber.elementType !== element.type ||
    isMountOutdated(fiber, render.change) ||
    fiber.key !== element.key
  ) {
    return null;
  }
  fiber.mode = mode;
  fiber.lanes = getLanesForFiber(lanes);
  fiber.child = fiber.sibling = null;
  fiber.index = 0;
  if (enableProfilerTimer && (mode & ProfileMode) !== NoMode) {
    // Without what's inside of it, because that's added again.
    fiber.actualDuration = fiber.selfBaseDuration;
  }
  return fiber;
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
  const change = lastChange;
  const children = callComponent(current, work, renderLanes);
  if (failureOfComponent !== null) {
    createEarlyRender(work, children, renderLanes, change, 0);
  } else {
    keepInFiber(work, children, renderLanes, change);
  }
  return work;
}

// Called when it needs its fiber after all. The next time that it's compared, or when the
// fiber begins, it finds what it rendered.
export function connectEarlyWork(permanent: Fiber, work: Fiber): void {
  if (getEarlyRender(work) === null) {
    takeOutOfFiber(permanent, work);
  }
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
  // Null if what it returned is still in the fiber.
  render: EarlyRender | null,
  // The lane of a deferred render that the commit adds to what's around it.
  laneToLeave: Lane,
): boolean {
  const permanent: Fiber = work.alternate as any;
  const otherLanes = removeLanes(
    permanent.lanes,
    getRenderedLanes(work, render),
  );
  return (
    (render !== null && render.failure !== null) ||
    // It scheduled a deferred render. What's around it has to know about that.
    removeLanes(
      getLanesOfRender(work, render),
      mergeLanes(otherLanes, laneToLeave),
    ) !== NoLanes ||
    // This render replaces an earlier deferred one. Without a fiber, it would render too.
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
    finishLanes(
      permanent,
      getRenderedLanes(work, getEarlyRender(work)),
      parentWithFiber,
    );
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
  work.deletions = null;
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

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext, Thenable, Wakeable} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Flags} from './ReactFiberFlags';
import type {FunctionComponentUpdateQueue, Hook} from './ReactFiberHooks';
import type {Lane, Lanes} from './ReactFiberLane';
import type {BoundaryReveal, RetryQueue} from './ReactFiberSuspenseComponent';

import {
  enableOptimisticKey,
  enableProfilerTimer,
  enableSuspenseThrottleConfig,
} from 'shared/ReactFeatureFlags';

import is from 'shared/objectIs';
import shallowEqual from 'shared/shallowEqual';

import {
  canMoveInitialChildren,
  HostTransitionContext,
} from './ReactFiberConfig';
import {tryReuseHostParents} from './ReactFiberHostParents';
import {canRenderPartialChildren} from './ReactFiberPermanentTree';
import {
  getFiberDeletions,
  getFiberDependencies,
  getFiberRef,
  getFiberRenderId,
  getFiberType,
  getFiberUpdateQueue,
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
  hasPartialChildren,
  hasSameFiberRef,
  isComponentFiber,
  setFiberDeletions,
  setFiberRef,
  setFiberRenderId,
  setFiberUpdateQueue,
} from './ReactFiberPermanentFiber';
import {
  getOwnDuration,
  rememberOwnDuration,
  resetDuration,
} from './ReactProfilerTimer';
import {
  attachPingListener,
  forgetRecoverableErrors,
  hasPingListener,
  renderDidSuspend,
} from './ReactFiberWorkLoop';
import {
  getShellBoundary,
  getSuspenseHandler,
  isFallbackForced,
} from './ReactFiberSuspenseContext';
import {findFirstSuspended} from './ReactFiberSuspenseComponent';
import {getIsHydrating} from './ReactFiberHydrationContext';
import {
  checkIfContextChanged,
  readCurrentValue,
  hasChangedProvider,
  hasSameValue,
  providesChangedContext,
} from './ReactFiberNewContext';
import {readsChangedStore} from './ReactFiberStoreSnapshot';
import {
  ChildDeletion,
  DidCapture,
  DidPropagateContext,
  Forked,
  Incomplete,
  NoFlags,
  PerformedWork,
  Placement,
  PlacementDEV,
  ScheduleRetry,
  ShouldCapture,
  StoreConsistency,
  Update,
} from './ReactFiberFlags';
import {
  DeferredLane,
  NoLane,
  NoLanes,
  checkIfRootIsPrerendering,
  includesBlockingLane,
  includesDeferredWork,
  includesOnlyRetries,
  includesUpdate,
  includesSomeLane,
  isDeferredRender,
  isSubsetOfLanes,
  removeLanes,
} from './ReactFiberLane';
import {
  HasInlineRefMode,
  HasViewTransitionMode,
  IncompleteMode,
  MaxRenderSlot,
  NoMode,
  NotStartedMode,
  RenderIdMask,
  RenderIdShift,
} from './ReactTypeOfMode';
import {
  ActivityComponent,
  ClassComponent,
  ContextConsumer,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostPortal,
  HostRoot,
  HostSingleton,
  MemoComponent,
  Mode,
  OffscreenComponent,
  Profiler,
  SimpleMemoComponent,
  SuspenseComponent,
  SuspenseListComponent,
} from './ReactWorkTags';

// When an update interrupts a render, the unfinished tree is kept, and the
// render continues from it later. There can be any number of paused trees.
//
// Two questions have to be answered for that:
//
// 1. Which fibers can a render write to? A paused tree owns the ones it's made
//    of. A render never uses those of another tree. What's committed is in the
//    permanent fibers, so nothing else points to the ones of a render.
//
// 2. What in a paused tree is still valid? Every change gets a number. The root
//    remembers the last change to each node, and to anything below it. What a
//    paused tree rendered before a change is outdated, and what's above it has
//    to be gone through to get there. Everything else is kept without looking
//    at it.
//
// Both are only tracked while something is paused.

// The numbers of the last change to a node, and to anything below it.
export type NodeChanges = {
  self: number,
  below: number,
};

export type PausedRender = {
  id: number,
  slotBits: number,
  root: Fiber,
  // The lanes that were rendered, and those including entangled ones.
  lanes: Lanes,
  entangledLanes: Lanes,
  skippedLanes: Lanes,
  deferredLane: Lane,
  // enableSuspenseThrottleConfig only. The boundaries that finished, those that suspended
  // again, and the permanent fibers of "together" lists that tried again.
  reveals: Array<BoundaryReveal> | null,
  prewarms: Array<BoundaryReveal> | null,
  retriedLists: Array<Fiber> | null,
  // The number of the last change when the tree was first paused.
  startedAt: number,
  // Nodes that rendered again after that, and the last change at that time. A render
  // can continue any number of times, and that replaces fibers. So nothing in here can
  // keep one that isn't used anymore.
  renderedAt: WeakMap<Fiber, number>,
  // What unwinding removed from nodes that didn't complete.
  deletions: Map<Fiber, Array<Fiber>>,
  // Suspense boundaries that switched to their fallback, as they were before.
  // A null checkpoint means this render reused another render's fallback.
  boundaries: Map<Fiber, SuspenseBoundaryCheckpoint | null>,
  // A completed, uncommitted group of sibling fallbacks. Only the
  // immediately following retry can update this group's children in place.
  retryingPrimary?: Fiber | null,
  retryingParent?: Fiber | null,
  // Boundaries that have to begin again. Those that aren't hydrated yet, because
  // what was decided about them, like whether to give up on hydrating, may be
  // different now. Those that suspended, but can't go back to a checkpoint. And those
  // that handled an error, because it may be gone, or has to be reported again.
  boundariesToRestart: Set<Fiber>,
  // Permanent fibers of boundaries that finished hydrating before a pause. If something in
  // one changed since, all of it hydrates again, because nothing in it can be used for
  // another place in the HTML.
  hydratedBoundaries: Set<Fiber>,
  // Boundaries that render on the client because their data wasn't there to hydrate them.
  // It can be there now, so they begin again, and don't replace what's on the page.
  boundariesWithoutData: Set<Fiber>,
  // Contexts that another tree changed since, and whether external stores were
  // read. Those can have changed without a change to the nodes that read them.
  changedContexts: Set<ReactContext<any>>,
  didReadStore: boolean,
  // What was mounting in boundaries that show their fallback instead, since the
  // last pause.
  behindFallback: Map<Fiber, MountsByParent> | null,
  // Fibers of this render whose node has another one now, although what's around the
  // node may not. Then nothing leads to them from there, see connectToPermanent.
  replacedWork: Set<Fiber>,
  // Components that were mounting when something above them changed. They're called again,
  // but with the hooks that they have, like if they had mounted already.
  mountsWithHooks: WeakSet<Fiber>,
  // The lanes that each hidden tree rendered with, by its permanent fiber. It adds its own to
  // those of the root.
  lanesOfHiddenTrees: Map<Fiber, Lanes>,
  // What the React Compiler had memoized in components that have to begin again.
  memoCaches?: WeakMap<Fiber, Array<Array<any>>>,
  // Whether the root handled an error, or something changed that isn't tracked.
  mustStartOver: boolean,
};

// Showing the fallback only changes these. The primary child stays as it is, because
// it gets another fiber.
type SuspenseBoundaryCheckpoint = {
  primaryChild: Fiber,
  flags: Flags,
  childLanes: Lanes,
  ownDuration: number | void,
};

let lastChange: number = 0;
let lastRenderId: number = 0;
// The number for everything that the current render or commit does to an instance. What's
// paused was before it, and it doesn't make its own work outdated.
let changeOfInstances: number = 0;

// The render in progress.
export let currentRenderId: number = 0;
// Pre-shifted 13-bit render slot stored inside fiber.mode (0 = permanent).
export let currentRenderSlotBits: number = 0;
let lastRenderSlot: number = 0;
let canReuseLastSlot: boolean = false;
let currentRenderHadDirtyWork: boolean = false;
let activePausedRenderCount: number = 0;
const rootsWithDirtySlots: Set<any> = new Set();
const registeredRoots: WeakSet<FiberRoot> = new WeakSet();

export function markRenderSlotDirty(): void {
  currentRenderHadDirtyWork = true;
}

export function onPermanentTreeSettled(): void {
  if (!currentRenderHadDirtyWork && currentRenderSlotBits !== 0) {
    canReuseLastSlot = true;
  }
}

function registerRootForSlotSweep(root: FiberRoot): void {
  if (!registeredRoots.has(root)) {
    registeredRoots.add(root);
    rootsWithDirtySlots.add(
      typeof WeakRef === 'function' ? new WeakRef(root) : root,
    );
  }
}

function forEachLiveRoot(callback: (root: FiberRoot) => void): void {
  rootsWithDirtySlots.forEach(entry => {
    const root: FiberRoot | void =
      typeof WeakRef === 'function' ? entry.deref() : entry;
    if (root === undefined) {
      rootsWithDirtySlots.delete(entry);
    } else {
      callback(root);
    }
  });
}

/** @noinline */
function isSlotInUse(slotBits: number): boolean {
  if (activePausedRenderCount === 0) {
    return false;
  }
  let inUse = false;
  forEachLiveRoot(root => {
    const paused = root.pausedRenders;
    if (paused !== null) {
      for (let i = 0; i < paused.length; i++) {
        if (paused[i].slotBits === slotBits) {
          inUse = true;
        }
      }
    }
  });
  return inUse;
}

/** @noinline */
function sweepRenderSlots(): void {
  const activePausedSlots: Set<number> = new Set();
  const liveRoots: Array<FiberRoot> = [];
  forEachLiveRoot(root => {
    liveRoots.push(root);
    const paused = root.pausedRenders;
    if (paused !== null) {
      for (let i = 0; i < paused.length; i++) {
        activePausedSlots.add(paused[i].slotBits);
      }
    }
  });
  for (let i = 0; i < liveRoots.length; i++) {
    const rootFiber = liveRoots[i].current;
    if (rootFiber == null) {
      continue;
    }
    const stack: Array<Fiber> = [rootFiber];
    while (stack.length > 0) {
      const node: Fiber = stack.pop() as any;
      node.mode &= ~RenderIdMask;
      const alt = node.alternate;
      if (alt !== null && !activePausedSlots.has(alt.mode & RenderIdMask)) {
        node.alternate = null;
      }
      let child = node.child;
      while (child !== null) {
        stack.push(child);
        child = child.sibling;
      }
    }
  }
  lastRenderSlot = 0;
}

function allocateRenderSlotBits(root: FiberRoot): number {
  registerRootForSlotSweep(root);
  if (
    canReuseLastSlot &&
    currentRenderSlotBits !== 0 &&
    !isSlotInUse(currentRenderSlotBits)
  ) {
    canReuseLastSlot = false;
    currentRenderHadDirtyWork = false;
    return currentRenderSlotBits;
  }
  canReuseLastSlot = false;
  currentRenderHadDirtyWork = false;
  let slotBits: number;
  do {
    if (lastRenderSlot >= MaxRenderSlot) {
      sweepRenderSlots();
    }
    slotBits = ++lastRenderSlot << RenderIdShift;
  } while (isSlotInUse(slotBits));
  return slotBits;
}
// The last render that didn't commit, or didn't yet. What rendered after it is what's on
// the screen.
export let lastUncommittedRenderId: number = 0;
let uncommittedRenderIdBefore: number = 0;
// Without the ones that they're entangled with.
export let currentRootRenderLanes: Lanes = NoLanes;

let currentRoot: FiberRoot | null = null;
// useDeferredValue returns something else in a deferred render.
let isCurrentRenderDeferred: boolean = false;
export let resumedRender: PausedRender | null = null;
// What we know about the render in progress in case it doesn't commit. The same
// as resumedRender if there is one.
let attempt: PausedRender | null = null;
// The nodes of a resumed tree that are kept, but that we haven't come to yet.
const keptFibers: Set<Fiber> = new Set();
// Direct children of the same uncommitted primary tree are kept as a
// group. They have the same render id, and no current children to merge.
let nextKeptSibling: Fiber | null = null;
// What's below nodes that had to begin again, by the current fiber. If it's
// rendered with the same props, it can be kept.
const childrenToReuse: Map<Fiber, Fiber> = new Map();
// The same for those that were mounting. They have no current fiber, so they're
// found by their parent, and their key or index in it.
const mountsToReuse: Map<Fiber, Map<string | number, Fiber>> = new Map();
// What was kept behind the fallback of a boundary that renders its content again. It's
// only checked once its parent renders, because that's when it has the right contexts.
const mountsBehindFallback: MountsByParent = new Map();

// Whether the children of a node can continue without the node beginning again.
// pushResumedWork has to push the same as beginWork did.
function canContinueInside(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case HostRoot:
    case HostComponent:
    case HostSingleton:
    case HostPortal:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case MemoComponent:
    case ClassComponent:
    case ContextProvider:
    case ContextConsumer:
    case Fragment:
    case Mode:
    case Profiler:
      return true;
    case ActivityComponent:
    case SuspenseComponent:
    case OffscreenComponent: {
      // Showing its primary children, and did so before. It may have just hydrated.
      const current = fiber.alternate;
      return (
        fiber.memoizedState === null &&
        (current === null || current.memoizedState === null)
      );
    }
    default:
      return false;
  }
}

// The current render if it's paused or finished. Most renders commit right after that, and
// most can't pause, also if something in them suspended. So its collections are only created
// once they're needed, by getAttempt or pauseRender.
export function getAttemptToKeep(): PausedRender {
  if (attempt === null) {
    // The type is for what it has after that.
    attempt = {
      id: currentRenderId,
      slotBits: currentRenderSlotBits,
      root: null as any,
      lanes: NoLanes,
      entangledLanes: NoLanes,
      skippedLanes: NoLanes,
      deferredLane: NoLane,
      startedAt: lastChange,
      didReadStore: false,
      behindFallback: null,
      lanesOfHiddenTrees: new Map(),
      mustStartOver: false,
    } as any;
    if (enableSuspenseThrottleConfig) {
      (attempt as any).reveals = null;
      (attempt as any).prewarms = null;
      (attempt as any).retriedLists = null;
    }
  }
  return attempt as any;
}

function createCollections(render: PausedRender): void {
  if (render.renderedAt === undefined) {
    render.renderedAt = new WeakMap();
    render.deletions = new Map();
    render.boundaries = new Map();
    render.boundariesToRestart = new Set();
    render.boundariesWithoutData = new Set();
    render.mountsWithHooks = new WeakSet();
  }
}

function getAttempt(): PausedRender {
  const render = getAttemptToKeep();
  createCollections(render);
  return render;
}

const NoChanges: NodeChanges = {self: 0, below: 0};

function readNodeChanges(root: FiberRoot, permanent: Fiber): NodeChanges {
  return (
    (root.changedNodes !== null && root.changedNodes.get(permanent)) ||
    NoChanges
  );
}

function getNodeChanges(root: FiberRoot, permanent: Fiber): NodeChanges {
  let changedNodes = root.changedNodes;
  if (changedNodes === null) {
    // Deleted nodes don't have to stay until the paused render continues.
    changedNodes = root.changedNodes = new WeakMap();
  }
  let changes = changedNodes.get(permanent);
  if (changes === undefined) {
    changes = {self: 0, below: 0};
    changedNodes.set(permanent, changes);
  }
  return changes;
}

export function markFiberOwner(current: Fiber): void {
  current.mode &= ~RenderIdMask;
  // Only a resumed render can collect children for later reuse.
  if (resumedRender !== null && childrenToReuse.size !== 0) {
    childrenToReuse.delete(current);
  }
}

function markChanged(root: FiberRoot, fiber: Fiber, change: number): void {
  const node = getPermanentFiber(fiber);
  const nodeChanges = getNodeChanges(root, node);
  nodeChanges.self = Math.max(nodeChanges.self, change);
  let parent = node.return;
  while (parent !== null) {
    const permanentParent = getPermanentFiber(parent);
    const changes = getNodeChanges(root, permanentParent);
    if (changes.below >= change) {
      // Then everything above it has that too.
      return;
    }
    changes.below = change;
    parent = permanentParent.return;
  }
}

// Called when an update was added to the queue of a node.
export function markUpdatedWhilePaused(
  root: FiberRoot,
  fiber: Fiber,
  sharesChange: boolean,
): void {
  if (
    root.pausedRenders !== null ||
    // Not paused anymore, but we haven't looked at it yet.
    (resumedRender !== null && currentRoot === root)
  ) {
    // No render can observe the queue halfway through a batch. By sharing
    // the previous update's change number, markChanged can stop at a
    // shared parent instead of walking all the way to the root again.
    markChanged(root, fiber, sharesChange ? lastChange : ++lastChange);
  }
}

// Called when a render works on a class component, or a commit hides it. Both set
// the props and state of its instance, which is shared by all fibers of the node.
export function markClassInstanceUsed(
  fiber: Fiber,
  root: FiberRoot | null = currentRoot,
): void {
  if (root !== null && root.pausedRenders !== null) {
    markChanged(root, fiber, changeOfInstances);
  }
}

/** @noinline */
function didChange(previous: Fiber, finished: Fiber): boolean {
  return (
    (finished.flags & PerformedWork) !== NoFlags ||
    // If a memo component accepts different props, only what's below it changes.
    (finished.memoizedProps !== previous.memoizedProps &&
      finished.tag !== MemoComponent) ||
    finished.memoizedState !== previous.memoizedState ||
    getFiberUpdateQueue(finished) !== getFiberUpdateQueue(previous) ||
    !hasSameFiberRef(previous, getFiberRef(finished)) ||
    getFiberType(finished) !== getFiberType(previous)
  );
}

// Called when a tree is about to commit.
/** @noinline */
export function trackChangesOfCommit(
  root: FiberRoot,
  finishedWork: Fiber,
  finishedLanes: Lanes,
  pausedRenders: Array<PausedRender>,
): void {
  pausedRenders.forEach(({lanesOfHiddenTrees}) =>
    lanesOfHiddenTrees.forEach((lanes, tree) =>
      // Whatever comes in these lanes from now on is new.
      lanesOfHiddenTrees.set(tree, removeLanes(lanes, finishedLanes)),
    ),
  );
  const change = (changeOfInstances = ++lastChange);
  const nodes = [finishedWork];
  while (nodes.length > 0) {
    const finished: Fiber = nodes.pop() as any;
    const permanent = finished.alternate;
    if (permanent === null) {
      // It was mounted, and so was everything below it.
      continue;
    }
    if (didChange(permanent, finished)) {
      if (finished.tag === HostRoot) {
        // Everything in the paused trees may depend on this.
        discardPausedRenders(root);
        return;
      }
      getNodeChanges(root, permanent).self = change;
      if (
        finished.tag === ContextProvider &&
        !hasSameValue(finished.memoizedProps, permanent.memoizedProps)
      ) {
        markContextChanged(pausedRenders, getFiberType(finished));
      } else if (isTransitionAwareForm(finished)) {
        markContextChanged(pausedRenders, HostTransitionContext);
      }
    }
    if (finished.child !== permanent.child) {
      getNodeChanges(root, permanent).below = change;
      let child = finished.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function markContextChanged(
  pausedRenders: Array<PausedRender>,
  context: ReactContext<any>,
): void {
  for (let i = 0; i < pausedRenders.length; i++) {
    pausedRenders[i].changedContexts.add(context);
  }
}

// These provide what useFormStatus reads.
function isTransitionAwareForm(fiber: Fiber): boolean {
  return (
    fiber.tag === HostComponent &&
    (fiber.mode & HasInlineRefMode) === NoMode &&
    fiber.memoizedState !== null
  );
}

// Called when a node throws. It has to begin again to find out whether it still
// does.
export function markThrew(workInProgress: Fiber): void {
  workInProgress.mode |= NotStartedMode;
}

// Called for each node that is unwound without having captured something.
export function markUnwound(
  workInProgress: Fiber,
  didSkipSiblings: boolean,
): void {
  markRenderSlotDirty();
  if (didSkipSiblings) {
    markNotStarted(workInProgress.sibling);
  }
  const parent = workInProgress.return;
  if (parent !== null) {
    parent.mode |= IncompleteMode;
    const deletedChildren = getFiberDeletions(parent);
    if (
      deletedChildren !== null &&
      !includesBlockingLane(currentRootRenderLanes)
    ) {
      const {deletions} = getAttempt();
      if (!deletions.has(parent)) {
        deletions.set(parent, deletedChildren);
      }
    }
  }
}

// Everything from the next node on wasn't rendered yet, up to a parent.
function markRestNotStarted(next: Fiber, end: Fiber | null): void {
  if (!keptFibers.has(next)) {
    next.mode |= NotStartedMode;
  }
  markNotStarted(next.sibling);
  let parent = next.return;
  while (parent !== null && parent !== end) {
    parent.mode |= IncompleteMode;
    markNotStarted(parent.sibling);
    parent = parent.return;
  }
}

// To get to a node that has to begin again, its parents are gone through.
function markParentsIncomplete(
  node: Fiber,
  // Those that this was already called for. Many nodes can have the same parents.
  visited: Set<Fiber | null>,
): void {
  let parent = node.return;
  while (parent !== null && !visited.has(parent)) {
    visited.add(parent);
    parent.mode |= IncompleteMode;
    parent = parent.return;
  }
}

function markNotStarted(firstSibling: Fiber | null): void {
  let sibling = firstSibling;
  while (sibling !== null) {
    // If it was kept from an earlier attempt, it's in the same state as then.
    if (!keptFibers.has(sibling)) {
      sibling.mode |= NotStartedMode;
    }
    sibling = sibling.sibling;
  }
}

export function isDehydrated(boundary: Fiber | null): boolean {
  return (
    boundary !== null &&
    boundary.memoizedState !== null &&
    boundary.memoizedState.dehydrated !== null
  );
}

// What was mounting in a boundary doesn't have to do that again once it's shown.
function keepMountedContent(boundary: Fiber): void {
  const primaryChild = boundary.child;
  if (
    boundary.tag === SuspenseComponent &&
    boundary.memoizedState === null &&
    !isDehydrated(boundary.alternate) &&
    primaryChild !== null &&
    primaryChild.tag === OffscreenComponent
  ) {
    // An Offscreen that's new is recreated each time, so what's in it goes by the boundary.
    const mounts = collectMounts(
      primaryChild,
      getPermanentFiber(boundary),
      null,
    );
    if (mounts !== null) {
      const render = getAttemptToKeep();
      if (render.behindFallback === null) {
        render.behindFallback = new Map();
      }
      render.behindFallback.set(boundary, mounts);
    }
  }
}

// Returns null if nothing mounted in this subtree. Allocate the map only once
// something mounted before a sibling suspended.
function collectMounts(
  parent: Fiber,
  permanentParent: Fiber,
  mounts: MountsByParent | null,
): MountsByParent | null {
  const top = parent;
  let mounted: null | Array<Fiber> = null;
  let hasMounts = false;
  let child = parent.child;
  // The others are permanent fibers, because this render didn't get to them.
  while (child !== null && getFiberRenderId(child) === currentRenderSlotBits) {
    if (child.alternate === null) {
      // A child that threw or was skipped has no work to resume. In
      // particular, a boundary can suspend before any sibling has begun.
      if ((child.mode & NotStartedMode) === NoMode) {
        if (mounted === null) {
          mounted = [];
        }
        mounted.push(child);
      }
    } else if (
      // If it's complete, its flags say whether anything was placed in it.
      ((child.mode & IncompleteMode) !== NoMode ||
        (child.subtreeFlags & Placement) !== NoFlags) &&
      // Its content is kept on its own.
      !isShowingFallback(child) &&
      // It decides what its rows show.
      child.tag !== SuspenseListComponent
    ) {
      // In a chain there are no siblings to return to. Keep the path
      // only if something at the bottom actually mounted.
      if (
        child === parent.child &&
        child.sibling === null &&
        child.return === parent
      ) {
        parent = child;
        child = parent.child;
        continue;
      }
      const found = collectMounts(child, getPermanentFiber(child), mounts);
      if (found !== null) {
        mounts = found;
        hasMounts = true;
      }
    }
    child = child.sibling;
  }
  if (mounted !== null || hasMounts) {
    // Also without any of its own, so that the next render gets to those inside of it.
    if (mounts === null) {
      mounts = new Map();
    }
    while (parent !== top) {
      mounts.set(getPermanentFiber(parent), mounted);
      mounted = null;
      parent = parent.return as any;
    }
    mounts.set(permanentParent, mounted);
    return mounts;
  }
  return null;
}

// Called when a boundary has captured something, before it begins again.
export function markCaptured(boundary: Fiber, canPause: boolean): void {
  const primaryChild = boundary.child;
  keepMountedContent(boundary);
  // It completes with its fallback, unless the render is paused before it commits.
  boundary.mode &= ~IncompleteMode;
  if (boundary.tag === HostRoot) {
    // No boundary handled an error.
    getAttemptToKeep().mustStartOver = true;
  } else if (!canPause) {
    // The rest is only for going back to before this.
  } else if (
    boundary.tag === SuspenseComponent &&
    primaryChild !== null &&
    canContinueInside(boundary)
  ) {
    getAttempt().boundaries.set(boundary, {
      primaryChild,
      flags: boundary.flags,
      childLanes: boundary.childLanes,
      ownDuration: getOwnDuration(boundary),
    });
  } else {
    getAttempt().boundariesToRestart.add(boundary);
  }
}

// All checkpoints must be new siblings behind the same fallback. Nested
// boundaries can have work on either side of a checkpoint.
function getSiblingParent(
  boundaries: Map<Fiber, SuspenseBoundaryCheckpoint | null>,
): Fiber | null {
  let parent: Fiber | null | void;
  boundaries.forEach((_, fiber) => {
    if (
      fiber.alternate !== null ||
      (fiber.flags & ScheduleRetry) !== NoFlags ||
      !isShowingFallback(fiber) ||
      (parent !== undefined && parent !== fiber.return)
    ) {
      parent = null;
    } else {
      parent = fiber.return;
    }
  });
  return parent == null ? null : parent;
}

// An array next to another child has a Fragment around the siblings.
// The wrappers also have to be part of this uncommitted primary tree.
function getSiblingPrimary(
  parent: Fiber | null,
  isSameRetry: boolean,
): Fiber | null {
  while (
    parent !== null &&
    parent.alternate === null &&
    (parent.tag === Fragment ||
      parent.tag === HostComponent ||
      (isSameRetry &&
        (parent.tag === FunctionComponent || parent.tag === ContextProvider)))
  ) {
    parent = parent.return;
  }
  return parent !== null && parent.tag === OffscreenComponent ? parent : null;
}

function isRevealingShell(shell: Fiber | null): boolean {
  return (
    shell !== null &&
    shell.tag === SuspenseComponent &&
    shell.memoizedState === null &&
    shell.alternate !== null &&
    isShowingFallback(shell.alternate) &&
    !isDehydrated(shell.alternate)
  );
}

function hasDroppedRows(fiber: Fiber, queue: RetryQueue): boolean {
  return (
    fiber.tag === SuspenseListComponent &&
    (fiber.child === null || queue.dropped !== undefined)
  );
}

// A single instrumented thenable tells us exactly when to resume. For
// several promises or ones with no status, go back to the checkpoint.
function getPendingPromise(fiber: Fiber): Wakeable | null {
  const queue: RetryQueue | null = getFiberUpdateQueue(fiber) as any;
  if (
    queue !== null &&
    queue.first !== null &&
    queue.rest === null &&
    queue.dropped === undefined &&
    (queue.first as any as Thenable<mixed>).status === 'pending'
  ) {
    return queue.first;
  }
  return null;
}

// The promise was read on another lane. If it settles before this retry
// commits, the listener that a commit normally installs won't run in time.
function keepWaitingForFallback(
  root: FiberRoot,
  current: PausedRender,
  fiber: Fiber,
): boolean {
  if (
    fiber.alternate === null &&
    (fiber.flags & ScheduleRetry) === NoFlags &&
    !isCurrentRenderDeferred &&
    includesOnlyRetries(currentRootRenderLanes) &&
    !getIsHydrating() &&
    !checkIfRootIsPrerendering(root, currentRootRenderLanes) &&
    isRevealingShell(getShellBoundary()) &&
    !current.boundaries.has(fiber)
  ) {
    const promise = getPendingPromise(fiber);
    if (promise !== null) {
      attachPingListener(root, promise, currentRootRenderLanes);
      // A child hidden behind this fallback can ask for more data
      // before its parent is ready. It hasn't committed its own listener.
      const kept = keptBehindFallback.get(fiber);
      if (kept !== undefined) {
        if (
          kept.pendingChildren === undefined &&
          hasReadyChild(fiber) &&
          !isFallbackForced()
        ) {
          return false;
        }
        const pending = kept.pendingChildren;
        if (pending !== undefined) {
          for (let i = 0; i < pending.length; i++) {
            const child = pending[i];
            const status = (child as any as Thenable<mixed>).status;
            if (
              (status === 'fulfilled' || status === 'rejected') &&
              !isFallbackForced()
            ) {
              return false;
            }
            if (status === 'pending') {
              attachPingListener(root, child, currentRootRenderLanes);
            }
          }
        }
      }
    } else {
      const queue: RetryQueue | null = getFiberUpdateQueue(fiber) as any;
      if (queue === null) {
        return true;
      }
      if (!hasDroppedRows(fiber, queue)) {
        // It can resolve after a yield but before this retry reaches it.
        return !isFirstPromiseSettled(queue) || isFallbackForced();
      }
      // An outer list may have dropped a whole nested list. There is
      // no surviving row to listen for its remaining promises.
      if (!isWaiting(fiber)) {
        // A nested row can settle while a sibling yields, even when the
        // promise that suspended this list is still pending.
        let ready = false;
        queue.forEachDuringRender(wakeable => {
          const status = (wakeable as any as Thenable<mixed>).status;
          if (status === 'fulfilled' || status === 'rejected') {
            ready = true;
          }
        });
        return !ready || isFallbackForced();
      }
      queue.forEachDuringRender(wakeable => {
        attachPingListener(root, wakeable, currentRootRenderLanes);
      });
    }
    // A surrounding list still has to coordinate this fallback.
    current.boundaries.set(fiber, null);
    renderDidSuspend();
  }
  return true;
}

// During a finished prerender, a new boundary can already be waiting
// behind another fallback. A blocking update to a sibling need not reopen
// the primary if it has no state or context that the update could change.
function canKeepWaitingMount(primary: Fiber): boolean {
  let node = primary.child;
  while (node !== null) {
    if (
      node.alternate !== null ||
      getFiberDependencies(node) !== null ||
      ((node.mode & HasInlineRefMode) === NoMode &&
        node.memoizedState !== null) ||
      includesUpdate(node.lanes) ||
      (node.tag !== FunctionComponent &&
        node.tag !== HostComponent &&
        node.tag !== Fragment)
    ) {
      return false;
    }
    if (node.child !== null) {
      node = node.child;
    } else {
      let branch: Fiber = node;
      while (branch.sibling === null) {
        const parent = branch.return;
        if (parent === null || parent === primary) {
          return parent === primary;
        }
        branch = parent;
      }
      node = branch.sibling;
    }
  }
  return true;
}

// A retry can leave a hidden primary alone if none of its children
// can make progress. An incomplete list can wrap a pending boundary
// or itself be listening for rows it dropped.
function canKeepPendingFallback(paused: PausedRender, fiber: Fiber): boolean {
  const {behindFallback} = paused;
  if (behindFallback === null) {
    return false;
  }
  let parent = fiber.return;
  if (
    parent !== null &&
    parent.tag === SuspenseListComponent &&
    (parent.flags & Incomplete) !== NoFlags
  ) {
    parent = parent.return;
  }
  const primary = getSiblingPrimary(parent, true);
  const boundary = primary === null ? null : primary.return;
  const mounts = behindFallback.get(fiber);
  if (mounts === undefined) {
    // This boundary suspended before any of its children finished.
    // Its parent will retry from its own checkpoint and validate it.
    return (
      boundary !== null &&
      boundary.alternate === null &&
      isShowingFallback(boundary) &&
      behindFallback.has(boundary) &&
      paused.boundaries.get(boundary) != null &&
      !keptBehindFallback.has(fiber)
    );
  }
  const children = mounts.get(fiber);
  if (
    children == null ||
    children.length !== 1 ||
    !isRevealingShell(boundary)
  ) {
    return false;
  }
  const child = children[0];
  const queue: RetryQueue | null = getFiberUpdateQueue(child) as any;
  return (
    child.tag === SuspenseListComponent &&
    queue !== null &&
    queue.dropped !== undefined &&
    isWaiting(child)
  );
}

// Called before another render starts, if this one won't commit. `next` is the
// node that it would have worked on next, or null if it got to the end.
export function pauseRender(
  root: FiberRoot,
  paused: PausedRender,
  next: Fiber | null,
  nextLanes: Lanes,
): void {
  if (paused.mustStartOver) {
    return;
  }
  createCollections(paused);
  // Only another render can replace work, change contexts or interrupt
  // hydration. Many more boundaries show a fallback than pause here.
  if (paused.changedContexts === undefined) {
    paused.changedContexts = new Set();
    paused.replacedWork = new Set();
    paused.hydratedBoundaries = new Set();
  }
  const {deletions, boundaries, boundariesToRestart, boundariesWithoutData} =
    paused;
  if (next !== null) {
    // We may have stopped in the middle of a group. Everything from
    // the cursor onward is just as it was before this pass.
    let kept = nextKeptSibling;
    nextKeptSibling = null;
    while (kept !== null) {
      keptFibers.add(kept);
      kept = kept.sibling;
    }
    markRestNotStarted(next, null);
  }
  const visited: Set<Fiber | null> = new Set();
  // A finished retry immediately resumed on the same lanes can keep
  // the fallbacks of siblings whose promises are still pending. A store
  // change or another render could invalidate their hidden children.
  const wasRetry =
    next === null &&
    includesOnlyRetries(paused.lanes) &&
    paused.lanes === paused.entangledLanes &&
    !paused.didReadStore &&
    root.pausedRenders === null;
  const sameRetry =
    wasRetry &&
    nextLanes === paused.lanes &&
    boundaries.size > 1 &&
    !checkIfRootIsPrerendering(root, nextLanes);
  // A blocking update can interrupt a completed prerender while its
  // shell is still waiting. Only that shell may need to start over.
  const interruptedPrerender =
    wasRetry &&
    includesBlockingLane(nextLanes) &&
    boundariesToRestart.size === 1;
  const siblingParent =
    (sameRetry && boundariesToRestart.size === 0) || interruptedPrerender
      ? getSiblingParent(boundaries)
      : null;
  const group = getSiblingPrimary(siblingParent, sameRetry);
  const shell = group === null ? null : group.return;
  const primary = sameRetry && isRevealingShell(shell) ? group : null;
  const behindShell =
    interruptedPrerender &&
    shell !== null &&
    isShowingFallback(shell) &&
    shell.alternate !== null &&
    isShowingFallback(shell.alternate) &&
    boundariesToRestart.has(shell) &&
    paused.behindFallback !== null &&
    paused.behindFallback.has(shell);
  const keepPending = primary !== null;
  // If the whole group can wait, each checkpoint is checked just once.
  const checkNested = sameRetry && !keepPending;
  // Reuse the primary child list only when nothing in it has mounted
  // and revealing it needs no adjustment to deferred lanes. The only
  // scheduled deletion must be the fallback of the surrounding shell.
  const previous = primary === null ? null : primary.alternate;
  const primaryParentDeletions =
    primary !== null && primary.return !== null
      ? getFiberDeletions(primary.return)
      : null;
  paused.retryingPrimary =
    previous !== null &&
    previous.child === null &&
    previous.memoizedState !== null &&
    previous.memoizedState.deferredLanes === null &&
    primaryParentDeletions !== null &&
    primaryParentDeletions.length === 1 &&
    primaryParentDeletions[0] === previous.sibling
      ? primary
      : null;
  paused.retryingParent =
    paused.retryingPrimary === null ? null : siblingParent;
  // Go back to before the fallbacks were shown.
  boundaries.forEach((checkpoint, fiber) => {
    const permanent = fiber.alternate;
    if (keepPending) {
      const promise = getPendingPromise(fiber);
      if (
        promise !== null &&
        hasPingListener(root, promise, nextLanes) &&
        (checkpoint !== null || !hasReadyChild(fiber))
      ) {
        // Keep the completed fallback and its primary checkpoint together.
        // Once the promise settles we can resume where it suspended.
        return;
      }
      boundaries.delete(fiber);
    }
    if (checkpoint === null) {
      if (permanent === null && isWaitingForData(fiber)) {
        // If a nested fallback is still waiting, keep its primary
        // children. A pending promise will need a listener on the new
        // attempt even if this render only picks up a sibling.
        if (!isWaiting(fiber) || hasReadyChild(fiber)) {
          fiber.mode |= IncompleteMode;
        }
        markParentsIncomplete(fiber, visited);
      }
      return;
    }
    if (permanent !== null && permanent.alternate !== fiber) {
      // It began again with another fiber, for example because a SuspenseList went through
      // its rows again. So this one isn't a part of the tree anymore.
      return;
    }
    const {primaryChild} = checkpoint;
    if (
      checkNested &&
      permanent === null &&
      isShowingFallback(fiber) &&
      (fiber.flags & ScheduleRetry) === NoFlags
    ) {
      const promise = getPendingPromise(fiber);
      if (
        promise !== null &&
        hasPingListener(root, promise, nextLanes) &&
        canKeepPendingFallback(paused, fiber)
      ) {
        fiber.mode &= ~IncompleteMode;
        markParentsIncomplete(fiber, visited);
        return;
      }
    }
    if (
      behindShell &&
      getPendingPromise(fiber) !== null &&
      canKeepWaitingMount(primaryChild)
    ) {
      // The shell will validate the props and fallback when it resumes.
      return;
    }
    // From the point where something inside of them had suspended.
    const flagsOfSuspended =
      DidCapture | ShouldCapture | ScheduleRetry | Incomplete;
    fiber.child = primaryChild;
    fiber.memoizedState = null;
    fiber.flags = checkpoint.flags & ~flagsOfSuspended;
    if (
      __DEV__ &&
      fiber.alternate === null &&
      (fiber.flags & Placement) !== NoFlags
    ) {
      // It's gone since something suspended, and the parent may not render again.
      // Without it, Strict Mode doesn't run the effects in here twice.
      fiber.flags |= PlacementDEV;
    }
    fiber.subtreeFlags = NoFlags;
    fiber.childLanes = checkpoint.childLanes;
    if (enableProfilerTimer) {
      fiber.actualDuration = checkpoint.ownDuration;
      rememberOwnDuration(fiber);
    }
    // These were set so that it would begin again and show the fallback.
    fiber.lanes = NoLanes;
    setFiberUpdateQueue(fiber, null);
    setFiberDeletions(fiber, null);
    primaryChild.flags &= ~flagsOfSuspended;
    if (primaryChild.alternate !== null) {
      // It got another fiber when the fallback was rendered.
      primaryChild.alternate.alternate = primaryChild;
    }
    fiber.mode |= IncompleteMode;
    markParentsIncomplete(fiber, visited);
  });
  if (!keepPending) {
    clearIfNotEmpty(boundaries);
  }
  // If the data arrives before this could commit its fallbacks.
  keepBehindFallbacks(
    paused,
    isDeferredRender(paused.lanes, paused.entangledLanes),
  );
  boundariesToRestart.forEach(boundary => {
    const permanent = boundary.alternate;
    if (
      permanent !== null &&
      isDehydrated(permanent) &&
      !boundariesWithoutData.has(boundary)
    ) {
      const state = boundary.memoizedState;
      // Whether it hydrated its fallback, and didn't give up on the HTML.
      const didHydrateFallback =
        state !== null &&
        state.dehydrated === null &&
        getFiberDeletions(boundary) === null;
      if (didHydrateFallback) {
        // When its content suspended, it still wanted to replace the HTML.
        deletions.delete(boundary);
      }
      if (state === null || didHydrateFallback) {
        paused.hydratedBoundaries.add(permanent);
        return;
      }
    }
    const parent = boundary.return;
    if (
      sameRetry &&
      permanent === null &&
      boundary.tag === SuspenseListComponent &&
      boundary.child === null &&
      (boundary.flags & ScheduleRetry) === NoFlags &&
      parent !== null &&
      parent.tag === OffscreenComponent &&
      isRevealingShell(parent.return) &&
      isWaiting(boundary)
    ) {
      // Restoring a checkpoint inside a dropped row marked the list
      // incomplete. There are no rows left to resume, and the list
      // listens to their promises until one of them settles.
      boundary.mode &= ~IncompleteMode;
    } else {
      boundary.mode |= NotStartedMode;
    }
    markParentsIncomplete(boundary, visited);
  });
  clearIfNotEmpty(boundariesToRestart);
  clearIfNotEmpty(boundariesWithoutData);
  deletions.forEach((deletionsOfFiber, fiber) => {
    setFiberDeletions(fiber, deletionsOfFiber);
  });
  clearIfNotEmpty(deletions);
  paused.root.mode |= IncompleteMode;
  markRenderSlotDirty();

  const pausedRenders = root.pausedRenders;
  if (pausedRenders === null) {
    root.pausedRenders = [paused];
    activePausedRenderCount++;
  } else if (!pausedRenders.includes(paused)) {
    pausedRenders.push(paused);
    activePausedRenderCount++;
  }
}

// Called instead of pauseRender for a retry that shows nothing.
export function keepFinishedRetry(finished: PausedRender): void {
  if (!finished.mustStartOver) {
    keepBehindFallbacks(
      finished,
      isDeferredRender(finished.lanes, finished.entangledLanes),
    );
  }
}

export function discardPausedRenders(root: FiberRoot): void {
  markRenderSlotDirty();
  if (root.pausedRenders !== null) {
    activePausedRenderCount -= root.pausedRenders.length;
    root.pausedRenders = null;
  }
  root.changedNodes = null;
}

// Called when a paused render continues with other lanes. What it finished is the
// same with those, unless a node has an update that's only in one of them.
function markDifferentUpdates(
  root: FiberRoot,
  tree: Fiber,
  lanes: Lanes,
): void {
  const change = ++lastChange;
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (includesSomeLane(node.lanes, lanes)) {
      markChanged(root, node, change);
    }
    // A hidden tree doesn't say which lanes it has.
    if (node === tree || includesSomeLane(node.childLanes, lanes)) {
      let child = node.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

// What a render leaves out has none of its lanes, and what has one is done with it. That's only
// right if a tree has the same lanes until the end, also over a pause. The lanes of a hidden tree
// can change then, for example because an action is done. As for those of the root, what has an
// update in a lane that's different begins again.
export function markLanesOfHiddenTree(offscreen: Fiber, lanes: Lanes): void {
  const root = currentRoot;
  if (root === null) {
    return;
  }
  const {lanesOfHiddenTrees} = getAttemptToKeep();
  const permanent = getPermanentFiber(offscreen);
  const prevLanes = lanesOfHiddenTrees.get(permanent);
  lanesOfHiddenTrees.set(permanent, lanes);
  if (prevLanes !== undefined && prevLanes !== lanes) {
    markDifferentUpdates(root, permanent, prevLanes ^ lanes);
  }
}

// Clearing an empty collection creates new storage in V8 too.
function clearIfNotEmpty(collection: Map<any, any> | Set<any>): void {
  if (collection.size !== 0) {
    collection.clear();
  }
}

function forgetAttempt(): void {
  resumedRender = null;
  attempt = null;
  nextKeptSibling = null;
  clearIfNotEmpty(keptFibers);
  clearIfNotEmpty(childrenToReuse);
  clearIfNotEmpty(mountsToReuse);
  clearIfNotEmpty(mountsBehindFallback);
}

// The last time that a memo component called its own comparison. It stays on the permanent
// fiber, which has no other use for its stateNode, so that updates don't create one each.
type MemoComparison = {
  compare: (any, any) => boolean,
  // null once another render started, because these may be from one that was given up.
  nextProps: any,
  areEqual: boolean,
  next: MemoComparison | null,
};

// Those of the current render.
let lastComparison: MemoComparison | null = null;

// The children can be compared again if one of them needs something else, and when they
// begin. An app can see how often its comparison is called, so that's once per render.
export function compareMemo(
  permanent: Fiber,
  // While someone edits the app, the permanent fiber can have an older one.
  compare: (any, any) => boolean,
  nextProps: any,
): boolean {
  let last: MemoComparison | null = permanent.stateNode;
  if (
    last !== null &&
    last.nextProps === nextProps &&
    last.compare === compare
  ) {
    return last.areEqual;
  }
  // Those have default props.
  const prevProps = (permanent.child as any as Fiber).memoizedProps;
  const areEqual = !!compare(prevProps, nextProps);
  if (last === null) {
    last = {
      compare,
      nextProps: null,
      areEqual,
      next: null,
    } as MemoComparison;
    permanent.stateNode = last;
  }
  if (last.nextProps === null) {
    last.next = lastComparison;
    lastComparison = last;
  }
  last.compare = compare;
  last.nextProps = nextProps;
  last.areEqual = areEqual;
  return areEqual;
}

function forgetComparisons(): void {
  let comparison = lastComparison;
  lastComparison = null;
  while (comparison !== null) {
    const next: MemoComparison | null = comparison.next;
    comparison.nextProps = comparison.next = null;
    comparison = next;
  }
}

// Called when a render starts. If it continues a paused one, returns that.
export function startRender(
  root: FiberRoot,
  lanes: Lanes,
  entangledLanes: Lanes,
): PausedRender | null {
  forgetComparisons();
  currentRenderId = ++lastRenderId;
  currentRenderSlotBits = allocateRenderSlotBits(root);
  changeOfInstances = ++lastChange;
  currentRootRenderLanes = lanes;
  currentRoot = root;
  uncommittedRenderIdBefore = lastUncommittedRenderId;
  lastUncommittedRenderId = currentRenderId;
  // A render that was given up can have left something.
  forgetAttempt();
  isCurrentRenderDeferred = isDeferredRender(lanes, entangledLanes);

  const pausedRenders = root.pausedRenders;
  return pausedRenders === null
    ? null
    : resumePausedRender(root, pausedRenders, lanes, entangledLanes);
}

/** @noinline */
function resumePausedRender(
  root: FiberRoot,
  pausedRenders: Array<PausedRender>,
  lanes: Lanes,
  entangledLanes: Lanes,
): PausedRender | null {
  const remaining = [];
  let resumed: PausedRender | null = null;
  for (let i = 0; i < pausedRenders.length; i++) {
    const paused = pausedRenders[i];
    if (!includesSomeLane(paused.entangledLanes, entangledLanes)) {
      remaining.push(paused);
    } else if (
      isDeferredRender(paused.lanes, paused.entangledLanes) ===
        isCurrentRenderDeferred &&
      (resumed === null || resumed.entangledLanes !== entangledLanes)
    ) {
      resumed = paused;
    }
  }
  activePausedRenderCount -= pausedRenders.length - remaining.length;
  root.pausedRenders = remaining.length > 0 ? remaining : null;
  if (resumed !== null) {
    resumedRender = attempt = resumed;
    currentRenderId = resumed.id;
    currentRenderSlotBits = resumed.slotBits;
    markRenderSlotDirty();
    keptFibers.add(resumed.root);
    connectToPermanent(resumed.root);
    resumed.replacedWork.forEach(work => {
      const permanent: Fiber = work.alternate as any;
      rememberReplacedWork(permanent.alternate);
      connectToPermanent(work);
    });
    clearIfNotEmpty(resumed.replacedWork);
    markOutdatedReads(root, resumed);
    if (resumed.entangledLanes !== entangledLanes) {
      markDifferentUpdates(
        root,
        root.current,
        resumed.entangledLanes ^ entangledLanes,
      );
      resumed.skippedLanes = removeLanes(resumed.skippedLanes, entangledLanes);
    }
  } else if (root.pausedRenders === null) {
    root.changedNodes = null;
  }
  return resumed;
}

export function didResumePausedRender(root: FiberRoot): boolean {
  return resumedRender !== null && currentRoot === root;
}

// Called when a render commits, after its lanes were marked as finished.
export function releasePausedRendersOnCommit(root: FiberRoot): void {
  if (currentRoot === root) {
    if (attempt !== null && !attempt.mustStartOver) {
      keepBehindFallbacks(attempt, isCurrentRenderDeferred);
    }
    lastUncommittedRenderId = uncommittedRenderIdBefore;
    currentRoot = null;
    forgetAttempt();
  }
  if (root.pausedRenders !== null) {
    releaseFinishedRenders(root, root.pausedRenders);
  }
  if (root.pausedRenders === null) {
    root.changedNodes = null;
  }
}

/** @noinline */
function releaseFinishedRenders(
  root: FiberRoot,
  pausedRenders: Array<PausedRender>,
): void {
  const remaining = pausedRenders.filter(
    paused =>
      isSubsetOfLanes(root.pendingLanes, paused.lanes) ||
      // A newer value gets another lane. The render for that can continue it.
      (includesSomeLane(paused.entangledLanes, DeferredLane) &&
        includesDeferredWork(root.pendingLanes)),
  );
  activePausedRenderCount -= pausedRenders.length - remaining.length;
  root.pausedRenders = remaining.length > 0 ? remaining : null;
}

// Called when a boundary that isn't hydrated yet begins.
export function markDehydratedBoundary(
  current: Fiber,
  workInProgress: Fiber,
): void {
  const {boundariesToRestart, hydratedBoundaries} = getAttempt();
  boundariesToRestart.add(workInProgress);
  if (hydratedBoundaries !== undefined) {
    hydratedBoundaries.delete(current);
  }
  // It may not go wrong again.
  const {hydrationErrors} = current.memoizedState;
  if (hydrationErrors) {
    forgetRecoverableErrors(hydrationErrors);
    current.memoizedState.hydrationErrors = null;
  }
}

export function markWithoutData(boundary: Fiber): void {
  getAttempt().boundariesWithoutData.add(boundary);
}

function didHydrateBefore(resumed: PausedRender, boundary: Fiber): boolean {
  return (
    resumed.hydratedBoundaries !== undefined &&
    boundary.alternate !== null &&
    resumed.hydratedBoundaries.has(boundary.alternate)
  );
}

export function getBoundariesHydratedBeforePause(): Set<Fiber> | null {
  // Without a pause, there may be no collections, see getAttemptToKeep.
  return attempt !== null && attempt.hydratedBoundaries !== undefined
    ? attempt.hydratedBoundaries
    : null;
}

// Called when a component reads from an external store.
export function markDidReadStore(): void {
  getAttemptToKeep().didReadStore = true;
}

// Marks the components that read something that has a different value now.
function markOutdatedReads(root: FiberRoot, paused: PausedRender): void {
  const {changedContexts, didReadStore} = paused;
  if (changedContexts.size > 0 || didReadStore) {
    markOutdatedReadsInTree(root, paused.root, changedContexts, false);
    clearIfNotEmpty(changedContexts);
  }
}

// If the contexts changed in the tree itself, what it shares with the current
// tree is outdated too.
function markOutdatedReadsInTree(
  root: FiberRoot,
  tree: Fiber,
  changedContexts: Set<ReactContext<any>>,
  includeShared: boolean,
): void {
  const change = ++lastChange;
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (hasOutdatedReads(node, changedContexts)) {
      markChanged(root, node, change);
    }
    if (includeShared) {
      let child = getFirstChildInFinishedTree(node);
      while (child !== null) {
        nodes.push(child);
        child = getSiblingInFinishedTree(child, node);
      }
    } else if (
      node.child !== null &&
      getFiberRenderId(node.child) === getFiberRenderId(node)
    ) {
      let child: Fiber | null = node.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function hasOutdatedReads(
  fiber: Fiber,
  changedContexts: Set<ReactContext<any>>,
): boolean {
  return (
    readsChangedContext(fiber, changedContexts) || readsChangedStore(fiber)
  );
}

function readsChangedContext(
  fiber: Fiber,
  changedContexts: Set<ReactContext<any>>,
): boolean {
  const deps = getFiberDependencies(fiber);
  let dependency = deps !== null ? deps.firstContext : null;
  while (dependency !== null) {
    if (changedContexts.has(dependency.context as any)) {
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

function getKeyOrIndex(child: Fiber): string | number {
  return typeof child.key === 'string' ? child.key : child.index;
}

function wasHiddenSince(root: FiberRoot, fiber: Fiber, since: number): boolean {
  const current = fiber.alternate;
  return (
    current !== null &&
    current.memoizedState !== null &&
    readNodeChanges(root, getPermanentFiber(fiber)).self > since
  );
}

// Called before a kept node begins again. If it's going to be another fiber,
// that's the parent.
function collectChildrenToReuse(
  workInProgress: Fiber,
  parent: Fiber = workInProgress.alternate || workInProgress,
): void {
  const root = currentRoot;
  const resumed = resumedRender;
  if (resumed === null || root === null) {
    return;
  }
  let child = workInProgress.child;
  if (
    child === null ||
    getFiberRenderId(child) !== getFiberRenderId(workInProgress) ||
    didHydrateBefore(resumed, workInProgress) ||
    // They're already in an instance that is going to be replaced.
    (hasUnmountedInstance(workInProgress) &&
      !canMoveInitialChildren(workInProgress.elementType))
  ) {
    return;
  }
  if (isTransitionAwareForm(workInProgress)) {
    // The transition may have a different state now.
    markOutdatedReadsInTree(
      root,
      workInProgress,
      new Set([HostTransitionContext]),
      true,
    );
  }
  const {renderedAt, startedAt} = resumed;
  const lastRendered = renderedAt.get(workInProgress) || startedAt;
  const didForceFallbacks =
    workInProgress.tag === SuspenseListComponent &&
    (workInProgress.flags & DidCapture) !== NoFlags;
  while (child !== null) {
    if (
      // A new host parent must be recreated. The fallback is restarting,
      // but its suspended primary children are still saved by this fiber.
      ((child.mode & NotStartedMode) === NoMode ||
        (workInProgress.tag === HostComponent &&
          child.alternate === null &&
          isShowingFallback(child) &&
          keptBehindFallback.has(child))) &&
      // The list may have made this row show its fallback, and may not do that
      // now. Rows that show their content don't depend on what it decided.
      (!didForceFallbacks || findFirstSuspended(child) === null)
    ) {
      // The node is about to get a newer number, which isn't true for these.
      if (!renderedAt.has(child)) {
        renderedAt.set(child, lastRendered);
      }
      if (child.alternate !== null) {
        childrenToReuse.set(child.alternate as any, child);
      }
      if (child.tag === OffscreenComponent) {
        // It belongs to a boundary, which always creates it again. If that was
        // about to replace its fallback, what's in it is kept too. But if it was
        // hidden since, there's more to do to show it again.
        if (
          child.memoizedState === null &&
          !wasHiddenSince(root, child, lastRendered)
        ) {
          collectChildrenToReuse(child, child.alternate || parent);
        }
      } else if (child.alternate === null) {
        let mounts = mountsToReuse.get(parent);
        if (mounts === undefined) {
          mounts = new Map();
          mountsToReuse.set(parent, mounts);
        }
        mounts.set(getKeyOrIndex(child), child);
      }
    }
    child = child.sibling;
  }
}

// One that updates has the same instance as what's on the page. If it's rendered in between,
// that gets the props and the state from there, so it has to render again.
function isNewPureComponent(child: Fiber): boolean {
  return (
    child.tag === ClassComponent &&
    child.alternate === null &&
    getFiberType(child).prototype.isPureReactComponent === true
  );
}

function rendersTheSame(child: Fiber, nextProps: any, nextRef: any): boolean {
  if (!hasSameFiberRef(child, nextRef)) {
    return false;
  }
  const finishedProps: any = child.memoizedProps;
  return (
    finishedProps === nextProps ||
    // A memo component's own comparison may ignore a prop that has changed since, and it
    // only knows about props that are on the page.
    ((child.tag === SimpleMemoComponent ||
      child.tag === MemoComponent ||
      isNewPureComponent(child)) &&
      shallowEqual(finishedProps, nextProps))
  );
}

function getPausedRender(slotBits: number): PausedRender | null {
  const pausedRenders = currentRoot !== null ? currentRoot.pausedRenders : null;
  if (pausedRenders !== null) {
    for (let i = 0; i < pausedRenders.length; i++) {
      if (pausedRenders[i].slotBits === slotBits) {
        return pausedRenders[i];
      }
    }
  }
  return null;
}

export function isPausedRenderId(slotBits: number): boolean {
  return getPausedRender(slotBits) !== null;
}

// Called when a component gets other work, but its parent may not get any.
function rememberReplacedWork(work: Fiber | null): void {
  const paused = work !== null ? getPausedRender(getFiberRenderId(work)) : null;
  if (work !== null && paused !== null) {
    paused.replacedWork.add(work);
  }
}

// The same for a component that mounts. If it got an update, that has nowhere to go, because
// what queued it never mounted. So the component starts again without it.
//
// Everything that uses finished work again has to ask one of these two, and content that
// was kept behind a fallback asks hasDifferentContextInTree. The contexts are always
// compared, because it can be in another place now, or what marked it as changed was a
// render that didn't get to it and was thrown away.
function isMountOutdated(work: Fiber, since: number): boolean {
  return (
    gotUpdateBeforeMount(work) ||
    hasDifferentContext(work) ||
    (since !== lastChange && readsChangedStore(work))
  );
}

function gotUpdateBeforeMount(work: Fiber): boolean {
  return work.alternate === null && includesUpdate(work.lanes);
}

// Whether something that was kept behind a fallback still had to do something. It never got on
// the page, so nothing else knows about its lanes, and their render may be over: a component
// would show the initial value of useDeferredValue forever. So it's always called again, and
// then it asks for what it needs.
//
// A paused render knows its own lanes when it continues, so this isn't for that.
function hasWorkBehindFallback(work: Fiber): boolean {
  return (
    work.alternate === null &&
    (includesUpdate(work.lanes) ||
      (work.lanes !== NoLanes && isComponentFiber(work)))
  );
}

// Returns the fiber of a child that was kept, if it would render the same with
// these props.
/** @noinline */
export function reuseChild(current: Fiber, nextProps: any): Fiber | null {
  const root = currentRoot;
  if (root === null || childrenToReuse.size === 0) {
    return null;
  }
  const child = childrenToReuse.get(current);
  if (child === undefined) {
    return null;
  }
  // The ref of an element is one of its props. Only fragments get their children
  // instead.
  const nextRef =
    child.tag === Fragment
      ? getFiberRef(current)
      : (nextProps && nextProps.ref) || null;
  if (!rendersTheSame(child, nextProps, nextRef)) {
    childrenToReuse.delete(current);
    reuseOnlyChildren(root, child, nextProps, current);
    return null;
  }
  // It may have moved since. And if its parent doesn't render now, it doesn't get the
  // key that it had before the pause.
  child.index = current.index;
  if (enableOptimisticKey) {
    child.key = current.key;
  }
  child.flags &= ~(Placement | PlacementDEV);
  // Another render may have worked on it since, or left it out.
  current.alternate = child;
  keptFibers.add(child);
  return child;
}

// It doesn't render the same, but what's below it still may.
function reuseOnlyChildren(
  root: FiberRoot,
  child: Fiber,
  nextProps: any,
  parent: Fiber,
): void {
  if (
    child.tag === ContextProvider &&
    !hasSameValue(child.memoizedProps, nextProps)
  ) {
    // What's below it read the value from before.
    markOutdatedReadsInTree(root, child, new Set([getFiberType(child)]), true);
  }
  collectChildrenToReuse(child, parent);
}

// If something suspends while it mounts, a boundary shows its fallback. When the
// data is there, what's next to it doesn't have to mount again.
//
// It's dropped if the boundary commits something else, if there was an error, and by
// Fast Refresh. It's never used to hydrate, or kept from a boundary that isn't hydrated
// yet, because it has its own nodes. If something in it changed since, only that
// renders again, see continueWithMounts.
type KeptBehindFallback = {
  isDeferred: boolean,
  readyAt?: number,
  waitingAt?: number,
  pendingChildren?: Array<Wakeable>,
  mounts: MountsByParent,
};

// By the permanent fiber of the parent. Null if there are only some further down.
type MountsByParent = Map<Fiber, null | Array<Fiber>>;

// By the permanent fiber of the boundary.
let keptBehindFallback: WeakMap<Fiber, KeptBehindFallback> = new WeakMap();

export function discardAllBehindFallbacks(): void {
  keptBehindFallback = new WeakMap();
}

// Called when a boundary commits without its fallback.
export function discardBehindFallback(boundary: Fiber): void {
  keptBehindFallback.delete(getPermanentFiber(boundary));
}

function keepBehindFallbacks(render: PausedRender, isDeferred: boolean): void {
  const {behindFallback} = render;
  if (behindFallback === null) {
    // Nothing suspended.
    return;
  }
  markRenderSlotDirty();
  behindFallback.forEach((mounts, boundary) => {
    if (boundary.memoizedState !== null) {
      keptBehindFallback.set(getPermanentFiber(boundary), {
        isDeferred,
        mounts,
      });
    }
  });
  render.behindFallback = null;
}

function hasDifferentContext(fiber: Fiber): boolean {
  const deps = getFiberDependencies(fiber);
  return deps !== null && checkIfContextChanged(deps);
}

// The providers inside a kept tree haven't begun yet. Keep the nearest
// one for each context so readers don't each search all the way up.
type KeptProviders = Map<ReactContext<any>, Fiber | void>;
type ProviderScope = {
  end: number,
  context: ReactContext<any>,
  previous: Fiber | void,
  outer: ProviderScope | null,
};

function hasDifferentContextInTree(
  fiber: Fiber,
  providers: KeptProviders | null,
): boolean {
  const deps = getFiberDependencies(fiber);
  let dependency = deps !== null ? deps.firstContext : null;
  while (dependency !== null) {
    const context: any = dependency.context;
    const parent = providers === null ? undefined : providers.get(context);
    if (parent !== undefined && parent.tag !== ContextProvider) {
      // The form only knows its state once it renders.
      return true;
    }
    const value =
      parent === undefined
        ? readCurrentValue(context)
        : parent.memoizedProps.value;
    if (!is(value, dependency.memoizedValue)) {
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

function isWaitingForData(fiber: Fiber): boolean {
  return (
    isShowingFallback(fiber) ||
    (fiber.tag === SuspenseListComponent && getFiberUpdateQueue(fiber) !== null)
  );
}

function isShowingFallback(fiber: Fiber): boolean {
  return fiber.tag === SuspenseComponent && fiber.memoizedState !== null;
}

// A checkpoint can ask just about the promises, without rechecking
// the suspended component or looking for skipped siblings.
function isWaiting(boundary: Fiber): boolean {
  const retryQueue: RetryQueue | null = getFiberUpdateQueue(boundary) as any;
  if (retryQueue === null) {
    return false;
  }
  let result = true;
  retryQueue.forEachDuringRender(wakeable => {
    if ((wakeable as any as Thenable<mixed>).status !== 'pending') {
      result = false;
    }
  });
  return result;
}

// Outside a prerender we stop at the first suspension. Later promises
// can still be pending when the first reader is ready to ask for more.
function isFirstPromiseSettled(queue: RetryQueue): boolean {
  const first = queue.first;
  if (first === null) {
    return false;
  }
  const status = (first as any as Thenable<mixed>).status;
  return status === 'fulfilled' || status === 'rejected';
}

// A retry for unrelated data need not walk the same pending subtree.
// Keep only weak references to the promises, never to their fibers.
let waitingFor: WeakSet<Wakeable> | null = null;
let lastChildPing = 0;

export function pingKeptChild(wakeable: Wakeable): void {
  if (waitingFor !== null && waitingFor.delete(wakeable)) {
    lastChildPing++;
  }
}

type KeptLevel = {
  kept: KeptBehindFallback,
  mounts: Array<Fiber>,
  index: number,
  sibling: Fiber | null,
  parent: KeptLevel | null,
};

// Keep the callback out of the traversal loop. Only a dropped list
// has extra promises from rows that never attached their own listeners.
function checkDroppedRows(
  dropped: Set<Wakeable>,
  waiting: WeakSet<Wakeable>,
  pending: Array<Wakeable>,
): boolean {
  let ready = false;
  dropped.forEach(wakeable => {
    const status = (wakeable as any as Thenable<mixed>).status;
    if (status === 'fulfilled' || status === 'rejected') {
      ready = true;
    } else {
      waiting.add(wakeable);
      pending.push(wakeable);
    }
  });
  return ready;
}

// A child can finish waiting while a sibling still blocks its parent.
// Only follow the new boundaries whose mounts we kept for this retry.
function hasReadyChild(boundary: Fiber): boolean {
  const root = keptBehindFallback.get(boundary);
  if (
    root === undefined ||
    root.isDeferred ||
    root.waitingAt === lastChildPing
  ) {
    return false;
  }
  if (root.readyAt === currentRenderId) {
    return true;
  }
  const firstMounts = root.mounts.get(boundary);
  if (firstMounts == null) {
    return false;
  }
  let kept: KeptBehindFallback = root;
  let mounts: Array<Fiber> = firstMounts;
  let pending: Array<Wakeable> | null = null;
  let index = 0;
  let parent: KeptLevel | null = null;
  let sibling: Fiber | null = null;
  while (sibling !== null || index < mounts.length || parent !== null) {
    if (sibling === null && index === mounts.length && parent !== null) {
      kept = parent.kept;
      mounts = parent.mounts;
      index = parent.index;
      sibling = parent.sibling;
      parent = parent.parent;
      continue;
    }
    const child: Fiber = sibling === null ? mounts[index++] : sibling;
    if (sibling !== null) {
      sibling = child.sibling;
      if (
        child.alternate !== null ||
        (child.mode & NotStartedMode) !== NoMode
      ) {
        continue;
      }
    }
    if (isWaitingForData(child)) {
      const queue: RetryQueue | null = getFiberUpdateQueue(child) as any;
      if (queue === null) {
        continue;
      }
      let ready = isFirstPromiseSettled(queue);
      const dropped = queue.dropped;
      if (
        !ready &&
        child.tag === SuspenseListComponent &&
        dropped !== undefined
      ) {
        if (waitingFor === null) {
          waitingFor = new WeakSet();
        }
        if (pending === null) {
          pending = [];
        }
        ready = checkDroppedRows(dropped, waitingFor, pending);
      }
      if (ready) {
        // As we resume each level, don't search the same path again.
        while (parent !== null) {
          kept.readyAt = currentRenderId;
          kept = parent.kept;
          parent = parent.parent;
        }
        return true;
      }
      const first = queue.first;
      if (first !== null) {
        if (waitingFor === null) {
          waitingFor = new WeakSet();
        }
        waitingFor.add(first);
        if (pending === null) {
          pending = [];
        }
        pending.push(first);
      }
      if (
        child.tag === SuspenseComponent &&
        child.alternate === null &&
        (child.flags & ScheduleRetry) === NoFlags
      ) {
        const next = keptBehindFallback.get(child);
        if (next !== undefined && !next.isDeferred) {
          const children = next.mounts.get(child);
          if (children != null) {
            parent = {kept, mounts, index, sibling, parent};
            sibling = null;
            kept = next;
            mounts = children;
            index = 0;
          }
        }
      }
    } else if (
      child.child !== null &&
      ((child.flags & Incomplete) !== NoFlags ||
        (child.subtreeFlags & Update) !== NoFlags) &&
      (child.tag !== OffscreenComponent || child.memoizedState === null)
    ) {
      // A kept wrapper can contain another boundary. Its retry listeners
      // set Update, unless the wrapper itself suspended before bubbling.
      if (sibling !== null) {
        parent = {kept, mounts, index, sibling, parent};
        index = mounts.length;
      }
      sibling = child.child;
    }
  }
  // Completed siblings with no nested promises cannot make progress
  // either. Avoid walking them again when another boundary retries.
  root.waitingAt = lastChildPing;
  if (pending !== null) {
    root.pendingChildren = pending;
  }
  return false;
}

// Called when a boundary renders its children again after it showed its fallback.
/** @noinline */
function continueBehindFallback(boundary: Fiber): void {
  const kept = keptBehindFallback.get(boundary);
  if (kept === undefined) {
    return;
  }
  keptBehindFallback.delete(boundary);
  if (kept.isDeferred !== isCurrentRenderDeferred || getIsHydrating()) {
    return;
  }
  kept.mounts.forEach((mounted, parent) => {
    mountsBehindFallback.set(parent, mounted);
  });
}

// Called when a parent renders that something new was kept in. From here on, this render
// continues with that.
/** @noinline */
function continueWithMounts(
  root: FiberRoot,
  parent: Fiber,
  mounted: Array<Fiber>,
  isBehindFallback: boolean,
): void {
  const current = getAttempt();
  const mounts: Map<string | number, Fiber> =
    mountsToReuse.get(parent) || new Map();
  const nodes: Array<Fiber> = [];
  // Up to the parent. What's around it has already begun.
  const top = mounted[0].return;
  let visited: Set<Fiber | null> | null = null;
  for (let i = 0; i < mounted.length; i++) {
    const child = mounted[i];
    // It could be the other fiber of the parent.
    child.return = top;
    if ((child.mode & NotStartedMode) === NoMode) {
      mounts.set(getKeyOrIndex(child), child);
      nodes.push(child);
    }
  }
  if (nodes.length === 0) {
    return;
  }
  let providers: KeptProviders | null = null;
  let scope: ProviderScope | null = null;
  const retryRoot =
    !isCurrentRenderDeferred && includesOnlyRetries(currentRootRenderLanes)
      ? currentRoot
      : null;
  const prerender =
    retryRoot !== null &&
    checkIfRootIsPrerendering(retryRoot, currentRootRenderLanes);
  while (nodes.length > 0) {
    // Once all the descendants of a provider have been visited, its
    // siblings see the value that was in scope outside it.
    while (scope !== null && scope.end === nodes.length && providers !== null) {
      providers.set(scope.context, scope.previous);
      scope = scope.outer;
    }
    const node: Fiber = nodes.pop() as any;
    setFiberRenderId(node, currentRenderSlotBits);
    if (isBehindFallback) {
      // Its time was reported when the fallback committed.
      resetDuration(node);
    }
    // Suspense reuses StoreConsistency for ScheduleRetry.
    const readsStore =
      (node.flags & StoreConsistency) !== NoFlags &&
      (node.tag === FunctionComponent ||
        node.tag === ForwardRef ||
        node.tag === SimpleMemoComponent);
    if (readsStore) {
      // The store can still change before this commits.
      current.didReadStore = true;
    }
    // A nested boundary can get further even while its first promise is
    // pending. A list revealing the same shell can keep waiting for its
    // first row, including any promises of rows that were dropped.
    const nodeQueue = getFiberUpdateQueue(node);
    const waitingList =
      node.tag === SuspenseListComponent && nodeQueue !== null;
    const revealingList =
      waitingList &&
      retryRoot !== null &&
      !prerender &&
      isRevealingShell(getShellBoundary());
    const retryList =
      waitingList &&
      (prerender || (revealingList && isFirstPromiseSettled(nodeQueue as any)));
    const restartBoundary =
      isShowingFallback(node) || (waitingList && !prerender && !revealingList);
    if (restartBoundary || retryList) {
      setFiberUpdateQueue(node, null);
    }
    const mustRestart =
      restartBoundary ||
      (node.mode & NotStartedMode) !== NoMode ||
      (getFiberDependencies(node) !== null &&
        hasDifferentContextInTree(node, providers)) ||
      (readsStore && readsChangedStore(node)) ||
      gotUpdateBeforeMount(node) ||
      // It handled an error, which may be gone now.
      (node.tag === ClassComponent && (node.flags & DidCapture) !== NoFlags) ||
      (isBehindFallback && hasWorkBehindFallback(node));
    // Revisit wrappers so a suspended list can keep its checkpoint.
    const revisitWrapper =
      revealingList &&
      node.return !== top &&
      !mustRestart &&
      !retryList &&
      node.alternate === null &&
      (node.flags & ScheduleRetry) === NoFlags &&
      (getPendingPromise(node) !== null ||
        hasDroppedRows(node, getFiberUpdateQueue(node) as any));
    if (mustRestart || retryList || revisitWrapper) {
      if (mustRestart || retryList) {
        node.mode |= mustRestart ? NotStartedMode : IncompleteMode;
      }
      if (visited === null) {
        visited = new Set([top]);
      }
      markParentsIncomplete(node, visited);
    }
    let next = node.child;
    if (
      next !== null &&
      (node.tag === ContextProvider || isTransitionAwareForm(node))
    ) {
      const context =
        node.tag === ContextProvider
          ? getFiberType(node)
          : HostTransitionContext;
      if (providers === null) {
        providers = new Map();
      }
      scope = {
        end: nodes.length,
        context,
        previous: providers.get(context),
        outer: scope,
      };
      providers.set(context, node);
    }
    while (next !== null) {
      nodes.push(next);
      next = next.sibling;
    }
  }
  mountsToReuse.set(parent, mounts);
  resumedRender = current;
}

// Called when a node has new children. Replaces the ones that were just created
// with those that had already been mounting. Returns the first one.
export function mayReuseMountedChildren(returnFiber: Fiber): boolean {
  return (
    mountsToReuse.size !== 0 ||
    mountsBehindFallback.size !== 0 ||
    // The content of a boundary can come from behind its last fallback.
    returnFiber.tag === OffscreenComponent
  );
}

export function reuseMountedChildren(
  returnFiber: Fiber,
  firstChild: Fiber | null,
): Fiber | null {
  const root = currentRoot;
  const resumed = resumedRender;
  if (root === null) {
    return firstChild;
  }
  const isOffscreen = returnFiber.tag === OffscreenComponent;
  const boundary = isOffscreen ? returnFiber.return : null;
  // An Offscreen that's new is recreated each time, so it goes by its parent.
  const workParent =
    boundary !== null && returnFiber.alternate === null
      ? boundary
      : returnFiber;
  const parent = workParent.alternate || workParent;
  const isContent = boundary !== null && boundary.tag === SuspenseComponent;
  if (isContent) {
    continueBehindFallback(getPermanentFiber(boundary as any));
  }
  if (mountsBehindFallback.size !== 0) {
    const permanentParent = getPermanentFiber(
      isContent ? (boundary as any) : returnFiber,
    );
    const mounted = mountsBehindFallback.get(permanentParent);
    if (mounted !== undefined) {
      mountsBehindFallback.delete(permanentParent);
      if (mounted !== null) {
        continueWithMounts(root, parent, mounted, true);
      }
    }
  }
  if (mountsToReuse.size === 0) {
    return firstChild;
  }
  const mounts = mountsToReuse.get(parent);
  return mounts === undefined
    ? firstChild
    : replaceCreatedChildren(root, resumed, mounts, firstChild, isContent);
}

/** @noinline */
function replaceCreatedChildren(
  root: FiberRoot,
  resumed: PausedRender | null,
  mounts: Map<string | number, Fiber>,
  firstChild: Fiber | null,
  isContent: boolean,
): Fiber | null {
  let first = firstChild;
  let previous: Fiber | null = null;
  let created = firstChild;
  while (created !== null) {
    let child: Fiber = created;
    const keyOrIndex = getKeyOrIndex(created);
    const mounted = mounts.get(keyOrIndex);
    if (
      created.alternate === null &&
      mounted !== undefined &&
      isSameKindOfMount(created, mounted)
    ) {
      mounts.delete(keyOrIndex);
      const createdRef = getFiberRef(created);
      if (
        rendersTheSame(mounted, created.memoizedProps, createdRef) ||
        (isContent &&
          (mounted.mode & IncompleteMode) === NoMode &&
          createdRef === null &&
          tryReuseHostParents(mounted, created.memoizedProps))
      ) {
        child = mounted;
        replaceCreatedChild(created, child);
        if (previous === null) {
          first = child;
        } else {
          previous.sibling = child;
        }
        keptFibers.add(child);
      } else if (
        resumed !== null &&
        canKeepHooks(mounted, created.memoizedProps)
      ) {
        child = mounted;
        const pendingProps = created.memoizedProps;
        replaceCreatedChild(created, child);
        child.memoizedProps = pendingProps;
        setFiberRef(child, createdRef);
        if (previous === null) {
          first = child;
        } else {
          previous.sibling = child;
        }
        keptFibers.add(child);
        resumed.mountsWithHooks.add(child);
      } else {
        created.mode |= mounted.mode & HasViewTransitionMode;
        reuseOnlyChildren(root, mounted, created.memoizedProps, created);
      }
    }
    previous = child;
    created = created.sibling;
  }
  return first;
}

// Its parent rendered again, so it has to be called again too. But if its props are the
// same, what it had made of them for its state, refs and memos still is as well.
function canKeepHooks(mounted: Fiber, nextProps: any): boolean {
  return (
    (mounted.tag === FunctionComponent || mounted.tag === ForwardRef) &&
    mounted.memoizedState !== null &&
    shallowEqual(mounted.memoizedProps, nextProps) &&
    !gotUpdateBeforeMount(mounted) &&
    !hasPendingUpdate(mounted.memoizedState)
  );
}

function hasPendingUpdate(firstHook: Hook | null): boolean {
  let hook = firstHook;
  while (hook !== null) {
    if (hook.queue != null && hook.queue.pending != null) {
      return true;
    }
    hook = hook.next;
  }
  return false;
}

export function rendersWithKeptHooks(mount: Fiber): boolean {
  return resumedRender !== null && resumedRender.mountsWithHooks.has(mount);
}

// It's only for the next time that it renders.
export function takeKeptHooks(mount: Fiber): boolean {
  return resumedRender !== null && resumedRender.mountsWithHooks.delete(mount);
}

/** @noinline */
function isSameKindOfMount(created: Fiber, mounted: Fiber): boolean {
  return (
    created.elementType === mounted.elementType &&
    // A type can have another tag once it has rendered. Without one, that's
    // what it is.
    (created.elementType !== null || created.tag === mounted.tag) &&
    (created.tag !== HostPortal ||
      created.stateNode.containerInfo === mounted.stateNode.containerInfo)
  );
}

/** @noinline */
function replaceCreatedChild(created: Fiber, mounted: Fiber): void {
  const flagsFromParent = Placement | PlacementDEV | Forked;
  mounted.return = created.return;
  mounted.sibling = created.sibling;
  mounted.index = created.index;
  if (enableOptimisticKey) {
    // An optimistic key goes by its index, and so does an element without one.
    mounted.key = created.key;
  }
  mounted.flags =
    (mounted.flags & ~flagsFromParent) | (created.flags & flagsFromParent);
  if (__DEV__) {
    mounted._debugOwner = created._debugOwner;
    mounted._debugStack = created._debugStack;
    mounted._debugTask = created._debugTask;
    mounted._debugInfo = created._debugInfo;
  }
}

// Other renders may have worked on some of these nodes since. Updates have to
// reach the fibers in this tree again. Renders start at the root, so if they
// didn't get to a node, they didn't get to anything in it either. Components that
// render without a fiber for their parent are an exception, see replacedWork.
function connectToPermanent(tree: Fiber): void {
  const nodes = [tree];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    const permanent = node.alternate;
    if (permanent !== null && permanent.alternate !== node) {
      permanent.alternate = node;
      let child = node.child;
      // The others are permanent fibers.
      while (
        child !== null &&
        getFiberRenderId(child) === getFiberRenderId(node)
      ) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

// Whether a new host node was created already, with everything that's in it. If
// something below changed, that has to be created again.
function hasUnmountedInstance(fiber: Fiber): boolean {
  return (
    (fiber.tag === HostComponent || fiber.tag === HostSingleton) &&
    fiber.alternate === null &&
    fiber.stateNode !== null
  );
}

// Whether addChildrenWithWork can find the children that the tree doesn't have
// yet, because they had no work when it was paused.
function canAddChildrenWithWork(
  workInProgress: Fiber,
  renderLanes: Lanes,
): boolean {
  const current = workInProgress.alternate;
  return current !== null && canRenderPartialChildren(current, renderLanes);
}

// The children of a node that need a fiber after all, with what they render next.
export type OutdatedChildren = Map<Fiber, {props: any, ref: any}>;

// Those of the node that continues, because something in them changed or has an update.
export let outdatedChildren: OutdatedChildren | null = null;

function findOutdatedChildren(
  root: FiberRoot,
  workInProgress: Fiber,
  since: number,
  renderLanes: Lanes,
): OutdatedChildren | null {
  // If something was mounted since, it may read a context, and only know its old value.
  // What read it before has a fiber.
  const mayHaveNewReader =
    readNodeChanges(root, getPermanentFiber(workInProgress)).below > since &&
    (hasChangedProvider() || providesChangedContext(workInProgress));
  let outdated: OutdatedChildren | null = null;
  const current = workInProgress.alternate;
  if (mayHaveNewReader && current !== null) {
    // The ones that the tree left out. It keeps those that it has.
    let child = current.child;
    while (child !== null) {
      const changes = readNodeChanges(root, child);
      if (changes.self > since || changes.below > since) {
        outdated = outdated || new Map();
        if (!outdated.has(child)) {
          outdated.set(child, {
            props: child.memoizedProps,
            ref: getFiberRef(child),
          });
        }
      }
      child = child.sibling;
    }
  }
  return outdated;
}

export const RenderNormally = 0;
export const AlreadyComplete = 1;
export const ContinueWithChildren = 2;
export const RenderFromCurrent = 3;

// If a node changed since the render was first paused, remembers that this work
// includes that. New nodes can't have changed.
function markRenderedNow(
  root: FiberRoot,
  resumed: PausedRender,
  workInProgress: Fiber,
): void {
  const permanent = workInProgress.alternate;
  if (permanent !== null) {
    const {renderedAt, startedAt} = resumed;
    const changes = readNodeChanges(root, permanent);
    if (changes.self > startedAt || changes.below > startedAt) {
      const lastRendered = renderedAt.get(workInProgress) || startedAt;
      // It may begin again because something in it suspended. The number isn't true for
      // the children that it didn't get to.
      let child = workInProgress.child;
      while (
        child !== null &&
        getFiberRenderId(child) === getFiberRenderId(workInProgress)
      ) {
        if (!renderedAt.has(child)) {
          renderedAt.set(child, lastRendered);
        }
        child = child.sibling;
      }
      renderedAt.set(workInProgress, lastChange);
    }
  }
}

// Called before a component begins again. What it memoized is still right for the
// same inputs, and it checks those.
export function keepMemoCache(workInProgress: Fiber): void {
  const resumed = resumedRender;
  if (
    resumed === null ||
    (workInProgress.tag !== FunctionComponent &&
      workInProgress.tag !== ForwardRef &&
      workInProgress.tag !== SimpleMemoComponent)
  ) {
    return;
  }
  const updateQueue: FunctionComponentUpdateQueue | null = getFiberUpdateQueue(
    workInProgress,
  ) as any;
  const memoCache = updateQueue !== null ? updateQueue.memoCache : null;
  const current = workInProgress.alternate;
  if (
    memoCache != null &&
    // If it was mounting, it gets new state and refs. What's memoized can still
    // use the old ones, because the compiler doesn't compare those.
    current !== null &&
    // Otherwise it's from the current fiber, because it hasn't rendered yet.
    getFiberUpdateQueue(current) !== updateQueue
  ) {
    const data = memoCache.data;
    if (resumed.memoCaches === undefined) {
      resumed.memoCaches = new WeakMap();
    }
    resumed.memoCaches.set(workInProgress, data);
  }
}

export function getKeptMemoCache(
  workInProgress: Fiber,
): Array<Array<any>> | void {
  return resumedRender !== null && resumedRender.memoCaches !== undefined
    ? resumedRender.memoCaches.get(workInProgress)
    : undefined;
}

// A hidden row can be dropped after it completes or while unwinding
// from a later suspension in the row. Neither its completed fallbacks
// nor the mounts behind them will get their own retry listeners.
export function keepDroppedRowPromises(
  list: Fiber,
  row: Fiber,
  queue: RetryQueue,
): void {
  if (row.alternate !== null) {
    return;
  }
  let pending: Array<Fiber> | null = null;
  let mounted = row;
  let child: Fiber | null = row;
  while (child !== null) {
    if (isWaitingForData(child)) {
      // The list already has the dropped row's own queue.
      const childQueue = getFiberUpdateQueue(child);
      if (child !== row && childQueue !== null) {
        queue.addDroppedRow(childQueue as any);
      }
      if (
        child.tag === SuspenseComponent &&
        child.alternate === null &&
        attempt !== null &&
        attempt.behindFallback !== null
      ) {
        const mounts = attempt.behindFallback.get(child);
        const children = mounts === undefined ? null : mounts.get(child);
        if (children != null) {
          if (pending === null) {
            pending = [];
          }
          for (let i = 0; i < children.length; i++) {
            pending.push(children[i]);
          }
        }
      }
    } else if (
      child.child !== null &&
      ((child.flags & Incomplete) !== NoFlags ||
        (child.subtreeFlags & Update) !== NoFlags) &&
      (child.tag !== OffscreenComponent || child.memoizedState === null)
    ) {
      child = child.child;
      continue;
    }
    let branch: Fiber = child;
    while (
      branch !== mounted &&
      branch.sibling === null &&
      branch.return !== null
    ) {
      branch = branch.return;
    }
    if (branch !== mounted) {
      child = branch.sibling;
    } else if (pending !== null && pending.length > 0) {
      mounted = pending.pop() as any;
      child = mounted;
    } else {
      break;
    }
  }
  // Restoring a checkpoint in the dropped row can mark the list
  // incomplete. Check its promises before replaying the whole row.
  if (
    queue.dropped !== undefined &&
    list.child === null &&
    list.alternate === null &&
    includesOnlyRetries(currentRootRenderLanes) &&
    isRevealingShell(getShellBoundary())
  ) {
    getAttempt().boundariesToRestart.add(list);
  }
}

// If a row suspends, a SuspenseList goes through its rows again, so that they don't
// show any new content. Everything else in them stays the same.
/** @noinline */
export function continueWithRows(suspenseList: Fiber): void {
  resumedRender = getAttempt();
  const handler = getSuspenseHandler();
  const queue: RetryQueue | null = getFiberUpdateQueue(suspenseList) as any;
  const nested =
    suspenseList.alternate === null &&
    suspenseList.memoizedProps.revealOrder === 'together' &&
    handler !== null &&
    (handler.tag === SuspenseComponent ||
      handler.tag === SuspenseListComponent) &&
    handler.alternate === null &&
    handler !== getShellBoundary();
  let row = suspenseList.child;
  while (row !== null) {
    // The second pass forces all the rows to show their fallbacks. If an
    // outer boundary suspends, keep the other rows' promises too.
    const rowQueue = getFiberUpdateQueue(row);
    if (
      nested &&
      queue !== null &&
      isWaitingForData(row) &&
      rowQueue !== null
    ) {
      if (rowQueue !== queue) {
        queue.addDroppedRow(rowQueue as any);
      }
      keepDroppedRowPromises(suspenseList, row, queue);
    }
    keptFibers.add(row);
    row = row.sibling;
  }
}

// If a list goes through its rows again, what's in this boundary was on the page already.
// Rendering it again would add it once more, because its HTML has been claimed.
function didJustHydrate(fiber: Fiber): boolean {
  return (
    (fiber.tag === ActivityComponent || fiber.tag === SuspenseComponent) &&
    fiber.memoizedState === null &&
    isDehydrated(fiber.alternate)
  );
}

// Boundaries inside of other ones don't depend on the list.
function markBoundariesToHide(fiber: Fiber, visited: Set<Fiber | null>): void {
  if (
    fiber.tag === ClassComponent &&
    fiber.alternate === null &&
    (fiber.flags & DidCapture) !== NoFlags
  ) {
    // The error may be in content the list is about to hide. Give its
    // boundary a fresh pass with the same forced fallbacks as other rows.
    fiber.mode |= NotStartedMode;
    markParentsIncomplete(fiber, visited);
    return;
  }
  if (fiber.tag === SuspenseComponent || fiber.tag === SuspenseListComponent) {
    const current = fiber.alternate;
    if (fiber.tag === SuspenseComponent) {
      if (current !== null && current.memoizedState === null) {
        // It showed its content before, so the list doesn't decide about it.
        return;
      }
      keepMountedContent(fiber);
    }
    fiber.mode |= NotStartedMode;
    markParentsIncomplete(fiber, visited);
    return;
  }
  if (didJustHydrate(fiber)) {
    return;
  }
  let child = fiber.child;
  while (
    child !== null &&
    getFiberRenderId(child) === getFiberRenderId(fiber)
  ) {
    markBoundariesToHide(child, visited);
    child = child.sibling;
  }
}

// This render hasn't been interrupted by another one. The completed
// children of a new primary tree can't have received a committed update.
// A ping marks the path to the children it unblocks incomplete.
function isCompleteSibling(fiber: Fiber, renderLanes: Lanes): boolean {
  return (
    fiber.alternate === null &&
    (fiber.mode & (IncompleteMode | NotStartedMode)) === NoMode &&
    !includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)
  );
}

export function nextResumedSibling(
  unitOfWork: Fiber,
  lanes: Lanes,
): Fiber | null {
  let sibling = unitOfWork.sibling;
  if (sibling !== null && sibling === nextKeptSibling) {
    while (sibling !== null && isCompleteSibling(sibling, lanes)) {
      sibling = sibling.sibling;
    }
    nextKeptSibling = sibling;
  }
  return sibling;
}

// Called for each unit of work. The lanes can be others than when it was paused.
export function getResumedWorkStatus(
  workInProgress: Fiber,
  renderLanes: Lanes,
): 0 | 1 | 2 | 3 {
  const root = currentRoot;
  const resumed = resumedRender;
  if (resumed === null || root === null) {
    return RenderNormally;
  }
  if (workInProgress === nextKeptSibling) {
    // Like deleting a single entry from keptFibers, consume it once.
    // It may suspend again and begin a second time to show a fallback.
    nextKeptSibling = workInProgress.sibling;
    if (isCompleteSibling(workInProgress, renderLanes)) {
      return AlreadyComplete;
    }
  } else if (!keptFibers.delete(workInProgress)) {
    markRenderedNow(root, resumed, workInProgress);
    return RenderNormally;
  }
  const {renderedAt, startedAt} = resumed;
  if (childrenToReuse.size !== 0 && workInProgress.alternate !== null) {
    childrenToReuse.delete(workInProgress.alternate);
  }
  const changes = readNodeChanges(root, getPermanentFiber(workInProgress));
  const parent = workInProgress.return;
  if (
    parent !== null &&
    parent.tag === SuspenseListComponent &&
    isFallbackForced()
  ) {
    // Another row suspends, so this one can't show anything that's new.
    markBoundariesToHide(workInProgress, new Set());
  }
  const isIncomplete = (workInProgress.mode & IncompleteMode) !== NoMode;
  const isNotStarted = (workInProgress.mode & NotStartedMode) !== NoMode;
  workInProgress.mode &= ~(IncompleteMode | NotStartedMode);
  const lastRendered = renderedAt.get(workInProgress);
  const since = lastRendered !== undefined ? lastRendered : startedAt;

  const {mountsWithHooks} = resumed;
  const outdated =
    isNotStarted ||
    changes.self > since ||
    isMountOutdated(workInProgress, since);
  if (outdated || mountsWithHooks.has(workInProgress)) {
    if (outdated) {
      // The first value of its state can come from what changed.
      mountsWithHooks.delete(workInProgress);
    }
    if (!isNotStarted) {
      collectChildrenToReuse(workInProgress);
    }
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (
    !isIncomplete &&
    changes.below <= since &&
    // What's left in a boundary that hydrated are others, which come after the commit.
    (didHydrateBefore(resumed, workInProgress) ||
      didJustHydrate(workInProgress) ||
      !includesSomeLane(
        workInProgress.lanes | workInProgress.childLanes,
        renderLanes,
      ))
  ) {
    if (
      !isWaitingForData(workInProgress) ||
      keepWaitingForFallback(root, resumed, workInProgress)
    ) {
      return AlreadyComplete;
    }
  }
  let child = workInProgress.child;
  // Whether it shares its children with what was current then.
  const isShared =
    child !== null &&
    getFiberRenderId(child) !== getFiberRenderId(workInProgress);
  const primary = resumed.retryingPrimary;
  const isRevealing = primary != null && primary.return === workInProgress;
  if (
    (!canContinueInside(workInProgress) &&
      workInProgress !== primary &&
      !isRevealing) ||
    // Only the unmounted parent of the retrying siblings can keep its
    // child list. completeWork will either update the detached host or
    // move its children into a new one.
    (hasUnmountedInstance(workInProgress) &&
      (workInProgress !== resumed.retryingParent ||
        !canMoveInitialChildren(workInProgress.elementType) ||
        isTransitionAwareForm(workInProgress))) ||
    ((isShared || hasPartialChildren(workInProgress)) &&
      !canAddChildrenWithWork(workInProgress, renderLanes))
  ) {
    collectChildrenToReuse(workInProgress);
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (isRevealing) {
    // Completing the reveal will schedule the fallback's deletion again.
    workInProgress.flags &= ~ChildDeletion;
    setFiberDeletions(workInProgress, null);
  }
  outdatedChildren = findOutdatedChildren(
    root,
    workInProgress,
    since,
    renderLanes,
  );
  if (isShared) {
    child = null;
  }

  workInProgress.flags &= ~(
    // The lanes that this marked in the current tree may be gone.
    (DidPropagateContext | Incomplete | ShouldCapture)
  );
  // It may have completed before. What its children did then doesn't count if they begin
  // again. It's found out when it completes.
  workInProgress.subtreeFlags = NoFlags;
  const keepTogether = workInProgress === resumed.retryingParent;
  if (keepTogether) {
    nextKeptSibling = child;
    if (lastRendered === undefined) {
      return ContinueWithChildren;
    }
  }
  while (child !== null) {
    if (!keepTogether) {
      keptFibers.add(child);
    }
    if (lastRendered !== undefined && !renderedAt.has(child)) {
      renderedAt.set(child, lastRendered);
    }
    child = child.sibling;
  }
  return ContinueWithChildren;
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext, Thenable} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Flags} from './ReactFiberFlags';
import type {FunctionComponentUpdateQueue, Hook} from './ReactFiberHooks';
import type {Lane, Lanes} from './ReactFiberLane';
import type {BoundaryReveal, RetryQueue} from './ReactFiberSuspenseComponent';
import type {OutdatedChildren} from './ReactFiberDirectUpdates';

import {forgetRecoverableErrors} from './ReactFiberWorkLoop';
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
import {canRenderPartialChildren} from './ReactFiberPermanentTree';
import {
  PermanentFiberId,
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
  hasPartialChildren,
} from './ReactFiberPermanentFiber';
import {
  Added,
  forEachDirectUpdate,
  hasDirectUpdates,
  takeOutdatedUpdates,
  Removed,
  Updated,
  discardDirectUpdates,
} from './ReactFiberDirectUpdates';
import {
  getOwnDuration,
  rememberOwnDuration,
  resetDuration,
} from './ReactProfilerTimer';
import {isFallbackForced} from './ReactFiberSuspenseContext';
import {findFirstSuspended} from './ReactFiberSuspenseComponent';
import {getIsHydrating} from './ReactFiberHydrationContext';
import {
  checkIfContextChanged,
  readCurrentValue,
  hasChangedProvider,
  hasSameValue,
  providesChangedContext,
} from './ReactFiberNewContext';
import {
  isEarlyRenderedType,
  continueWithEarlyRenders,
  forgetKeptEarlyRenders,
  takeKeptEarlyRenders,
  getEarlyRender,
} from './ReactFiberEarlyRender';
import {readsChangedStore} from './ReactFiberStoreSnapshot';
import {trackKeptBoundary} from './ReactFiberWorkLoop';
import {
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
  Snapshot,
  StaticMask,
  StoreConsistency,
  MaySuspendCommit,
  ShouldSuspendCommit,
} from './ReactFiberFlags';
import {
  DeferredLane,
  NoLane,
  NoLanes,
  includesDeferredWork,
  includesOnlyViewTransitionEligibleLanes,
  includesUpdate,
  includesSomeLane,
  isDeferredRender,
  isSubsetOfLanes,
  removeLanes,
} from './ReactFiberLane';
import {
  HasViewTransitionMode,
  IncompleteMode,
  NoMode,
  NotStartedMode,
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
  boundaries: Map<Fiber, SuspenseBoundaryCheckpoint>,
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
  // Components that rendered, but don't have a fiber in the tree yet.
  earlyRenders: Array<Fiber> | null,
  added: AddedByParent | null,
  // Components that were mounting when something above them changed. They're called again,
  // but with the hooks that they have, like if they had mounted already.
  mountsWithHooks: WeakSet<Fiber>,
  // What the React Compiler had memoized in components that have to begin again.
  memoCaches: WeakMap<Fiber, Array<Array<any>>>,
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

export let lastChange: number = 0;
let lastRenderId: number = 0;
// The number for everything that the current render or commit does to an instance. What's
// paused was before it, and it doesn't make its own work outdated.
let changeOfInstances: number = 0;

// The render in progress.
export let currentRenderId: number = 0;
// The last render that didn't commit, or didn't yet. What rendered after it is what's on
// the screen.
export let lastUncommittedRenderId: number = 0;
let uncommittedRenderIdBefore: number = 0;
// Without the ones that they're entangled with.
export let currentRootRenderLanes: Lanes = NoLanes;

// Whether there's a ViewTransition anywhere in the root.
export let hasViewTransitions: boolean = false;

// Whether this can commit as a view transition. An element that renders the same can
// still move because of what's around it, and that's animated. So then it counts as an
// update even if it has nothing to do.
export let mayAnimateMoves: boolean = false;
let currentRoot: FiberRoot | null = null;
// useDeferredValue returns something else in a deferred render.
let isCurrentRenderDeferred: boolean = false;
export let resumedRender: PausedRender | null = null;
// What we know about the render in progress in case it doesn't commit. The same
// as resumedRender if there is one.
let attempt: PausedRender | null = null;
// The nodes of a resumed tree that are kept, but that we haven't come to yet.
const keptFibers: Set<Fiber> = new Set();
// What's below nodes that had to begin again, by the current fiber. If it's
// rendered with the same props, it can be kept.
const childrenToReuse: Map<Fiber, Fiber> = new Map();
// The same for those that were mounting. They have no current fiber, so they're
// found by their parent, and their key or index in it.
const mountsToReuse: Map<Fiber, Map<string | number, Fiber>> = new Map();
// What was kept behind the fallback of a boundary that renders its content again. It's
// only checked once its parent renders, because that's when it has the right contexts.
let mountsBehindFallback: MountsByParent = new Map();

// What an update adds is rendered while its parent is compared. If something then needs a
// fiber, it goes on from there once the parent has one, by the permanent fiber of the parent.
type AddedByParent = Map<Fiber, Map<string | number, Fiber>>;
let keptAdded: AddedByParent | null = null;

export function keepAdded(parent: Fiber, added: Fiber): void {
  if (
    (added.mode & NotStartedMode) !== NoMode &&
    getEarlyRender(added) === null
  ) {
    // It didn't begin.
    return;
  }
  const allAdded: AddedByParent = keptAdded || new Map();
  keptAdded = allAdded;
  let others = allAdded.get(parent);
  if (others === undefined) {
    others = new Map();
    allAdded.set(parent, others);
  }
  others.set(getKeyOrIndex(added), added);
}

// If the parent is compared again before it has a fiber. Returns undefined if nothing was kept,
// and null if that can only go on with a fiber for the parent.
export function takeAdded(parent: Fiber, created: Fiber): Fiber | null | void {
  if (mountsToReuse.size !== 0 && mountsToReuse.has(parent)) {
    return null;
  }
  const allAdded = keptAdded;
  const others = allAdded !== null ? allAdded.get(parent) : undefined;
  if (allAdded === null || others === undefined) {
    return undefined;
  }
  const keyOrIndex = getKeyOrIndex(created);
  const added = others.get(keyOrIndex);
  if (added === undefined) {
    return undefined;
  }
  const isSame =
    isSameKindOfMount(created, added) &&
    (added.child !== null ||
      rendersTheSame(added, created.pendingProps, created.ref));
  if (
    isSame &&
    // What's in it may still render the same.
    (!rendersTheSame(added, created.pendingProps, created.ref) ||
      (added.mode & (IncompleteMode | NotStartedMode)) !== NoMode ||
      (added.lanes | added.childLanes) !== NoLanes ||
      ((added.flags | added.subtreeFlags) &
        (MaySuspendCommit | ShouldSuspendCommit)) !==
        NoFlags ||
      // Nothing changes these while it renders.
      (resumedRender !== null && isMountedTreeOutdated(added, added.return)))
  ) {
    return null;
  }
  others.delete(keyOrIndex);
  if (others.size === 0) {
    allAdded.delete(parent);
  }
  if (!isSame) {
    return undefined;
  }
  replaceCreatedChild(created, added);
  return added;
}

// The same if a boundary shows its fallback without a fiber. Called when that commits, because
// until then it can still need one. The retry goes on with what's in the boundary.
export function keepAddedBehindFallback(boundary: Fiber): void {
  const allAdded = keptAdded;
  if (allAdded === null) {
    return;
  }
  const mounts: MountsByParent = new Map();
  allAdded.forEach((added, parent) => {
    let node: Fiber | null = parent;
    while (node !== null && node !== boundary) {
      node = node.return;
    }
    if (node === boundary) {
      // What's right in the content goes by the boundary.
      mounts.set(
        parent === boundary.child ? boundary : parent,
        Array.from(added.values()),
      );
    }
  });
  keptBehindFallback.set(boundary, {isDeferred: false, mounts});
}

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
      root: null as any,
      lanes: NoLanes,
      entangledLanes: NoLanes,
      skippedLanes: NoLanes,
      deferredLane: NoLane,
      startedAt: lastChange,
      didReadStore: false,
      earlyRenders: null,
      behindFallback: null,
      added: null,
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
    render.hydratedBoundaries = new Set();
    render.boundariesWithoutData = new Set();
    render.changedContexts = new Set();
    render.mountsWithHooks = new WeakSet();
    render.memoCaches = new WeakMap();
    render.replacedWork = new Set();
  }
}

export function getAttempt(): PausedRender {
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

export function markFiberOwner(current: Fiber, workInProgress: Fiber): void {
  current.renderId = PermanentFiberId;
  workInProgress.renderId = currentRenderId;
  // It's about to be overwritten.
  if (childrenToReuse.size !== 0) {
    childrenToReuse.delete(current);
  }
  if (keptFibers.size !== 0) {
    keptFibers.delete(workInProgress);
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
export function markUpdatedWhilePaused(root: FiberRoot, fiber: Fiber): void {
  if (
    root.pausedRenders !== null ||
    // Not paused anymore, but we haven't looked at it yet.
    (resumedRender !== null && currentRoot === root)
  ) {
    markChanged(root, fiber, ++lastChange);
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
    finished.updateQueue !== previous.updateQueue ||
    finished.ref !== previous.ref ||
    finished.type !== previous.type
  );
}

// A commit doesn't render what's hidden, but from then on its updates belong to it. So a paused
// render that shows it has to have them too.
function markUpdatesOfHiddenTree(
  root: FiberRoot,
  parent: Fiber,
  lanes: Lanes,
  change: number,
): void {
  let child = parent.child;
  while (child !== null) {
    if (includesSomeLane(child.lanes, lanes)) {
      markChanged(root, child, change);
    }
    if (includesSomeLane(child.childLanes, lanes)) {
      markUpdatesOfHiddenTree(root, child, lanes, change);
    }
    child = child.sibling;
  }
}

// Called when a tree is about to commit.
/** @noinline */
export function trackChangesOfCommit(
  root: FiberRoot,
  finishedWork: Fiber,
  finishedLanes: Lanes,
  pausedRenders: Array<PausedRender>,
): void {
  const change = (changeOfInstances = ++lastChange);
  const nodes = [finishedWork];
  while (nodes.length > 0) {
    const finished: Fiber = nodes.pop() as any;
    const permanent = finished.alternate;
    if (permanent === null) {
      // It was mounted, and so was everything below it.
      continue;
    }
    if (
      finished.tag === OffscreenComponent &&
      finished.memoizedState !== null &&
      includesSomeLane(permanent.childLanes, finishedLanes)
    ) {
      markUpdatesOfHiddenTree(root, permanent, finishedLanes, change);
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
        markContextChanged(pausedRenders, finished.type);
      } else if (isTransitionAwareForm(finished)) {
        markContextChanged(pausedRenders, HostTransitionContext);
      }
    }
    if (hasDirectUpdates(finished)) {
      getNodeChanges(root, permanent).below = change;
      forEachDirectUpdate(finished, (leaf, nextProps, _, addedOrRemoved) => {
        if (addedOrRemoved !== null) {
          return;
        }
        // What's around it may not be in the list.
        markChanged(root, leaf, change);
        if (
          leaf.tag === ContextProvider &&
          !hasSameValue(leaf.memoizedProps, nextProps)
        ) {
          markContextChanged(pausedRenders, leaf.type);
        }
      });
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
  return fiber.tag === HostComponent && fiber.memoizedState !== null;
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
  if (didSkipSiblings) {
    markNotStarted(workInProgress.sibling);
  }
  const parent = workInProgress.return;
  if (parent !== null) {
    parent.mode |= IncompleteMode;
    const deletedChildren = parent.deletions;
    if (deletedChildren !== null) {
      const {deletions} = getAttempt();
      if (!deletions.has(parent)) {
        deletions.set(parent, deletedChildren);
      }
    }
  }
}

// Everything from the next node on wasn't rendered yet, up to a parent.
export function markRestNotStarted(next: Fiber, end: Fiber | null): void {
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
    const mounts: MountsByParent = new Map();
    // An Offscreen that's new is recreated each time, so what's in it goes by the boundary.
    collectMounts(primaryChild, getPermanentFiber(boundary), mounts);
    if (mounts.size !== 0) {
      const render = getAttemptToKeep();
      if (render.behindFallback === null) {
        render.behindFallback = new Map();
      }
      render.behindFallback.set(boundary, mounts);
    }
  }
}

// Finds what's new in content that may have been there before. Returns whether there's
// anything.
function collectMounts(
  parent: Fiber,
  permanentParent: Fiber,
  mounts: MountsByParent,
): boolean {
  let mounted: null | Array<Fiber> = null;
  let hasMounts = false;
  let child = parent.child;
  // The others are permanent fibers, because this render didn't get to them.
  while (child !== null && child.renderId === currentRenderId) {
    if (child.alternate === null) {
      if (mounted === null) {
        mounted = [];
      }
      mounted.push(child);
    } else if (
      // If it's complete, its flags say whether anything was placed in it.
      ((child.mode & IncompleteMode) !== NoMode ||
        (child.subtreeFlags & Placement) !== NoFlags) &&
      // Its content is kept on its own.
      !isShowingFallback(child) &&
      // It decides what its rows show.
      child.tag !== SuspenseListComponent &&
      collectMounts(child, getPermanentFiber(child), mounts)
    ) {
      hasMounts = true;
    }
    child = child.sibling;
  }
  if (mounted !== null || hasMounts) {
    // Also without any of its own, so that the next render gets to those inside of it.
    mounts.set(permanentParent, mounted);
    return true;
  }
  return false;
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

// Called before another render starts, if this one won't commit. `next` is the
// node that it would have worked on next, or null if it got to the end.
export function pauseRender(
  root: FiberRoot,
  paused: PausedRender,
  next: Fiber | null,
): void {
  if (paused.mustStartOver) {
    return;
  }
  createCollections(paused);
  const {deletions, boundaries, boundariesToRestart, boundariesWithoutData} =
    paused;
  if (next !== null) {
    markRestNotStarted(next, null);
  }
  const visited: Set<Fiber | null> = new Set();
  // Go back to before the fallbacks were shown.
  boundaries.forEach((checkpoint, fiber) => {
    const permanent = fiber.alternate;
    if (permanent !== null && permanent.alternate !== fiber) {
      // It began again with another fiber, for example because a SuspenseList went through
      // its rows again. So this one isn't a part of the tree anymore.
      return;
    }
    const {primaryChild} = checkpoint;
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
    fiber.updateQueue = null;
    fiber.deletions = null;
    primaryChild.flags &= ~flagsOfSuspended;
    if (primaryChild.alternate !== null) {
      // It got another fiber when the fallback was rendered.
      primaryChild.alternate.alternate = primaryChild;
    }
    fiber.mode |= IncompleteMode;
    markParentsIncomplete(fiber, visited);
  });
  boundaries.clear();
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
        boundary.deletions === null;
      if (didHydrateFallback) {
        // When its content suspended, it still wanted to replace the HTML.
        deletions.delete(boundary);
      }
      if (state === null || didHydrateFallback) {
        paused.hydratedBoundaries.add(permanent);
        return;
      }
    }
    boundary.mode |= NotStartedMode;
    markParentsIncomplete(boundary, visited);
  });
  boundariesToRestart.clear();
  boundariesWithoutData.clear();
  deletions.forEach((deletionsOfFiber, fiber) => {
    fiber.deletions = deletionsOfFiber;
  });
  deletions.clear();
  paused.root.mode |= IncompleteMode;
  paused.earlyRenders = takeKeptEarlyRenders(paused.id);
  paused.added = keptAdded;

  const pausedRenders = root.pausedRenders;
  if (pausedRenders === null) {
    root.pausedRenders = [paused];
  } else if (!pausedRenders.includes(paused)) {
    pausedRenders.push(paused);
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
  root.pausedRenders = null;
  root.changedNodes = null;
}

// Called when a paused render continues with other lanes. What it finished is the
// same with those, unless a node has an update that's only in one of them.
function markDifferentUpdates(root: FiberRoot, lanes: Lanes): void {
  const change = ++lastChange;
  const nodes = [root.current];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    if (includesSomeLane(node.lanes, lanes)) {
      markChanged(root, node, change);
    }
    if (includesSomeLane(node.childLanes, lanes)) {
      let child = node.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

function forgetAttempt(): void {
  keptAdded = null;
  resumedRender = null;
  attempt = null;
  // Usually they're empty. Clearing them creates new storage in V8, also then.
  if (keptFibers.size !== 0) {
    keptFibers.clear();
  }
  if (childrenToReuse.size !== 0) {
    childrenToReuse.clear();
  }
  if (mountsToReuse.size !== 0) {
    mountsToReuse.clear();
  }
  if (mountsBehindFallback.size !== 0) {
    mountsBehindFallback = new Map();
  }
  forgetKeptEarlyRenders();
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

// The same as startRender if nothing is paused or kept, and the lane doesn't animate.
export function startOnlyUpdate(root: FiberRoot, lanes: Lanes): void {
  forgetComparisons();
  currentRenderId = ++lastRenderId;
  changeOfInstances = ++lastChange;
  currentRootRenderLanes = lanes;
  hasViewTransitions = (root.current.mode & HasViewTransitionMode) !== NoMode;
  mayAnimateMoves = isCurrentRenderDeferred = false;
  currentRoot = root;
  uncommittedRenderIdBefore = lastUncommittedRenderId;
  lastUncommittedRenderId = currentRenderId;
  // A render that was given up can have left something.
  forgetAttempt();
}

export function finishOnlyUpdate(): void {
  currentRoot = null;
  lastUncommittedRenderId = uncommittedRenderIdBefore;
}

// Called when a render starts. If it continues a paused one, returns that.
export function startRender(
  root: FiberRoot,
  lanes: Lanes,
  entangledLanes: Lanes,
): PausedRender | null {
  forgetComparisons();
  currentRenderId = ++lastRenderId;
  changeOfInstances = ++lastChange;
  currentRootRenderLanes = lanes;
  hasViewTransitions = (root.current.mode & HasViewTransitionMode) !== NoMode;
  mayAnimateMoves =
    hasViewTransitions && includesOnlyViewTransitionEligibleLanes(lanes);

  currentRoot = root;
  uncommittedRenderIdBefore = lastUncommittedRenderId;
  lastUncommittedRenderId = currentRenderId;
  isCurrentRenderDeferred = isDeferredRender(lanes, entangledLanes);
  forgetAttempt();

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
  root.pausedRenders = remaining.length > 0 ? remaining : null;
  if (resumed !== null) {
    resumedRender = attempt = resumed;
    currentRenderId = resumed.id;
    keptFibers.add(resumed.root);
    connectToPermanent(resumed.root);
    resumed.replacedWork.forEach(work => {
      const permanent: Fiber = work.alternate as any;
      rememberReplacedWork(permanent.alternate);
      connectToPermanent(work);
    });
    resumed.replacedWork.clear();
    if (resumed.earlyRenders !== null) {
      continueWithEarlyRenders(resumed.earlyRenders);
      resumed.earlyRenders = null;
    }
    keptAdded = resumed.added;
    resumed.added = null;
    markOutdatedReads(root, resumed);
    if (resumed.entangledLanes !== entangledLanes) {
      markDifferentUpdates(root, resumed.entangledLanes ^ entangledLanes);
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
  root.pausedRenders = remaining.length > 0 ? remaining : null;
}

// Called when a boundary that isn't hydrated yet begins.
export function markDehydratedBoundary(
  current: Fiber,
  workInProgress: Fiber,
): void {
  const {boundariesToRestart, hydratedBoundaries} = getAttempt();
  boundariesToRestart.add(workInProgress);
  hydratedBoundaries.delete(current);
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
    changedContexts.clear();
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
    forEachDirectUpdate(node, (fiber, nextProps, work, addedOrRemoved) => {
      if (addedOrRemoved === Added) {
        if (hasOutdatedReadsInside(fiber, changedContexts)) {
          // It was created with the old value, so its parent has to add it again.
          markChanged(root, nextProps, change);
        }
      } else if (work !== null && hasOutdatedReads(work, changedContexts)) {
        markChanged(root, fiber, change);
      }
    });
    if (includeShared) {
      let child = getFirstChildInFinishedTree(node);
      while (child !== null) {
        nodes.push(child);
        child = getSiblingInFinishedTree(child, node);
      }
    } else if (node.child !== null && node.child.renderId === node.renderId) {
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

// The same for a new node, and everything in it.
function hasOutdatedReadsInside(
  fiber: Fiber,
  changedContexts: Set<ReactContext<any>>,
): boolean {
  if (hasOutdatedReads(fiber, changedContexts)) {
    return true;
  }
  let child = fiber.child;
  while (child !== null) {
    if (hasOutdatedReadsInside(child, changedContexts)) {
      return true;
    }
    child = child.sibling;
  }
  return false;
}

function readsChangedContext(
  fiber: Fiber,
  changedContexts: Set<ReactContext<any>>,
): boolean {
  let dependency =
    fiber.dependencies !== null ? fiber.dependencies.firstContext : null;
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
    child.renderId !== workInProgress.renderId ||
    didHydrateBefore(resumed, workInProgress) ||
    // They're already in an instance that is going to be replaced.
    (hasUnmountedInstance(workInProgress) &&
      !canMoveInitialChildren(workInProgress.type))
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
      (child.mode & NotStartedMode) === NoMode &&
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
    child.type.prototype.isPureReactComponent === true
  );
}

function rendersTheSame(child: Fiber, nextProps: any, nextRef: any): boolean {
  if (child.ref !== nextRef) {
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

function getPausedRender(id: number): PausedRender | null {
  const pausedRenders = currentRoot !== null ? currentRoot.pausedRenders : null;
  if (pausedRenders !== null) {
    for (let i = 0; i < pausedRenders.length; i++) {
      if (pausedRenders[i].id === id) {
        return pausedRenders[i];
      }
    }
  }
  return null;
}

export function isPausedRenderId(id: number): boolean {
  return getPausedRender(id) !== null;
}

// Called when a component gets other work, but its parent may not get any.
export function rememberReplacedWork(work: Fiber | null): void {
  const paused = work !== null ? getPausedRender(work.renderId) : null;
  if (work !== null && paused !== null) {
    paused.replacedWork.add(work);
  }
}

export function hasChildToReuse(current: Fiber): boolean {
  return (
    (childrenToReuse.size !== 0 && childrenToReuse.has(current)) ||
    (mountsBehindFallback.size !== 0 && mountsBehindFallback.has(current))
  );
}

// Whether something that a component rendered with has changed since. That's only
// possible if the render was paused in between.
export function isRenderOutdated(
  current: Fiber,
  work: Fiber,
  since: number,
): boolean {
  const root = currentRoot;
  if (root === null || (since === lastChange && resumedRender === null)) {
    // Nothing was kept.
    return false;
  }
  return (
    readNodeChanges(root, current).self > since || isMountOutdated(work, since)
  );
}

// The same for a component that mounts. If it got an update, that has nowhere to go, because
// what queued it never mounted. So the component starts again without it.
//
// Everything that uses finished work again has to ask one of these two, and content that
// was kept behind a fallback asks hasDifferentContextInTree. The contexts are always
// compared, because it can be in another place now, or what marked it as changed was a
// render that didn't get to it and was thrown away.
export function isMountOutdated(work: Fiber, since: number): boolean {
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
      (work.lanes !== NoLanes && isEarlyRenderedType(work)))
  );
}

// Returns the fiber of a child that was kept, if it would render the same with
// these props.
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
    child.tag === Fragment ? current.ref : (nextProps && nextProps.ref) || null;
  if (!rendersTheSame(child, nextProps, nextRef)) {
    childrenToReuse.delete(current);
    reuseOnlyChildren(root, child, nextProps, current);
    return null;
  }
  child.pendingProps = child.memoizedProps;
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
    markOutdatedReadsInTree(root, child, new Set([child.type]), true);
  }
  // The components that it updated without fibers don't have to render again either.
  discardDirectUpdates(child);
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
  return (
    fiber.dependencies !== null && checkIfContextChanged(fiber.dependencies)
  );
}

// The same for something inside of a tree that was kept, before the providers in there
// begin. `top` is what's around the tree.
function hasDifferentContextInTree(fiber: Fiber, top: Fiber | null): boolean {
  let dependency =
    fiber.dependencies !== null ? fiber.dependencies.firstContext : null;
  while (dependency !== null) {
    const context: any = dependency.context;
    let parent = fiber.return;
    while (
      parent !== null &&
      parent !== top &&
      (parent.tag !== ContextProvider || parent.type !== context)
    ) {
      if (context === HostTransitionContext && isTransitionAwareForm(parent)) {
        // The form only knows its state once it renders.
        return true;
      }
      parent = parent.return;
    }
    const value =
      parent !== null && parent !== top
        ? parent.pendingProps.value
        : readCurrentValue(context);
    if (!is(value, dependency.memoizedValue)) {
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

function isShowingFallback(fiber: Fiber): boolean {
  return fiber.tag === SuspenseComponent && fiber.memoizedState !== null;
}

// A list with these has left a row out.
function hasSuspended(fiber: Fiber): boolean {
  return fiber.tag === SuspenseListComponent
    ? fiber.updateQueue !== null
    : isShowingFallback(fiber);
}

// The component that a boundary waits for, by its queue, which is a new one for each attempt.
// It's null if the boundary could get further than that: it skipped what comes after it, or
// more than one suspended.
const suspendedComponents: WeakMap<RetryQueue, Fiber | null> = new WeakMap();

export function rememberSuspended(
  component: Fiber,
  boundary: Fiber | null,
  didSkipSiblings: boolean,
): void {
  // A list catches it if the row has no boundary.
  if (
    boundary !== null &&
    (boundary.tag === SuspenseComponent ||
      boundary.tag === SuspenseListComponent)
  ) {
    const retryQueue: RetryQueue | null = boundary.updateQueue as any;
    if (retryQueue !== null) {
      suspendedComponents.set(
        retryQueue,
        didSkipSiblings || suspendedComponents.has(retryQueue)
          ? null
          : component,
      );
    }
  }
}

// Whether the component that a boundary waits for would do the same again. It wouldn't if its
// data has arrived, or if it read something that changed since, because then it can ask for
// other data. `top` is what's around the content that was kept.
function isStillWaiting(boundary: Fiber, top: Fiber | null): boolean {
  const retryQueue: RetryQueue | null = boundary.updateQueue as any;
  const component =
    retryQueue !== null ? suspendedComponents.get(retryQueue) : null;
  if (
    retryQueue === null ||
    component == null ||
    hasDifferentContextInTree(component, top) ||
    readsChangedStore(component)
  ) {
    return false;
  }
  let result = true;
  retryQueue.forEach(wakeable => {
    if ((wakeable as any as Thenable<mixed>).status !== 'pending') {
      result = false;
    }
  });
  return result;
}

// For each list in what's checked now, whether it's used again. Most have no list.
let listsUsedAgain: Map<Fiber, boolean> | null = null;

// Whether a boundary only shows its fallback because an earlier row of a list waits. It gets
// its turn once that list begins again.
function isHeldBackByList(boundary: Fiber): boolean {
  const lists = listsUsedAgain;
  if (
    lists === null ||
    boundary.tag !== SuspenseComponent ||
    boundary.updateQueue !== null ||
    (boundary.flags & ScheduleRetry) !== NoFlags
  ) {
    return false;
  }
  let parent = boundary.return;
  while (parent !== null) {
    const isUsedAgain = lists.get(parent);
    if (isUsedAgain !== undefined) {
      return isUsedAgain;
    }
    parent = parent.return;
  }
  return false;
}

// Whether something that suspended would only do the same again. If not, rendering it can
// ask for more. The content of a boundary can wait for other data, which the boundary doesn't
// know about. `waiting` gets all of those.
function wouldSuspendAgain(
  suspended: Fiber,
  top: Fiber | null,
  waiting: Array<Fiber>,
): boolean {
  if (suspended.tag === SuspenseListComponent) {
    const isUsedAgain =
      // It goes through its rows twice, and forgets what the others wait for.
      suspended.pendingProps.revealOrder !== 'together' &&
      isStillWaiting(suspended, top);
    if (listsUsedAgain === null) {
      listsUsedAgain = new Map();
    }
    listsUsedAgain.set(suspended, isUsedAgain);
    if (isUsedAgain) {
      waiting.push(suspended);
    }
    return isUsedAgain;
  }
  if (!isStillWaiting(suspended, top)) {
    return false;
  }
  waiting.push(suspended);
  const kept = keptBehindFallback.get(getPermanentFiber(suspended));
  if (kept !== undefined) {
    const nodes: Array<Fiber> = [];
    kept.mounts.forEach(mounted => {
      if (mounted !== null) {
        nodes.push(...mounted);
      }
    });
    while (nodes.length > 0) {
      const node: Fiber = nodes.pop() as any;
      if (hasWorkBehindFallback(node)) {
        return false;
      }
      if (hasSuspended(node) && !isHeldBackByList(node)) {
        if (!wouldSuspendAgain(node, top, waiting)) {
          return false;
        }
        if (node.tag !== SuspenseListComponent) {
          continue;
        }
      }
      let child = node.child;
      while (child !== null) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
  return true;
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

function isMountedNodeOutdated(node: Fiber, top: Fiber | null): boolean {
  return (
    hasDifferentContextInTree(node, top) ||
    readsChangedStore(node) ||
    gotUpdateBeforeMount(node)
  );
}

function isMountedTreeOutdated(node: Fiber, top: Fiber | null): boolean {
  if (isMountedNodeOutdated(node, top)) {
    return true;
  }
  let child = node.child;
  while (child !== null) {
    if (isMountedTreeOutdated(child, top)) {
      return true;
    }
    child = child.sibling;
  }
  return false;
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
  const visited: Set<Fiber | null> = new Set([top]);
  for (let i = 0; i < mounted.length; i++) {
    const child = mounted[i];
    // It could be the other fiber of the parent.
    child.return = top;
    if (
      (child.mode & NotStartedMode) === NoMode ||
      getEarlyRender(child) !== null
    ) {
      mounts.set(getKeyOrIndex(child), child);
      nodes.push(child);
    }
  }
  if (nodes.length === 0) {
    return;
  }
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    node.renderId = currentRenderId;
    if (isBehindFallback) {
      // Its time was reported when the fallback committed.
      resetDuration(node);
    }
    if ((node.flags & StoreConsistency) !== NoFlags) {
      // The store can still change before this commits.
      current.didReadStore = true;
    }
    let mustRetry = false;
    if (hasSuspended(node) && !isHeldBackByList(node)) {
      const waiting: Array<Fiber> = [];
      mustRetry = !wouldSuspendAgain(node, top, waiting);
      if (mustRetry) {
        node.updateQueue = null;
      } else {
        // This render still has to know when they're ready.
        for (let i = 0; i < waiting.length; i++) {
          trackKeptBoundary(root, waiting[i]);
        }
        // If it's paused, they can be ready when it continues.
        current.boundariesToRestart.add(node);
      }
    }
    if (
      mustRetry ||
      (node.mode & NotStartedMode) !== NoMode ||
      isMountedNodeOutdated(node, top) ||
      // It handled an error, which may be gone now.
      (node.tag === ClassComponent && (node.flags & DidCapture) !== NoFlags) ||
      // What this render kept itself still has its lanes.
      (isBehindFallback && hasWorkBehindFallback(node))
    ) {
      node.mode |= NotStartedMode;
      markParentsIncomplete(node, visited);
    }
    let next = node.child;
    while (next !== null) {
      nodes.push(next);
      next = next.sibling;
    }
  }
  listsUsedAgain = null;
  mountsToReuse.set(parent, mounts);
  resumedRender = current;
}

// Called when a node has new children. Replaces the ones that were just created
// with those that had already been mounting. Returns the first one.
export function mayReuseMountedChildren(returnFiber: Fiber): boolean {
  return (
    mountsToReuse.size !== 0 ||
    mountsBehindFallback.size !== 0 ||
    keptAdded !== null ||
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
  const allAdded = keptAdded;
  if (allAdded !== null) {
    const added = allAdded.get(parent);
    if (added !== undefined) {
      allAdded.delete(parent);
      continueWithMounts(root, parent, Array.from(added.values()), false);
    }
  }
  if (mountsToReuse.size === 0) {
    return firstChild;
  }
  const mounts = mountsToReuse.get(parent);
  return mounts === undefined
    ? firstChild
    : replaceCreatedChildren(root, resumed, mounts, firstChild);
}

/** @noinline */
function replaceCreatedChildren(
  root: FiberRoot,
  resumed: PausedRender | null,
  mounts: Map<string | number, Fiber>,
  firstChild: Fiber | null,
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
      if (rendersTheSame(mounted, created.pendingProps, created.ref)) {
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
        canKeepHooks(mounted, created.pendingProps)
      ) {
        child = mounted;
        const {pendingProps, ref} = created;
        replaceCreatedChild(created, child);
        child.pendingProps = pendingProps;
        child.ref = ref;
        if (previous === null) {
          first = child;
        } else {
          previous.sibling = child;
        }
        keptFibers.add(child);
        resumed.mountsWithHooks.add(child);
      } else {
        created.mode |= mounted.mode & HasViewTransitionMode;
        reuseOnlyChildren(root, mounted, created.pendingProps, created);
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
  mounted.pendingProps = mounted.memoizedProps;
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
      while (child !== null && child.renderId === node.renderId) {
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

// The children of the node that continues that were updated without a fiber, but need
// one now, because something in them changed or has an update.
export let outdatedChildren: OutdatedChildren | null = null;

function findOutdatedChildren(
  root: FiberRoot,
  workInProgress: Fiber,
  since: number,
  renderLanes: Lanes,
): OutdatedChildren | null {
  // If something was mounted since, it may read a context, and only know its old value.
  // What read it before has a fiber, or is in the list.
  const mayHaveNewReader =
    readNodeChanges(root, getPermanentFiber(workInProgress)).below > since &&
    (hasChangedProvider() || providesChangedContext(workInProgress));
  const unchangedParents: Set<Fiber> = new Set();
  let outdated = takeOutdatedUpdates(workInProgress, update => {
    const {fiber, child, change, props} = update;
    const changes = readNodeChanges(root, child);
    if (changes.self > since) {
      return true;
    }
    if (changes.below <= since) {
      return false;
    }
    if (
      mayHaveNewReader ||
      // Something in it may have an update that this render hasn't seen. What's in the
      // list keeps its lanes until this commits, so it can also be only that.
      includesSomeLane(child.lanes | child.childLanes, renderLanes) ||
      // The same as gotUpdateBeforeMount, for everything in what's added.
      (change === Added && includesUpdate(fiber.lanes | fiber.childLanes)) ||
      // Whether something can be removed without a fiber, and what has to be cleaned up
      // then, was decided by what was in it. An effect may have mounted in there since.
      (change === Removed && readNodeChanges(root, fiber).below > since) ||
      (change === Updated &&
        fiber.tag === ContextProvider &&
        readNodeChanges(root, fiber).below > since &&
        // If it was removed since, it has no props anymore.
        fiber.memoizedProps !== null &&
        !hasSameValue(fiber.memoizedProps, props))
    ) {
      return true;
    }
    // What's around it isn't always in the list. If one of those changed or was removed,
    // this update may be gone as well.
    let node: Fiber | null = fiber;
    while (node !== child) {
      if (node === null || readNodeChanges(root, node).self > since) {
        return true;
      }
      if (unchangedParents.has(node)) {
        return false;
      }
      unchangedParents.add(node);
      node = node.return;
    }
    return false;
  });
  const current = workInProgress.alternate;
  if (mayHaveNewReader && current !== null) {
    // The ones that the tree left out. It keeps those that it has.
    let child = current.child;
    while (child !== null) {
      const changes = readNodeChanges(root, child);
      if (changes.self > since || changes.below > since) {
        outdated = outdated || new Map();
        if (!outdated.has(child)) {
          outdated.set(child, {props: child.memoizedProps, ref: child.ref});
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
      while (child !== null && child.renderId === workInProgress.renderId) {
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
  if (
    resumedRender === null ||
    (workInProgress.tag !== FunctionComponent &&
      workInProgress.tag !== ForwardRef &&
      workInProgress.tag !== SimpleMemoComponent)
  ) {
    return;
  }
  const updateQueue: FunctionComponentUpdateQueue | null =
    workInProgress.updateQueue as any;
  const current = workInProgress.alternate;
  if (
    updateQueue !== null &&
    updateQueue.memoCache != null &&
    // If it was mounting, it gets new state and refs. What's memoized can still
    // use the old ones, because the compiler doesn't compare those.
    current !== null &&
    // Otherwise it's from the current fiber, because it hasn't rendered yet.
    current.updateQueue !== updateQueue
  ) {
    resumedRender.memoCaches.set(workInProgress, updateQueue.memoCache.data);
  }
}

export function getKeptMemoCache(
  workInProgress: Fiber,
): Array<Array<any>> | void {
  return resumedRender !== null
    ? resumedRender.memoCaches.get(workInProgress)
    : undefined;
}

// If a row suspends, a SuspenseList goes through its rows again, so that they don't
// show any new content. Everything else in them stays the same.
/** @noinline */
export function continueWithRows(suspenseList: Fiber): void {
  resumedRender = getAttempt();
  let row = suspenseList.child;
  while (row !== null) {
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
  while (child !== null && child.renderId === fiber.renderId) {
    markBoundariesToHide(child, visited);
    child = child.sibling;
  }
}

// What a render worked on can be removed before it continues. Then it would never have
// looked at the nodes around it.
function hasNothingLeftToDo(
  workInProgress: Fiber,
  renderLanes: Lanes,
): boolean {
  const current = workInProgress.alternate;
  return (
    current !== null &&
    workInProgress.child !== current.child &&
    !includesSomeLane(current.lanes | current.childLanes, renderLanes) &&
    workInProgress.pendingProps === current.memoizedProps &&
    workInProgress.memoizedState === current.memoizedState &&
    workInProgress.ref === current.ref &&
    !hasChangedProvider()
  );
}

// A SuspenseList tells what's in its rows to try again. What is complete did that
// already before the pause, so the lanes would stay after the commit, and render and
// commit once more for nothing. Returns whether something still needs them.
function forgetRetries(work: Fiber, renderLanes: Lanes): boolean {
  if (
    (work.tag === SuspenseListComponent &&
      // It took this lane itself, to render the rows that it left out.
      (work.flags & DidCapture) === NoFlags) ||
    (work.tag === SuspenseComponent && work.memoizedState === null)
  ) {
    work.lanes = removeLanes(work.lanes, renderLanes);
  }
  if (includesSomeLane(work.childLanes, renderLanes)) {
    let isLeft = false;
    let child = work.child;
    if (hasPartialChildren(work) && work.alternate !== null) {
      // What this render left out can still have something to do.
      let other = work.alternate.child;
      while (other !== null) {
        const otherWork = other.alternate;
        if (
          includesSomeLane(other.lanes | other.childLanes, renderLanes) &&
          (otherWork === null || otherWork.renderId !== work.renderId)
        ) {
          isLeft = true;
        }
        other = other.sibling;
      }
    }
    while (child !== null) {
      if (
        includesSomeLane(child.lanes | child.childLanes, renderLanes) &&
        (child.renderId !== work.renderId || forgetRetries(child, renderLanes))
      ) {
        isLeft = true;
      }
      child = child.sibling;
    }
    if (!isLeft) {
      work.childLanes = removeLanes(work.childLanes, renderLanes);
    }
  }
  return includesSomeLane(work.lanes | work.childLanes, renderLanes);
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
  if (!keptFibers.delete(workInProgress)) {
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
  if (mountsWithHooks.has(workInProgress)) {
    if (
      isNotStarted ||
      changes.self > since ||
      isMountOutdated(workInProgress, since)
    ) {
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
    isNotStarted ||
    changes.self > since ||
    isMountOutdated(workInProgress, since)
  ) {
    if (!isNotStarted) {
      collectChildrenToReuse(workInProgress);
    }
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
  }
  if (hasNothingLeftToDo(workInProgress, renderLanes)) {
    // It bails out, and drops what it had.
    return RenderFromCurrent;
  }
  if (
    !isIncomplete &&
    changes.below <= since &&
    // What's left in a boundary that hydrated are others, which come after the commit.
    (didHydrateBefore(resumed, workInProgress) ||
      didJustHydrate(workInProgress) ||
      !forgetRetries(workInProgress, renderLanes))
  ) {
    return AlreadyComplete;
  }
  let child = workInProgress.child;
  // Whether it shares its children with what was current then.
  const isShared = child !== null && child.renderId !== workInProgress.renderId;
  if (
    !canContinueInside(workInProgress) ||
    hasUnmountedInstance(workInProgress) ||
    ((isShared ||
      hasPartialChildren(workInProgress) ||
      hasDirectUpdates(workInProgress)) &&
      !canAddChildrenWithWork(workInProgress, renderLanes))
  ) {
    collectChildrenToReuse(workInProgress);
    renderedAt.set(workInProgress, lastChange);
    return RenderFromCurrent;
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
  // again, only what's in the list. The rest is found out when it completes.
  workInProgress.subtreeFlags &= hasDirectUpdates(workInProgress)
    ? StaticMask | Snapshot
    : NoFlags;
  while (child !== null) {
    keptFibers.add(child);
    if (lastRendered !== undefined && !renderedAt.has(child)) {
      renderedAt.set(child, lastRendered);
    }
    child = child.sibling;
  }
  return ContinueWithChildren;
}

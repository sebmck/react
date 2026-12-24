/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {StateQueue, StateUpdate} from './ReactFiberStateQueue';
import type {Lane, Lanes} from './ReactFiberLane';
import type {OffscreenInstance} from './ReactFiberOffscreenComponent';

import {
  canShareUpdatePaths,
  warnAboutUpdateOnNotYetMountedFiberInDEV,
  throwIfInfiniteUpdateLoopDetected,
} from './ReactFiberWorkLoop';
import {
  NoLane,
  NoLanes,
  mergeLanes,
  markHiddenUpdate,
  addLanesToNode,
  addChildLanesToNode,
} from './ReactFiberLane';
import {NoFlags, Placement, Hydrating} from './ReactFiberFlags';
import {HostRoot, OffscreenComponent} from './ReactWorkTags';
import {OffscreenVisible} from './ReactFiberOffscreenComponent';
import {addPendingUpdate} from './ReactFiberStateQueue';
import {markUpdatedWhilePaused} from './ReactFiberPausedRender';
import {getPermanentFiber, markChildWithWork} from './ReactFiberPermanentFiber';

type WaitingUpdate = {
  fiber: Fiber,
  // These are null if the fiber only has to render again.
  queue: StateQueue<any, any> | null,
  update: StateUpdate<any, any> | null,
  lane: Lane,
  root: FiberRoot | null,
  next: WaitingUpdate | null,
};

// If a render is in progress, and we receive an update from a concurrent event,
// we wait until the current render is over (either finished or interrupted)
// before adding it to the fiber/hook queue. It goes in this list so we can
// access the queue, fiber, update, et al later.
//
// The updates of a root are added to their queues when the next render of that
// root starts, or when a render of that root commits. That is when we check
// whether an update was made to a hidden tree, so it has to be checked against
// the tree that the next render of its root starts from.
let firstWaitingUpdate: WaitingUpdate | null = null;
let lastWaitingUpdate: WaitingUpdate | null = null;

function addWaitingUpdate(waitingUpdate: WaitingUpdate): void {
  if (lastWaitingUpdate === null) {
    firstWaitingUpdate = waitingUpdate;
  } else {
    lastWaitingUpdate.next = waitingUpdate;
  }
  lastWaitingUpdate = waitingUpdate;
}

// When a batch updates several roots, keep each skipped update with its
// root. Otherwise every root would walk all the remaining updates again.
let updatesForOtherRoots: WeakMap<
  FiberRoot,
  {first: WaitingUpdate, last: WaitingUpdate},
> | null = null;

function deferUpdate(root: FiberRoot, update: WaitingUpdate): void {
  let queues = updatesForOtherRoots;
  if (queues === null) {
    queues = updatesForOtherRoots = new WeakMap();
  }
  const queue = queues.get(root);
  update.next = null;
  if (queue === undefined) {
    queues.set(root, {first: update, last: update});
  } else {
    queue.last.next = update;
    queue.last = update;
  }
}

// A class that updates something while it renders adds that to the queue right away, so it
// has no update in here. If the same render applied it, there's nothing left to do.
function isStillWaiting({queue, update}: WaitingUpdate): boolean {
  return update !== null || queue === null || queue.pending !== null;
}

// A few short walks cost less than building an index. Only share paths when
// several updates in one batch have many parents.
const MIN_DEPTH = 32;
const MIN_UPDATES = 8;
let deepUpdates = 0;
let rootsByParent: WeakMap<Fiber, FiberRoot | null> | null = null;

// A render can change the parent path even when it resumes a previous attempt.
export function resetUpdatePaths(): void {
  rootsByParent = null;
  deepUpdates = 0;
}

// The marks for one flush, during which the tree cannot change. Store the
// lanes that actually reached the root. A parent's existing childLanes tell
// us nothing about the lanes above a suspended or hidden boundary.
type ParentMark = {
  lanes: Lanes,
  root: FiberRoot | null,
  hidden: boolean,
};
type Batch = {
  parents: Map<Fiber, ParentMark> | null,
  pending: Array<ParentMark>,
  lastRoot: FiberRoot | null,
};

// Adds the updates of this root to their queues.
export function finishQueueingConcurrentUpdates(root: FiberRoot): void {
  resetUpdatePaths();
  let next = firstWaitingUpdate;
  firstWaitingUpdate = lastWaitingUpdate = null;
  const queues = updatesForOtherRoots;
  if (queues !== null) {
    const queue = queues.get(root);
    if (queue !== undefined) {
      // Skipped updates precede everything newly queued, including
      // updates with no root, which still run at the next flush.
      queues.delete(root);
      queue.last.next = next;
      next = queue.first;
    }
  }
  let previousParent: Fiber | null = null;
  let previousLane: Lane = NoLane;
  let updates = 0;
  let batch: Batch | null = null;
  while (next !== null) {
    const waitingUpdate: WaitingUpdate = next;
    const {fiber, queue, update, lane} = waitingUpdate;
    next = waitingUpdate.next;
    if (waitingUpdate.root !== null && waitingUpdate.root !== root) {
      deferUpdate(waitingUpdate.root, waitingUpdate);
      continue;
    }
    if (!isStillWaiting(waitingUpdate)) {
      continue;
    }
    if (queue !== null && update !== null) {
      addPendingUpdate(queue, update);
    }
    if (lane !== NoLane) {
      const source = getPermanentFiber(fiber);
      if (previousParent !== null && lane === previousLane) {
        // Consecutive visible siblings share the whole path, even in a
        // small batch that doesn't mark parents. Record each child.
        if (source.return === previousParent) {
          addLanesToNode(source, lane);
          markChildWithWork(getPermanentFiber(previousParent), source);
          markUpdatedWhilePaused(root, source, true);
          continue;
        }
      }
      previousLane = lane;
      if (++updates === MIN_UPDATES) {
        batch = {parents: null, pending: [], lastRoot: null};
      }
      previousParent =
        markUpdateLaneFromFiberToRoot(source, update, lane, batch) === root &&
        next !== null
          ? source.return
          : null;
    }
  }
}

// The lanes of the updates of this root that are waiting to be added to their
// queues.
export function getConcurrentlyUpdatedLanesForRoot(root: FiberRoot): Lanes {
  const queues = updatesForOtherRoots;
  const queue = queues === null ? undefined : queues.get(root);
  const lanes = getWaitingLanes(root, firstWaitingUpdate);
  return queue === undefined
    ? lanes
    : mergeLanes(lanes, getWaitingLanes(root, queue.first));
}

function getWaitingLanes(root: FiberRoot, first: WaitingUpdate | null): Lanes {
  let lanes = NoLanes;
  let waitingUpdate = first;
  while (waitingUpdate !== null) {
    if (
      (waitingUpdate.root === null || waitingUpdate.root === root) &&
      isStillWaiting(waitingUpdate)
    ) {
      lanes = mergeLanes(lanes, waitingUpdate.lane);
    }
    waitingUpdate = waitingUpdate.next;
  }
  return lanes;
}

export function enqueueConcurrentUpdate(
  updatedFiber: Fiber,
  queue: StateQueue<any, any> | null,
  update: StateUpdate<any, any> | null,
  lane: Lane,
): FiberRoot | null {
  const fiber = getPermanentFiber(updatedFiber);
  // Don't update the `childLanes` on the return path yet. If we already in
  // the middle of rendering, wait until after it has completed.
  const waitingUpdate: WaitingUpdate = {
    fiber,
    queue,
    update,
    lane,
    root: null,
    next: null,
  };
  const previous = lastWaitingUpdate;
  addWaitingUpdate(waitingUpdate);

  // The fiber's `lane` field is used in some places to check if any work is
  // scheduled, to perform an eager bailout, so we need to update it immediately.
  // TODO: We should probably move this to the "shared" queue instead.
  addLanesToNode(fiber, lane);

  // Remember the root that the update is for, so that we add it to its queue
  // with the other updates of that root. This throws if there are too many updates.
  return (waitingUpdate.root = getRootForUpdatedFiber(fiber, previous));
}

export function enqueueConcurrentRenderForLane(
  fiber: Fiber,
  lane: Lane,
): FiberRoot | null {
  return enqueueConcurrentUpdate(fiber, null, null, lane);
}

// Calling this function outside this module should only be done for backwards
// compatibility and should always be accompanied by a warning.
export function unsafe_markUpdateLaneFromFiberToRoot(
  sourceFiber: Fiber,
  queue: StateQueue<any, any>,
  lane: Lane,
): FiberRoot | null {
  // NOTE: For Hyrum's Law reasons, if an infinite update loop is detected, it
  // should throw before `markUpdateLaneFromFiberToRoot` is called. But this is
  // undefined behavior and we can change it if we need to; it just so happens
  // that, at the time of this writing, there's an internal product test that
  // happens to rely on this.
  const root = getRootForUpdatedFiber(sourceFiber, null);
  const fiber = getPermanentFiber(sourceFiber);
  markUpdateLaneFromFiberToRoot(fiber, null, lane, null);
  // This render may still clear those lanes when it commits.
  addWaitingUpdate({fiber, queue, update: null, lane, root, next: null});
  return root;
}

export function isHiddenBoundary(fiber: Fiber): boolean {
  // The instance may be null if the Offscreen parent was unmounted. Usually
  // the parent wouldn't be reachable in that case because we disconnect
  // fibers from the tree when they are deleted. However, there's a weird
  // edge case where setState is called on a fiber that was interrupted
  // before it ever mounted. Because it never mounts, it also never gets
  // deleted. Because it never gets deleted, its return pointer never gets
  // disconnected. Which means it may be attached to a deleted Offscreen
  // parent node. (This discovery suggests it may be better for memory usage
  // if we don't attach the `return` pointer until the commit phase, though
  // in order to do that we'd need some other way to track the return
  // pointer during the initial render, like on the stack.)
  //
  // This case is always accompanied by a warning, but we still need to
  // account for it. (There may be other cases that we haven't discovered,
  // too.)
  const offscreenInstance: OffscreenInstance | null = fiber.stateNode;
  return (
    offscreenInstance !== null &&
    !(offscreenInstance._visibility & OffscreenVisible)
  );
}

function markUpdateLaneFromFiberToRoot(
  sourceFiber: Fiber,
  update: StateUpdate<any, any> | null,
  lane: Lane,
  batch: Batch | null,
): FiberRoot | null {
  addLanesToNode(sourceFiber, lane);
  let root: FiberRoot | null = null;
  let isHidden = false;
  let depth = 0;
  let hiddenCount = 0;
  let parentOrPausedParent = sourceFiber.return;
  let node = sourceFiber;
  while (parentOrPausedParent !== null) {
    const parent = getPermanentFiber(parentOrPausedParent);
    markChildWithWork(parent, node);
    if (batch !== null) {
      let parents = batch.parents;
      if (parents === null && ++depth === MIN_DEPTH) {
        parents = batch.parents = new Map();
      }
      if (parents !== null) {
        const mark = parents.get(parent);
        if (mark === undefined) {
          const entry: ParentMark = {lanes: lane, root: null, hidden: false};
          parents.set(parent, entry);
          batch.pending.push(entry);
        } else if ((mark.lanes & lane) === lane) {
          root = mark.root;
          if (mark.hidden) {
            isHidden = true;
            hiddenCount = batch.pending.length;
          }
          break;
        } else {
          mark.lanes = mergeLanes(mark.lanes, lane);
        }
      }
    }
    addChildLanesToNode(parent, lane);
    if (parent.tag === OffscreenComponent && isHiddenBoundary(parent)) {
      isHidden = true;
      if (batch !== null) {
        hiddenCount = batch.pending.length;
      }
    }
    node = parent;
    parentOrPausedParent = parent.return;
  }

  if (parentOrPausedParent === null) {
    root = node.tag === HostRoot ? (node.stateNode as FiberRoot) : null;
  }
  if (batch !== null) {
    // Only ancestors through the outermost hidden boundary are hidden.
    // The rest of the path may be shared by a visible sibling.
    const pending = batch.pending;
    for (let i = 0; i < pending.length; i++) {
      pending[i].root = root;
      pending[i].hidden = i < hiddenCount;
    }
    pending.length = 0;
  }
  if (root !== null) {
    markUpdatedWhilePaused(
      root,
      sourceFiber,
      batch !== null && batch.lastRoot === root,
    );
    if (batch !== null) {
      batch.lastRoot = root;
    }
    if (isHidden && update !== null) {
      markHiddenUpdate(root, update, lane);
    }
  }
  // Hidden updates need an entry per update.
  return isHidden ? null : root;
}

// Once the batch is deep enough, each new path only has to reach an
// ancestor we have seen. This index lasts until React works on the tree.
function findRoot(
  fiber: Fiber,
  roots: WeakMap<Fiber, FiberRoot | null>,
): FiberRoot | null {
  let node = fiber;
  let root: FiberRoot | null | void;
  let parent = node.return;
  while (parent !== null) {
    root = roots.get(node);
    if (root !== undefined) {
      break;
    }
    node = parent;
    parent = node.return;
  }
  if (root === undefined) {
    root = node.tag === HostRoot ? (node.stateNode as FiberRoot) : null;
  }
  let next: Fiber | null = fiber;
  while (next !== node && next !== null) {
    roots.set(next, root);
    next = next.return;
  }
  return root;
}

function getRootForUpdatedFiber(
  updatedFiber: Fiber,
  previous: WaitingUpdate | null,
): FiberRoot | null {
  const sourceFiber = getPermanentFiber(updatedFiber);
  // TODO: We will detect and infinite update loop and throw even if this fiber
  // has already unmounted. This isn't really necessary but it happens to be the
  // current behavior we've used for several release cycles. Consider not
  // performing this check if the updated fiber already unmounted, since it's
  // not possible for that to cause an infinite update loop.
  throwIfInfiniteUpdateLoopDetected();

  // Siblings share the path that the preceding update just walked while
  // parent links are stable. In development the walk also checks each
  // ancestor for warnings.
  if (!__DEV__ && previous !== null && canShareUpdatePaths()) {
    if (
      previous.root !== null &&
      sourceFiber.return !== null &&
      sourceFiber.return === previous.fiber.return
    ) {
      return previous.root;
    }
    if (rootsByParent !== null) {
      return findRoot(sourceFiber, rootsByParent);
    }
  }

  // When a setState happens, we must ensure the root is scheduled. Because
  // update queues do not have a backpointer to the root, the only way to do
  // this currently is to walk up the return path. This used to not be a big
  // deal because we would have to walk up the return path to set
  // the `childLanes`, anyway, but now those two traversals happen at
  // different times.
  // TODO: Consider adding a `root` backpointer on the update queue.
  detectUpdateOnUnmountedFiber(sourceFiber, sourceFiber);
  let node = sourceFiber;
  let depth = 0;
  let parent = node.return;
  while (parent !== null) {
    detectUpdateOnUnmountedFiber(sourceFiber, node);
    node = parent;
    parent = node.return;
    depth++;
  }
  if (
    !__DEV__ &&
    node.tag === HostRoot &&
    depth >= MIN_DEPTH &&
    canShareUpdatePaths() &&
    ++deepUpdates === MIN_UPDATES
  ) {
    rootsByParent = new WeakMap();
  }
  return node.tag === HostRoot ? (node.stateNode as FiberRoot) : null;
}

function detectUpdateOnUnmountedFiber(sourceFiber: Fiber, parent: Fiber) {
  if (__DEV__) {
    const alternate = parent.alternate;
    if (
      alternate === null &&
      (parent.flags & (Placement | Hydrating)) !== NoFlags
    ) {
      warnAboutUpdateOnNotYetMountedFiberInDEV(
        sourceFiber,
        (parent.flags & Hydrating) !== NoFlags,
      );
    }
  }
}

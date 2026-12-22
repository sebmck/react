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
};

// If a render is in progress, and we receive an update from a concurrent event,
// we wait until the current render is over (either finished or interrupted)
// before adding it to the fiber/hook queue. Push to this array so we can
// access the queue, fiber, update, et al later.
//
// The updates of a root are added to their queues when the next render of that
// root starts, or when a render of that root commits. That is when we check
// whether an update was made to a hidden tree, so it has to be checked against
// the tree that the next render of its root starts from. The updates of other
// roots stay in the array.
let waitingUpdates: Array<WaitingUpdate> = [];

// A class that updates something while it renders adds that to the queue right away, so it
// has no update in here. If the same render applied it, there's nothing left to do.
function isStillWaiting({queue, update}: WaitingUpdate): boolean {
  return update !== null || queue === null || queue.pending !== null;
}

export function finishQueueingConcurrentUpdates(root: FiberRoot): void {
  if (queuedFibers.size !== 0) {
    queuedFibers.clear();
  }
  queuedFibersIndex = 0;
  const updates = waitingUpdates;
  waitingUpdates = [];
  for (let i = 0; i < updates.length; i++) {
    const waitingUpdate = updates[i];
    const {fiber, queue, update, lane} = waitingUpdate;
    if (waitingUpdate.root !== null && waitingUpdate.root !== root) {
      waitingUpdates.push(waitingUpdate);
      continue;
    }
    if (!isStillWaiting(waitingUpdate)) {
      continue;
    }
    if (queue !== null && update !== null) {
      addPendingUpdate(queue, update);
    }
    if (lane !== NoLane) {
      markUpdateLaneFromFiberToRoot(fiber, update, lane);
    }
  }
}

// The fibers of the updates up to an index, so that looking for one doesn't go through all
// of them each time. Usually there are none.
const queuedFibers: Set<Fiber> = new Set();
let queuedFibersIndex = 0;

// Whether an update of this node waits to be added to its queue.
export function isUpdateQueued(fiber: Fiber): boolean {
  if (waitingUpdates.length === 0) {
    return false;
  }
  for (; queuedFibersIndex < waitingUpdates.length; queuedFibersIndex++) {
    const waitingUpdate = waitingUpdates[queuedFibersIndex];
    if (isStillWaiting(waitingUpdate)) {
      queuedFibers.add(waitingUpdate.fiber);
    }
  }
  return queuedFibers.has(fiber);
}

// The lanes of the updates of this root that are waiting to be added to their
// queues.
export function getConcurrentlyUpdatedLanesForRoot(root: FiberRoot): Lanes {
  let lanes = NoLanes;
  for (let i = 0; i < waitingUpdates.length; i++) {
    const waitingUpdate = waitingUpdates[i];
    if (
      (waitingUpdate.root === null || waitingUpdate.root === root) &&
      isStillWaiting(waitingUpdate)
    ) {
      lanes = mergeLanes(lanes, waitingUpdate.lane);
    }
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
  const waitingUpdate: WaitingUpdate = {fiber, queue, update, lane, root: null};
  waitingUpdates.push(waitingUpdate);

  // The fiber's `lane` field is used in some places to check if any work is
  // scheduled, to perform an eager bailout, so we need to update it immediately.
  // TODO: We should probably move this to the "shared" queue instead.
  addLanesToNode(fiber, lane);

  // Remember the root that the update is for, so that we add it to its queue
  // with the other updates of that root. This throws if there are too many updates.
  return (waitingUpdate.root = getRootForUpdatedFiber(fiber));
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
  const root = getRootForUpdatedFiber(sourceFiber);
  markUpdateLaneFromFiberToRoot(sourceFiber, null, lane);
  // This render may still clear those lanes when it commits.
  const fiber = getPermanentFiber(sourceFiber);
  waitingUpdates.push({fiber, queue, update: null, lane, root});
  return root;
}

function markUpdateLaneFromFiberToRoot(
  updatedFiber: Fiber,
  update: StateUpdate<any, any> | null,
  lane: Lane,
): null | FiberRoot {
  const sourceFiber = getPermanentFiber(updatedFiber);
  // Update the source fiber's lanes
  addLanesToNode(sourceFiber, lane);
  // Walk the parent path to the root and update the child lanes.
  let isHidden = false;
  let parentOrPausedParent = sourceFiber.return;
  let node = sourceFiber;
  while (parentOrPausedParent !== null) {
    const parent = getPermanentFiber(parentOrPausedParent);
    markChildWithWork(parent, node);
    addChildLanesToNode(parent, lane);

    if (parent.tag === OffscreenComponent) {
      // Check if this offscreen boundary is currently hidden.
      //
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
      const offscreenInstance: OffscreenInstance | null = parent.stateNode;
      if (
        offscreenInstance !== null &&
        !(offscreenInstance._visibility & OffscreenVisible)
      ) {
        isHidden = true;
      }
    }

    node = parent;
    parentOrPausedParent = parent.return;
  }

  if (node.tag === HostRoot) {
    const root: FiberRoot = node.stateNode;
    markUpdatedWhilePaused(root, sourceFiber);
    if (isHidden && update !== null) {
      markHiddenUpdate(root, update, lane);
    }
    return root;
  }
  return null;
}

function getRootForUpdatedFiber(updatedFiber: Fiber): FiberRoot | null {
  const sourceFiber = getPermanentFiber(updatedFiber);
  // TODO: We will detect and infinite update loop and throw even if this fiber
  // has already unmounted. This isn't really necessary but it happens to be the
  // current behavior we've used for several release cycles. Consider not
  // performing this check if the updated fiber already unmounted, since it's
  // not possible for that to cause an infinite update loop.
  throwIfInfiniteUpdateLoopDetected();

  // When a setState happens, we must ensure the root is scheduled. Because
  // update queues do not have a backpointer to the root, the only way to do
  // this currently is to walk up the return path. This used to not be a big
  // deal because we would have to walk up the return path to set
  // the `childLanes`, anyway, but now those two traversals happen at
  // different times.
  // TODO: Consider adding a `root` backpointer on the update queue.
  detectUpdateOnUnmountedFiber(sourceFiber, sourceFiber);
  let node = sourceFiber;
  let parent = node.return;
  while (parent !== null) {
    detectUpdateOnUnmountedFiber(sourceFiber, node);
    node = parent;
    parent = node.return;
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

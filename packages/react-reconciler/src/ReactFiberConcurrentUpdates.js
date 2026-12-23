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
import {NoMode, ParentsMarkedMode} from './ReactTypeOfMode';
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
// the tree that the next render of its root starts from. The updates of other
// roots stay in the list.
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

// A class that updates something while it renders adds that to the queue right away, so it
// has no update in here. If the same render applied it, there's nothing left to do.
function isStillWaiting({queue, update}: WaitingUpdate): boolean {
  return update !== null || queue === null || queue.pending !== null;
}

// If many components update at once, most of their parents are the same. So an update stops
// at a parent that one before it with the same lane has marked. That's only for the updates
// that one loop adds to their queues, because nothing renders or commits in there. Outside
// of it, a parent that has a lane says nothing about those above it, for example around
// something that's hidden or suspended.
//
// With only a few updates, marking costs more than it saves. The same is true if each of them
// has mostly parents of its own.
const MAX_UPDATES_WITHOUT_MARKS = 8;
let markedParents: Array<Fiber> = [];
// Whether one of the updates was in a hidden tree. Then others may be too.
let didFindHiddenTree = false;

function forgetMarkedParents(): void {
  for (let i = 0; i < markedParents.length; i++) {
    markedParents[i].mode &= ~ParentsMarkedMode;
  }
  markedParents = [];
  didFindHiddenTree = false;
}

// Returns the closest one that contains both, or null if that's only the root. If a render
// that was given up left other parents, it can also be null, or one further up.
function getCommonParent(a: Fiber, b: Fiber): Fiber | null {
  let node: Fiber | null = b;
  while (node !== null && node !== a) {
    node = node.return;
  }
  if (node === null) {
    // Both go up, and then once more from where the other one began. So they have come equally
    // far when they get to the same parent.
    node = a;
    let other: Fiber | null = b;
    while (node !== other) {
      node = node === null ? b : node.return;
      other = other === null ? a : other.return;
    }
  }
  return node === null || node.return === null ? null : getPermanentFiber(node);
}

// Returns the closest one that contains everything that was updated in this root. If that's
// one component, it's the component itself.
export function getOnlyUpdatedFiber(
  root: FiberRoot,
  // If all other work is in here.
  otherWork: Fiber | null,
): Fiber | null {
  let updatedFiber: Fiber | null = otherWork;
  let next = firstWaitingUpdate;
  while (next !== null) {
    if ((next.root === null || next.root === root) && isStillWaiting(next)) {
      const {fiber} = next;
      if (updatedFiber === null) {
        updatedFiber = fiber;
      } else if (updatedFiber !== fiber) {
        updatedFiber = getCommonParent(updatedFiber, fiber);
        if (updatedFiber === null) {
          return null;
        }
      }
    }
    next = next.next;
  }
  return updatedFiber;
}

export function finishQueueingConcurrentUpdates(root: FiberRoot): void {
  if (queuedLanes.size !== 0) {
    queuedLanes.clear();
  }
  lastQueued = null;
  let next = firstWaitingUpdate;
  firstWaitingUpdate = lastWaitingUpdate = null;
  let previousLane: Lane = NoLane;
  let updatesWithLane = 0;
  let parentsOfFirst = 0;
  while (next !== null) {
    const waitingUpdate: WaitingUpdate = next;
    const {fiber, queue, update, lane} = waitingUpdate;
    next = waitingUpdate.next;
    if (waitingUpdate.root !== null && waitingUpdate.root !== root) {
      waitingUpdate.next = null;
      addWaitingUpdate(waitingUpdate);
      continue;
    }
    if (!isStillWaiting(waitingUpdate)) {
      continue;
    }
    if (queue !== null && update !== null) {
      addPendingUpdate(queue, update);
    }
    if (lane !== NoLane) {
      if (lane !== previousLane) {
        previousLane = lane;
        updatesWithLane = 0;
        if (markedParents.length !== 0) {
          forgetMarkedParents();
        }
      }
      if (++updatesWithLane <= MAX_UPDATES_WITHOUT_MARKS) {
        markUpdateLaneFromFiberToRoot(fiber, update, lane, null);
        continue;
      }
      markUpdateLaneFromFiberToRoot(fiber, update, lane, waitingUpdate.root);
      const updatesWithMarks = updatesWithLane - MAX_UPDATES_WITHOUT_MARKS;
      if (updatesWithMarks === 1) {
        parentsOfFirst = markedParents.length;
      } else if (
        markedParents.length * 2 >
        parentsOfFirst * (updatesWithMarks + 2)
      ) {
        updatesWithLane = -Infinity;
      }
    }
  }
  if (markedParents.length !== 0) {
    forgetMarkedParents();
  }
}

// The lanes of each fiber's updates up to the last one that was looked at, so that looking
// for one doesn't go through all of them each time. Usually there are none.
const queuedLanes: Map<Fiber, Lanes> = new Map();
let lastQueued: WaitingUpdate | null = null;

// The lanes of this node's updates that wait to be added to its queue.
export function getQueuedLanes(fiber: Fiber): Lanes {
  return firstWaitingUpdate === null ? NoLanes : findQueuedLanes(fiber);
}

/** @noinline */
function findQueuedLanes(fiber: Fiber): Lanes {
  let next = lastQueued === null ? firstWaitingUpdate : lastQueued.next;
  while (next !== null) {
    if (isStillWaiting(next)) {
      const lanes = queuedLanes.get(next.fiber) || NoLanes;
      queuedLanes.set(next.fiber, mergeLanes(lanes, next.lane));
    }
    lastQueued = next;
    next = next.next;
  }
  return queuedLanes.get(fiber) || NoLanes;
}

// The lanes of the updates of this root that are waiting to be added to their
// queues.
export function getConcurrentlyUpdatedLanesForRoot(root: FiberRoot): Lanes {
  let lanes = NoLanes;
  let waitingUpdate = firstWaitingUpdate;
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
  addWaitingUpdate(waitingUpdate);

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
  markUpdateLaneFromFiberToRoot(sourceFiber, null, lane, null);
  // This render may still clear those lanes when it commits.
  const fiber = getPermanentFiber(sourceFiber);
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

function isInHiddenTree(fiber: Fiber): boolean {
  let node: Fiber | null = fiber;
  while (node !== null) {
    const permanent = getPermanentFiber(node);
    if (permanent.tag === OffscreenComponent && isHiddenBoundary(permanent)) {
      return true;
    }
    node = permanent.return;
  }
  return false;
}

// A component that has no fiber scheduled a deferred render.
export function markDeferredLaneFromFiberToRoot(
  fiber: Fiber,
  lane: Lane,
): void {
  markUpdateLaneFromFiberToRoot(fiber, null, lane, null);
}

// With the root that the update is for, this stops at a parent that was marked already.
function markUpdateLaneFromFiberToRoot(
  updatedFiber: Fiber,
  update: StateUpdate<any, any> | null,
  lane: Lane,
  rootOfMarkedParents: FiberRoot | null,
): void {
  const sourceFiber = getPermanentFiber(updatedFiber);
  // Update the source fiber's lanes
  addLanesToNode(sourceFiber, lane);
  // Walk the parent path to the root and update the child lanes.
  let root = rootOfMarkedParents;
  let isHidden = false;
  let parentOrPausedParent = sourceFiber.return;
  let node = sourceFiber;
  while (parentOrPausedParent !== null) {
    const parent = getPermanentFiber(parentOrPausedParent);
    markChildWithWork(parent, node);
    if (rootOfMarkedParents !== null) {
      if ((parent.mode & ParentsMarkedMode) !== NoMode) {
        if (didFindHiddenTree && update !== null) {
          isHidden = isHidden || isInHiddenTree(parent);
        }
        break;
      }
      parent.mode |= ParentsMarkedMode;
      markedParents.push(parent);
    }
    addChildLanesToNode(parent, lane);

    if (parent.tag === OffscreenComponent && isHiddenBoundary(parent)) {
      isHidden = true;
      if (rootOfMarkedParents !== null) {
        didFindHiddenTree = true;
      }
    }

    node = parent;
    parentOrPausedParent = parent.return;
  }

  if (parentOrPausedParent === null) {
    // It may be unmounted.
    root = node.tag === HostRoot ? (node.stateNode as FiberRoot) : null;
  }
  if (root !== null) {
    markUpdatedWhilePaused(root, sourceFiber);
    if (isHidden && update !== null) {
      markHiddenUpdate(root, update, lane);
    }
  }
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

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// The state of useState, useReducer, useOptimistic, classes and roots changes in the
// same way: updates wait in a queue, and a render applies those that are in its lanes.
//
// Prioritization
// --------------
//
// Updates are not sorted by priority, but by insertion; new updates are always
// appended to the end of the list.
//
// The priority is still important, though. When processing the update queue
// during the render phase, only the updates with sufficient priority are
// included in the result. If we skip an update because it has insufficient
// priority, it remains in the queue to be processed later, during a lower
// priority render. Crucially, all updates subsequent to a skipped update also
// remain in the queue *regardless of their priority*. That means high priority
// updates are sometimes processed twice, at two separate priorities. We also
// keep track of a base state, that represents the state before the first
// update in the queue is applied.
//
// For example:
//
//   Given a base state of '', and the following queue of updates
//
//     A1 - B2 - C1 - D2
//
//   where the number indicates the priority, and the update is applied to the
//   previous state by appending a letter, React will process these updates as
//   two separate renders, one per distinct priority level:
//
//   First render, at priority 1:
//     Base state: ''
//     Updates: [A1, C1]
//     Result state: 'AC'
//
//   Second render, at priority 2:
//     Base state: 'A'            <-  The base state does not include C1,
//                                    because B2 was skipped.
//     Updates: [B2, C1, D2]      <-  C1 was rebased on top of B2
//     Result state: 'ABCD'
//
// Because we process updates in insertion order, and rebase high priority
// updates when preceding updates are skipped, the final result is deterministic
// regardless of priority. Intermediate state may vary according to system
// resources, but the final state is always the same.

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';
import type {ScheduledGesture} from './ReactFiberGestureScheduler';

import {enableGestureTransition} from 'shared/ReactFeatureFlags';
import assign from 'shared/assign';
import is from 'shared/objectIs';

import {
  NoLane,
  NoLanes,
  SyncLane,
  OffscreenLane,
  GestureLane,
  isGestureRender,
  isSubsetOfLanes,
  mergeLanes,
  removeLanes,
  intersectLanes,
  isTransitionLane,
  markRootEntangled,
} from './ReactFiberLane';
import {
  getWorkInProgressRoot,
  isHiddenUpdateInRender,
  markSkippedUpdateLanes,
} from './ReactFiberWorkLoop';
import {getConcurrentlyUpdatedLanesForRoot} from './ReactFiberConcurrentUpdates';
import {
  peekEntangledActionLane,
  peekEntangledActionThenable,
} from './ReactFiberAsyncAction';

export type StateUpdate<S, A> = {
  lane: Lane,
  revertLane: Lane,
  gesture: null | ScheduledGesture, // enableGestureTransition
  action: A,
  hasEagerState: boolean,
  eagerState: S | null,
};

// What a fiber and its work-in-progress have in common.
export type StateQueue<S, A> = {
  // The updates that no render has seen yet.
  pending: Array<StateUpdate<S, A>> | null,
  lanes: Lanes,
  ...
};

// These lists are never changed once they're in here, so the current state and the
// work-in-progress can have the same one.
export type QueuedState<S, A> = {
  baseState: S,
  baseQueue: Array<StateUpdate<S, A>> | null,
  queue: any,
  ...
};

export type BasicStateAction<S> = (S => S) | S;

export function basicStateReducer<S>(state: S, action: BasicStateAction<S>): S {
  // $FlowFixMe[incompatible-use]: Flow doesn't like mixed types
  return typeof action === 'function' ? action(state) : action;
}

export function createStateUpdate<S, A>(
  lane: Lane,
  action: A,
): StateUpdate<S, A> {
  return {
    lane,
    revertLane: NoLane,
    gesture: null,
    action,
    hasEagerState: false,
    eagerState: null,
  };
}

export function addPendingUpdate<S, A>(
  queue: StateQueue<S, A>,
  update: StateUpdate<S, A>,
): void {
  if (queue.pending === null) {
    queue.pending = [update];
  } else {
    queue.pending.push(update);
  }
}

export function addBaseUpdates<S, A>(
  state: QueuedState<S, A>,
  updates: Array<StateUpdate<S, A>>,
): void {
  state.baseQueue =
    state.baseQueue === null ? updates : state.baseQueue.concat(updates);
}

export function hasUpdates(state: QueuedState<any, any>): boolean {
  return state.baseQueue !== null || state.queue.pending !== null;
}

// The lanes of the updates that were dispatched to this root during this
// render. They are waiting to be added to their queues.
export function getLanesUpdatedDuringRender(): Lanes {
  const root = getWorkInProgressRoot();
  return root !== null ? getConcurrentlyUpdatedLanesForRoot(root) : NoLanes;
}

// The lane of the update that a reducer is called for. It's NoLane if an earlier
// render already showed it, and has the OffscreenLane if it was made while the tree
// was hidden.
export let laneOfAppliedUpdate: Lane = NoLane;

// Whether the component being rendered skipped an update, or applied one that
// changed the state. Used by bailoutHooks.
export let didSkipUpdateOrChangeState: boolean = false;

export function resetDidSkipUpdateOrChangeState(): void {
  didSkipUpdateOrChangeState = false;
}

let didReadFromEntangledAsyncAction: boolean = false;

export function resetDidReadFromEntangledAsyncAction(): void {
  didReadFromEntangledAsyncAction = false;
}

// Each call site calls this individually, because it can only suspend once
// everything that's reset when it unwinds is on the stack.
export function suspendIfUpdateReadFromEntangledAsyncAction(): void {
  // Check if this update is part of a pending async action. If so, we'll
  // need to suspend until the action has finished, so that it's batched
  // together with future updates in the same action.
  // TODO: Once we support hooks inside useMemo (or an equivalent
  // memoization boundary like Forget), hoist this logic so that it only
  // suspends if the memo boundary produces a new value.
  if (didReadFromEntangledAsyncAction) {
    suspendUntilEntangledActionFinishes();
  }
}

function suspendUntilEntangledActionFinishes(): void {
  const entangledActionThenable = peekEntangledActionThenable();
  if (entangledActionThenable !== null) {
    // TODO: Instead of the throwing the thenable directly, throw a
    // special object like `use` does so we can detect if it's captured
    // by userspace.
    throw entangledActionThenable;
  }
}

// Returns the new state. If there's a current state, new updates are added to its list
// too, because this render may be thrown away.
export function applyUpdates<S, A>(
  workInProgress: Fiber,
  state: QueuedState<S, A>,
  current: QueuedState<S, A> | null,
  reducer: (S, A) => S,
  renderLanes: Lanes,
): S {
  const queue = state.queue;
  const pending = queue.pending;
  if (pending !== null) {
    queue.pending = null;
    addBaseUpdates(state, pending);
    if (current !== null) {
      addBaseUpdates(current, pending);
    }
  }

  let newState = state.baseState;
  const updates = state.baseQueue;
  if (updates === null) {
    // `queue.lanes` is used for entangling transitions. We can set it back to
    // zero once the queue is empty. Keep the lanes of updates that were
    // dispatched during this render. Those may be for this queue, and they
    // are not in it yet: they are added later. If there's no current state, this
    // may be another pass of the render that applied them.
    if (current !== null) {
      queue.lanes = intersectLanes(queue.lanes, getLanesUpdatedDuringRender());
    }
    return newState;
  }

  let newBaseState = newState;
  let newBaseQueue: Array<StateUpdate<S, A>> | null = null;
  // Whether we applied every update, and none of them changed the state.
  let didNothing = true;
  for (let i = 0; i < updates.length; i++) {
    const update = updates[i];
    // An extra OffscreenLane bit is added to updates that were made to
    // a hidden tree, so that we can distinguish them from updates that were
    // already there when the tree was hidden.
    const updateLane = removeLanes(update.lane, OffscreenLane);
    const isHiddenUpdate = updateLane !== update.lane;
    const revertLane = update.revertLane;

    // Check if this update was made while the tree was hidden. If so, then
    // it's not a "base" update and we should disregard the extra base lanes
    // that were added to renderLanes when we entered the Offscreen tree. We
    // should not disregard the lanes that are entangled with the lanes we
    // started working on at the root: those are being rendered, too.
    let shouldSkipUpdate = isHiddenUpdate
      ? !isHiddenUpdateInRender(updateLane)
      : !isSubsetOfLanes(renderLanes, updateLane);

    if (enableGestureTransition && updateLane === GestureLane) {
      // This is a gesture optimistic update. It should only be considered as part of the
      // rendered state while rendering the gesture lane and if the rendering the associated
      // ScheduledGesture.
      const scheduledGesture = update.gesture;
      if (scheduledGesture !== null) {
        if (scheduledGesture.count === 0 && !scheduledGesture.committing) {
          // This gesture has already been cancelled. We can clean up this update.
          didNothing = false;
          continue;
        } else if (!isGestureRender(renderLanes)) {
          shouldSkipUpdate = true;
        } else {
          const root: FiberRoot | null = getWorkInProgressRoot();
          if (root === null) {
            throw new Error(
              'Expected a work-in-progress root. This is a bug in React. Please file an issue.',
            );
          }
          // We assume that the currently rendering gesture is the one first in the queue.
          shouldSkipUpdate = root.pendingGestures !== scheduledGesture;
        }
      }
    }

    if (
      revertLane !== NoLane &&
      (!shouldSkipUpdate || updateLane === SyncLane) &&
      isSubsetOfLanes(renderLanes, revertLane)
    ) {
      // The transition that this optimistic update is associated with
      // has finished. Pretend the update doesn't exist by skipping
      // over it. We also get here if it was never shown, because the render that
      // applied it was thrown away.
      //
      // Check if this update is part of a pending async action. If so,
      // we can't revert it yet. Suspend until the action has finished.
      // We do this even if reverting would not change the state now:
      // the update has to stay in the queue, because the passthrough
      // may change before the action has finished.
      if (revertLane === peekEntangledActionLane()) {
        suspendUntilEntangledActionFinishes();
      }
      didNothing = false;
      continue;
    }

    // If the priority is insufficient, skip this update. An optimistic update that we
    // apply also has to stay in the queue, so it can be either reverted or rebased in a
    // subsequent render.
    const remainingLane = shouldSkipUpdate ? updateLane : revertLane;
    if (remainingLane !== NoLane) {
      if (newBaseQueue === null) {
        // This is the first one that stays, so the previous state is the new base
        // state.
        newBaseQueue = [];
        newBaseState = newState;
      }
      // Update the remaining priority in the queue.
      // TODO: Don't need to accumulate this. Instead, we can remove
      // renderLanes from the original lanes.
      workInProgress.lanes = mergeLanes(workInProgress.lanes, remainingLane);
      markSkippedUpdateLanes(remainingLane);
    }
    if (newBaseQueue !== null) {
      newBaseQueue.push(
        assign(
          {},
          update,
          shouldSkipUpdate
            ? {lane: updateLane}
            : // This update is going to be committed so we never want uncommit
              // it. Using NoLane works because 0 is a subset of all bitmasks, so
              // this will never be skipped by the check above. It's also no longer
              // a gesture update.
              {lane: NoLane, gesture: null},
        ),
      );
    }
    if (shouldSkipUpdate) {
      didNothing = false;
      continue;
    }

    // Check if this update is part of a pending async action. If so,
    // we'll need to suspend until the action has finished, so that it's
    // batched together with future updates in the same action.
    if (revertLane === NoLane && updateLane === peekEntangledActionLane()) {
      didReadFromEntangledAsyncAction = true;
    }

    // Process this update.
    const prevState = newState;
    laneOfAppliedUpdate = update.lane;
    newState = update.hasEagerState
      ? // If this update is a state update (not a reducer) and was processed eagerly,
        // we can use the eagerly computed state
        (update.eagerState as any as S)
      : reducer(newState, update.action);
    // Track whether this update changed the state. An action for a
    // reducer that can change between renders always counts as a change:
    // a later render may apply it with a different reducer. So does an
    // optimistic update: it stays in the queue until it is reverted, and
    // a later render may apply it to a different state.
    if (
      revertLane !== NoLane ||
      queue.lastRenderedReducer !== basicStateReducer ||
      !is(prevState, newState)
    ) {
      didNothing = false;
    }
  }

  if (!didNothing) {
    didSkipUpdateOrChangeState = true;
  } else if (current !== null) {
    // These updates are done, even if this render is thrown away: whenever a later
    // render applied them, it would apply them to the same state, and they would
    // do nothing again. Remove them from the current hook now, so that
    // bailoutHooks can remove their lanes from the current fiber. A lane
    // leaves a fiber only together with its updates.
    current.baseQueue = null;
  }

  state.baseState = newBaseQueue === null ? newState : newBaseState;
  state.baseQueue = newBaseQueue;
  return newState;
}

// If there are already updates in this queue that are part of a transition, the new one
// has to finish in the same render.
export function entangleTransitionUpdate(
  root: FiberRoot,
  queue: StateQueue<any, any>,
  lane: Lane,
): void {
  if (isTransitionLane(lane)) {
    let queueLanes = queue.lanes;

    // If any entangled lanes are no longer pending on the root, then they
    // must have finished. We can remove them from the shared queue, which
    // represents a superset of the actually pending lanes. In some cases we
    // may entangle more than we need to, but that's OK. In fact it's worse if
    // we *don't* entangle when we should.
    queueLanes = intersectLanes(queueLanes, root.pendingLanes);

    // Entangle the new transition lane with the other transition lanes.
    const newQueueLanes = mergeLanes(queueLanes, lane);
    queue.lanes = newQueueLanes;
    // Even if queue.lanes already include lane, we don't know for certain if
    // the lane finished since the last time we entangled it. So we need to
    // entangle it again, just to be sure.
    markRootEntangled(root, newQueueLanes);
  }
}

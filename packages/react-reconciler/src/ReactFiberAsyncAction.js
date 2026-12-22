/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {
  Thenable,
  FulfilledThenable,
  RejectedThenable,
} from 'shared/ReactTypes';
import type {FiberRoot} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';
import type {Transition} from 'react/src/ReactStartTransition';

import {requestTransitionLane} from './ReactFiberRootScheduler';
import {
  NoLanes,
  addLaneToQueue,
  combineLanes,
  finishActionInLane,
  includesSomeLane,
  isTransitionLane,
  lanesOfRunningActions,
  markRootEntangled,
  pickArbitraryLane,
  startActionInLane,
} from './ReactFiberLane';
import {
  hasScheduledTransitionWork,
  clearAsyncTransitionTimer,
} from './ReactProfilerTimer';
import {
  enableComponentPerformanceTrack,
  enableProfilerTimer,
  enableDefaultTransitionIndicator,
} from 'shared/ReactFeatureFlags';

import noop from 'shared/noop';
import reportGlobalError from 'shared/reportGlobalError';

// Updates that are part of an async action are held until the action has
// finished, so that they are all shown at once. The lane of the updates counts
// the actions that are running in it. See LaneGroup.
//
// Two actions are independent if they started in different events: an update in
// an event handler can't be part of an action that was already running. But
// when an update is scheduled outside of an event, like after an `await`, we
// can't tell which of the running actions it is part of without a mechanism
// like AsyncContext. So we combine the lanes of all the actions that are
// running at that point, and they finish when the last of them does. See
// requestTransitionLane. The exception is an update that uses the function
// returned by useTransition, while an action that was started with the same
// function is running. Then we know that it's a part of that one. A compiler can
// also tell us which action continues. See ReactCompilerRuntime.
//
// Updates in the same queue have to be applied in order. So if a transition
// updates a queue that is waiting for an action, it waits for it, too. See
// entangleTransitionsOfQueue.

// Track the default indicator for every root. undefined means we haven't
// had any roots registered yet. null means there's more than one callback.
// If there's more than one callback we bailout to not supporting isomorphic
// default indicators.
let isomorphicDefaultTransitionIndicator:
  | void
  | null
  | (() => void | (() => void)) = undefined;
// The clean up function for the currently running indicator.
let pendingIsomorphicIndicator: null | (() => void) = null;
// The number of roots that have pending Transitions that depend on the
// started isomorphic indicator.
let pendingEntangledRoots: number = 0;

// The lanes of running actions that nothing on the screen shows, so that we have
// to show the default indicator (enableDefaultTransitionIndicator only).
let lanesThatNeedIndicator: Lanes = NoLanes;

// Holds the updates in the current transition lane until the action finishes.
export function entangleAsyncAction<S>(
  transition: Transition,
  thenable: Thenable<S>,
): void {
  const lane = requestTransitionLane(transition);
  if (
    enableDefaultTransitionIndicator &&
    !includesSomeLane(lanesOfRunningActions, lane)
  ) {
    lanesThatNeedIndicator |= lane;
  }
  const instance = startActionInLane(lane);
  // This is how we find the lane if the action continues after an `await`.
  addLaneToQueue(transition, lane, NoLanes);
  const onActionFinish = () => {
    const finishedLanes = finishActionInLane(instance);
    if (finishedLanes !== NoLanes) {
      if (
        enableProfilerTimer &&
        enableComponentPerformanceTrack &&
        lanesOfRunningActions === NoLanes &&
        !hasScheduledTransitionWork()
      ) {
        // If we have received no updates since we started the entangled Actions
        // that means it didn't lead to a Transition being rendered. We need to
        // clear the timer so that if we start another entangled sequence we use
        // the next start timer instead of appearing like we were blocked the
        // whole time. We currently don't log a track for Actions that don't
        // render a Transition.
        clearAsyncTransitionTimer();
      }
      lanesThatNeedIndicator &= ~finishedLanes;
      stopIsomorphicDefaultIndicatorIfNotNeeded();
    }
  };
  thenable.then(onActionFinish, onActionFinish);
}

// Returns a lane for an update that may be part of any action that is running,
// or NoLane if there are none. Since we can't tell which one, none of them can
// be shown before the others from now on.
export function joinRunningActions(): Lane {
  if (lanesOfRunningActions !== NoLanes) {
    combineLanes(lanesOfRunningActions);
  }
  return pickArbitraryLane(lanesOfRunningActions);
}

// Updates in the same queue have to be applied in order, so a transition can't
// be shown before earlier ones that updated the same queue. The caller has
// already scheduled the update on the root.
export function entangleTransitionsOfQueue(
  root: FiberRoot,
  queue: interface {},
  lane: Lane,
): void {
  if (!isTransitionLane(lane)) {
    return;
  }
  // The lane of an action may not be pending on the root if the queue is in a
  // hidden tree.
  const lanesOfQueue = addLaneToQueue(
    queue,
    lane,
    root.pendingLanes | lanesOfRunningActions,
  );
  if (lanesOfQueue !== lane) {
    if (includesSomeLane(lanesOfQueue, lanesOfRunningActions)) {
      combineLanes(lanesOfQueue);
    } else {
      markRootEntangled(root, lanesOfQueue);
    }
  }
}

export function chainThenableValue<T>(
  thenable: Thenable<T>,
  result: T,
): Thenable<T> {
  // Equivalent to: Promise.resolve(thenable).then(() => result), except we can
  // cheat a bit since we know that that this thenable is only ever consumed
  // by React.
  //
  // We don't technically require promise support on the client yet, hence this
  // extra code.
  const thenableWithOverride: Thenable<T> = {
    status: 'pending',
    value: null,
    reason: null,
    then(resolve: T => mixed) {
      // This also works if it settled already. It comes after the listeners
      // below, so the status is set by then.
      //
      // This is a perf hack where we call the `onFulfill` ping function instead
      // of `onReject`, because we know that React is the only consumer of these
      // promises, and it passes the same listener to both. We also know that it
      // will read the result directly off the fields.
      thenable.then(resolve as any, resolve as any);
    },
  };
  thenable.then(
    (value: T) => {
      const fulfilledThenable: FulfilledThenable<T> =
        thenableWithOverride as any;
      fulfilledThenable.status = 'fulfilled';
      fulfilledThenable.value = result;
    },
    error => {
      const rejectedThenable: RejectedThenable<T> = thenableWithOverride as any;
      rejectedThenable.status = 'rejected';
      rejectedThenable.reason = error;
    },
  );
  return thenableWithOverride;
}

export function registerDefaultIndicator(
  onDefaultTransitionIndicator: () => void | (() => void),
): void {
  if (!enableDefaultTransitionIndicator) {
    return;
  }
  if (isomorphicDefaultTransitionIndicator === undefined) {
    isomorphicDefaultTransitionIndicator = onDefaultTransitionIndicator;
  } else if (
    isomorphicDefaultTransitionIndicator !== onDefaultTransitionIndicator
  ) {
    isomorphicDefaultTransitionIndicator = null;
    // Stop any on-going indicator since it's now ambiguous.
    stopIsomorphicDefaultIndicator();
  }
}

export function startIsomorphicDefaultIndicatorIfNeeded() {
  if (!enableDefaultTransitionIndicator) {
    return;
  }
  if (lanesThatNeedIndicator === NoLanes) {
    return;
  }
  if (
    isomorphicDefaultTransitionIndicator != null &&
    pendingIsomorphicIndicator === null
  ) {
    try {
      pendingIsomorphicIndicator =
        isomorphicDefaultTransitionIndicator() || noop;
    } catch (x) {
      pendingIsomorphicIndicator = noop;
      reportGlobalError(x);
    }
  }
}

function stopIsomorphicDefaultIndicator() {
  if (!enableDefaultTransitionIndicator) {
    return;
  }
  if (pendingIsomorphicIndicator !== null) {
    const cleanup = pendingIsomorphicIndicator;
    pendingIsomorphicIndicator = null;
    cleanup();
  }
}

function releaseIsomorphicIndicator() {
  pendingEntangledRoots--;
  stopIsomorphicDefaultIndicatorIfNotNeeded();
}

function stopIsomorphicDefaultIndicatorIfNotNeeded() {
  if (pendingEntangledRoots === 0 && lanesThatNeedIndicator === NoLanes) {
    stopIsomorphicDefaultIndicator();
  }
}

export function hasOngoingIsomorphicIndicator(): boolean {
  return pendingIsomorphicIndicator !== null;
}

export function retainIsomorphicIndicator(): () => void {
  pendingEntangledRoots++;
  return releaseIsomorphicIndicator;
}

export function markIsomorphicIndicatorHandled(lanes: Lanes): void {
  lanesThatNeedIndicator &= ~lanes;
}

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
  NoLane,
  NoLanes,
  addLaneToQueue,
  combineLanes,
  holdLanes,
  isTransitionLane,
  markRootEntangled,
  pickArbitraryLane,
  releaseLanes,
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
// finished, so that they are all shown at once. Each async action has a scope,
// identified by the lane of its updates.
//
// Two actions are independent if they started in different events: an update in
// an event handler can't be part of an action that was already running. But
// when an update is scheduled outside of an event, like after an `await`, we
// can't tell which of the running actions it is part of without a mechanism
// like AsyncContext. So we entangle all the actions that are running at that
// point into one group, which finishes when the last of them does. See
// requestTransitionLane.
//
// Updates in the same queue have to be applied in order. So if a transition
// updates a queue that is waiting for an action, it joins the group, too. See
// entangleTransitionsOfQueue.
export type AsyncActionScope = {
  +lane: Lane,
  // Resolves when the group that the scope is in has finished. It does not
  // resolve to a particular value because it's only used for suspending the UI
  // until then.
  +thenable: Thenable<void>,
  +listeners: Array<() => mixed>,
  group: AsyncActionGroup,
  // Whether nothing on the screen shows that the action is running, so that we
  // have to show the default indicator (enableDefaultTransitionIndicator only).
  needsIndicator: boolean,
};

type AsyncActionGroup = {
  // The number of actions in the group that are still running.
  pendingCount: number,
};

// The scopes of all the groups that haven't finished, oldest first.
let pendingScopes: Array<AsyncActionScope> = [];
let pendingScopeLanes: Lanes = NoLanes;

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

function getPendingScope(lane: Lane): AsyncActionScope | null {
  if ((pendingScopeLanes & lane) !== NoLanes) {
    for (let i = 0; i < pendingScopes.length; i++) {
      const scope = pendingScopes[i];
      if (scope.lane === lane) {
        return scope;
      }
    }
  }
  return null;
}

function createScope(lane: Lane, isAction: boolean): AsyncActionScope {
  const listeners: Array<() => mixed> = [];
  const thenable: Thenable<void> = {
    status: 'pending',
    value: undefined,
    then(resolve: void => mixed) {
      listeners.push(resolve);
    },
  };
  holdLanes(lane);
  const scope: AsyncActionScope = {
    lane,
    thenable,
    listeners,
    group: {pendingCount: 0},
    needsIndicator: enableDefaultTransitionIndicator && isAction,
  };
  pendingScopes.push(scope);
  pendingScopeLanes |= lane;
  return scope;
}

// Holds the updates in the current transition lane until the action finishes.
export function entangleAsyncAction<S>(
  transition: Transition,
  thenable: Thenable<S>,
): void {
  const lane = requestTransitionLane(transition);
  const scope = getPendingScope(lane) || createScope(lane, true);
  scope.group.pendingCount++;
  const onActionFinish = () => {
    // Read the group now. It may have changed since the action started.
    const group = scope.group;
    if (--group.pendingCount === 0) {
      finishActionGroup(group);
    }
  };
  thenable.then(onActionFinish, onActionFinish);
}

function finishActionGroup(group: AsyncActionGroup): void {
  const finishedScopes = pendingScopes.filter(scope => scope.group === group);
  pendingScopes = pendingScopes.filter(scope => scope.group !== group);
  for (let i = 0; i < finishedScopes.length; i++) {
    const lane = finishedScopes[i].lane;
    pendingScopeLanes &= ~lane;
    releaseLanes(lane);
  }

  if (pendingScopes.length === 0) {
    if (enableProfilerTimer && enableComponentPerformanceTrack) {
      if (!hasScheduledTransitionWork()) {
        // If we have received no updates since we started the entangled Actions
        // that means it didn't lead to a Transition being rendered. We need to
        // clear the timer so that if we start another entangled sequence we use
        // the next start timer instead of appearing like we were blocked the
        // whole time. We currently don't log a track for Actions that don't
        // render a Transition.
        clearAsyncTransitionTimer();
      }
    }
  }
  stopIsomorphicDefaultIndicatorIfNotNeeded();

  // Mark every scope as finished before notifying anyone.
  for (let i = 0; i < finishedScopes.length; i++) {
    const fulfilledThenable: FulfilledThenable<void> = finishedScopes[i]
      .thenable as any;
    fulfilledThenable.status = 'fulfilled';
  }
  for (let i = 0; i < finishedScopes.length; i++) {
    const listeners = finishedScopes[i].listeners;
    for (let j = 0; j < listeners.length; j++) {
      const listener = listeners[j];
      listener();
    }
  }
}

// The lane that joinPendingActions would return.
export function peekPendingActionLane(): Lane {
  return pendingScopes.length === 0 ? NoLane : pendingScopes[0].lane;
}

// Returns a lane for an update that may be part of any action that is running,
// or NoLane if there are none. Since we can't tell which one, none of them can
// be shown before the others from now on.
export function joinPendingActions(): Lane {
  if (pendingScopes.length === 0) {
    return NoLane;
  }
  joinActions(pendingScopeLanes);
  return pendingScopes[0].lane;
}

// None of these lanes can be shown before the others anymore. At least one of
// them is part of an action that is running.
function joinActions(lanesToJoin: Lanes): void {
  let group: AsyncActionGroup | null = null;
  let didJoin = false;
  let lanes = lanesToJoin;
  while (lanes !== NoLanes) {
    const lane = pickArbitraryLane(lanes);
    lanes &= ~lane;
    const scope = getPendingScope(lane) || createScope(lane, false);
    const otherGroup = scope.group;
    if (group === null) {
      group = otherGroup;
    } else if (otherGroup !== group) {
      didJoin = true;
      group.pendingCount += otherGroup.pendingCount;
      for (let i = 0; i < pendingScopes.length; i++) {
        if (pendingScopes[i].group === otherGroup) {
          pendingScopes[i].group = group;
        }
      }
    }
  }
  if (didJoin) {
    combineLanes(lanesToJoin);
  }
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
    root.pendingLanes | pendingScopeLanes,
  );
  if (lanesOfQueue !== lane) {
    if ((lanesOfQueue & pendingScopeLanes) !== NoLanes) {
      joinActions(lanesOfQueue);
    } else {
      markRootEntangled(root, lanesOfQueue);
    }
  }
}

// If the lane is part of an action that hasn't finished, returns a thenable to
// suspend on until it has.
export function peekPendingActionThenable(lane: Lane): Thenable<void> | null {
  const scope = getPendingScope(lane);
  return scope === null ? null : scope.thenable;
}

export function getPendingActionScopes(): Array<AsyncActionScope> {
  return pendingScopes;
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
  const listeners = [];
  const thenableWithOverride: Thenable<T> = {
    status: 'pending',
    value: null,
    reason: null,
    then(resolve: T => mixed) {
      listeners.push(resolve);
    },
  };
  thenable.then(
    (value: T) => {
      const fulfilledThenable: FulfilledThenable<T> =
        thenableWithOverride as any;
      fulfilledThenable.status = 'fulfilled';
      fulfilledThenable.value = result;
      for (let i = 0; i < listeners.length; i++) {
        const listener = listeners[i];
        listener(result);
      }
    },
    error => {
      const rejectedThenable: RejectedThenable<T> = thenableWithOverride as any;
      rejectedThenable.status = 'rejected';
      rejectedThenable.reason = error;
      for (let i = 0; i < listeners.length; i++) {
        const listener = listeners[i];
        // This is a perf hack where we call the `onFulfill` ping function
        // instead of `onReject`, because we know that React is the only
        // consumer of these promises, and it passes the same listener to both.
        // We also know that it will read the error directly off the
        // `.reason` field.
        listener(undefined as any);
      }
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
  if (!pendingScopes.some(scope => scope.needsIndicator)) {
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
  if (
    pendingEntangledRoots === 0 &&
    !pendingScopes.some(scope => scope.needsIndicator)
  ) {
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
  for (let i = 0; i < pendingScopes.length; i++) {
    const scope = pendingScopes[i];
    if ((scope.lane & lanes) !== NoLanes) {
      scope.needsIndicator = false;
    }
  }
}

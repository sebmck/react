/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lanes, Lane} from './ReactFiberLane';
import type {StateUpdates} from './ReactFiberStateQueue';

import {
  getFiberUpdateQueue,
  setFiberUpdateQueue,
} from './ReactFiberPermanentFiber';
import {
  NoLane,
  NoLanes,
  OffscreenLane,
  includesSomeLane,
  isTransitionLane,
} from './ReactFiberLane';
import {
  addBaseUpdates,
  addPendingUpdate,
  applyUpdates,
  createStateUpdate,
  hasUpdates,
  laneOfAppliedUpdate,
  resetDidReadFromEntangledAsyncAction,
} from './ReactFiberStateQueue';
import {
  enterDisallowedContextReadInDEV,
  exitDisallowedContextReadInDEV,
} from './ReactFiberNewContext';
import {
  Callback,
  Visibility,
  ShouldCapture,
  DidCapture,
} from './ReactFiberFlags';
import getComponentNameFromFiber from './getComponentNameFromFiber';

import {StrictLegacyMode} from './ReactTypeOfMode';
import {
  isUnsafeClassRenderPhaseUpdate,
  scheduleUpdateOnFiber,
} from './ReactFiberWorkLoop';
import {
  enqueueConcurrentUpdate,
  unsafe_markUpdateLaneFromFiberToRoot,
} from './ReactFiberConcurrentUpdates';
import {setIsStrictModeForDevtools} from './ReactFiberDevToolsHook';

import assign from 'shared/assign';
import {entangleTransitionsOfQueue} from './ReactFiberAsyncAction';

export type ClassUpdate = {
  tag: 0 | 1 | 2 | 3,
  payload: any,
  callback: (() => mixed) | null,
};

type ClassStateQueue<State> = {
  pending: StateUpdates<State, ClassUpdate> | null,
  hiddenCallbacks: Array<() => mixed> | null,
};

export type ClassUpdateQueue<State> = {
  baseState: State,
  baseQueue: StateUpdates<State, ClassUpdate> | null,
  queue: ClassStateQueue<State>,
  callbacks: Array<() => mixed> | null,
};

export const UpdateState = 0;
export const ReplaceState = 1;
export const ForceUpdate = 2;
export const CaptureUpdate = 3;

// Global state that is reset at the beginning of calling `processUpdateQueue`.
// It should only be read right after calling `processUpdateQueue`, via
// `checkHasForceUpdateAfterProcessing`.
let hasForceUpdate = false;

let didWarnUpdateInsideUpdate;
let currentlyProcessingQueue: ?ClassStateQueue<any>;
export let resetCurrentlyProcessingQueue: () => void;
if (__DEV__) {
  didWarnUpdateInsideUpdate = false;
  currentlyProcessingQueue = null;
  resetCurrentlyProcessingQueue = () => {
    currentlyProcessingQueue = null;
  };
}

function createUpdateQueue<State>(
  baseState: State,
  baseQueue: StateUpdates<State, ClassUpdate> | null,
  queue: ClassStateQueue<State>,
): ClassUpdateQueue<State> {
  return {baseState, baseQueue, queue, callbacks: null};
}

export function initializeUpdateQueue(fiber: Fiber): void {
  setFiberUpdateQueue(
    fiber,
    createUpdateQueue(fiber.memoizedState, null, {
      pending: null,
      hiddenCallbacks: null,
    }),
  );
}

export function cloneUpdateQueue(
  current: Fiber | null,
  workInProgress: Fiber,
): void {
  // Clone the update queue from current. Unless it's already a clone.
  const queue: ClassUpdateQueue<any> = getFiberUpdateQueue(
    workInProgress,
  ) as any;
  if (current !== null && queue === getFiberUpdateQueue(current)) {
    setFiberUpdateQueue(
      workInProgress,
      createUpdateQueue(queue.baseState, queue.baseQueue, queue.queue),
    );
  }
}

export function createUpdate(): ClassUpdate {
  return {tag: UpdateState, payload: null, callback: null};
}

export function enqueueUpdate(
  fiber: Fiber,
  update: ClassUpdate,
  lane: Lane,
): FiberRoot | null {
  const updateQueue: ClassUpdateQueue<any> | null = getFiberUpdateQueue(
    fiber,
  ) as any;
  if (updateQueue === null) {
    // Only occurs if the fiber has been unmounted.
    return null;
  }

  const queue = updateQueue.queue;
  const stateUpdate = createStateUpdate<any, ClassUpdate>(lane, update);

  if (__DEV__) {
    if (currentlyProcessingQueue === queue && !didWarnUpdateInsideUpdate) {
      const componentName = getComponentNameFromFiber(fiber);
      console.error(
        'An update (setState, replaceState, or forceUpdate) was scheduled ' +
          'from inside an update function. Update functions should be pure, ' +
          'with zero side-effects. Consider using componentDidUpdate or a ' +
          'callback.\n\nPlease update the following component: %s',
        componentName,
      );
      didWarnUpdateInsideUpdate = true;
    }
  }

  if (isUnsafeClassRenderPhaseUpdate(fiber)) {
    // This is an unsafe render phase update. Add directly to the update
    // queue so we can process it immediately during the current render.
    addPendingUpdate(queue, stateUpdate);

    // Update the childLanes even though we're most likely already rendering
    // this fiber. This is for backwards compatibility in the case where you
    // update a different component during render phase than the one that is
    // currently renderings (a pattern that is accompanied by a warning).
    return unsafe_markUpdateLaneFromFiberToRoot(fiber, queue, lane);
  } else {
    return enqueueConcurrentUpdate(fiber, queue, stateUpdate, lane);
  }
}

export function scheduleClassUpdate(
  fiber: Fiber,
  update: ClassUpdate,
  lane: Lane,
): FiberRoot | null {
  const root = enqueueUpdate(fiber, update, lane);
  if (root !== null) {
    scheduleUpdateOnFiber(root, fiber, lane);
    if (isTransitionLane(lane)) {
      entangleTransitionsOfQueue(
        root,
        (getFiberUpdateQueue(fiber) as any as ClassUpdateQueue<any>).queue,
        lane,
      );
    }
  }
  return root;
}

export function enqueueCapturedUpdate(
  workInProgress: Fiber,
  capturedUpdate: ClassUpdate,
  lane: Lane,
) {
  // Captured updates are updates that are thrown by a child during the render
  // phase. They should be discarded if the render is aborted. Therefore,
  // we should only put them on the work-in-progress queue, not the current one.
  //
  // The work-in-progress queue is the same as current if we bailed out on a parent
  // fiber that then captures an error thrown by a child.
  cloneUpdateQueue(workInProgress.alternate, workInProgress);
  addBaseUpdates(
    getFiberUpdateQueue(workInProgress) as any,
    createStateUpdate(lane, capturedUpdate),
  );
}

function getStateFromUpdate<State>(
  workInProgress: Fiber,
  update: ClassUpdate,
  prevState: State,
  nextProps: any,
  instance: any,
): any {
  switch (update.tag) {
    case ReplaceState: {
      const payload = update.payload;
      if (typeof payload === 'function') {
        // Updater function
        if (__DEV__) {
          enterDisallowedContextReadInDEV();
        }
        const nextState = payload.call(instance, prevState, nextProps);
        if (__DEV__) {
          if (workInProgress.mode & StrictLegacyMode) {
            setIsStrictModeForDevtools(true);
            try {
              payload.call(instance, prevState, nextProps);
            } finally {
              setIsStrictModeForDevtools(false);
            }
          }
          exitDisallowedContextReadInDEV();
        }
        return nextState;
      }
      // State object
      return payload;
    }
    case CaptureUpdate: {
      workInProgress.flags =
        (workInProgress.flags & ~ShouldCapture) | DidCapture;
    }
    // Intentional fallthrough
    case UpdateState: {
      const payload = update.payload;
      let partialState;
      if (typeof payload === 'function') {
        // Updater function
        if (__DEV__) {
          enterDisallowedContextReadInDEV();
        }
        partialState = payload.call(instance, prevState, nextProps);
        if (__DEV__) {
          if (workInProgress.mode & StrictLegacyMode) {
            setIsStrictModeForDevtools(true);
            try {
              payload.call(instance, prevState, nextProps);
            } finally {
              setIsStrictModeForDevtools(false);
            }
          }
          exitDisallowedContextReadInDEV();
        }
      } else {
        // Partial state object
        partialState = payload;
      }
      if (partialState === null || partialState === undefined) {
        // Null and undefined are treated as no-ops.
        return prevState;
      }
      // Merge the partial state and the previous state.
      return assign({}, prevState, partialState);
    }
    case ForceUpdate: {
      hasForceUpdate = true;
      return prevState;
    }
  }
  return prevState;
}

export function processUpdateQueue<State>(
  workInProgress: Fiber,
  props: any,
  instance: any,
  renderLanes: Lanes,
): void {
  resetDidReadFromEntangledAsyncAction();
  hasForceUpdate = false;

  // This is always non-null on a ClassComponent or HostRoot
  const updateQueue: ClassUpdateQueue<State> = getFiberUpdateQueue(
    workInProgress,
  ) as any;
  const current = workInProgress.alternate;

  if (__DEV__) {
    currentlyProcessingQueue = updateQueue.queue;
  }

  if (hasUpdates(updateQueue)) {
    workInProgress.lanes = NoLanes;
    do {
      workInProgress.memoizedState = applyUpdates<State, ClassUpdate>(
        workInProgress,
        updateQueue,
        current !== null ? (getFiberUpdateQueue(current) as any) : null,
        (prevState, update) => {
          const callback = update.callback;
          // If an earlier render already showed this update, its callback was called.
          if (callback !== null && laneOfAppliedUpdate !== NoLane) {
            workInProgress.flags |= Callback;
            if (includesSomeLane(laneOfAppliedUpdate, OffscreenLane)) {
              workInProgress.flags |= Visibility;
            }
            if (updateQueue.callbacks === null) {
              updateQueue.callbacks = [callback];
            } else {
              updateQueue.callbacks.push(callback);
            }
          }
          return getStateFromUpdate(
            workInProgress,
            update,
            prevState,
            props,
            instance,
          );
        },
        renderLanes,
        // The reducer above does that.
        false,
      );
      // An update function may have scheduled another update.
    } while (updateQueue.queue.pending !== null);
  }

  if (__DEV__) {
    currentlyProcessingQueue = null;
  }
}

function callCallbacks(
  callbacks: Array<() => mixed> | null,
  context: any,
): void {
  if (callbacks !== null) {
    for (let i = 0; i < callbacks.length; i++) {
      const callback = callbacks[i];
      if (typeof callback !== 'function') {
        throw new Error(
          'Invalid argument passed as callback. Expected a function. Instead ' +
            `received: ${callback}`,
        );
      }
      callback.call(context);
    }
  }
}

export function resetHasForceUpdateBeforeProcessing() {
  hasForceUpdate = false;
}

export function checkHasForceUpdateAfterProcessing(): boolean {
  return hasForceUpdate;
}

/** @noinline */
export function deferHiddenCallbacks(updateQueue: ClassUpdateQueue<any>): void {
  // When an update finishes on a hidden component, its callback should not
  // be fired until/unless the component is made visible again. Stash the
  // callback on the shared queue object so it can be fired later.
  const newHiddenCallbacks = updateQueue.callbacks;
  if (newHiddenCallbacks !== null) {
    // Keep the shared queue separate from this render's callbacks.
    // Append only the new ones, even if the tree stays hidden for many commits.
    const callbacks = updateQueue.queue.hiddenCallbacks;
    if (callbacks === null) {
      updateQueue.queue.hiddenCallbacks = newHiddenCallbacks.slice();
    } else {
      for (let i = 0; i < newHiddenCallbacks.length; i++) {
        callbacks.push(newHiddenCallbacks[i]);
      }
    }
  }
}

export function commitHiddenCallbacks(
  updateQueue: ClassUpdateQueue<any>,
  context: any,
): void {
  // This component is switching from hidden -> visible. Commit any callbacks
  // that were previously deferred.
  const callbacks = updateQueue.queue.hiddenCallbacks;
  updateQueue.queue.hiddenCallbacks = null;
  callCallbacks(callbacks, context);
}

export function commitCallbacks(
  updateQueue: ClassUpdateQueue<any>,
  context: any,
): void {
  const callbacks = updateQueue.callbacks;
  updateQueue.callbacks = null;
  callCallbacks(callbacks, context);
}

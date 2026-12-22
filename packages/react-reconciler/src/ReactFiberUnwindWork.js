/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {ActivityState} from './ReactFiberActivityComponent';
import type {
  SuspenseState,
  SuspenseListRenderState,
  RetryQueue,
} from './ReactFiberSuspenseComponent';
import type {OffscreenQueue} from './ReactFiberOffscreenComponent';
import type {TracingMarkerInstance} from './ReactFiberTracingMarkerComponent';

import {
  ClassComponent,
  HostRoot,
  HostComponent,
  HostHoistable,
  HostSingleton,
  HostPortal,
  ContextProvider,
  ActivityComponent,
  SuspenseComponent,
  SuspenseListComponent,
  OffscreenComponent,
  LegacyHiddenComponent,
  TracingMarkerComponent,
} from './ReactWorkTags';
import {DidCapture, NoFlags, ShouldCapture, Update} from './ReactFiberFlags';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {
  enableProfilerTimer,
  enableTransitionTracing,
} from 'shared/ReactFeatureFlags';

import {popHostContainer, popHostContext} from './ReactFiberHostContext';
import {
  popSuspenseListContext,
  popSuspenseHandler,
  getSuspenseHandler,
} from './ReactFiberSuspenseContext';
import {popHiddenContext} from './ReactFiberHiddenContext';
import {resetHydrationState} from './ReactFiberHydrationContext';
import {
  popContext as popLegacyContext,
  popTopLevelContextObject as popTopLevelLegacyContextObject,
} from './ReactFiberLegacyContext';
import {popProvider} from './ReactFiberNewContext';
import {transferActualDuration} from './ReactProfilerTimer';
import {popTreeContext} from './ReactFiberTreeContext';
import {popRootTransition, popTransition} from './ReactFiberTransition';
import {
  popMarkerInstance,
  popRootMarkerInstance,
} from './ReactFiberTracingMarkerComponent';

function transferRetryQueueToCapturingBoundary(unwoundBoundary: Fiber): void {
  // This boundary is being unwound without capturing, so it is not going to
  // commit. If it caught wakeables in this render, nothing would listen for
  // them. Its content can be tried again as soon as one of them resolves, so
  // retry the boundary that is about to capture when they resolve, too.
  const retryQueue: RetryQueue | null = unwoundBoundary.updateQueue as any;
  if (retryQueue === null) {
    return;
  }
  // The handler of this boundary has already been popped. If something
  // suspended in this boundary's fallback, the handler that is left is the
  // boundary that will capture it, because a fallback reuses the handler of
  // its parent. If it is not capturing, something else is being unwound,
  // like an error.
  const capturingBoundary = getSuspenseHandler();
  if (
    capturingBoundary === null ||
    (capturingBoundary.flags & ShouldCapture) === NoFlags
  ) {
    return;
  }
  let capturingRetryQueue: RetryQueue | null;
  if (capturingBoundary.tag === OffscreenComponent) {
    const offscreenQueue: OffscreenQueue | null =
      capturingBoundary.updateQueue as any;
    if (offscreenQueue === null) {
      capturingRetryQueue = new Set();
      const newOffscreenQueue: OffscreenQueue = {
        transitions: null,
        markerInstances: null,
        retryQueue: capturingRetryQueue,
      };
      capturingBoundary.updateQueue = newOffscreenQueue;
    } else {
      capturingRetryQueue = offscreenQueue.retryQueue;
      if (capturingRetryQueue === null) {
        capturingRetryQueue = new Set();
        offscreenQueue.retryQueue = capturingRetryQueue;
      }
    }
  } else {
    capturingRetryQueue = capturingBoundary.updateQueue as any;
    if (capturingRetryQueue === null) {
      capturingRetryQueue = new Set();
      capturingBoundary.updateQueue = capturingRetryQueue;
    }
  }
  const targetRetryQueue = capturingRetryQueue;
  retryQueue.forEach(wakeable => {
    targetRetryQueue.add(wakeable);
  });
}

function unwindWork(
  current: Fiber | null,
  workInProgress: Fiber,
  renderLanes: Lanes,
): Fiber | null {
  unwindInterruptedWork(current, workInProgress, renderLanes);

  const tag = workInProgress.tag;
  if (tag === ActivityComponent || tag === SuspenseComponent) {
    const state: null | ActivityState | SuspenseState =
      workInProgress.memoizedState;
    if (state !== null && state.dehydrated !== null) {
      if (workInProgress.alternate === null) {
        throw new Error(
          'Threw in newly mounted dehydrated component. This is likely a bug in ' +
            'React. Please file an issue.',
        );
      }
      resetHydrationState();
    }
  }

  const flags = workInProgress.flags;
  if (
    (flags & ShouldCapture) === NoFlags ||
    // The root already failed to render without an error. So this one is fatal.
    (tag === HostRoot && (flags & DidCapture) !== NoFlags)
  ) {
    if (tag === SuspenseComponent) {
      transferRetryQueueToCapturingBoundary(workInProgress);
    }
    return null;
  }

  // It captured an error, or it suspended. Re-render the boundary.
  workInProgress.flags = (flags & ~ShouldCapture) | DidCapture;
  if (tag === SuspenseListComponent) {
    // If we caught something on the SuspenseList itself it's because
    // we want to ignore something. Re-enter the cycle and handle it
    // in the complete phase.
    const renderState: null | SuspenseListRenderState =
      workInProgress.memoizedState;
    if (renderState !== null) {
      // Cut off any remaining tail work and don't commit the rendering one.
      // This assumes that we have already confirmed that none of these are
      // already mounted.
      renderState.rendering = null;
      renderState.tail = null;
    }
    // Schedule the commit phase to attach retry listeners.
    workInProgress.flags |= Update;
  } else if (
    enableProfilerTimer &&
    tag !== HostRoot &&
    (workInProgress.mode & ProfileMode) !== NoMode
  ) {
    transferActualDuration(workInProgress);
  }
  return workInProgress;
}

// Removes what a fiber added to the stacks.
function unwindInterruptedWork(
  current: Fiber | null,
  interruptedWork: Fiber,
  renderLanes: Lanes,
) {
  // Note: This intentionally doesn't check if we're hydrating because comparing
  // to the current tree provider fiber is just as fast and less error-prone.
  // Ideally we would have a special version of the work loop only
  // for hydration.
  popTreeContext(interruptedWork);
  switch (interruptedWork.tag) {
    case ClassComponent: {
      const childContextTypes = interruptedWork.type.childContextTypes;
      if (childContextTypes !== null && childContextTypes !== undefined) {
        popLegacyContext(interruptedWork);
      }
      break;
    }
    case HostRoot: {
      const root: FiberRoot = interruptedWork.stateNode;
      if (enableTransitionTracing) {
        popRootMarkerInstance(interruptedWork);
      }

      popRootTransition(interruptedWork, root, renderLanes);
      popHostContainer(interruptedWork);
      popTopLevelLegacyContextObject(interruptedWork);
      break;
    }
    case HostHoistable:
    case HostSingleton:
    case HostComponent: {
      popHostContext(interruptedWork);
      break;
    }
    case HostPortal:
      popHostContainer(interruptedWork);
      break;
    case ActivityComponent: {
      if (interruptedWork.memoizedState !== null) {
        popSuspenseHandler(interruptedWork);
      }
      break;
    }
    case SuspenseComponent:
      popSuspenseHandler(interruptedWork);
      break;
    case SuspenseListComponent:
      popSuspenseListContext(interruptedWork);
      break;
    case ContextProvider:
      const context: ReactContext<any> = interruptedWork.type;
      popProvider(context, interruptedWork);
      break;
    case OffscreenComponent:
    case LegacyHiddenComponent:
      popSuspenseHandler(interruptedWork);
      popHiddenContext(interruptedWork);
      popTransition(interruptedWork, current);
      break;
    case TracingMarkerComponent:
      if (enableTransitionTracing) {
        const instance: TracingMarkerInstance | null =
          interruptedWork.stateNode;
        if (instance !== null) {
          popMarkerInstance(interruptedWork);
        }
      }
      break;
    default:
      break;
  }
}

export {unwindWork, unwindInterruptedWork};

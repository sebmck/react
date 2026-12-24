/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {ActivityState} from './ReactFiberActivityComponent';
import type {
  SuspenseState,
  SuspenseListRenderState,
  RetryQueue,
} from './ReactFiberSuspenseComponent';
import {getFiberType, getFiberUpdateQueue} from './ReactFiberPermanentFiber';
import {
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
} from './ReactWorkTags';
import {DidCapture, NoFlags, ShouldCapture, Update} from './ReactFiberFlags';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {enableProfilerTimer} from 'shared/ReactFeatureFlags';

import {popHostContainer, popHostContext} from './ReactFiberHostContext';
import {
  popSuspenseHandler,
  getSuspenseHandler,
} from './ReactFiberSuspenseContext';
import {getRetryQueueOfBoundary} from './ReactFiberThrow';
import {keepDroppedRowPromises} from './ReactFiberPausedRender';
import {popHiddenContext} from './ReactFiberHiddenContext';
import {resetHydrationState} from './ReactFiberHydrationContext';
import {popProvider} from './ReactFiberNewContext';
import {
  rememberOwnDuration,
  transferActualDuration,
} from './ReactProfilerTimer';
import {popTreeContext} from './ReactFiberTreeContext';
function transferRetryQueueToCapturingBoundary(unwoundBoundary: Fiber): void {
  // This boundary is being unwound without capturing, so it is not going to
  // commit. If it caught wakeables in this render, nothing would listen for
  // them. Its content can be tried again as soon as one of them resolves, so
  // retry the boundary that is about to capture when they resolve, too.
  const retryQueue: RetryQueue | null = getFiberUpdateQueue(
    unwoundBoundary,
  ) as any;
  if (retryQueue === null && unwoundBoundary.tag !== SuspenseListComponent) {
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
    (capturingBoundary.flags & ShouldCapture) === NoFlags ||
    // A list can drop another list before it attaches retry listeners.
    // Let an enclosing Suspense boundary keep waiting for its own data.
    (unwoundBoundary.tag === SuspenseListComponent &&
      capturingBoundary.tag !== SuspenseListComponent)
  ) {
    return;
  }
  const targetRetryQueue = getRetryQueueOfBoundary(capturingBoundary);
  if (unwoundBoundary.tag === SuspenseListComponent) {
    // If the outer list commits, it only listens for its own blockers.
    if (retryQueue !== null) {
      targetRetryQueue.addDroppedRow(retryQueue);
    } else if (
      unwoundBoundary.alternate === null &&
      unwoundBoundary.memoizedProps.revealOrder === 'together'
    ) {
      // A later row suspended before the list could collect the queues
      // of its completed rows. Only visit that completed prefix.
      let row = unwoundBoundary.child;
      while (row !== null) {
        if (
          row.tag === SuspenseComponent &&
          row.memoizedState !== null &&
          getFiberUpdateQueue(row) !== null
        ) {
          targetRetryQueue.addDroppedRow(getFiberUpdateQueue(row) as any);
        }
        row = row.sibling;
      }
    }
  } else if (retryQueue !== null) {
    retryQueue.forEach(wakeable => {
      targetRetryQueue.add(wakeable);
    });
  }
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
    if (tag === SuspenseComponent || tag === SuspenseListComponent) {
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
      const row = renderState.rendering;
      const queue: RetryQueue | null = getFiberUpdateQueue(
        workInProgress,
      ) as any;
      if (row !== null && row.child !== null && queue !== null) {
        keepDroppedRowPromises(workInProgress, row, queue);
      }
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
    rememberOwnDuration(workInProgress);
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
    case HostRoot: {
      popHostContainer(interruptedWork);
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
      popSuspenseHandler(interruptedWork);
      break;
    case ContextProvider:
      const context: ReactContext<any> = getFiberType(interruptedWork);
      popProvider(context, interruptedWork);
      break;
    case OffscreenComponent:
      popSuspenseHandler(interruptedWork);
      popHiddenContext(interruptedWork);
      break;
    default:
      break;
  }
}

export {unwindWork, unwindInterruptedWork};

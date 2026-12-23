/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {SuspenseInstance} from './ReactFiberConfig';

import {
  clearSuspenseBoundary,
  clearSuspenseBoundaryFromContainer,
  flushHydrationEvents,
  hydrateHoistable,
  prepareToCommitHoistables,
  registerSuspenseInstanceRetry,
} from './ReactFiberConfig';
import {
  mountHydratingBoundary,
  updateDehydratedHostRoot,
  updateDehydratedBoundary,
} from './ReactFiberBeginWork';
import {
  commitHostHydratedContainer,
  commitHostHydratedInstances,
  commitShowHideSuspenseBoundary,
  isHostContainer,
} from './ReactFiberCommitHostEffects';
import {commitHydrationCallbacks} from './ReactFiberCommitWork';
import {completeDehydratedBoundary} from './ReactFiberCompleteWork';
import {
  claimHydratableSingleton,
  popHydrationParent,
  popHydrationParentOnInterruptedWork,
  prepareToHydrateHostInstance,
  prepareToHydrateHostTextInstance,
  setHydrationImplementation,
  tryToClaimNextHydratableFormMarkerInstance,
  tryToClaimNextHydratableInstance,
  tryToClaimNextHydratableTextInstance,
  upgradeHydrationErrorsToRecoverable,
} from './ReactFiberHydrationContext';
import {DidCapture, NoFlags} from './ReactFiberFlags';
import {NoTimestamp, transitionLaneExpirationMs} from './ReactFiberLane';
import {
  getBoundariesHydratedBeforePause,
  isDehydrated,
} from './ReactFiberPausedRender';
import {getPermanentFiber} from './ReactFiberPermanentFiber';
import {throwWhileHydrating} from './ReactFiberThrow';
import {
  getTreeId,
  pushMaterializedTreeId,
  pushTreeId,
  repushTreeContext,
} from './ReactFiberTreeContext';
import {
  queueRecoverableErrors,
  retryDehydratedSuspenseBoundary,
} from './ReactFiberWorkLoop';
import {ActivityComponent, SuspenseComponent} from './ReactWorkTags';
import {now} from './Scheduler';

function commitDehydratedFragmentDeletion(
  hostParent: Fiber,
  suspenseInstance: SuspenseInstance,
): void {
  const parent = hostParent.stateNode;
  if (isHostContainer(hostParent)) {
    clearSuspenseBoundaryFromContainer(parent.containerInfo, suspenseInstance);
  } else {
    clearSuspenseBoundary(parent, suspenseInstance);
  }
}

// Retries a boundary once the server has sent the result.
function registerDehydratedSuspenseRetry(
  finishedWork: Fiber,
  suspenseInstance: SuspenseInstance,
): void {
  registerSuspenseInstanceRetry(
    suspenseInstance,
    // The other one keeps its state, also once this one shows something else.
    retryDehydratedSuspenseBoundary.bind(null, getPermanentFiber(finishedWork)),
  );
}

// Whether a render works on a boundary that isn't hydrated yet. If something went wrong in
// it, it renders on the client instead, which also starts over after an interruption.
function isInDehydratedBoundary(fiber: Fiber | null): boolean {
  // If it's a boundary itself, it only counts if something in it failed or suspended.
  // Otherwise, it's the next one, and React can pause before that.
  let node =
    fiber !== null && (fiber.flags & DidCapture) === NoFlags
      ? fiber.return
      : fiber;
  while (node !== null) {
    if (
      (node.tag === SuspenseComponent || node.tag === ActivityComponent) &&
      isDehydrated(node.alternate)
    ) {
      return true;
    }
    node = node.return;
  }
  return false;
}

function markInterrupted(root: FiberRoot, workInProgress: Fiber | null): void {
  if (
    root.hydrationInterruptedAt === NoTimestamp &&
    isInDehydratedBoundary(workInProgress)
  ) {
    root.hydrationInterruptedAt = now();
  }
}

// A boundary can't continue to hydrate after an interruption, and starts over. If something
// on the page updates all the time, it would do that forever. So after as long as a
// transition can be interrupted, nothing interrupts it anymore until it's done.
function isStarved(
  root: FiberRoot | null,
  workInProgress: Fiber | null,
): boolean {
  return (
    root !== null &&
    root.hydrationInterruptedAt !== NoTimestamp &&
    root.hydrationInterruptedAt + transitionLaneExpirationMs <= now() &&
    isInDehydratedBoundary(workInProgress)
  );
}

// What went wrong in boundaries that finished before a pause, and that this render keeps.
function queueErrorsBeforePause(): void {
  const boundaries = getBoundariesHydratedBeforePause();
  if (boundaries !== null) {
    boundaries.forEach(({memoizedState}) => {
      // Another render may have hydrated it since, and reported them.
      if (memoizedState !== null && memoizedState.hydrationErrors) {
        queueRecoverableErrors(memoizedState.hydrationErrors);
      }
    });
  }
}

export type HydrationImplementation = {
  claimHydratableSingleton: typeof claimHydratableSingleton,
  commitDehydratedFragmentDeletion: typeof commitDehydratedFragmentDeletion,
  commitHostHydratedContainer: typeof commitHostHydratedContainer,
  commitHostHydratedInstances: typeof commitHostHydratedInstances,
  commitShowHideSuspenseBoundary: typeof commitShowHideSuspenseBoundary,
  commitHydrationCallbacks: typeof commitHydrationCallbacks,
  completeDehydratedBoundary: typeof completeDehydratedBoundary,
  flushHydrationEvents: typeof flushHydrationEvents,
  getTreeId: typeof getTreeId,
  hydrateHoistable: typeof hydrateHoistable,
  mountHydratingBoundary: typeof mountHydratingBoundary,
  isStarved: typeof isStarved,
  markInterrupted: typeof markInterrupted,
  popHydrationParent: typeof popHydrationParent,
  popHydrationParentOnInterruptedWork: typeof popHydrationParentOnInterruptedWork,
  prepareToCommitHoistables: typeof prepareToCommitHoistables,
  prepareToHydrateHostInstance: typeof prepareToHydrateHostInstance,
  prepareToHydrateHostTextInstance: typeof prepareToHydrateHostTextInstance,
  pushMaterializedTreeId: typeof pushMaterializedTreeId,
  pushTreeId: typeof pushTreeId,
  queueErrorsBeforePause: typeof queueErrorsBeforePause,
  registerDehydratedSuspenseRetry: typeof registerDehydratedSuspenseRetry,
  repushTreeContext: typeof repushTreeContext,
  throwWhileHydrating: typeof throwWhileHydrating,
  tryToClaimNextHydratableFormMarkerInstance: typeof tryToClaimNextHydratableFormMarkerInstance,
  tryToClaimNextHydratableInstance: typeof tryToClaimNextHydratableInstance,
  tryToClaimNextHydratableTextInstance: typeof tryToClaimNextHydratableTextInstance,
  updateDehydratedHostRoot: typeof updateDehydratedHostRoot,
  updateDehydratedBoundary: typeof updateDehydratedBoundary,
  upgradeHydrationErrorsToRecoverable: typeof upgradeHydrationErrorsToRecoverable,
};

// This is a function because these modules import each other.
/** @noinline */
function createHydrationImplementation(): HydrationImplementation {
  return {
    claimHydratableSingleton,
    commitHydrationCallbacks,
    commitDehydratedFragmentDeletion,
    commitHostHydratedContainer,
    commitHostHydratedInstances,
    commitShowHideSuspenseBoundary,
    completeDehydratedBoundary,
    flushHydrationEvents,
    getTreeId,
    hydrateHoistable,
    mountHydratingBoundary,
    isStarved,
    markInterrupted,
    popHydrationParent,
    popHydrationParentOnInterruptedWork,
    prepareToCommitHoistables,
    prepareToHydrateHostInstance,
    prepareToHydrateHostTextInstance,
    pushMaterializedTreeId,
    pushTreeId,
    queueErrorsBeforePause,
    registerDehydratedSuspenseRetry,
    repushTreeContext,
    throwWhileHydrating,
    tryToClaimNextHydratableFormMarkerInstance,
    tryToClaimNextHydratableInstance,
    tryToClaimNextHydratableTextInstance,
    updateDehydratedHostRoot,
    updateDehydratedBoundary,
    upgradeHydrationErrorsToRecoverable,
  };
}

// Called before the first root that hydrates is created. It must be the only
// place that refers to the implementation, so that a bundler can remove it from
// an app that never hydrates.
export function enableHydration(): void {
  setHydrationImplementation(createHydrationImplementation());
}

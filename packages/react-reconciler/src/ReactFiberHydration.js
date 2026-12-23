/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {SuspenseInstance} from './ReactFiberConfig';

import {
  clearSuspenseBoundary,
  clearSuspenseBoundaryFromContainer,
  flushHydrationEvents,
  registerSuspenseInstanceRetry,
} from './ReactFiberConfig';
import {
  mountHydratingActivityComponent,
  mountHydratingSuspenseComponent,
  updateDehydratedActivityComponent,
  updateDehydratedHostRoot,
  updateDehydratedSuspenseComponent,
} from './ReactFiberBeginWork';
import {
  commitHostHydratedContainer,
  commitHostHydratedInstances,
  commitShowHideSuspenseBoundary,
  isHostContainer,
} from './ReactFiberCommitHostEffects';
import {
  commitActivityHydrationCallbacks,
  commitSuspenseHydrationCallbacks,
} from './ReactFiberCommitWork';
import {
  completeDehydratedActivityBoundary,
  completeDehydratedSuspenseBoundary,
} from './ReactFiberCompleteWork';
import {
  claimHydratableSingleton,
  hydratePlainChildren,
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
import {getPermanentFiber} from './ReactFiberPermanentFiber';
import {throwWhileHydrating} from './ReactFiberThrow';
import {
  getTreeId,
  pushMaterializedTreeId,
  pushTreeId,
  repushTreeContext,
} from './ReactFiberTreeContext';
import {retryDehydratedSuspenseBoundary} from './ReactFiberWorkLoop';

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

export type HydrationImplementation = {
  claimHydratableSingleton: typeof claimHydratableSingleton,
  commitActivityHydrationCallbacks: typeof commitActivityHydrationCallbacks,
  commitDehydratedFragmentDeletion: typeof commitDehydratedFragmentDeletion,
  commitHostHydratedContainer: typeof commitHostHydratedContainer,
  commitHostHydratedInstances: typeof commitHostHydratedInstances,
  commitShowHideSuspenseBoundary: typeof commitShowHideSuspenseBoundary,
  commitSuspenseHydrationCallbacks: typeof commitSuspenseHydrationCallbacks,
  completeDehydratedActivityBoundary: typeof completeDehydratedActivityBoundary,
  completeDehydratedSuspenseBoundary: typeof completeDehydratedSuspenseBoundary,
  flushHydrationEvents: typeof flushHydrationEvents,
  getTreeId: typeof getTreeId,
  hydratePlainChildren: typeof hydratePlainChildren,
  mountHydratingActivityComponent: typeof mountHydratingActivityComponent,
  mountHydratingSuspenseComponent: typeof mountHydratingSuspenseComponent,
  popHydrationParent: typeof popHydrationParent,
  popHydrationParentOnInterruptedWork: typeof popHydrationParentOnInterruptedWork,
  prepareToHydrateHostInstance: typeof prepareToHydrateHostInstance,
  prepareToHydrateHostTextInstance: typeof prepareToHydrateHostTextInstance,
  pushMaterializedTreeId: typeof pushMaterializedTreeId,
  pushTreeId: typeof pushTreeId,
  registerDehydratedSuspenseRetry: typeof registerDehydratedSuspenseRetry,
  repushTreeContext: typeof repushTreeContext,
  throwWhileHydrating: typeof throwWhileHydrating,
  tryToClaimNextHydratableFormMarkerInstance: typeof tryToClaimNextHydratableFormMarkerInstance,
  tryToClaimNextHydratableInstance: typeof tryToClaimNextHydratableInstance,
  tryToClaimNextHydratableTextInstance: typeof tryToClaimNextHydratableTextInstance,
  updateDehydratedActivityComponent: typeof updateDehydratedActivityComponent,
  updateDehydratedHostRoot: typeof updateDehydratedHostRoot,
  updateDehydratedSuspenseComponent: typeof updateDehydratedSuspenseComponent,
  upgradeHydrationErrorsToRecoverable: typeof upgradeHydrationErrorsToRecoverable,
};

// This is a function because these modules import each other.
/** @noinline */
function createHydrationImplementation(): HydrationImplementation {
  return {
    claimHydratableSingleton,
    commitActivityHydrationCallbacks,
    commitDehydratedFragmentDeletion,
    commitHostHydratedContainer,
    commitHostHydratedInstances,
    commitShowHideSuspenseBoundary,
    commitSuspenseHydrationCallbacks,
    completeDehydratedActivityBoundary,
    completeDehydratedSuspenseBoundary,
    flushHydrationEvents,
    getTreeId,
    hydratePlainChildren,
    mountHydratingActivityComponent,
    mountHydratingSuspenseComponent,
    popHydrationParent,
    popHydrationParentOnInterruptedWork,
    prepareToHydrateHostInstance,
    prepareToHydrateHostTextInstance,
    pushMaterializedTreeId,
    pushTreeId,
    registerDehydratedSuspenseRetry,
    repushTreeContext,
    throwWhileHydrating,
    tryToClaimNextHydratableFormMarkerInstance,
    tryToClaimNextHydratableInstance,
    tryToClaimNextHydratableTextInstance,
    updateDehydratedActivityComponent,
    updateDehydratedHostRoot,
    updateDehydratedSuspenseComponent,
    upgradeHydrationErrorsToRecoverable,
  };
}

// Called before the first root that hydrates is created. It must be the only
// place that refers to the implementation, so that a bundler can remove it from
// an app that never hydrates.
export function enableHydration(): void {
  setHydrationImplementation(createHydrationImplementation());
}

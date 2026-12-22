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
  commitHostHydratedInstance,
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
import {throwWhileHydrating} from './ReactFiberThrow';
import {
  getTreeId,
  pushMaterializedTreeId,
  pushTreeId,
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
    retryDehydratedSuspenseBoundary.bind(null, finishedWork),
  );
}

// This is a function because these modules import each other.
function createHydrationImplementation() {
  return {
    claimHydratableSingleton,
    commitActivityHydrationCallbacks,
    commitDehydratedFragmentDeletion,
    commitHostHydratedContainer,
    commitHostHydratedInstance,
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

export type HydrationImplementation = ReturnType<
  typeof createHydrationImplementation,
>;

// Called before the first root that hydrates is created. It must be the only
// place that refers to the implementation, so that a bundler can remove it from
// an app that never hydrates.
export function enableHydration(): void {
  setHydrationImplementation(createHydrationImplementation());
}

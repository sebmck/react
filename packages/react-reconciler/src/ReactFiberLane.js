/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {SuspenseState} from './ReactFiberSuspenseComponent';
import type {HeldLaneStorage} from './ReactFiberLaneStorage';
import type {TransitionTypes} from 'react/src/ReactTransitionType';
import type {Thenable} from 'shared/ReactTypes';
import type {StateUpdate} from './ReactFiberStateQueue';

// TODO: Ideally these types would be opaque but that doesn't work well with
// our reconciler fork infra, since these leak into non-reconciler packages.

export type Lanes = number;
export type Lane = number;
export type LaneMap<T> = Array<T>;

import {
  enableSchedulingProfiler,
  enableUpdaterTracking,
  enableDefaultTransitionIndicator,
  enableGestureTransition,
} from 'shared/ReactFeatureFlags';
import {isDevToolsPresent} from './ReactFiberDevToolsHook';
import {clz32} from './clz32';

// Lane values below should be kept in sync with getLabelForLane(), used by react-devtools-timeline.
// If those values are changed that package should be rebuilt and redeployed.

export const TotalLanes = 31;

export const NoLanes: Lanes = /*                        */ 0b0000000000000000000000000000000;
export const NoLane: Lane = /*                          */ 0b0000000000000000000000000000000;

export const SyncHydrationLane: Lane = /*               */ 0b0000000000000000000000000000001;
export const SyncLane: Lane = /*                        */ 0b0000000000000000000000000000010;
export const SyncLaneIndex: number = 1;

export const InputContinuousHydrationLane: Lane = /*    */ 0b0000000000000000000000000000100;
export const InputContinuousLane: Lane = /*             */ 0b0000000000000000000000000001000;

export const DefaultHydrationLane: Lane = /*            */ 0b0000000000000000000000000010000;
export const DefaultLane: Lane = /*                     */ 0b0000000000000000000000000100000;

export const SyncUpdateLanes: Lane =
  SyncLane | InputContinuousLane | DefaultLane;

export const GestureLane: Lane = /*                     */ 0b0000000000000000000000001000000;

const TransitionHydrationLane: Lane = /*                */ 0b0000000000000000000000010000000;
const TransitionLanes: Lanes = /*                       */ 0b0000000001111111111111100000000;
const TransitionLane1: Lane = /*                        */ 0b0000000000000000000000100000000;
const TransitionLane2: Lane = /*                        */ 0b0000000000000000000001000000000;
const TransitionLane3: Lane = /*                        */ 0b0000000000000000000010000000000;
const TransitionLane4: Lane = /*                        */ 0b0000000000000000000100000000000;
const TransitionLane5: Lane = /*                        */ 0b0000000000000000001000000000000;
const TransitionLane6: Lane = /*                        */ 0b0000000000000000010000000000000;
const TransitionLane7: Lane = /*                        */ 0b0000000000000000100000000000000;
const TransitionLane8: Lane = /*                        */ 0b0000000000000001000000000000000;
const TransitionLane9: Lane = /*                        */ 0b0000000000000010000000000000000;
const TransitionLane10: Lane = /*                       */ 0b0000000000000100000000000000000;
const TransitionLane11: Lane = /*                       */ 0b0000000000001000000000000000000;
const TransitionLane12: Lane = /*                       */ 0b0000000000010000000000000000000;
const TransitionLane13: Lane = /*                       */ 0b0000000000100000000000000000000;
const TransitionLane14: Lane = /*                       */ 0b0000000001000000000000000000000;

export const SomeTransitionLane: Lane = TransitionLane1;

const TransitionUpdateLanes =
  TransitionLane1 |
  TransitionLane2 |
  TransitionLane3 |
  TransitionLane4 |
  TransitionLane5 |
  TransitionLane6 |
  TransitionLane7 |
  TransitionLane8 |
  TransitionLane9 |
  TransitionLane10;
const TransitionDeferredLanes =
  TransitionLane11 | TransitionLane12 | TransitionLane13 | TransitionLane14;

export const RetryLanes: Lanes = /*                     */ 0b0000011110000000000000000000000;
const RetryLane1: Lane = /*                             */ 0b0000000010000000000000000000000;

export const SomeRetryLane: Lane = RetryLane1;

export const SelectiveHydrationLane: Lane = /*          */ 0b0000100000000000000000000000000;

const NonIdleLanes: Lanes = /*                          */ 0b0000111111111111111111111111111;

export const IdleHydrationLane: Lane = /*               */ 0b0001000000000000000000000000000;
export const IdleLane: Lane = /*                        */ 0b0010000000000000000000000000000;

export const OffscreenLane: Lane = /*                   */ 0b0100000000000000000000000000000;
export const DeferredLane: Lane = /*                    */ 0b1000000000000000000000000000000;

// Any lane that might schedule an update. This is used to detect infinite
// update loops, so it doesn't include hydration lanes or retries.
export const UpdateLanes: Lanes =
  SyncLane | InputContinuousLane | DefaultLane | TransitionUpdateLanes;

export const HydrationLanes =
  SyncHydrationLane |
  InputContinuousHydrationLane |
  DefaultHydrationLane |
  TransitionHydrationLane |
  SelectiveHydrationLane |
  IdleHydrationLane;

// This function is used for the experimental timeline (react-devtools-timeline)
// It should be kept in sync with the Lanes values above.
export function getLabelForLane(lane: Lane): string | void {
  if (enableSchedulingProfiler) {
    if (lane & SyncHydrationLane) {
      return 'SyncHydrationLane';
    }
    if (lane & SyncLane) {
      return 'Sync';
    }
    if (lane & InputContinuousHydrationLane) {
      return 'InputContinuousHydration';
    }
    if (lane & InputContinuousLane) {
      return 'InputContinuous';
    }
    if (lane & DefaultHydrationLane) {
      return 'DefaultHydration';
    }
    if (lane & DefaultLane) {
      return 'Default';
    }
    if (lane & TransitionHydrationLane) {
      return 'TransitionHydration';
    }
    if (lane & TransitionLanes) {
      return 'Transition';
    }
    if (lane & RetryLanes) {
      return 'Retry';
    }
    if (lane & SelectiveHydrationLane) {
      return 'SelectiveHydration';
    }
    if (lane & IdleHydrationLane) {
      return 'IdleHydration';
    }
    if (lane & IdleLane) {
      return 'Idle';
    }
    if (lane & OffscreenLane) {
      return 'Offscreen';
    }
    if (lane & DeferredLane) {
      return 'Deferred';
    }
  }
}

export const NoTimestamp = -1;

let nextTransitionUpdateLane: Lane = TransitionLane1;
let nextTransitionDeferredLane: Lane = TransitionLane11;
let nextRetryLane: Lane = RetryLane1;

// Transitions that are pending have the same priority, but each renders on its own. Which
// lane they got says nothing about who was first, because lanes are used again. So each
// root remembers in which order it started to wait for them.
let lastTransitionOrder = 0;

function getOldestTransitionLane(
  root: FiberRoot,
  transitionLanes: Lanes,
): Lane {
  const {transitionOrders} = root;
  let oldestLane = NoLane;
  let oldestOrder = Infinity;
  let lanes = transitionLanes;
  while (lanes > 0) {
    const index = pickArbitraryLaneIndex(lanes);
    if (transitionOrders[index] < oldestOrder) {
      oldestOrder = transitionOrders[index];
      oldestLane = 1 << index;
    }
    lanes &= ~(1 << index);
  }
  return oldestLane;
}

// Whether to stop working on a render to start with something else.
function hasHigherPriority(nextLanes: Lanes, wipLanes: Lanes): boolean {
  const nextLane = getHighestPriorityLane(nextLanes);
  const wipLane = getHighestPriorityLane(wipLanes);
  // The bits decrease in priority as you go left.
  return (
    nextLane < wipLane &&
    // Default updates don't interrupt transitions, and neither do other transitions.
    !(nextLane === DefaultLane && (wipLane & TransitionLanes) !== NoLanes) &&
    !(
      (nextLane & TransitionUpdateLanes) !== NoLanes &&
      (wipLane & TransitionUpdateLanes) !== NoLanes
    )
  );
}

function getHighestPriorityLanes(root: FiberRoot, lanes: Lanes | Lane): Lanes {
  const pendingSyncLanes = lanes & SyncUpdateLanes;
  if (pendingSyncLanes !== 0) {
    return pendingSyncLanes;
  }
  const lane = getHighestPriorityLane(lanes);
  if (lane & TransitionUpdateLanes) {
    return getOldestTransitionLane(root, lanes & TransitionUpdateLanes);
  }
  if (lane & TransitionDeferredLanes) {
    // Two components can defer the same value in different lanes, so these change together. But
    // they don't wait for those of a transition that hasn't finished. That is nearly always
    // something that isn't on the page yet. There are only four lanes, so one of its values can
    // share a lane with one that is.
    let independentLanes = NoLanes;
    let deferredLanes = lanes & TransitionDeferredLanes;
    while (deferredLanes !== NoLanes) {
      const index = pickArbitraryLaneIndex(deferredLanes);
      const deferredLane = 1 << index;
      if (
        !includesSomeLane(
          root.entanglements[index],
          root.pendingLanes & TransitionUpdateLanes,
        )
      ) {
        independentLanes |= deferredLane;
      }
      deferredLanes &= ~deferredLane;
    }
    return independentLanes || lane;
  }
  if (lane & RetryLanes) {
    return lanes & RetryLanes;
  }
  // Deferred work is always entangled with other work, so there's always another
  // lane before this one.
  return lane === DeferredLane ? NoLanes : lane;
}

// The lane that says how important a root's task is. If that changes, the task starts again
// behind those of other roots. A transition begins with its oldest lane and is joined by
// others that it renders with, so any of them stands for the same task.
export function getLaneOfTask(nextLanes: Lanes, existingLane: Lane): Lane {
  const lane = getHighestPriorityLane(nextLanes);
  return (lane & TransitionUpdateLanes) !== NoLanes &&
    (existingLane & nextLanes) !== NoLanes
    ? existingLane
    : lane;
}

export function getNextLanes(
  root: FiberRoot,
  wipLanes: Lanes,
  rootHasPendingCommit: boolean,
): Lanes {
  // Early bailout if there's no pending work left.
  const pendingLanes = root.pendingLanes;
  if (pendingLanes === NoLanes) {
    return NoLanes;
  }

  let nextLanes: Lanes = NoLanes;

  const suspendedLanes = root.suspendedLanes;
  const pingedLanes = root.pingedLanes;
  const warmLanes = root.warmLanes;

  // finishedLanes represents a completed tree that is ready to commit.
  //
  // It's not worth doing discarding the completed tree in favor of performing
  // speculative work. So always check this before deciding to warm up
  // the siblings.
  //
  // Note that this is not set in a "suspend indefinitely" scenario, like when
  // suspending outside of a Suspense boundary, or in the shell during a
  // transition — only in cases where we are very likely to commit the tree in
  // a brief amount of time (i.e. below the "Just Noticeable Difference"
  // threshold).
  //

  // Do not work on any idle work until all the non-idle work has finished,
  // even if the work is suspended.
  // TODO: Idle isn't really used anywhere, and the thinking around
  // speculative rendering has evolved since this was implemented. Consider
  // removing until we've thought about this again.
  const nonIdlePendingLanes = pendingLanes & NonIdleLanes;
  const candidateLanes =
    nonIdlePendingLanes !== NoLanes ? nonIdlePendingLanes : pendingLanes;

  // First check for fresh updates. If there are none, check if suspended work has
  // been pinged.
  const unblockedLanes =
    candidateLanes & ~suspendedLanes || candidateLanes & pingedLanes;
  if (unblockedLanes !== NoLanes) {
    nextLanes = getHighestPriorityLanes(root, unblockedLanes);
  } else if (!rootHasPendingCommit) {
    // Nothing has been pinged. Check for lanes that need to be prewarmed.
    const lanesToPrewarm = candidateLanes & ~warmLanes;
    // Finish the current prewarm before starting another one. Otherwise,
    // an update and the deferred render that it spawns keep interrupting
    // each other, and neither gets warm.
    if (includesSomeLane(lanesToPrewarm, wipLanes)) {
      nextLanes = wipLanes;
      if (includesSomeLane(wipLanes, SyncUpdateLanes)) {
        // These are always batched. Otherwise, one of them could show
        // before the others.
        nextLanes |= lanesToPrewarm & SyncUpdateLanes;
      }
    } else {
      nextLanes = getHighestPriorityLanes(root, lanesToPrewarm);
    }
  }

  if (nextLanes === NoLanes) {
    // This should only be reachable if we're suspended
    // TODO: Consider warning in this path if a fallback timer is not scheduled.
    return NoLanes;
  }

  const newerLanes = getNewerTransitionLanes(root, wipLanes);
  if (newerLanes !== NoLanes && !hasHigherPriority(nextLanes, wipLanes)) {
    return wipLanes | newerLanes;
  }

  // If we're already in the middle of a render, switching lanes will interrupt
  // it and we'll lose our progress. We should only do this if the new lanes are
  // higher priority.
  if (
    wipLanes !== NoLanes &&
    wipLanes !== nextLanes &&
    // If we already suspended with a delay, then interrupting is fine. Don't
    // bother waiting until the root is complete.
    (wipLanes & suspendedLanes) === NoLanes
  ) {
    if (!hasHigherPriority(nextLanes, wipLanes)) {
      // Keep working on the existing in-progress tree. Do not interrupt.
      return wipLanes;
    }
  }

  return nextLanes;
}

// If a newer transition replaces what a render is working on, nobody waits for that
// anymore. The render can continue with both, without losing what it finished.
function getNewerTransitionLanes(root: FiberRoot, wipLanes: Lanes): Lanes {
  if (
    wipLanes === NoLanes ||
    // A deferred render belongs to the update that it comes from, which isn't
    // newer.
    (wipLanes & TransitionUpdateLanes) !== wipLanes ||
    // If it has replaced another one already, or waited for too long, it has to
    // finish. Otherwise, something that keeps updating, like a slider, wouldn't
    // show anything until it stops.
    includesSomeLane(
      wipLanes,
      root.suspendedLanes | root.expiredLanes | root.replacedLanes,
    )
  ) {
    return NoLanes;
  }
  return (
    getEntangledLanes(root, wipLanes) &
    TransitionUpdateLanes &
    root.pendingLanes &
    ~root.suspendedLanes &
    ~wipLanes
  );
}

// Called when a render starts and another one was in progress.
export function markReplacedLanes(
  root: FiberRoot,
  previousLanes: Lanes,
  lanes: Lanes,
): void {
  if (previousLanes !== lanes && isSubsetOfLanes(lanes, previousLanes)) {
    root.replacedLanes |= previousLanes & TransitionUpdateLanes;
  }
}

export function getNextLanesToFlushSync(
  root: FiberRoot,
  extraLanesToForceSync: Lane | Lanes,
): Lanes {
  // Similar to getNextLanes, except instead of choosing the next lanes to work
  // on based on their priority, it selects all the lanes that have equal or
  // higher priority than those are given. That way they can be synchronously
  // rendered in a single batch.
  //
  // The main use case is updates scheduled by popstate events, which are
  // flushed synchronously even though they are transitions.
  // Note that we intentionally treat this as a sync flush to include any
  // sync updates in a single pass but also intentionally disables View Transitions
  // inside popstate. Because they can start synchronously before scroll restoration
  // happens.
  const lanesToFlush = SyncUpdateLanes | extraLanesToForceSync;

  // Early bailout if there's no pending work left.
  const pendingLanes = root.pendingLanes;
  if (pendingLanes === NoLanes) {
    return NoLanes;
  }

  const suspendedLanes = root.suspendedLanes;
  const pingedLanes = root.pingedLanes;

  // Remove lanes that are suspended (but not pinged)
  const unblockedLanes = pendingLanes & ~(suspendedLanes & ~pingedLanes);
  const unblockedLanesWithMatchingPriority =
    unblockedLanes & getLanesOfEqualOrHigherPriority(lanesToFlush);

  // If there are matching hydration lanes, we should do those by themselves.
  // Hydration lanes must never include updates.
  if (unblockedLanesWithMatchingPriority & HydrationLanes) {
    return (
      (unblockedLanesWithMatchingPriority & HydrationLanes) | SyncHydrationLane
    );
  }

  if (unblockedLanesWithMatchingPriority) {
    // Always include the SyncLane as part of the result, even if there's no
    // pending sync work, to indicate the priority of the entire batch of work
    // is considered Sync.
    return unblockedLanesWithMatchingPriority | SyncLane;
  }

  return NoLanes;
}

export function checkIfRootIsPrerendering(
  root: FiberRoot,
  renderLanes: Lanes,
): boolean {
  const pendingLanes = root.pendingLanes;
  const suspendedLanes = root.suspendedLanes;
  const pingedLanes = root.pingedLanes;
  // Remove lanes that are suspended (but not pinged)
  const unblockedLanes = pendingLanes & ~(suspendedLanes & ~pingedLanes);

  // If there are no unsuspended or pinged lanes, that implies that we're
  // performing a prerender.
  return (unblockedLanes & renderLanes) === 0;
}

export function getEntangledLanes(root: FiberRoot, renderLanes: Lanes): Lanes {
  let entangledLanes = renderLanes;

  if ((entangledLanes & InputContinuousLane) !== NoLanes) {
    // When updates are sync by default, we entangle continuous priority updates
    // and default updates, so they render in the same batch. The only reason
    // they use separate lanes is because continuous updates should interrupt
    // transitions, but default updates should not.
    entangledLanes |= entangledLanes & DefaultLane;
  }

  // Check for entangled lanes and add them to the batch.
  //
  // A lane is said to be entangled with another when it's not allowed to render
  // in a batch that does not also include the other lane. Typically we do this
  // when multiple updates have the same source, and we only want to respond to
  // the most recent event from that source.
  //
  // Note that we apply entanglements *after* checking for partial work above.
  // This means that if a lane is entangled during an interleaved event while
  // it's already rendering, we won't interrupt it. This is intentional, since
  // entanglement is usually "best effort": we'll try our best to render the
  // lanes in the same batch, but it's not worth throwing out partially
  // completed work in order to do it.
  // TODO: Reconsider this. The counter-argument is that the partial work
  // represents an intermediate state, which we don't want to show to the user.
  // And by spending extra time finishing it, we're increasing the amount of
  // time it takes to show the final state, which is what they are actually
  // waiting for.
  //
  // For those exceptions where entanglement is semantically important,
  // we should ensure that there is no partial work at the
  // time we apply the entanglement.
  let prevLanes;
  do {
    prevLanes = entangledLanes;
    let lanes = entangledLanes & root.entangledLanes;
    while (lanes > 0) {
      const index = pickArbitraryLaneIndex(lanes);
      const lane = 1 << index;

      entangledLanes |= root.entanglements[index];

      lanes &= ~lane;
    }
    // Async actions can entangle lanes on every root. If that added any lanes,
    // those may be entangled with others on this root.
    entangledLanes = getLanesInSameGroups(entangledLanes);
  } while (
    entangledLanes !== prevLanes &&
    (entangledLanes & combinedLanes) !== NoLanes
  );

  return entangledLanes;
}

const syncLaneExpirationMs = 250;
export const transitionLaneExpirationMs = 5000;

function computeExpirationTime(lane: Lane, currentTime: number) {
  if (
    lane &
    (SyncHydrationLane |
      SyncLane |
      InputContinuousHydrationLane |
      InputContinuousLane |
      GestureLane)
  ) {
    // User interactions should expire slightly more quickly.
    //
    // NOTE: This is set to the corresponding constant as in Scheduler.js.
    // When we made it larger, a product metric in www regressed, suggesting
    // there's a user interaction that's being starved by a series of
    // synchronous updates. If that theory is correct, the proper solution is
    // to fix the starvation. However, this scenario supports the idea that
    // expiration times are an important safeguard when starvation
    // does happen.
    return currentTime + syncLaneExpirationMs;
  }
  if (
    lane &
    (DefaultHydrationLane |
      DefaultLane |
      TransitionHydrationLane |
      TransitionLanes)
  ) {
    return currentTime + transitionLaneExpirationMs;
  }
  // TODO: Retries should be allowed to expire if they are CPU bound for
  // too long, but when I made this change it caused a spike in browser
  // crashes. There must be some other underlying bug; not super urgent but
  // ideally should figure out why and fix it. Unfortunately we don't have
  // a repro for the crashes, only detected via production metrics.
  //
  // Anything idle priority or lower should never expire.
  return NoTimestamp;
}

export function markStarvedLanesAsExpired(
  root: FiberRoot,
  currentTime: number,
): void {
  // TODO: This gets called every time we yield. We can optimize by storing
  // the earliest expiration time on the root. Then use that to quickly bail out
  // of this function.

  const pendingLanes = root.pendingLanes;
  const suspendedLanes = root.suspendedLanes;
  const pingedLanes = root.pingedLanes;
  const expirationTimes = root.expirationTimes;

  // Iterate through the pending lanes and check if we've reached their
  // expiration time. If so, we'll assume the update is being starved and mark
  // it as expired to force it to finish.
  // TODO: We should be able to replace this with upgradePendingLanesToSync
  //
  // We exclude retry lanes because those must always be time sliced, in order
  // to unwrap uncached promises.
  // TODO: Write a test for this
  let lanes = pendingLanes & ~RetryLanes;
  while (lanes > 0) {
    const index = pickArbitraryLaneIndex(lanes);
    const lane = 1 << index;

    const expirationTime = expirationTimes[index];
    if (expirationTime === NoTimestamp) {
      // Found a pending lane with no expiration time. If it's not suspended, or
      // if it's pinged, assume it's CPU-bound. Compute a new expiration time
      // using the current time.
      if (
        (lane & suspendedLanes) === NoLanes ||
        (lane & pingedLanes) !== NoLanes
      ) {
        // Assumes timestamps are monotonically increasing.
        expirationTimes[index] = computeExpirationTime(lane, currentTime);
      }
    } else if (expirationTime <= currentTime) {
      // This lane expired
      root.expiredLanes |= lane;
    }

    lanes &= ~lane;
  }
}

// This returns the highest priority pending lanes regardless of whether they
// are suspended.
export function getHighestPriorityPendingLanes(root: FiberRoot): Lanes {
  return getHighestPriorityLanes(root, root.pendingLanes);
}

/** @noinline */
export function getLanesToRetrySynchronouslyOnError(
  root: FiberRoot,
  originallyAttemptedLanes: Lanes,
): Lanes {
  if (root.errorRecoveryDisabledLanes & originallyAttemptedLanes) {
    // The error recovery mechanism is disabled until these lanes are cleared.
    return NoLanes;
  }

  // Lanes that wait for an async action would only suspend the retry, and then
  // the error isn't shown until the action finishes.
  return (
    (root.pendingLanes & ~OffscreenLane & ~lanesOfRunningActions) |
    originallyAttemptedLanes
  );
}

export function includesSyncLane(lanes: Lanes): boolean {
  return (lanes & (SyncLane | SyncHydrationLane)) !== NoLanes;
}

export function includesNonIdleWork(lanes: Lanes): boolean {
  return (lanes & NonIdleLanes) !== NoLanes;
}
export function includesOnlyRetries(lanes: Lanes): boolean {
  return (lanes & RetryLanes) === lanes;
}

export function includesOnlyRetriesOrOffscreen(lanes: Lanes): boolean {
  return (lanes & (RetryLanes | OffscreenLane)) === lanes;
}

export function includesOnlyNonUrgentLanes(lanes: Lanes): boolean {
  // TODO: Should hydration lanes be included here? This function is only
  // used in `updateDeferredValueImpl`.
  const UrgentLanes =
    SyncLane | InputContinuousLane | DefaultLane | GestureLane;
  return (lanes & UrgentLanes) === NoLanes;
}
export function includesOnlyTransitions(lanes: Lanes): boolean {
  return (lanes & TransitionLanes) === lanes;
}

export function includesTransitionLane(lanes: Lanes): boolean {
  return (lanes & TransitionLanes) !== NoLanes;
}

export function includesRetryLane(lanes: Lanes): boolean {
  return (lanes & RetryLanes) !== NoLanes;
}

export function includesIdleGroupLanes(lanes: Lanes): boolean {
  return (
    (lanes &
      (SelectiveHydrationLane |
        IdleHydrationLane |
        IdleLane |
        OffscreenLane |
        DeferredLane)) !==
    NoLanes
  );
}

export function includesOnlyHydrationLanes(lanes: Lanes): boolean {
  return (lanes & HydrationLanes) === lanes;
}

export function includesOnlyOffscreenLanes(lanes: Lanes): boolean {
  return (lanes & OffscreenLane) === lanes;
}

export function includesOnlyHydrationOrOffscreenLanes(lanes: Lanes): boolean {
  return (lanes & (HydrationLanes | OffscreenLane)) === lanes;
}

export function includesOnlyViewTransitionEligibleLanes(lanes: Lanes): boolean {
  return (lanes & (TransitionLanes | RetryLanes | IdleLane)) === lanes;
}

export function includesOnlySuspenseyCommitEligibleLanes(
  lanes: Lanes,
): boolean {
  return (
    (lanes & (TransitionLanes | RetryLanes | IdleLane | GestureLane)) === lanes
  );
}

export function includesLoadingIndicatorLanes(lanes: Lanes): boolean {
  return (lanes & (SyncLane | DefaultLane)) !== NoLanes;
}

export function includesBlockingLane(lanes: Lanes): boolean {
  const SyncDefaultLanes =
    SyncHydrationLane |
    SyncLane |
    InputContinuousHydrationLane |
    InputContinuousLane |
    DefaultHydrationLane |
    DefaultLane |
    GestureLane;
  return (lanes & SyncDefaultLanes) !== NoLanes;
}

export function includesExpiredLane(root: FiberRoot, lanes: Lanes): boolean {
  // This is a separate check from includesBlockingLane because a lane can
  // expire after a render has already started.
  return (lanes & root.expiredLanes) !== NoLanes;
}

export function isBlockingLane(lane: Lane): boolean {
  const SyncDefaultLanes =
    SyncHydrationLane |
    SyncLane |
    InputContinuousHydrationLane |
    InputContinuousLane |
    DefaultHydrationLane |
    DefaultLane |
    GestureLane;
  return (lane & SyncDefaultLanes) !== NoLanes;
}

export function isTransitionLane(lane: Lane): boolean {
  return (lane & TransitionLanes) !== NoLanes;
}

export function isGestureRender(lanes: Lanes): boolean {
  if (!enableGestureTransition) {
    return false;
  }
  // This should render only the one lane.
  return lanes === GestureLane;
}

export function claimNextTransitionUpdateLane(): Lane {
  // Cycle through the lanes, assigning each new transition to the next lane.
  // Skip the lanes that are still in use, because the new transition would have
  // to wait for whatever they are waiting for. An async action can use a lane
  // for much longer than it takes to cycle through all of them. If they are all
  // in use, share the next one.
  let lane = nextTransitionUpdateLane;
  while (laneInstances[laneToIndex(lane)] !== null) {
    lane = getTransitionUpdateLaneAfter(lane);
    if (lane === nextTransitionUpdateLane) {
      break;
    }
  }
  nextTransitionUpdateLane = getTransitionUpdateLaneAfter(lane);
  return lane;
}

// Whether a render is only the result of a deferred value. If it's batched with an
// update, it isn't.
export function isDeferredRender(
  rootRenderLanes: Lanes,
  entangledLanes: Lanes,
): boolean {
  return (
    (entangledLanes & DeferredLane) !== NoLanes &&
    (rootRenderLanes & UpdateLanes) === NoLanes
  );
}

// Whether something was updated. useDeferredValue also marks its component, but that's
// a part of rendering it.
export function includesUpdate(lanes: Lanes): boolean {
  return (
    (lanes & ~(TransitionDeferredLanes | DeferredLane | OffscreenLane)) !==
    NoLanes
  );
}

export function includesDeferredWork(lanes: Lanes): boolean {
  return (lanes & TransitionDeferredLanes) !== NoLanes;
}

function getTransitionUpdateLaneAfter(lane: Lane): Lane {
  const nextLane = lane << 1;
  return (nextLane & TransitionUpdateLanes) === NoLanes
    ? TransitionLane1
    : nextLane;
}

// The lane for what a render defers. While it waits for data, a render can be attempted
// several times. Each attempt has to use the same lane, or there would always be a new
// deferred render that wasn't attempted yet.
export function getTransitionDeferredLane(
  root: FiberRoot,
  entangledRenderLanes: Lanes,
): Lane {
  const updateLanes = entangledRenderLanes & UpdateLanes;
  let lanes =
    updateLanes !== NoLanes
      ? root.pendingLanes & TransitionDeferredLanes
      : NoLanes;
  while (lanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(lanes);
    if ((root.entanglements[index] & UpdateLanes) === updateLanes) {
      return 1 << index;
    }
    lanes &= ~(1 << index);
  }
  return claimNextTransitionDeferredLane();
}

function claimNextTransitionDeferredLane(): Lane {
  const lane = nextTransitionDeferredLane;
  nextTransitionDeferredLane <<= 1;
  if ((nextTransitionDeferredLane & TransitionDeferredLanes) === NoLanes) {
    nextTransitionDeferredLane = TransitionLane11;
  }
  return lane;
}

export function claimNextRetryLane(pendingLanes: Lanes): Lane {
  if ((pendingLanes & RetryLanes) !== RetryLanes) {
    // In a lane that's already waiting, React couldn't tell that this boundary waits too.
    // Then it wouldn't prerender what comes after the part that suspended.
    while ((nextRetryLane & pendingLanes) !== NoLanes) {
      moveToNextRetryLane();
    }
  }
  const lane = nextRetryLane;
  moveToNextRetryLane();
  return lane;
}

function moveToNextRetryLane(): void {
  nextRetryLane <<= 1;
  if ((nextRetryLane & RetryLanes) === NoLanes) {
    nextRetryLane = RetryLane1;
  }
}

export function getHighestPriorityLane(lanes: Lanes): Lane {
  return lanes & -lanes;
}

function getLanesOfEqualOrHigherPriority(lanes: Lane | Lanes): Lanes {
  // Create a mask with all bits to the right or same as the highest bit.
  // So if lanes is 0b100, the result would be 0b111.
  // If lanes is 0b101, the result would be 0b111.
  const lowestPriorityLaneIndex = 31 - clz32(lanes);
  return (1 << (lowestPriorityLaneIndex + 1)) - 1;
}

export function pickArbitraryLane(lanes: Lanes): Lane {
  // This wrapper function gets inlined. Only exists so to communicate that it
  // doesn't matter which bit is selected; you can pick any bit without
  // affecting the algorithms where its used. Here I'm using
  // getHighestPriorityLane because it requires the fewest operations.
  return getHighestPriorityLane(lanes);
}

export function pickArbitraryLaneIndex(lanes: Lanes): number {
  return 31 - clz32(lanes);
}

function laneToIndex(lane: Lane) {
  return pickArbitraryLaneIndex(lane);
}

export function includesSomeLane(a: Lanes | Lane, b: Lanes | Lane): boolean {
  return (a & b) !== NoLanes;
}

export function isSubsetOfLanes(set: Lanes, subset: Lanes | Lane): boolean {
  return (set & subset) === subset;
}

export function mergeLanes(a: Lanes | Lane, b: Lanes | Lane): Lanes {
  return a | b;
}

// A node can have a second fiber, which needs to know about the same work.
export function addLanesToNode(fiber: Fiber, lanes: Lanes): void {
  fiber.lanes |= getLanesForFiber(lanes);
  const alternate = fiber.alternate;
  if (alternate !== null) {
    alternate.lanes |= getLanesForFiber(lanes);
  }
}

export function addChildLanesToNode(fiber: Fiber, lanes: Lanes): void {
  fiber.childLanes |= getLanesForFiber(lanes);
  const alternate = fiber.alternate;
  if (alternate !== null) {
    alternate.childLanes |= getLanesForFiber(lanes);
  }
}

export function removeLanes(set: Lanes, subset: Lanes | Lane): Lanes {
  return set & ~subset;
}

export function intersectLanes(a: Lanes | Lane, b: Lanes | Lane): Lanes {
  return a & b;
}

// The lanes for a fiber that gets work in this render. DeferredLane is the only lane that's not
// a small integer in Chrome. If one fiber had it, all of them would get another shape, one by
// one. A render that has it always has another lane, too.
export function getLanesForFiber(renderLanes: Lanes): Lanes {
  return renderLanes & ~DeferredLane;
}

// Seems redundant, but it changes the type from a single lane (used for
// updates) to a group of lanes (used for flushing work).
export function laneToLanes(lane: Lane): Lanes {
  return lane;
}

export function higherPriorityLane(a: Lane, b: Lane): Lane {
  // This works because the bit ranges decrease in priority as you go left.
  return a !== NoLane && a < b ? a : b;
}

export function createLaneMap<T>(initial: T): LaneMap<T> {
  // Intentionally pushing one by one.
  // https://v8.dev/blog/elements-kinds#avoid-creating-holes
  const laneMap = [];
  for (let i = 0; i < TotalLanes; i++) {
    laneMap.push(initial);
  }
  return laneMap;
}

// A bit names one lane until nothing uses it anymore. Wrapping around to a bit
// that's still in use joins the existing lane, even on another root.
export type LaneInstance = {
  lane: Lane,
  holds: number,
  storage: HeldLaneStorage | null,
  // The queues that have received an update in this lane, and the transitions of
  // the actions that started in it.
  queues: WeakSet<interface {}> | Set<interface {}> | null,
  group: LaneGroup,
  // Resolves when no action in the group is running anymore. Only created if
  // something waits for it.
  actionThenable: Thenable<void> | null,
};

// The lanes in a group always render in the same batch, on every root. A lane
// starts in its own group.
type LaneGroup = {
  lanes: Lanes,
  // The Transition types that apply to the updates in the lanes.
  transitionTypes: null | TransitionTypes,
  // How many async actions are running in the lanes. The lanes can't be shown
  // until there are none.
  runningActions: number,
};

const laneInstances: LaneMap<LaneInstance | null> = createLaneMap(null);
// The last one that wasn't needed anymore. Nothing but its lane was set, so the next lane
// uses it again. Otherwise each update would create one.
let unusedInstance: LaneInstance | null = null;
let lanesWithStorage = NoLanes;
// The lanes that are in a group with other lanes.
let combinedLanes = NoLanes;
// The lanes that are in a group with a running action. The group holds them.
export let lanesOfRunningActions: Lanes = NoLanes;

function holdLane(index: number): LaneInstance {
  const existingInstance = laneInstances[index];
  if (existingInstance !== null) {
    existingInstance.holds++;
    return existingInstance;
  }
  const lane = 1 << index;
  let instance = unusedInstance;
  if (instance !== null) {
    unusedInstance = null;
    instance.lane = instance.group.lanes = lane;
    instance.holds = 1;
  } else {
    instance = {
      lane,
      holds: 1,
      storage: null,
      queues: null,
      group: {lanes: lane, transitionTypes: null, runningActions: 0},
      actionThenable: null,
    };
  }
  laneInstances[index] = instance;
  return instance;
}

function releaseLane(index: number): void {
  const instance = laneInstances[index];
  if (instance !== null && --instance.holds === 0) {
    laneInstances[index] = null;
    const lane = 1 << index;
    const {group} = instance;
    if (
      instance.storage === null &&
      instance.queues === null &&
      instance.actionThenable === null &&
      group.lanes === lane &&
      group.transitionTypes === null
    ) {
      unusedInstance = instance;
    }
    lanesWithStorage &= ~lane;
    combinedLanes &= ~lane;
    // The next update to use this lane has nothing to do with the other lanes.
    group.lanes &= ~lane;
  }
}

// From now on, these lanes render in the same batch. Unlike markRootEntangled,
// this applies to every root, and to updates in hidden trees. The caller holds
// the lanes.
export function combineLanes(lanesToCombine: Lanes): void {
  const lanes = getLanesInSameGroups(lanesToCombine);
  if (getInstanceOfLane(lanes).group.lanes === lanes) {
    // They are in one group already.
    return;
  }
  const group: LaneGroup = {
    lanes,
    transitionTypes: getTransitionTypesOfLanes(lanes),
    runningActions: 0,
  };
  combinedLanes |= lanes;
  getInstancesOfLanes(lanes).forEach(instance => {
    // Only count them once if several lanes were in this group.
    group.runningActions += instance.group.runningActions;
    instance.group.runningActions = 0;
    instance.group = group;
  });
  if (group.runningActions > 0) {
    holdLanesForActions(group.lanes);
  }
}

function getInstanceOfLane(lanes: Lanes): LaneInstance {
  // The caller knows that the lane is in use.
  return laneInstances[pickArbitraryLaneIndex(lanes)] as any;
}

// Those that are in use, in the order in which lanes are assigned. This is only for
// what's rare. An update of each component shouldn't create an array.
function getInstancesOfLanes(lanes: Lanes): Array<LaneInstance> {
  const instances = [];
  while (lanes !== NoLanes) {
    const lane = getHighestPriorityLane(lanes);
    lanes &= ~lane;
    const instance = laneInstances[laneToIndex(lane)];
    if (instance !== null) {
      instances.push(instance);
    }
  }
  return instances;
}

function holdLanesForActions(lanes: Lanes): void {
  holdLanes(lanes & ~lanesOfRunningActions);
  lanesOfRunningActions |= lanes;
}

export function startActionInLane(lane: Lane): LaneInstance {
  const index = laneToIndex(lane);
  const instance = holdLane(index);
  instance.group.runningActions++;
  holdLanesForActions(instance.group.lanes);
  releaseLane(index);
  return instance;
}

// Returns the lanes that don't have to wait anymore, and calls the listeners
// of everything that did.
export function finishActionInLane(instance: LaneInstance): Lanes {
  // The group may have changed since the action started.
  const group = instance.group;
  if (--group.runningActions > 0) {
    return NoLanes;
  }
  const finishedLanes = group.lanes;
  const thenables: Array<any> = [];
  getInstancesOfLanes(finishedLanes).forEach(finishedInstance => {
    if (finishedInstance.actionThenable !== null) {
      thenables.push(finishedInstance.actionThenable);
      finishedInstance.actionThenable = null;
    }
  });
  lanesOfRunningActions &= ~finishedLanes;
  releaseLanes(finishedLanes);
  // Mark all of them before notifying anyone.
  thenables.forEach(thenable => {
    thenable.status = 'fulfilled';
  });
  thenables.forEach(thenable => {
    thenable.listeners.forEach(listener => listener());
  });
  return finishedLanes;
}

// If the lane is waiting for an action, returns a thenable to suspend on until
// it isn't anymore.
export function peekRunningActionThenable(lane: Lane): Thenable<void> | null {
  if ((lane & lanesOfRunningActions) === NoLanes) {
    return null;
  }
  const instance = getInstanceOfLane(lane);
  if (instance.actionThenable === null) {
    const listeners: Array<() => mixed> = [];
    const thenable: Thenable<void> = {
      status: 'pending',
      value: undefined,
      listeners,
      // It does not resolve to a value because it's only used for suspending
      // the UI.
      then(resolve: void => mixed) {
        if (thenable.status === 'pending') {
          listeners.push(resolve);
        } else {
          // The action finished before what suspended has committed.
          Promise.resolve().then(resolve);
        }
      },
    } as any;
    instance.actionThenable = thenable;
  }
  return instance.actionThenable;
}

// The lanes among these that are waiting for an action, together with what
// identifies them after the lane has been reused.
export function getLaneInstancesOfRunningActions(
  lanes: Lanes,
): Array<LaneInstance> {
  return getInstancesOfLanes(lanes & lanesOfRunningActions);
}

// Returns the given lanes and all lanes that are in a group with them.
export function getLanesInSameGroups(lanes: Lanes): Lanes {
  let allLanes = lanes;
  let lanesInGroups = lanes & combinedLanes;
  while (lanesInGroups !== NoLanes) {
    const groupLanes = getInstanceOfLane(lanesInGroups).group.lanes;
    allLanes |= groupLanes;
    lanesInGroups &= ~groupLanes;
  }
  return allLanes;
}

// All of the updates in a queue that wait for an action are in the same group, so
// it doesn't matter which lane this returns.
export function getRunningActionLaneOfQueue(queue: interface {}): Lane {
  let lanes = lanesOfRunningActions;
  while (lanes !== NoLanes) {
    const {lane, queues} = getInstanceOfLane(lanes);
    if (queues !== null && queues.has(queue)) {
      return lane;
    }
    lanes &= ~lane;
  }
  return NoLane;
}

// Records that the queue received an update in this lane. Returns the lane and
// the ones among the given lanes that also have an update in the queue. We can't
// store the lanes on the queue because we wouldn't know when they are reused.
export function addLaneToQueue(
  queue: interface {},
  lane: Lane,
  otherLanes: Lanes,
): Lanes {
  let lanesOfQueue: Lanes = lane;
  let lanes = otherLanes & TransitionLanes & ~lane;
  while (lanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(lanes);
    const otherLane = 1 << index;
    lanes &= ~otherLane;
    const otherInstance = laneInstances[index];
    if (
      otherInstance !== null &&
      otherInstance.queues !== null &&
      otherInstance.queues.has(queue)
    ) {
      lanesOfQueue |= otherLane;
    }
  }
  const instance = laneInstances[laneToIndex(lane)];
  if (instance !== null) {
    if (instance.queues === null) {
      instance.queues = new WeakSet();
    }
    instance.queues.add(queue);
  }
  return lanesOfQueue;
}

/** @noinline */
export function addTransitionTypesToLane(
  lane: Lane,
  transitionTypes: TransitionTypes,
): void {
  const instance = laneInstances[laneToIndex(lane)];
  // If nothing holds the lane, there are no updates that the types apply to.
  if (instance !== null) {
    const group = instance.group;
    group.transitionTypes = mergeTransitionTypes(
      group.transitionTypes,
      transitionTypes,
    );
  }
}

export function getTransitionTypesOfLanes(
  lanes: Lanes,
): null | TransitionTypes {
  let transitionTypes: null | TransitionTypes = null;
  getInstancesOfLanes(lanes & TransitionLanes).forEach(({group}) => {
    if (group.transitionTypes !== null) {
      transitionTypes = mergeTransitionTypes(
        transitionTypes,
        group.transitionTypes,
      );
    }
  });
  return transitionTypes;
}

function mergeTransitionTypes(
  existingTypes: null | TransitionTypes,
  newTypes: TransitionTypes,
): TransitionTypes {
  const mergedTypes = existingTypes === null ? [] : existingTypes;
  for (let i = 0; i < newTypes.length; i++) {
    const transitionType = newTypes[i];
    if (mergedTypes.indexOf(transitionType) === -1) {
      mergedTypes.push(transitionType);
    }
  }
  return mergedTypes;
}

// Each root holds a lane once, regardless of how many updates it receives.
// Events, async actions, and commits can hold a lane without a pending root.
function holdRootLanes(root: FiberRoot, lanes: Lanes): void {
  lanes &= ~root.pendingLanes;
  while (lanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(lanes);
    lanes &= ~(1 << index);
    holdLane(index);
    root.transitionOrders[index] = ++lastTransitionOrder;
  }
}

export function holdLanes(lanes: Lanes): void {
  while (lanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(lanes);
    lanes &= ~(1 << index);
    holdLane(index);
  }
}

export function releaseLanes(lanes: Lanes): void {
  while (lanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(lanes);
    lanes &= ~(1 << index);
    releaseLane(index);
  }
}

export function getLanesWithStorage(): Lanes {
  return lanesWithStorage;
}

export function peekLaneStorage(index: number): HeldLaneStorage | null {
  const lane = laneInstances[index];
  return lane === null ? null : lane.storage;
}

export function getLaneStorage(index: number): HeldLaneStorage {
  // The caller already holds this lane.
  const lane: LaneInstance = laneInstances[index] as any;
  if (lane.storage === null) {
    lane.storage = {storage: {cache: null}, next: null};
    lanesWithStorage |= 1 << index;
  }
  return lane.storage;
}

export function markRootUpdated(root: FiberRoot, updateLane: Lane) {
  holdRootLanes(root, updateLane);
  root.pendingLanes |= updateLane;
  if ((updateLane & UpdateLanes) !== NoLanes) {
    // An app updates something, so what failed is tried again after that.
    root.failedLanes = NoLanes;
  }
  if (enableDefaultTransitionIndicator) {
    // Mark that this lane might need a loading indicator to be shown.
    root.indicatorLanes |= updateLane & TransitionLanes;
  }

  // If there are any suspended transitions, it's possible this new update
  // could unblock them. Clear the suspended lanes so that we can try rendering
  // them again.
  //
  // TODO: We really only need to unsuspend only lanes that are in the
  // `subtreeLanes` of the updated fiber, or the update lanes of the return
  // path. This would exclude suspended updates in an unrelated sibling tree,
  // since there's no way for this update to unblock it.
  //
  // We don't do this if the incoming update is idle, because we never process
  // idle updates until after all the regular updates have finished; there's no
  // way it could unblock a transition.
  if (updateLane !== IdleLane) {
    unsuspendLanes(root, updateLane);
  }
}

// Lets the root try its suspended lanes again. Except for lanes that wait for an
// async action: only the action can unblock them, and it pings them when it has
// finished. If we tried them again whenever something else updates or commits,
// every action that is running would be rendered each time.
function unsuspendLanes(root: FiberRoot, updatedLanes: Lanes): void {
  const waitingLanes =
    root.suspendedLanes &
    ~root.pingedLanes &
    ~updatedLanes &
    root.pendingLanes &
    lanesOfRunningActions;
  root.suspendedLanes = waitingLanes;
  root.pingedLanes = NoLanes;
  root.warmLanes &= waitingLanes;
}

export function markRootSuspended(
  root: FiberRoot,
  suspendedLanes: Lanes,
  prewarmedLanes: Lanes,
  spawnedLane: Lane,
  didAttemptEntireTree: boolean,
) {
  // TODO: Split this into separate functions for marking the root at the end of
  // a render attempt versus suspending while the root is still in progress.
  const previouslySuspendedLanes = root.suspendedLanes & ~root.pingedLanes;
  root.suspendedLanes |= suspendedLanes;
  root.pingedLanes &= ~suspendedLanes;

  if (didAttemptEntireTree) {
    // Mark these lanes as warm so we know there's nothing else to work on.
    root.warmLanes |= suspendedLanes | prewarmedLanes;
  } else {
    // Render unwound without attempting all the siblings. Do no mark the lanes
    // as warm. This will cause a prewarm render to be scheduled.
  }

  // The suspended lanes are no longer CPU-bound. Clear their expiration times.
  const expirationTimes = root.expirationTimes;
  let lanes = suspendedLanes;
  while (lanes > 0) {
    const index = pickArbitraryLaneIndex(lanes);
    const lane = 1 << index;

    expirationTimes[index] = NoTimestamp;

    lanes &= ~lane;
  }

  if (
    spawnedLane !== NoLane &&
    // A suspended attempt commits nothing. If it carried updates, the spawned
    // task is entangled with them below and retries them together. If it
    // carried none (hydration, a Suspense retry), the spawned task would
    // render nothing and commit, and that commit clears the suspended lanes,
    // so the suspended work would be retried at once, in a loop, until its
    // data arrives. The deferred values are requested again by that retry.
    includesSomeLane(suspendedLanes, UpdateLanes)
  ) {
    markSpawnedDeferredLane(root, spawnedLane, suspendedLanes);
    if (isSubsetOfLanes(previouslySuspendedLanes, suspendedLanes)) {
      // Nothing changed since the last attempt, so if the spawned task waited, it still
      // does. If it was tried again, this one would be next after that, and so on.
      root.suspendedLanes |= spawnedLane & previouslySuspendedLanes;
    }
  }
}

export function markRootPinged(root: FiberRoot, pingedLanes: Lanes) {
  root.pingedLanes |= root.suspendedLanes & pingedLanes;
  // The data that just resolved could have unblocked additional children, which
  // will also need to be prewarmed if something suspends again.
  root.warmLanes &= ~pingedLanes;
}

export function markRootGestureFinished(root: FiberRoot) {
  if ((root.pendingLanes & GestureLane) !== NoLanes) {
    root.pendingLanes &= ~GestureLane;
    releaseLane(pickArbitraryLaneIndex(GestureLane));
  }
}

export function markRootFinished(
  root: FiberRoot,
  finishedLanes: Lanes,
  finishedEntangledLanes: Lanes,
  remainingLanes: Lanes,
  spawnedLane: Lane,
  updatedLanes: Lanes,
  suspendedRetryLanes: Lanes,
) {
  const previouslyPendingLanes = root.pendingLanes;
  const noLongerPendingLanes = previouslyPendingLanes & ~remainingLanes;

  holdRootLanes(root, remainingLanes);
  root.pendingLanes = remainingLanes;

  // Neither a retry of other boundaries nor a render for a deferred value unblocks the ones
  // that still wait for data. They can still render, but only to prerender.
  const isWaitUnchanged =
    (finishedLanes & ~TransitionDeferredLanes) === NoLanes ||
    includesOnlyRetries(finishedLanes);
  const waitingRetryLanes = isWaitUnchanged
    ? root.suspendedLanes & ~root.pingedLanes & remainingLanes & RetryLanes
    : NoLanes;

  // Let's try everything again
  unsuspendLanes(root, NoLanes);

  if (enableDefaultTransitionIndicator) {
    root.indicatorLanes &= remainingLanes;
  }

  root.expiredLanes &= remainingLanes;
  if (!includesSomeLane(remainingLanes, HydrationLanes | OffscreenLane)) {
    // All boundaries are hydrated, or wait for something.
    root.hydrationInterruptedAt = NoTimestamp;
  }
  root.replacedLanes &= remainingLanes;

  root.entangledLanes &= remainingLanes;

  root.errorRecoveryDisabledLanes &= remainingLanes;
  root.shellSuspendCounter = 0;

  const entanglements = root.entanglements;
  const expirationTimes = root.expirationTimes;
  const hiddenUpdates = root.hiddenUpdates;

  // A lane that has finished may be given to an unrelated transition later, so
  // remove it from the entanglements of the other lanes.
  let entangledLanes = root.entangledLanes;
  while (entangledLanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(entangledLanes);
    entangledLanes &= ~(1 << index);
    entanglements[index] &= ~noLongerPendingLanes;
  }

  // Clear the lanes that no longer have pending work, and the hidden updates
  // of the lanes that we just rendered.
  let lanes = noLongerPendingLanes | finishedEntangledLanes;
  while (lanes > 0) {
    const index = pickArbitraryLaneIndex(lanes);
    const lane = 1 << index;

    if ((noLongerPendingLanes & lane) !== NoLanes) {
      releaseLane(index);
      entanglements[index] = NoLanes;
      expirationTimes[index] = NoTimestamp;
    }

    if ((finishedLanes & remainingLanes & lane) !== NoLanes) {
      // What's left in it is newer. If it kept its place, a lane that gets updates all
      // the time would always go first, and the others would never render.
      root.transitionOrders[index] = ++lastTransitionOrder;
    }

    const hiddenUpdatesForLane = hiddenUpdates[index];
    if (hiddenUpdatesForLane !== null) {
      hiddenUpdates[index] = null;
      // "Hidden" updates are updates that were made to a hidden component. They
      // have special logic associated with them because they may be entangled
      // with updates that occur outside that tree. But once the outer tree
      // commits, they behave like regular updates.
      //
      // The outer tree commits a lane when we finish rendering it, even if the
      // lane is still pending because it was updated again during the render.
      // That update is not in this list: it's added to its queue after this.
      for (let i = 0; i < hiddenUpdatesForLane.length; i++) {
        const update = hiddenUpdatesForLane[i];
        // $FlowFixMe[invalid-compare]
        if (update !== null) {
          update.lane &= ~OffscreenLane;
        }
      }
    }

    lanes &= ~lane;
  }

  // An outer boundary may have discarded the tree that deferred. An empty
  // deferred render would commit and unblock the same suspended retry again.
  if ((remainingLanes & spawnedLane) !== NoLanes) {
    markSpawnedDeferredLane(
      root,
      spawnedLane,
      // This render finished successfully without suspending, so we don't need
      // to entangle the spawned task with the parent task.
      NoLanes,
    );
  }

  // suspendedRetryLanes represents the retry lanes spawned by new Suspense
  // boundaries during this render that were not later pinged.
  //
  // These lanes were marked as pending on their associated Suspense boundary
  // fiber during the render phase so that we could start rendering them
  // before new data streams in. As soon as the fallback commits, we can try
  // to render them again.
  //
  // But since we know they're still suspended, we can skip straight to the
  // "prerender" mode (i.e. don't skip over siblings after something
  // suspended) instead of the regular mode (i.e. unwind and skip the siblings
  // as soon as something suspends to unblock the rest of the update).
  if (
    // Note that we only do this if there were no updates since we started
    // rendering. This mirrors the logic in markRootUpdated — whenever we
    // receive an update, we reset all the suspended and pinged lanes.
    updatedLanes === NoLanes
  ) {
    // We also need to avoid marking a retry lane as suspended if it was already
    // pending before this render. We can't say these are now suspended if they
    // weren't included in our attempt.
    const freshlySpawnedRetryLanes =
      suspendedRetryLanes &
      // Remove any retry lane that was already pending before our just-finished
      // attempt, and also wasn't included in that attempt.
      ~(previouslyPendingLanes & ~finishedLanes);
    // The other boundaries have to stay suspended, too. Otherwise their next
    // attempt also spawns a retry or a render for a deferred value, whose commit
    // unblocks this one, and so on until the data arrives.
    root.suspendedLanes |= freshlySpawnedRetryLanes | waitingRetryLanes;
  }
}

function markSpawnedDeferredLane(
  root: FiberRoot,
  spawnedLane: Lane,
  entangledLanes: Lanes,
) {
  // This render spawned a deferred task. Mark it as pending.
  holdRootLanes(root, spawnedLane);
  root.pendingLanes |= spawnedLane;
  root.suspendedLanes &= ~spawnedLane;

  // Entangle the spawned lane with the DeferredLane bit so that we know it
  // was the result of another render. This lets us avoid a useDeferredValue
  // waterfall — only the first level will defer.
  // TODO: Now that there is a reserved set of transition lanes that are used
  // exclusively for deferred work, we should get rid of this special
  // DeferredLane bit; the same information can be inferred by checking whether
  // the lane is one of the TransitionDeferredLanes. The only reason this still
  // exists is because we need to also do the same for OffscreenLane. That
  // requires additional changes because there are more places around the
  // codebase that treat OffscreenLane as a magic value; would need to check
  // for a new OffscreenDeferredLane, too. Will leave this for a follow-up.
  const spawnedLaneIndex = laneToIndex(spawnedLane);
  root.entangledLanes |= spawnedLane;
  root.entanglements[spawnedLaneIndex] |=
    DeferredLane |
    // If the parent render task suspended, we must also entangle those lanes
    // with the spawned task, so that the deferred task includes all the same
    // updates that the parent task did. We can exclude any lane that is not
    // used for updates (e.g. Offscreen).
    (entangledLanes & UpdateLanes);
}

export function markRootEntangled(root: FiberRoot, entangledLanes: Lanes) {
  // In addition to entangling each of the given lanes with each other, we also
  // have to consider _transitive_ entanglements. For each lane that is already
  // entangled with *any* of the given lanes, that lane is now transitively
  // entangled with *all* the given lanes.
  //
  // Translated: If C is entangled with A, then entangling A with B also
  // entangles C with B.
  //
  // If this is hard to grasp, it might help to intentionally break this
  // function and look at the tests that fail in ReactTransition-test.js. Try
  // commenting out one of the conditions below.

  const entanglements = root.entanglements;

  // The given lanes may already be entangled with other lanes. Those are now
  // entangled with all the given lanes, too. Add them first. This is so that
  // each lane lists everything it is entangled with, however far: reading the
  // entanglements of a lane does not follow them any further.
  let lanes = entangledLanes;
  while (lanes) {
    const index = pickArbitraryLaneIndex(lanes);
    const lane = 1 << index;
    if ((root.entangledLanes & lane) !== NoLanes) {
      entangledLanes |= entanglements[index];
    } else {
      // These are left over from an earlier use of the lane.
      entanglements[index] = NoLanes;
    }
    lanes &= ~lane;
  }

  const rootEntangledLanes = (root.entangledLanes |= entangledLanes);
  lanes = rootEntangledLanes;
  while (lanes) {
    const index = pickArbitraryLaneIndex(lanes);
    const lane = 1 << index;
    if (
      // Is this one of the newly entangled lanes?
      (lane & entangledLanes) |
      // Is this lane transitively entangled with the newly entangled lanes?
      (entanglements[index] & entangledLanes)
    ) {
      entanglements[index] |= entangledLanes;
    }
    lanes &= ~lane;
  }
}

/** @noinline */
export function upgradePendingLanesToSync(
  root: FiberRoot,
  lanesToUpgrade: Lanes,
) {
  // Same as upgradePendingLaneToSync but accepts multiple lanes, so it's a
  // bit slower.
  holdRootLanes(root, SyncLane);
  root.pendingLanes |= SyncLane;
  root.entangledLanes |= SyncLane;
  let lanes = lanesToUpgrade;
  while (lanes) {
    const index = pickArbitraryLaneIndex(lanes);
    const lane = 1 << index;
    root.entanglements[SyncLaneIndex] |= lane;
    lanes &= ~lane;
  }
}

/** @noinline */
export function markHiddenUpdate(
  root: FiberRoot,
  update: StateUpdate<any, any>,
  lane: Lane,
) {
  const index = laneToIndex(lane);
  const hiddenUpdates = root.hiddenUpdates;
  const hiddenUpdatesForLane = hiddenUpdates[index];
  if (hiddenUpdatesForLane === null) {
    hiddenUpdates[index] = [update];
  } else {
    hiddenUpdatesForLane.push(update);
  }
  update.lane = lane | OffscreenLane;
}

/** @noinline */
export function getLanesWithHiddenUpdates(
  root: FiberRoot,
  lanes: Lanes,
): Lanes {
  const hiddenUpdates = root.hiddenUpdates;
  let lanesWithHiddenUpdates = NoLanes;
  while (lanes > 0) {
    const index = pickArbitraryLaneIndex(lanes);
    const lane = 1 << index;
    if (hiddenUpdates[index] !== null) {
      lanesWithHiddenUpdates |= lane;
    }
    lanes &= ~lane;
  }
  return lanesWithHiddenUpdates;
}

export function getBumpedLaneForHydration(
  root: FiberRoot,
  renderLanes: Lanes,
  state: SuspenseState,
  boundaryLanes: Lanes,
): Lane {
  const renderLane = getHighestPriorityLane(renderLanes);
  const bumpedLane =
    (renderLane & SyncUpdateLanes) !== NoLane
      ? // Unify sync lanes. We don't do this inside getBumpedLaneForHydrationByLane
        // because that causes things to flush synchronously when they shouldn't.
        // TODO: This is not coherent but that's beacuse the unification is not coherent.
        // We need to get merge these into an actual single lane.
        SyncHydrationLane
      : getBumpedLaneForHydrationByLane(renderLane);
  // Check if the lane we chose is suspended. If so, that indicates that we
  // already attempted and failed to hydrate at that level. Also check if we're
  // already rendering that lane, which is rare but could happen.
  // TODO: This should move into the caller to decide whether giving up is valid.
  if (
    bumpedLane === NoLane ||
    (bumpedLane & (root.suspendedLanes | renderLanes)) !== NoLane
  ) {
    // Give up trying to hydrate and fall back to client render.
    return NoLane;
  }
  // A retry can already be scheduled because the data arrived. Let it
  // hydrate the existing content before a sync update can replace it.
  if (
    // If its commit threw, only the root knows the hydration attempt ended.
    includesSomeLane(boundaryLanes & root.pendingLanes, bumpedLane) ||
    (state.waitingUpdateOrder !== undefined &&
      (root.pingedLanes & renderLane) !== NoLanes)
  ) {
    return bumpedLane;
  }
  // Scheduling hydration wakes suspended updates. If one of them already
  // tried at another priority, don't let it interrupt and schedule hydration
  // again. A later update that reuses its lane gets its own attempt.
  if (
    bumpedLane === state.retryLane ||
    state.waitingUpdateOrder === root.transitionOrders[laneToIndex(renderLane)]
  ) {
    return NoLane;
  }
  const waiting =
    root.suspendedLanes &
    (state.retryLane === SyncHydrationLane
      ? SyncUpdateLanes
      : state.retryLane === TransitionHydrationLane
        ? TransitionLanes | RetryLanes
        : NoLanes);
  if (waiting !== NoLanes) {
    state.waitingUpdateOrder =
      root.transitionOrders[laneToIndex(getHighestPriorityLane(waiting))];
  }
  return bumpedLane;
}

export function getBumpedLaneForHydrationByLane(lane: Lane): Lane {
  if (lane & (SyncUpdateLanes | IdleLane)) {
    // The hydration lane is the one before it.
    return lane >> 1;
  }
  // Everything else is already either a hydration lane, or shouldn't
  // be retried at a hydration lane.
  return lane & (TransitionLanes | RetryLanes)
    ? TransitionHydrationLane
    : NoLane;
}

export function addFiberToLanesMap(
  root: FiberRoot,
  fiber: Fiber,
  lanes: Lanes | Lane,
) {
  if (!enableUpdaterTracking) {
    return;
  }
  if (!isDevToolsPresent) {
    return;
  }
  const pendingUpdatersLaneMap = root.pendingUpdatersLaneMap;
  while (lanes > 0) {
    const index = laneToIndex(lanes);
    const lane = 1 << index;

    const updaters = pendingUpdatersLaneMap[index];
    updaters.add(fiber);

    lanes &= ~lane;
  }
}

export function movePendingFibersToMemoized(root: FiberRoot, lanes: Lanes) {
  if (!enableUpdaterTracking) {
    return;
  }
  if (!isDevToolsPresent) {
    return;
  }
  const pendingUpdatersLaneMap = root.pendingUpdatersLaneMap;
  const memoizedUpdaters = root.memoizedUpdaters;
  while (lanes > 0) {
    const index = laneToIndex(lanes);
    const lane = 1 << index;

    const updaters = pendingUpdatersLaneMap[index];
    if (updaters.size > 0) {
      updaters.forEach(fiber => {
        const alternate = fiber.alternate;
        if (alternate === null || !memoizedUpdaters.has(alternate)) {
          memoizedUpdaters.add(fiber);
        }
      });
      updaters.clear();
    }

    lanes &= ~lane;
  }
}

// Used to name the Performance Track
export function getGroupNameOfHighestPriorityLane(lanes: Lanes): string {
  if (
    lanes &
    (SyncHydrationLane |
      SyncLane |
      InputContinuousHydrationLane |
      InputContinuousLane |
      DefaultHydrationLane |
      DefaultLane)
  ) {
    return 'Blocking';
  }
  if (lanes & GestureLane) {
    return 'Gesture';
  }
  if (lanes & (TransitionHydrationLane | TransitionLanes)) {
    return 'Transition';
  }
  if (lanes & RetryLanes) {
    return 'Suspense';
  }
  if (
    lanes &
    (SelectiveHydrationLane |
      IdleHydrationLane |
      IdleLane |
      OffscreenLane |
      DeferredLane)
  ) {
    return 'Idle';
  }
  return 'Other';
}

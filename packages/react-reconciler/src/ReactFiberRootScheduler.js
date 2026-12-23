/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {FiberRoot} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';
import type {PriorityLevel} from 'scheduler/src/SchedulerPriorities';
import type {Transition} from 'react/src/ReactStartTransition';

import {
  enableProfilerTimer,
  enableProfilerNestedUpdatePhase,
  enableComponentPerformanceTrack,
  enableYieldingBeforePassive,
  enableGestureTransition,
  enableDefaultTransitionIndicator,
} from 'shared/ReactFeatureFlags';
import {
  NoLane,
  NoLanes,
  SyncLane,
  InputContinuousLane,
  DefaultLane,
  getNextLanes,
  includesSyncLane,
  includesTransitionLane,
  markStarvedLanesAsExpired,
  claimNextTransitionUpdateLane,
  getLaneOfTask,
  getLanesInSameGroups,
  getRunningActionLaneOfQueue,
  lanesOfRunningActions,
  pickArbitraryLane,
  markRootEntangled,
  getNextLanesToFlushSync,
  checkIfRootIsPrerendering,
  isGestureRender,
} from './ReactFiberLane';
import {
  CommitContext,
  NoContext,
  RenderContext,
  flushPendingEffects,
  flushPendingEffectsDelayed,
  getExecutionContext,
  getWorkInProgressRoot,
  getWorkInProgressRootRenderLanes,
  getRootWithPendingPassiveEffects,
  getPendingPassiveEffectsLanes,
  hasPendingCommitEffects,
  performWorkOnRoot,
  performOnlyUpdate,
} from './ReactFiberWorkLoop';
import {
  ImmediatePriority as ImmediateSchedulerPriority,
  UserBlockingPriority as UserBlockingSchedulerPriority,
  NormalPriority as NormalSchedulerPriority,
  IdlePriority as IdleSchedulerPriority,
  cancelCallback as Scheduler_cancelCallback,
  scheduleCallback as Scheduler_scheduleCallback,
  now,
} from './Scheduler';
import {
  DiscreteEventPriority,
  ContinuousEventPriority,
  DefaultEventPriority,
  IdleEventPriority,
  lanesToEventPriority,
} from './ReactEventPriorities';
import {
  supportsMicrotasks,
  scheduleMicrotask,
  shouldAttemptEagerTransition,
  trackSchedulerEvent,
  scheduleBeforePaint,
  noTimeout,
} from './ReactFiberConfig';

import ReactSharedInternals from 'shared/ReactSharedInternals';
import isArray from 'shared/isArray';
import {
  resetNestedUpdateFlag,
  syncNestedUpdateFlag,
} from './ReactProfilerTimer';
import {joinRunningActions} from './ReactFiberAsyncAction';

import noop from 'shared/noop';
import reportGlobalError from 'shared/reportGlobalError';
import {endLaneStorageEvent} from './ReactFiberLaneStorage';

import {
  startIsomorphicDefaultIndicatorIfNeeded,
  hasOngoingIsomorphicIndicator,
  retainIsomorphicIndicator,
  markIsomorphicIndicatorHandled,
} from './ReactFiberAsyncAction';

// A linked list of all the roots with pending work. In an idiomatic app,
// there's only a single root, but we do support multi root apps, hence this
// extra complexity. But this module is optimized for the single root case.
export let firstScheduledRoot: FiberRoot | null = null;
let lastScheduledRoot: FiberRoot | null = null;

// Used to prevent redundant mircotasks from being scheduled.
let didScheduleMicrotask: boolean = false;
// `act` "microtasks" are scheduled on the `act` queue instead of an actual
// microtask, so we have to dedupe those separately. This wouldn't be an issue
// if we required all `act` calls to be awaited, which we might in the future.
let didScheduleMicrotask_act: boolean = false;

// Used to quickly bail out of flushSync if there's no sync work to do.
let mightHavePendingSyncWork: boolean = false;

let isFlushingWork: boolean = false;

// Whether a root was scheduled since performOnlyUpdate started. It can be another one.
let didScheduleRoot: boolean = false;

let didScheduleBeforePaint: boolean = false;

// Whether a task did nothing because it ran in the middle of a render or commit.
let didSkipTask: boolean = false;

// The lane shared by the transitions that start in the current event. We may need
// to know it before anything is updated.
let currentEventTransitionLane: Lane = NoLane;

// The transition lanes that were updated in the current event: the lane above,
// and those of actions that started in earlier events.
let currentEventUpdatedTransitionLanes: Lanes = NoLanes;

// The lane of the action that the code that is running belongs to, if we know.
let currentActionLane: Lane = NoLane;

if (__DEV__) {
  const continueOtherRenderers = ReactSharedInternals.continueAfterAct;
  // Called when `act` has emptied its queue, because nobody awaits it. The roots see that their
  // tasks are gone, and schedule them again, with the Scheduler or in the current queue.
  ReactSharedInternals.continueAfterAct = () => {
    ensureScheduleIsScheduled();
    if (getRootWithPendingPassiveEffects() !== null) {
      scheduleCallback(NormalSchedulerPriority, () => {
        flushPendingEffects();
        return null;
      });
    }
    if (continueOtherRenderers != null) {
      continueOtherRenderers();
    }
  };
}

export function ensureRootIsScheduled(root: FiberRoot): void {
  // This function is called whenever a root receives an update. It does two
  // things 1) it ensures the root is in the root schedule, and 2) it ensures
  // there's a pending microtask to process the root schedule.
  //
  // Most of the actual scheduling logic does not happen until
  // `scheduleTaskForRootDuringMicrotask` runs.

  // Add the root to the schedule
  if (root === lastScheduledRoot || root.next !== null) {
    // Fast path. This root is already scheduled.
  } else {
    if (lastScheduledRoot === null) {
      firstScheduledRoot = lastScheduledRoot = root;
    } else {
      lastScheduledRoot.next = root;
      lastScheduledRoot = root;
    }
  }

  // Any time a root received an update, we set this to true until the next time
  // we process the schedule. If it's false, then we can quickly exit flushSync
  // without consulting the schedule.
  mightHavePendingSyncWork = true;
  didScheduleRoot = true;

  ensureScheduleIsScheduled();
}

// If a root has nothing left to do, only the schedule can take it out. If it stayed, roots
// would render in another order later. This also schedules tasks again that were skipped.
export function ensureRootIsUnscheduled(): void {
  ensureScheduleIsScheduled();
}

export function ensureScheduleIsScheduled(): void {
  // At the end of the current event, go through each of the roots and ensure
  // there's a task scheduled for each one at the correct priority.
  if (__DEV__ && ReactSharedInternals.actQueue !== null) {
    // We're inside an `act` scope.
    if (!didScheduleMicrotask_act) {
      didScheduleMicrotask_act = true;
      scheduleImmediateRootScheduleTask();
    }
  } else {
    if (!didScheduleMicrotask) {
      didScheduleMicrotask = true;
      scheduleImmediateRootScheduleTask();
    }
  }
}

export function flushSyncWorkOnAllRoots() {
  // This is allowed to be called synchronously, but the caller should check
  // the execution context first.
  flushSyncWorkAcrossRoots_impl(NoLanes);
}

function flushSyncWorkAcrossRoots_impl(lanesToForceSync: Lanes | Lane) {
  if (isFlushingWork) {
    // Prevent reentrancy.
    // TODO: Is this overly defensive? The callers must check the execution
    // context first regardless.
    return;
  }

  if (!mightHavePendingSyncWork) {
    // Fast path. There's no sync work to do.
    return;
  }

  // There may or may not be synchronous work scheduled. Let's check.
  let didPerformSomeWork;
  let syncTransitionLanes = lanesToForceSync;
  isFlushingWork = true;
  try {
    do {
      didPerformSomeWork = false;
      let root = firstScheduledRoot;
      while (root !== null) {
        didScheduleRoot = false;
        if (
          // Another update in that lane would be rendered together with this one.
          (syncTransitionLanes === NoLanes ||
            syncTransitionLanes === DefaultLane) &&
          includesSyncLane(root.pendingLanes) &&
          // Not to mount a root, because V8 would compile it for nothing.
          root.current.child !== null &&
          performOnlyUpdate(root)
        ) {
          didPerformSomeWork = didPerformSomeWork || didScheduleRoot;
        } else if (syncTransitionLanes !== NoLanes) {
          const nextLanes = getNextLanesToFlushSync(root, syncTransitionLanes);
          if (nextLanes !== NoLanes) {
            // This root has pending sync work. Flush it now.
            didPerformSomeWork = true;
            const didFinish = performSyncWorkOnRoot(
              root,
              nextLanes,
              includesTransitionLane(nextLanes & syncTransitionLanes),
            );
            if (!didFinish) {
              // The same transitions wait in every root.
              syncTransitionLanes = NoLanes;
            }
          }
        } else {
          const workInProgressRoot = getWorkInProgressRoot();
          const workInProgressRootRenderLanes =
            getWorkInProgressRootRenderLanes();
          const rootHasPendingCommit =
            root.cancelPendingCommit !== null ||
            root.timeoutHandle !== noTimeout;
          const nextLanes = getNextLanes(
            root,
            root === workInProgressRoot
              ? workInProgressRootRenderLanes
              : NoLanes,
            rootHasPendingCommit,
          );
          if (
            (includesSyncLane(nextLanes) ||
              (enableGestureTransition && isGestureRender(nextLanes))) &&
            !checkIfRootIsPrerendering(root, nextLanes)
          ) {
            // This root has pending sync work. Flush it now.
            didPerformSomeWork = true;
            performSyncWorkOnRoot(root, nextLanes, false);
          }
        }
        root = root.next;
      }
    } while (didPerformSomeWork);
  } finally {
    // A commit can throw. Without this, nothing on the page would render after that.
    isFlushingWork = false;
  }
}

// Events that are replayed at the end of a commit are events of their own. So each of them
// renders what it updated before the next one, also if something is being flushed right now.
export function flushWorkDuring(replayEvents: () => void): void {
  const wasFlushingWork = isFlushingWork;
  isFlushingWork = false;
  try {
    replayEvents();
  } finally {
    isFlushingWork = wasFlushingWork;
  }
}

// In Firefox, other tasks run while alert() or the debugger blocks the current one.
// If that one is a render or commit, they can't do anything until it's finished.
function shouldSkipTask(): boolean {
  if ((getExecutionContext() & (RenderContext | CommitContext)) !== NoContext) {
    didSkipTask = true;
    return true;
  }
  return false;
}

// Rendering schedules everything again when it's finished. Effects call this.
export function scheduleSkippedTasks(): void {
  if (didSkipTask) {
    didSkipTask = false;
    ensureScheduleIsScheduled();
  }
}

function processRootScheduleInImmediateTask() {
  if (shouldSkipTask()) {
    didScheduleMicrotask = false;
    return;
  }

  if (enableProfilerTimer && enableComponentPerformanceTrack) {
    // Track the currently executing event if there is one so we can ignore this
    // event when logging events.
    trackSchedulerEvent();
  }

  processRootScheduleInMicrotask();
}

function processRootScheduleInMicrotask() {
  // This function is always called inside a microtask. It should never be
  // called synchronously.
  didScheduleMicrotask = false;
  if (__DEV__) {
    didScheduleMicrotask_act = false;
  }

  // We'll recompute this as we iterate through all the roots and schedule them.
  mightHavePendingSyncWork = false;

  let syncTransitionLanes = NoLanes;
  if (currentEventUpdatedTransitionLanes !== NoLanes) {
    if (shouldAttemptEagerTransition()) {
      // A transition was scheduled during an event, but we're going to try to
      // render it synchronously anyway. We do this during a popstate event to
      // preserve the scroll position of the previous page.
      syncTransitionLanes = currentEventUpdatedTransitionLanes;
    } else if (enableDefaultTransitionIndicator) {
      // If we have a Transition scheduled by this event it might be paired
      // with Default lane scheduled loading indicators. To unbatch it from
      // other events later on, flush it early to determine whether it
      // rendered an indicator. This ensures that setState in default priority
      // event doesn't trigger onDefaultTransitionIndicator.
      syncTransitionLanes = DefaultLane;
    }
  }

  const currentTime = now();

  let prev = null;
  let root = firstScheduledRoot;
  while (root !== null) {
    const next = root.next;
    const nextLanes = scheduleTaskForRootDuringMicrotask(root, currentTime);
    if (nextLanes === NoLane) {
      // This root has no more schedulable work. Remove it from the schedule. To
      // guard against subtle reentrancy bugs, this microtask is the only place
      // we do this — you can add roots to the schedule whenever, but you can
      // only remove them here.

      // Null this out so we know it's been removed from the schedule.
      root.next = null;
      if (prev === null) {
        // This is the new head of the list
        firstScheduledRoot = next;
      } else {
        prev.next = next;
      }
      if (next === null) {
        // This is the new tail of the list
        lastScheduledRoot = prev;
      }
    } else {
      // This root still has work. Keep it in the list.
      prev = root;

      // This is a fast-path optimization to early exit from
      // flushSyncWorkOnAllRoots if we can be certain that there is no remaining
      // synchronous work to perform. Set this to true if there might be sync
      // work left.
      if (
        // Skip the optimization if syncTransitionLanes is set
        syncTransitionLanes !== NoLanes ||
        // Common case: we're not treating any extra lanes as synchronous, so we
        // can just check if the next lanes are sync.
        includesSyncLane(nextLanes) ||
        (enableGestureTransition && isGestureRender(nextLanes))
      ) {
        mightHavePendingSyncWork = true;
      }
    }
    root = next;
  }

  // At the end of the microtask, flush any pending synchronous work. This has
  // to come at the end, because it does actual rendering work that might throw.
  // If we're in the middle of a View Transition async sequence, we don't want to
  // interrupt that sequence. Instead, we'll flush any remaining work when it
  // completes.
  if (!hasPendingCommitEffects()) {
    flushSyncWorkAcrossRoots_impl(syncTransitionLanes);
  }

  // Reset Event Transition Lane so that we allocate a new one next time.
  currentEventTransitionLane = NoLane;
  if (currentEventUpdatedTransitionLanes !== NoLanes) {
    currentEventUpdatedTransitionLanes = NoLanes;
    startDefaultTransitionIndicatorIfNeeded();
  }

  endLaneStorageEvent();
}

function startDefaultTransitionIndicatorIfNeeded() {
  if (!enableDefaultTransitionIndicator) {
    return;
  }
  // Check if we need to start an isomorphic indicator like if an async action
  // was started.
  startIsomorphicDefaultIndicatorIfNeeded();
  // Check all the roots if there are any new indicators needed.
  let root = firstScheduledRoot;
  while (root !== null) {
    if (root.indicatorLanes !== NoLanes && root.pendingIndicator === null) {
      // We have new indicator lanes that requires a loading state. Start the
      // default transition indicator.
      if (hasOngoingIsomorphicIndicator()) {
        // We already have an isomorphic indicator going which means it has to
        // also apply to this root since it implies all roots have the same one.
        // We retain this indicator so that it keeps going until we commit this
        // root.
        root.pendingIndicator = retainIsomorphicIndicator();
      } else {
        try {
          const onDefaultTransitionIndicator =
            root.onDefaultTransitionIndicator;
          root.pendingIndicator = onDefaultTransitionIndicator() || noop;
        } catch (x) {
          root.pendingIndicator = noop;
          reportGlobalError(x);
        }
      }
    }
    root = root.next;
  }
}

function scheduleTaskForRootDuringMicrotask(
  root: FiberRoot,
  currentTime: number,
): Lane {
  // This function is always called inside a microtask, or at the very end of a
  // rendering task right before we yield to the main thread. It should never be
  // called synchronously.

  // This function also never performs React work synchronously; it should
  // only schedule work to be performed later, in a separate task or microtask.

  // Check if any lanes are being starved by other work. If so, mark them as
  // expired so we know to work on those next.
  markStarvedLanesAsExpired(root, currentTime);

  // Determine the next lanes to work on, and their priority.
  const rootWithPendingPassiveEffects = getRootWithPendingPassiveEffects();
  const pendingPassiveEffectsLanes = getPendingPassiveEffectsLanes();
  const workInProgressRoot = getWorkInProgressRoot();
  const workInProgressRootRenderLanes = getWorkInProgressRootRenderLanes();
  const rootHasPendingCommit =
    root.cancelPendingCommit !== null || root.timeoutHandle !== noTimeout;
  const nextLanes =
    enableYieldingBeforePassive && root === rootWithPendingPassiveEffects
      ? // This will schedule the callback at the priority of the lane but we used to
        // always schedule it at NormalPriority. Discrete will flush it sync anyway.
        // So the only difference is Idle and it doesn't seem necessarily right for that
        // to get upgraded beyond something important just because we're past commit.
        pendingPassiveEffectsLanes
      : getNextLanes(
          root,
          root === workInProgressRoot ? workInProgressRootRenderLanes : NoLanes,
          rootHasPendingCommit,
        );

  const existingCallbackNode = root.callbackNode;
  if (
    // Check if there's nothing to work on
    nextLanes === NoLanes ||
    // If this root is waiting to commit, don't schedule a task to render it. We'll
    // either wait for that, or wait to receive an update.
    root.cancelPendingCommit !== null
  ) {
    // Fast path: There's nothing to work on.
    if (existingCallbackNode !== null) {
      cancelCallback(existingCallbackNode);
    }
    root.callbackNode = null;
    root.callbackPriority = NoLane;
    return NoLane;
  }

  // Schedule a new callback in the host environment.
  if (
    includesSyncLane(nextLanes) &&
    // If we're prerendering, then we should use the concurrent work loop
    // even if the lanes are synchronous, so that prerendering never blocks
    // the main thread.
    !checkIfRootIsPrerendering(root, nextLanes)
  ) {
    // Synchronous work is always flushed at the end of the microtask, so we
    // don't need to schedule an additional task.
    if (existingCallbackNode !== null) {
      cancelCallback(existingCallbackNode);
    }
    root.callbackPriority = SyncLane;
    root.callbackNode = null;
    return SyncLane;
  } else {
    // We use the highest priority lane to represent the priority of the callback.
    const existingCallbackPriority = root.callbackPriority;
    const newCallbackPriority = getLaneOfTask(
      nextLanes,
      existingCallbackPriority,
    );

    if (
      newCallbackPriority === existingCallbackPriority &&
      !(__DEV__ && isInOtherActQueue(existingCallbackNode))
    ) {
      // The priority hasn't changed. We can reuse the existing task.
      return newCallbackPriority;
    } else {
      // Cancel the existing callback. We'll schedule a new one below.
      cancelCallback(existingCallbackNode);
    }

    let schedulerPriorityLevel;
    switch (lanesToEventPriority(nextLanes)) {
      // Scheduler does have an "ImmediatePriority", but now that we use
      // microtasks for sync work we no longer use that. Any sync work that
      // reaches this path is meant to be time sliced.
      case DiscreteEventPriority:
      case ContinuousEventPriority:
        schedulerPriorityLevel = UserBlockingSchedulerPriority;
        break;
      case DefaultEventPriority:
        schedulerPriorityLevel = NormalSchedulerPriority;
        break;
      case IdleEventPriority:
        schedulerPriorityLevel = IdleSchedulerPriority;
        break;
      default:
        schedulerPriorityLevel = NormalSchedulerPriority;
        break;
    }

    const newCallbackNode = scheduleCallback(
      schedulerPriorityLevel,
      performWorkOnRootViaSchedulerTask.bind(null, root),
    );

    root.callbackPriority = newCallbackPriority;
    root.callbackNode = newCallbackNode;
    if (
      newCallbackPriority === InputContinuousLane &&
      scheduleBeforePaint != null &&
      !didScheduleBeforePaint &&
      !(__DEV__ && isArray(newCallbackNode))
    ) {
      didScheduleBeforePaint = true;
      scheduleBeforePaint(renderContinuousUpdatesBeforePaint);
    }
    return newCallbackPriority;
  }
}

// Browsers send scroll and resize events right before they paint, so a task for such an
// update always comes too late, and the page shows the old content for one more frame.
// This runs after those events and before the paint. If the task comes first, for
// example because the page is hidden, there's nothing left to do here.
function renderContinuousUpdatesBeforePaint(): void {
  didScheduleBeforePaint = false;
  let root = firstScheduledRoot;
  while (root !== null) {
    const next = root.next;
    if (
      root.callbackPriority === InputContinuousLane &&
      root.callbackNode !== null &&
      // An update inside of `act` waits for the end of it.
      !(__DEV__ && isArray(root.callbackNode))
    ) {
      performWorkOnRootViaSchedulerTask(root, false);
    }
    root = next;
  }
}

type RenderTaskFn = (didTimeout: boolean) => RenderTaskFn | null;

function performWorkOnRootViaSchedulerTask(
  root: FiberRoot,
  didTimeout: boolean,
): RenderTaskFn | null {
  // This is the entry point for concurrent tasks scheduled via Scheduler (and
  // postTask, in the future).

  if (shouldSkipTask()) {
    root.callbackNode = null;
    root.callbackPriority = NoLane;
    return null;
  }

  if (enableProfilerTimer && enableProfilerNestedUpdatePhase) {
    resetNestedUpdateFlag();
  }

  if (enableProfilerTimer && enableComponentPerformanceTrack) {
    // Track the currently executing event if there is one so we can ignore this
    // event when logging events.
    trackSchedulerEvent();
  }

  if (hasPendingCommitEffects()) {
    // We are currently in the middle of an async committing (such as a View Transition).
    // We could force these to flush eagerly but it's better to defer any work until
    // it finishes. This may not be the same root as we're waiting on.
    // TODO: This relies on the commit eventually calling ensureRootIsScheduled which
    // always calls processRootScheduleInMicrotask which in turn always loops through
    // all the roots to figure out. This is all a bit inefficient and if optimized
    // it'll need to consider rescheduling a task for any skipped roots.
    root.callbackNode = null;
    root.callbackPriority = NoLane;
    return null;
  }

  // Flush any pending passive effects before deciding which lanes to work on,
  // in case they schedule additional work.
  const originalCallbackNode = root.callbackNode;
  const didFlushPassiveEffects = flushPendingEffectsDelayed();
  if (didFlushPassiveEffects) {
    // Something in the passive effect phase may have canceled the current task.
    // Check if the task node for this root was changed.
    if (root.callbackNode !== originalCallbackNode) {
      // The current task was canceled. Exit. We don't need to call
      // `ensureRootIsScheduled` because the check above implies either that
      // there's a new task, or that there's no remaining work on this root.
      return null;
    } else {
      // Current task was not canceled. Continue.
    }
  }

  if (root.current.child === null || !performOnlyUpdate(root)) {
    // Determine the next lanes to work on, using the fields stored on the root.
    // TODO: We already called getNextLanes when we scheduled the callback; we
    // should be able to avoid calling it again by stashing the result on the
    // root object. However, because we always schedule the callback during
    // a microtask (scheduleTaskForRootDuringMicrotask), it's possible that
    // an update was scheduled earlier during this same browser task (and
    // therefore before the microtasks have run). That's because Scheduler batches
    // together multiple callbacks into a single browser macrotask, without
    // yielding to microtasks in between. We should probably change this to align
    // with the postTask behavior (and literally use postTask when
    // it's available).
    const workInProgressRoot = getWorkInProgressRoot();
    const workInProgressRootRenderLanes = getWorkInProgressRootRenderLanes();
    const rootHasPendingCommit =
      root.cancelPendingCommit !== null || root.timeoutHandle !== noTimeout;
    const lanes = getNextLanes(
      root,
      root === workInProgressRoot ? workInProgressRootRenderLanes : NoLanes,
      rootHasPendingCommit,
    );
    if (lanes === NoLanes) {
      // No more work on this root.
      return null;
    }

    // Enter the work loop.
    // TODO: We only check `didTimeout` defensively, to account for a Scheduler
    // bug we're still investigating. Once the bug in Scheduler is fixed,
    // we can remove this, since we track expiration ourselves.
    performWorkOnRoot(root, lanes, didTimeout, false);
  }

  // The work loop yielded, but there may or may not be work left at the current
  // priority. Need to determine whether we need to schedule a continuation.
  // Usually `scheduleTaskForRootDuringMicrotask` only runs inside a microtask;
  // however, since most of the logic for determining if we need a continuation
  // versus a new task is the same, we cheat a bit and call it here. This is
  // only safe to do because we know we're at the end of the browser task.
  // So although it's not an actual microtask, it might as well be.
  scheduleTaskForRootDuringMicrotask(root, now());
  if (root.callbackNode != null && root.callbackNode === originalCallbackNode) {
    // The task node scheduled for this root is the same one that's
    // currently executed. Need to return a continuation.
    return performWorkOnRootViaSchedulerTask.bind(null, root);
  }
  return null;
}

function performSyncWorkOnRoot(
  root: FiberRoot,
  lanes: Lanes,
  areTransitionsEager: boolean,
): boolean {
  // This is the entry point for synchronous tasks that don't go
  // through Scheduler.
  const didFlushPassiveEffects = flushPendingEffects();
  if (didFlushPassiveEffects) {
    // If passive effects were flushed, exit to the outer work loop in the root
    // scheduler, so we can recompute the priority.
    return true;
  }
  if (enableProfilerTimer && enableProfilerNestedUpdatePhase) {
    syncNestedUpdateFlag();
  }
  const forceSync = true;
  return performWorkOnRoot(root, lanes, forceSync, areTransitionsEager);
}

// A task of `act` is represented by the queue that it's in. If the currently scheduled task
// isn't in the queue of this `act` scope, for example because it's a Scheduler task, it has to
// be scheduled again. The same is true without a scope, if the queue that it was in is empty.
function isInOtherActQueue(callbackNode: any): boolean {
  const {actQueue} = ReactSharedInternals;
  return actQueue !== null
    ? callbackNode !== actQueue
    : isArray(callbackNode) && callbackNode.length === 0;
}

function scheduleCallback(
  priorityLevel: PriorityLevel,
  callback: RenderTaskFn,
) {
  if (__DEV__ && ReactSharedInternals.actQueue !== null) {
    // Special case: We're inside an `act` scope (a testing utility).
    // Instead of scheduling work in the host environment, add it to a
    // fake internal queue that's managed by the `act` implementation.
    ReactSharedInternals.actQueue.push(callback);
    return ReactSharedInternals.actQueue;
  } else {
    return Scheduler_scheduleCallback(priorityLevel, callback);
  }
}

function cancelCallback(callbackNode: mixed) {
  if (__DEV__ && isArray(callbackNode)) {
    // Special `act` case: the task is in its queue.
  } else if (callbackNode !== null) {
    Scheduler_cancelCallback(callbackNode);
  }
}

function scheduleImmediateRootScheduleTask() {
  if (__DEV__ && ReactSharedInternals.actQueue !== null) {
    // Special case: Inside an `act` scope, we push microtasks to the fake `act`
    // callback queue. This is because we currently support calling `act`
    // without awaiting the result. The plan is to deprecate that, and require
    // that you always await the result so that the microtasks have a chance to
    // run. But it hasn't happened yet.
    ReactSharedInternals.actQueue.push(() => {
      processRootScheduleInMicrotask();
      return null;
    });
  }

  // TODO: Can we land supportsMicrotasks? Which environments don't support it?
  // Alternatively, can we move this check to the host config?
  if (supportsMicrotasks) {
    scheduleMicrotask(() => {
      // In Safari, appending an iframe forces microtasks to run.
      // https://github.com/react/react/issues/22459
      // We don't support running callbacks in the middle of render
      // or commit so we need to check against that.
      const executionContext = getExecutionContext();
      if ((executionContext & (RenderContext | CommitContext)) !== NoContext) {
        // Note that this would still prematurely flush the callbacks
        // if this happens outside render or commit phase (e.g. in an event).

        // Intentionally using a macrotask instead of a microtask here. This is
        // wrong semantically but it prevents an infinite loop. The bug is
        // Safari's, not ours, so we just do our best to not crash even though
        // the behavior isn't completely correct.
        Scheduler_scheduleCallback(
          ImmediateSchedulerPriority,
          processRootScheduleInImmediateTask,
        );
        return;
      }
      processRootScheduleInMicrotask();
    });
  } else {
    // If microtasks are not supported, use Scheduler.
    Scheduler_scheduleCallback(
      ImmediateSchedulerPriority,
      processRootScheduleInImmediateTask,
    );
  }
}

// Calls event handlers. Renderers should use this for every event that they
// dispatch, so that the transitions that start in it don't wait for the async
// actions that were already running.
export function runEventHandlers<A, B, R>(
  fn: (a: A, b: B) => R,
  a: A,
  b: B,
): R {
  // This is shared by all renderers, because an event handler can update more
  // than one of them.
  const prevIsInsideEventHandler = ReactSharedInternals.E;
  // An action can dispatch an event after an `await`. The event isn't part of it.
  const prevResumedAction = ReactSharedInternals.R;
  ReactSharedInternals.E = true;
  ReactSharedInternals.R = null;
  try {
    return fn(a, b);
  } finally {
    ReactSharedInternals.E = prevIsInsideEventHandler;
    ReactSharedInternals.R = prevResumedAction;
  }
}

// Calls a queued action. It's as if we call it in the event that it was
// dispatched in: its transitions get the lane of that event.
export function runQueuedAction<A, B>(
  lane: Lane,
  fn: (a: A, b: B) => void,
  a: A,
  b: B,
): void {
  const prevActionLane = currentActionLane;
  currentActionLane = lane;
  try {
    runEventHandlers(fn, a, b);
  } finally {
    currentActionLane = prevActionLane;
  }
}

// The lane of the action that the code that is running belongs to, or NoLane if
// it isn't part of one, or if we don't know.
function getCurrentActionLane(): Lane {
  if (currentActionLane !== NoLane) {
    return currentActionLane;
  }
  const resumedAction = ReactSharedInternals.R;
  return resumedAction !== null
    ? // It may have finished already, if nothing waited for this code, or there
      // may be none.
      getRunningActionLaneOfQueue(resumedAction)
    : NoLane;
}

// Whether the code that is running could be part of any running action.
function mayBeInUnknownAction(): boolean {
  return !ReactSharedInternals.E && ReactSharedInternals.R === null;
}

// Until this is undone, transitions join the action that has updated this queue
// and is still running, if there is one. This is for the functions returned by
// useTransition: if one is called outside of an event while its own action is
// running, then that's what it continues. Returns whether there is one.
export function enterActionOfQueue(queue: interface {}): boolean {
  if (currentActionLane !== NoLane || ReactSharedInternals.E) {
    return false;
  }
  const lane = getRunningActionLaneOfQueue(queue);
  if (
    ReactSharedInternals.R !== null &&
    (getLanesInSameGroups(lane) & getCurrentActionLane()) === NoLanes
  ) {
    // We know that this is a different action.
    return false;
  }
  currentActionLane = lane;
  return lane !== NoLane;
}

export function exitActionOfQueue(): void {
  currentActionLane = NoLane;
}

// The lane that a transition update would receive if something was already
// updated in it, or NoLane if this would be the first update.
export function peekUpdatedTransitionLane(): Lane {
  const actionLane = getCurrentActionLane();
  if (actionLane !== NoLane) {
    return actionLane;
  }
  if (mayBeInUnknownAction() && lanesOfRunningActions !== NoLanes) {
    return pickArbitraryLane(lanesOfRunningActions);
  }
  return currentEventTransitionLane & currentEventUpdatedTransitionLanes;
}

// Peek at the lane a transition update would receive without marking it as
// updated, so reading lane storage alone doesn't make a form submission look
// pending.
export function peekTransitionLane(): Lane {
  const lane = peekUpdatedTransitionLane();
  return lane !== NoLane ? lane : getCurrentEventLane();
}

// Shows the transitions that start in the current event together with the
// updates in the given lane of this root.
/** @noinline */
export function entangleCurrentEvent(root: FiberRoot, lane: Lane): void {
  const existingLane =
    peekUpdatedTransitionLane() || currentEventTransitionLane;
  if (existingLane !== NoLane) {
    markRootEntangled(root, existingLane | lane);
  } else {
    // Nothing started yet. If something does, it can use the same lane.
    currentEventTransitionLane = lane;
    ensureScheduleIsScheduled();
  }
}

function getCurrentEventLane(): Lane {
  if (currentEventTransitionLane === NoLane) {
    currentEventTransitionLane = claimNextTransitionUpdateLane();
    // The lane is reset when we process the schedule. Ensure that happens even
    // if nothing is updated, so that the next event doesn't reuse the lane.
    ensureScheduleIsScheduled();
  }
  return currentEventTransitionLane;
}

export function requestTransitionLane(
  // This argument isn't used, it's only here to encourage the caller to
  // check that it's inside a transition before calling this function.
  // TODO: Make this non-nullable. Requires a tweak to useOptimistic.
  transition: Transition | null,
): Lane {
  let lane = getCurrentActionLane();
  if (lane === NoLane && mayBeInUnknownAction()) {
    // This is not an event handler. We may be after an `await` in an async
    // action, so the update has to be shown together with that action. There is
    // no way to tell whether that's the case, or which action it is, unless it
    // uses the function returned by useTransition or was compiled. See
    // enterActionOfQueue and ReactCompilerRuntime.
    lane = joinRunningActions();
  }
  if (lane === NoLane) {
    // All transitions within the same event share a lane.
    lane = getCurrentEventLane();
  }
  currentEventUpdatedTransitionLanes |= lane;
  // We start the default indicator and reset these lanes when we process the
  // schedule, even if no root is updated.
  ensureScheduleIsScheduled();
  return lane;
}

export function didCurrentEventScheduleTransition(): boolean {
  return currentEventUpdatedTransitionLanes !== NoLanes;
}

export function markIndicatorHandled(root: FiberRoot): void {
  if (enableDefaultTransitionIndicator) {
    // The current transition event rendered a synchronous loading state.
    // Clear its lanes from the indicator lanes. We don't need to show a
    // separate loading state for them.
    root.indicatorLanes &= ~currentEventUpdatedTransitionLanes;
    markIsomorphicIndicatorHandled(currentEventUpdatedTransitionLanes);
  }
}

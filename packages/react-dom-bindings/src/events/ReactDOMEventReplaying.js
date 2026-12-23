/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {AnyNativeEvent} from '../events/PluginModuleType';
import type {
  Container,
  ActivityInstance,
  SuspenseInstance,
} from '../client/ReactFiberConfigDOM';
import type {DOMEventName} from '../events/DOMEventNames';
import type {Fiber, FiberRoot} from 'react-reconciler/src/ReactInternalTypes';
import type {EventPriority} from 'react-reconciler/src/ReactEventPriorities';

import {
  unstable_scheduleCallback as scheduleCallback,
  unstable_NormalPriority as NormalPriority,
} from 'scheduler';
import {
  getNearestMountedFiber,
  getContainerFromFiber,
  getActivityInstanceFromFiber,
  getSuspenseInstanceFromFiber,
} from 'react-reconciler/src/ReactFiberTreeReflection';
import {isRootDehydrated} from 'react-reconciler/src/ReactFiberShellHydration';
import {
  findInstanceBlockingTarget,
  return_targetInst,
  setEventReplaying,
} from './ReactDOMEventListener';
import {isDiscreteEventThatRequiresHydration} from './DOMEventProperties';
import {dispatchEventForPluginEventSystem} from './DOMPluginEventSystem';
import getEventTarget from './getEventTarget';
import {type EventSystemFlags, IS_CAPTURE_PHASE} from './EventSystemFlags';
import {setReplayingEvent, resetReplayingEvent} from './CurrentReplayingEvent';
import {
  getInstanceFromNode,
  getClosestInstanceFromNode,
  getFiberCurrentPropsFromNode,
  setGetParentHydrationBoundary,
} from '../client/ReactDOMComponentTree';
import {setGetNodesOfHydrationBoundary} from '../client/ReactDOMChangedOutside';
import {
  getNodesOfHydrationBoundary,
  getParentHydrationBoundary,
} from '../client/ReactFiberConfigDOM';
import {isCheckable, isSameField} from '../client/inputValueTracking';
import {HostRoot} from 'react-reconciler/src/ReactWorkTags';
import {isHigherEventPriority} from 'react-reconciler/src/ReactEventPriorities';
import {startFormAction} from './plugins/FormActionEventPlugin';
import {
  resolveUpdatePriority,
  runWithPriority as attemptHydrationAtPriority,
} from '../client/ReactDOMUpdatePriority';

import {
  attemptContinuousHydration,
  attemptHydrationAtCurrentPriority,
  attemptSynchronousHydration,
} from 'react-reconciler/src/ReactFiberReconciler';

import {
  replayChangeEvents,
  setIsChangingDuringHydration,
} from './ReactDOMMissedChanges';
import {enableHydrationChangeEvent} from 'shared/ReactFeatureFlags';

// TODO: Upgrade this definition once we're on a newer version of Flow that
// has this definition built-in.
type PointerEventType = Event & {
  pointerId: number,
  relatedTarget: EventTarget | null,
  ...
};

type QueuedReplayableEvent = {
  blockedOn: null | Container | ActivityInstance | SuspenseInstance,
  nativeEvent: AnyNativeEvent,
  // In a shadow root, the browser changes target and relatedTarget to the host
  // or to null once the event is over. So remember what they were.
  target: EventTarget,
  eventToReplay: AnyNativeEvent,
  targetContainers: Array<EventTarget>,
};

let hasScheduledReplayAttempt = false;

// The kinds of continuous events that can be replayed, in the order in which this
// happens. The second event of each means that there's nothing to replay anymore.
const continuousEventKinds: Array<[DOMEventName, DOMEventName]> = [
  ['focusin', 'focusout'],
  ['dragenter', 'dragleave'],
  ['mouseover', 'mouseout'],
  ['pointerover', 'pointerout'],
  ['gotpointercapture', 'lostpointercapture'],
];
// The last event of each kind. We only need to replay the last one if the last
// target was dehydrated. For pointer events there can be one latest event per
// pointerId. All others don't have one.
const queuedContinuousEvents: Array<Map<number | void, QueuedReplayableEvent>> =
  // Not a loop, so that a bundler can leave this out if nothing hydrates.
  [new Map(), new Map(), new Map(), new Map(), new Map()];
// We could consider replaying selectionchange and touchmoves too.

type QueuedHydrationTarget = {
  blockedOn: null | Container | ActivityInstance | SuspenseInstance,
  target: Node,
  priority: EventPriority,
};
const queuedExplicitHydrationTargets: Array<QueuedHydrationTarget> = [];

function cloneEvent(nativeEvent: AnyNativeEvent): AnyNativeEvent {
  return new nativeEvent.constructor(nativeEvent.type, nativeEvent as any);
}

// Resets the replaying for this type of continuous event to no event.
function clearIfContinuousEvent(
  domEventName: DOMEventName,
  nativeEvent: AnyNativeEvent,
): void {
  for (let i = 0; i < continuousEventKinds.length; i++) {
    if (continuousEventKinds[i].includes(domEventName)) {
      queuedContinuousEvents[i].delete(
        (nativeEvent as any as PointerEventType).pointerId,
      );
    }
  }
}

function queueIfContinuousEvent(
  blockedOn: Container | ActivityInstance | SuspenseInstance,
  domEventName: DOMEventName,
  targetContainer: EventTarget,
  nativeEvent: AnyNativeEvent,
): boolean {
  const kind = continuousEventKinds.findIndex(
    ([replayedEvent]) => replayedEvent === domEventName,
  );
  if (kind === -1) {
    return false;
  }
  const queuedEvents = queuedContinuousEvents[kind];
  const pointerId = (nativeEvent as any as PointerEventType).pointerId;
  const existingQueuedEvent = queuedEvents.get(pointerId);
  if (
    existingQueuedEvent === undefined ||
    existingQueuedEvent.nativeEvent !== nativeEvent
  ) {
    queuedEvents.set(pointerId, {
      blockedOn,
      nativeEvent,
      target: nativeEvent.target,
      eventToReplay: cloneEvent(nativeEvent),
      targetContainers: [targetContainer],
    });
    const fiber = getInstanceFromNode(blockedOn);
    if (fiber !== null) {
      // Attempt to increase the priority of this target.
      attemptContinuousHydration(fiber);
    }
  } else if (!existingQueuedEvent.targetContainers.includes(targetContainer)) {
    // If we have already queued this exact event, then it's because
    // the different event systems have different DOM event listeners.
    // We can accumulate the targetContainers, and
    // store a single event to be replayed.
    existingQueuedEvent.targetContainers.push(targetContainer);
  }
  return true;
}

// Check if this target is unblocked. Returns true if it's unblocked.
function attemptExplicitHydrationTarget(
  queuedTarget: QueuedHydrationTarget,
): void {
  const targetInst = getClosestInstanceFromNode(queuedTarget.target);
  const nearestMounted =
    targetInst === null ? null : getNearestMountedFiber(targetInst);
  queuedTarget.blockedOn =
    nearestMounted === null ? null : getDehydratedInstance(nearestMounted);
  // We don't currently have a way to increase the priority of
  // a root other than sync.
  if (
    nearestMounted !== null &&
    queuedTarget.blockedOn !== null &&
    nearestMounted.tag !== HostRoot
  ) {
    // We're blocked on hydrating this boundary.
    // Increase its priority.
    attemptHydrationAtPriority(queuedTarget.priority, () => {
      attemptHydrationAtCurrentPriority(nearestMounted);
    });
  }
}

/** @noinline */
export function queueExplicitHydrationTarget(target: Node): void {
  const updatePriority = resolveUpdatePriority();
  const queuedTarget: QueuedHydrationTarget = {
    blockedOn: null,
    target: target,
    priority: updatePriority,
  };
  let i = 0;
  for (; i < queuedExplicitHydrationTargets.length; i++) {
    // Stop once we hit the first target with lower priority than
    if (
      !isHigherEventPriority(
        updatePriority,
        queuedExplicitHydrationTargets[i].priority,
      )
    ) {
      break;
    }
  }
  queuedExplicitHydrationTargets.splice(i, 0, queuedTarget);
  if (i === 0) {
    attemptExplicitHydrationTarget(queuedTarget);
  }
}

/** @noinline */
function attemptReplayContinuousQueuedEvent(
  queuedEvent: QueuedReplayableEvent,
): boolean {
  if (queuedEvent.blockedOn !== null) {
    return false;
  }
  const targetContainers = queuedEvent.targetContainers;
  while (targetContainers.length > 0) {
    const nextBlockedOn = findInstanceBlockingTarget(
      getEventTarget(queuedEvent),
    );
    if (nextBlockedOn === null) {
      const nativeEventClone = cloneEvent(queuedEvent.eventToReplay);
      setReplayingEvent(nativeEventClone);
      queuedEvent.target.dispatchEvent(nativeEventClone);
      resetReplayingEvent();
    } else {
      // We're still blocked. Try again later.
      const fiber = getInstanceFromNode(nextBlockedOn);
      if (fiber !== null) {
        attemptContinuousHydration(fiber);
      }
      queuedEvent.blockedOn = nextBlockedOn;
      return false;
    }
    // This target container was successfully dispatched. Try the next.
    targetContainers.shift();
  }
  return true;
}

function replayUnblockedEvents() {
  hasScheduledReplayAttempt = false;
  // Replay any continuous events.
  queuedContinuousEvents.forEach(queuedEvents => {
    queuedEvents.forEach((queuedEvent, pointerId) => {
      if (attemptReplayContinuousQueuedEvent(queuedEvent)) {
        queuedEvents.delete(pointerId);
      }
    });
  });
}

export function flushEventReplaying(): void {
  // Synchronously flush any event replaying so that it gets observed before
  // any new updates are applied.
  if (hasScheduledReplayAttempt) {
    replayUnblockedEvents();
  }
  if (enableHydrationChangeEvent) {
    replayChangeEvents();
  }
}

function scheduleCallbackIfUnblocked(
  queuedEvent: QueuedReplayableEvent,
  unblocked: Container | SuspenseInstance | ActivityInstance,
) {
  if (queuedEvent.blockedOn === unblocked) {
    queuedEvent.blockedOn = null;
    if (!hasScheduledReplayAttempt) {
      hasScheduledReplayAttempt = true;
      if (!enableHydrationChangeEvent) {
        // Schedule a callback to attempt replaying as many events as are
        // now unblocked. This first might not actually be unblocked yet.
        // We could check it early to avoid scheduling an unnecessary callback.
        scheduleCallback(NormalPriority, replayUnblockedEvents);
      }
    }
  }
}

type FormAction = FormData => void | Promise<void>;
type DispatchFormAction = (formInst: Fiber) => void;

type FormReplayingQueue = Array<any>; // [form, submitter or dispatch, formData...]

let lastScheduledReplayQueue: null | FormReplayingQueue = null;

/** @noinline */
function replayUnblockedFormActions(formReplayingQueue: FormReplayingQueue) {
  if (lastScheduledReplayQueue === formReplayingQueue) {
    lastScheduledReplayQueue = null;
  }
  for (let i = 0; i < formReplayingQueue.length; i += 3) {
    const form: HTMLFormElement = formReplayingQueue[i];
    const submitterOrDispatch:
      | null
      | HTMLInputElement
      | HTMLButtonElement
      | DispatchFormAction = formReplayingQueue[i + 1];
    if (typeof submitterOrDispatch !== 'function') {
      // This action is not hydrated yet. This might be because it's blocked on
      // a different React instance or higher up our tree.
      if (findInstanceBlockingTarget(submitterOrDispatch || form) === null) {
        // We're not blocked but we don't have an action. This must mean that
        // this is in another React instance. We'll just skip past it.
        continue;
      } else {
        // We're blocked on something in this React instance. We'll retry later.
        break;
      }
    }
    const formInst = getInstanceFromNode(form);
    if (formInst !== null) {
      // This is part of our instance.
      // We're ready to replay this. Let's delete it from the queue.
      formReplayingQueue.splice(i, 3);
      i -= 3;
      submitterOrDispatch(formInst);
      // Continue without incrementing the index.
      continue;
    }
    // This form must've been part of a different React instance.
    // If we want to preserve ordering between React instances on the same root
    // we'd need some way for the other instance to ping us when it's done.
    // We'll just skip this and let the other instance execute it.
  }
}

function scheduleReplayQueueIfNeeded(formReplayingQueue: FormReplayingQueue) {
  // Schedule a callback to execute any unblocked form actions in.
  // We only keep track of the last queue which means that if multiple React oscillate
  // commits, we could schedule more callbacks than necessary but it's not a big deal
  // and we only really except one instance.
  if (lastScheduledReplayQueue !== formReplayingQueue) {
    lastScheduledReplayQueue = formReplayingQueue;
    scheduleCallback(NormalPriority, () =>
      replayUnblockedFormActions(formReplayingQueue),
    );
  }
}

export function retryIfBlockedOn(
  unblocked: Container | SuspenseInstance | ActivityInstance,
): void {
  queuedContinuousEvents.forEach(queuedEvents => {
    queuedEvents.forEach(queuedEvent => {
      scheduleCallbackIfUnblocked(queuedEvent, unblocked);
    });
  });

  for (let i = 0; i < queuedExplicitHydrationTargets.length; i++) {
    const queuedTarget = queuedExplicitHydrationTargets[i];
    if (queuedTarget.blockedOn === unblocked) {
      queuedTarget.blockedOn = null;
    }
  }

  while (
    queuedExplicitHydrationTargets.length > 0 &&
    queuedExplicitHydrationTargets[0].blockedOn === null
  ) {
    attemptExplicitHydrationTarget(queuedExplicitHydrationTargets[0]);
    if (queuedExplicitHydrationTargets[0].blockedOn === null) {
      // We're unblocked.
      queuedExplicitHydrationTargets.shift();
    }
  }

  // Check the document if there are any queued form actions.
  // If there's no ownerDocument, then this is the document.
  const root = unblocked.ownerDocument || unblocked;
  const formReplayingQueue: void | FormReplayingQueue = (root as any)
    .$$reactFormReplay;
  if (formReplayingQueue != null) {
    for (let i = 0; i < formReplayingQueue.length; i += 3) {
      const form: HTMLFormElement = formReplayingQueue[i];
      const submitterOrDispatch:
        | null
        | HTMLInputElement
        | HTMLButtonElement
        | DispatchFormAction = formReplayingQueue[i + 1];
      const formProps = getFiberCurrentPropsFromNode(form);
      if (typeof submitterOrDispatch === 'function') {
        // This action has already resolved. We're just waiting to dispatch it.
        if (!formProps) {
          // This was not part of this React instance. It might have been recently
          // unblocking us from dispatching our events. So let's make sure we schedule
          // a retry.
          scheduleReplayQueueIfNeeded(formReplayingQueue);
        }
        continue;
      }
      if (formProps) {
        // This form belongs to this React instance but the submitter might
        // not be done yet.
        let action: null | FormAction = null;
        const submitter = submitterOrDispatch;
        if (submitter && submitter.hasAttribute('formAction')) {
          // The submitter is the one that is responsible for the action.
          const submitterProps = getFiberCurrentPropsFromNode(submitter);
          if (submitterProps) {
            // The submitter is part of this instance.
            action = (submitterProps as any).formAction;
          } else if (findInstanceBlockingTarget(submitter) !== null) {
            // The submitter is not hydrated yet. We'll wait for it.
            continue;
          } else {
            // The submitter must have been a part of a different React instance.
            // Except the form isn't. We don't dispatch actions in this scenario.
          }
        } else {
          action = (formProps as any).action;
        }
        if (typeof action === 'function') {
          // Another copy of React can read the queue, too. It skips functions.
          formReplayingQueue[i + 1] = startFormAction.bind(
            null,
            form,
            submitter,
            action,
            formReplayingQueue[i + 2],
          );
        } else {
          // Something went wrong so let's just delete this action.
          formReplayingQueue.splice(i, 3);
          i -= 3;
        }
        // Schedule a replay in case this unblocked something.
        scheduleReplayQueueIfNeeded(formReplayingQueue);
      }
      // Otherwise, something above this target is still blocked so we can't continue yet.
      // We're not sure if this target is actually part of this React instance
      // yet. It could be a different React as a child but at least some parent is.
      // We must continue for any further queued actions.
    }
  }
}

// Called for an event on something that isn't hydrated yet.
function dispatchBlockedEvent(
  initialBlockedOn: Container | SuspenseInstance | ActivityInstance,
  domEventName: DOMEventName,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
  nativeEvent: AnyNativeEvent,
): void {
  let blockedOn: null | Container | SuspenseInstance | ActivityInstance =
    initialBlockedOn;
  if (
    queueIfContinuousEvent(
      initialBlockedOn,
      domEventName,
      targetContainer,
      nativeEvent,
    )
  ) {
    nativeEvent.stopPropagation();
    return;
  }
  // We need to clear only if we didn't queue because
  // queueing is accumulative.
  clearIfContinuousEvent(domEventName, nativeEvent);

  const nativeEventTarget = getEventTarget(nativeEvent);
  if (
    eventSystemFlags & IS_CAPTURE_PHASE &&
    isDiscreteEventThatRequiresHydration(domEventName)
  ) {
    while (blockedOn !== null) {
      const fiber = getInstanceFromNode(blockedOn);
      if (fiber !== null) {
        const previousEvent = setHydratingEvent(nativeEvent);
        try {
          attemptSynchronousHydration(fiber);
        } finally {
          setHydratingEvent(previousEvent);
        }
      }
      const nextBlockedOn = findInstanceBlockingTarget(nativeEventTarget);
      if (nextBlockedOn === null) {
        dispatchEventForPluginEventSystem(
          domEventName,
          eventSystemFlags,
          nativeEvent,
          return_targetInst,
          targetContainer,
          nativeEventTarget,
        );
      }
      if (nextBlockedOn === blockedOn) {
        break;
      }
      blockedOn = nextBlockedOn;
    }
    if (blockedOn !== null) {
      nativeEvent.stopPropagation();
    }
    return;
  }

  // This is not replayable so we'll invoke it but without a target,
  // in case the event system needs to trace it.
  dispatchEventForPluginEventSystem(
    domEventName,
    eventSystemFlags,
    nativeEvent,
    null,
    targetContainer,
    nativeEventTarget,
  );
}

// The event that something hydrates for right now. React handles it right after that.
let hydratingEvent: any = null;

// Returns the previous one, because an event can cause another one.
function setHydratingEvent(event: any): any {
  const previousEvent = hydratingEvent;
  hydratingEvent = event;
  return previousEvent;
}

// Whether the field is hydrating for the event that changes it. Then this isn't a change
// from before that.
function isChangingNow(field: any): boolean {
  if (hydratingEvent === null || !isSameField(hydratingEvent.target, field)) {
    return false;
  }
  switch (hydratingEvent.type) {
    case 'click':
      return isCheckable(field);
    case 'input':
      return !isCheckable(field);
    case 'change':
      // For text, this only says that the field loses focus, long after the change.
      return field.nodeName === 'SELECT' || field.type === 'file';
    default:
      return false;
  }
}

// Returns what events inside of this mounted fiber have to wait for.
function getDehydratedInstance(
  fiber: Fiber,
): null | Container | SuspenseInstance | ActivityInstance {
  if (fiber.tag === HostRoot) {
    const root: FiberRoot = fiber.stateNode;
    return isRootDehydrated(root) ? getContainerFromFiber(fiber) : null;
  }
  return (
    getSuspenseInstanceFromFiber(fiber) || getActivityInstanceFromFiber(fiber)
  );
}

// Called before the first root that hydrates is created, like enableHydration in
// the reconciler.
export function enableEventReplaying(): void {
  setGetParentHydrationBoundary(getParentHydrationBoundary);
  setGetNodesOfHydrationBoundary(getNodesOfHydrationBoundary);
  setIsChangingDuringHydration(isChangingNow);
  setEventReplaying({
    clearIfContinuousEvent,
    dispatchBlockedEvent,
    getDehydratedInstance,
  });
}

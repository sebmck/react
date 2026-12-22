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
import type {EventPriority} from 'react-reconciler/src/ReactEventPriorities';

import {
  unstable_scheduleCallback as scheduleCallback,
  unstable_NormalPriority as NormalPriority,
} from 'scheduler';
import {getNearestMountedFiber} from 'react-reconciler/src/ReactFiberTreeReflection';
import {
  findInstanceBlockingEvent,
  findInstanceBlockingTarget,
  return_targetInst,
  setEventReplaying,
  getDehydratedInstance,
} from './ReactDOMEventListener';
import {isDiscreteEventThatRequiresHydration} from './DOMEventProperties';
import {dispatchEventForPluginEventSystem} from './DOMPluginEventSystem';
import {type EventSystemFlags, IS_CAPTURE_PHASE} from './EventSystemFlags';
import {setReplayingEvent, resetReplayingEvent} from './CurrentReplayingEvent';
import {
  getInstanceFromNode,
  getClosestInstanceFromNode,
  getFiberCurrentPropsFromNode,
} from '../client/ReactDOMComponentTree';
import {HostRoot} from 'react-reconciler/src/ReactWorkTags';
import {isHigherEventPriority} from 'react-reconciler/src/ReactEventPriorities';
import {dispatchReplayedFormAction} from './plugins/FormActionEventPlugin';
import {
  resolveUpdatePriority,
  runWithPriority as attemptHydrationAtPriority,
} from '../client/ReactDOMUpdatePriority';

import {
  attemptContinuousHydration,
  attemptHydrationAtCurrentPriority,
  attemptSynchronousHydration,
} from 'react-reconciler/src/ReactFiberReconciler';

import {isSameField} from '../client/inputValueTracking';
import {enqueueStateRestore} from './ReactDOMControlledComponent';
import {batchedUpdates} from './ReactDOMUpdateBatching';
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
  domEventName: DOMEventName,
  eventSystemFlags: EventSystemFlags,
  nativeEvent: AnyNativeEvent,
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

const queuedChangeEventTargets: Array<EventTarget> = [];

type QueuedHydrationTarget = {
  blockedOn: null | Container | ActivityInstance | SuspenseInstance,
  target: Node,
  priority: EventPriority,
};
const queuedExplicitHydrationTargets: Array<QueuedHydrationTarget> = [];

// Resets the replaying for this type of continuous event to no event.
export function clearIfContinuousEvent(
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

export function queueIfContinuousEvent(
  blockedOn: null | Container | ActivityInstance | SuspenseInstance,
  domEventName: DOMEventName,
  eventSystemFlags: EventSystemFlags,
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
      domEventName,
      eventSystemFlags,
      nativeEvent,
      targetContainers: [targetContainer],
    });
    if (blockedOn !== null) {
      const fiber = getInstanceFromNode(blockedOn);
      if (fiber !== null) {
        // Attempt to increase the priority of this target.
        attemptContinuousHydration(fiber);
      }
    }
    return true;
  }
  // If we have already queued this exact event, then it's because
  // the different event systems have different DOM event listeners.
  // We can accumulate the flags, and the targetContainers, and
  // store a single event to be replayed.
  existingQueuedEvent.eventSystemFlags |= eventSystemFlags;
  const targetContainers = existingQueuedEvent.targetContainers;
  if (
    // $FlowFixMe[invalid-compare]
    targetContainer !== null &&
    targetContainers.indexOf(targetContainer) === -1
  ) {
    targetContainers.push(targetContainer);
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

function attemptReplayContinuousQueuedEvent(
  queuedEvent: QueuedReplayableEvent,
): boolean {
  if (queuedEvent.blockedOn !== null) {
    return false;
  }
  const targetContainers = queuedEvent.targetContainers;
  while (targetContainers.length > 0) {
    const nextBlockedOn = findInstanceBlockingEvent(queuedEvent.nativeEvent);
    if (nextBlockedOn === null) {
      const nativeEvent = queuedEvent.nativeEvent;
      const nativeEventClone = new nativeEvent.constructor(
        nativeEvent.type,
        nativeEvent as any,
      );
      setReplayingEvent(nativeEventClone);
      nativeEvent.target.dispatchEvent(nativeEventClone);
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

function replayChangeEvent(target: EventTarget): void {
  // Dispatch a fake "change" event for the input.
  const element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =
    target as any;
  // An element only takes events of its own window.
  const {Event, InputEvent, PointerEvent, MouseEvent}: any =
    element.ownerDocument.defaultView || window;
  if (
    element.nodeName === 'INPUT' &&
    (element.type === 'checkbox' || element.type === 'radio')
  ) {
    // Checkboxes always fire a click event regardless of how the change was made.
    // The browser also changes the checkbox then, and fires the other events. So
    // first go back to how it was, or that would undo what the user did.
    const checkbox: HTMLInputElement = element as any;
    checkbox.checked = !checkbox.checked;
    element.dispatchEvent(
      new (PointerEvent || MouseEvent)('click', {
        bubbles: true,
        cancelable: true,
      }),
    );
    return;
  }
  if (element.nodeName !== 'SELECT') {
    element.dispatchEvent(new InputEvent('input', {bubbles: true}));
  }
  element.dispatchEvent(new Event('change', {bubbles: true}));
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
  if (enableHydrationChangeEvent) {
    // An event can hydrate more, and then this runs again before the first is done.
    let target = queuedChangeEventTargets.shift();
    while (target !== undefined) {
      replayChangeEvent(target);
      if (fieldsToRestore.size > 0) {
        // The event may not have got to React, for example if the field was removed or
        // disabled by an event before it. And it only restores its own radio group.
        batchedUpdates(restoreFields);
      }
      target = queuedChangeEventTargets.shift();
    }
  }
}

export function flushEventReplaying(): void {
  // Synchronously flush any event replaying so that it gets observed before
  // any new updates are applied.
  if (hasScheduledReplayAttempt) {
    replayUnblockedEvents();
  }
}

export function queueChangeEvent(target: EventTarget): void {
  if (enableHydrationChangeEvent) {
    queuedChangeEventTargets.push(target);
    if (!hasScheduledReplayAttempt) {
      hasScheduledReplayAttempt = true;
    }
  }
}

// The fields that weren't written because of an event that's still in the queue.
const fieldsToRestore: Set<Node> = new Set();

function restoreFields(): void {
  fieldsToRestore.forEach(enqueueStateRestore);
  fieldsToRestore.clear();
}

// Whether React still has to tell the app that this field changed before hydration. If
// so, the field can't be written now, and is restored after that.
export function waitForQueuedChangeEvent(node: any): boolean {
  if (queuedChangeEventTargets.length === 0) {
    return false;
  }
  const isQueued = queuedChangeEventTargets.some(target =>
    isSameField(target, node),
  );
  if (isQueued) {
    fieldsToRestore.add(node);
  }
  return isQueued;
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

type FormReplayingQueue = Array<any>; // [form, submitter or action, formData...]

let lastScheduledReplayQueue: null | FormReplayingQueue = null;

function replayUnblockedFormActions(formReplayingQueue: FormReplayingQueue) {
  if (lastScheduledReplayQueue === formReplayingQueue) {
    lastScheduledReplayQueue = null;
  }
  for (let i = 0; i < formReplayingQueue.length; i += 3) {
    const form: HTMLFormElement = formReplayingQueue[i];
    const submitterOrAction:
      | null
      | HTMLInputElement
      | HTMLButtonElement
      | FormAction = formReplayingQueue[i + 1];
    const formData: FormData = formReplayingQueue[i + 2];
    if (typeof submitterOrAction !== 'function') {
      // This action is not hydrated yet. This might be because it's blocked on
      // a different React instance or higher up our tree.
      const blockedOn = findInstanceBlockingTarget(submitterOrAction || form);
      if (blockedOn === null) {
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
      dispatchReplayedFormAction(formInst, form, submitterOrAction, formData);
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

  while (queuedExplicitHydrationTargets.length > 0) {
    const nextExplicitTarget = queuedExplicitHydrationTargets[0];
    if (nextExplicitTarget.blockedOn !== null) {
      // We're still blocked.
      break;
    } else {
      attemptExplicitHydrationTarget(nextExplicitTarget);
      if (nextExplicitTarget.blockedOn === null) {
        // We're unblocked.
        queuedExplicitHydrationTargets.shift();
      }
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
      const submitterOrAction:
        | null
        | HTMLInputElement
        | HTMLButtonElement
        | FormAction = formReplayingQueue[i + 1];
      const formProps = getFiberCurrentPropsFromNode(form);
      if (typeof submitterOrAction === 'function') {
        // This action has already resolved. We're just waiting to dispatch it.
        if (!formProps) {
          // This was not part of this React instance. It might have been recently
          // unblocking us from dispatching our events. So let's make sure we schedule
          // a retry.
          scheduleReplayQueueIfNeeded(formReplayingQueue);
        }
        continue;
      }
      let target: Node = form;
      if (formProps) {
        // This form belongs to this React instance but the submitter might
        // not be done yet.
        let action: null | FormAction = null;
        const submitter = submitterOrAction;
        if (submitter && submitter.hasAttribute('formAction')) {
          // The submitter is the one that is responsible for the action.
          target = submitter;
          const submitterProps = getFiberCurrentPropsFromNode(submitter);
          if (submitterProps) {
            // The submitter is part of this instance.
            action = (submitterProps as any).formAction;
          } else {
            const blockedOn = findInstanceBlockingTarget(target);
            if (blockedOn !== null) {
              // The submitter is not hydrated yet. We'll wait for it.
              continue;
            }
            // The submitter must have been a part of a different React instance.
            // Except the form isn't. We don't dispatch actions in this scenario.
          }
        } else {
          action = (formProps as any).action;
        }
        if (typeof action === 'function') {
          formReplayingQueue[i + 1] = action;
        } else {
          // Something went wrong so let's just delete this action.
          formReplayingQueue.splice(i, 3);
          i -= 3;
        }
        // Schedule a replay in case this unblocked something.
        scheduleReplayQueueIfNeeded(formReplayingQueue);
        continue;
      }
      // Something above this target is still blocked so we can't continue yet.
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
      blockedOn,
      domEventName,
      eventSystemFlags,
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

  if (
    eventSystemFlags & IS_CAPTURE_PHASE &&
    isDiscreteEventThatRequiresHydration(domEventName)
  ) {
    while (blockedOn !== null) {
      const fiber = getInstanceFromNode(blockedOn);
      if (fiber !== null) {
        attemptSynchronousHydration(fiber);
      }
      const nextBlockedOn = findInstanceBlockingEvent(nativeEvent);
      if (nextBlockedOn === null) {
        dispatchEventForPluginEventSystem(
          domEventName,
          eventSystemFlags,
          nativeEvent,
          return_targetInst,
          targetContainer,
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
  );
}

// Called before the first root that hydrates is created, like enableHydration in
// the reconciler.
export function enableEventReplaying(): void {
  setEventReplaying({clearIfContinuousEvent, dispatchBlockedEvent});
}

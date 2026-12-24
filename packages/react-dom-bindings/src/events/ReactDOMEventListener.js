/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {EventPriority} from 'react-reconciler/src/ReactEventPriorities';
import type {AnyNativeEvent} from '../events/PluginModuleType';
import type {Fiber, FiberRoot} from 'react-reconciler/src/ReactInternalTypes';
import type {
  Container,
  ActivityInstance,
  SuspenseInstance,
} from '../client/ReactFiberConfigDOM';
import type {DOMEventName} from '../events/DOMEventNames';

import {
  getNearestMountedFiber,
  getContainerFromFiber,
  getActivityInstanceFromFiber,
  getSuspenseInstanceFromFiber,
} from 'react-reconciler/src/ReactFiberTreeReflection';
import {
  HostRoot,
  ActivityComponent,
  SuspenseComponent,
} from 'react-reconciler/src/ReactWorkTags';
import {eventPriorities, simpleEvents} from './DOMEventProperties';
import {registrationNames} from './EventRegistry';
import type {EventSystemFlags} from './EventSystemFlags';
import {IS_CAPTURE_PHASE, IS_NON_DELEGATED} from './EventSystemFlags';

import getEventTarget from './getEventTarget';
import {getClosestInstanceFromNode} from '../client/ReactDOMComponentTree';

import {dispatchEventForPluginEventSystem} from './DOMPluginEventSystem';
import {
  getCurrentUpdatePriority,
  setCurrentUpdatePriority,
} from '../client/ReactDOMUpdatePriority';

import {
  getCurrentPriorityLevel as getCurrentSchedulerPriorityLevel,
  IdlePriority as IdleSchedulerPriority,
  ImmediatePriority as ImmediateSchedulerPriority,
  UserBlockingPriority as UserBlockingSchedulerPriority,
} from 'react-reconciler/src/Scheduler';
import {
  DiscreteEventPriority,
  ContinuousEventPriority,
  DefaultEventPriority,
  IdleEventPriority,
} from 'react-reconciler/src/ReactEventPriorities';
import ReactSharedInternals from 'shared/ReactSharedInternals';
import {isRootDehydrated} from 'react-reconciler/src/ReactFiberShellHydration';

type EventReplaying = {
  clearIfContinuousEvent: (
    domEventName: DOMEventName,
    nativeEvent: AnyNativeEvent,
  ) => void,
  dispatchBlockedEvent: (
    blockedOn: Container | SuspenseInstance | ActivityInstance,
    domEventName: DOMEventName,
    eventSystemFlags: EventSystemFlags,
    targetContainer: EventTarget,
    nativeEvent: AnyNativeEvent,
  ) => void,
};

// Null until something hydrates. Before that, nothing can block an event.
let eventReplaying: null | EventReplaying = null;

export function setEventReplaying(implementation: EventReplaying): void {
  eventReplaying = implementation;
}

let _enabled: boolean = true;

export function setEnabled(enabled: boolean): void {
  _enabled = enabled;
}

function canSkipUnhandledEvent(type: string): boolean {
  // After hydrateRoot, discrete events can force hydration. Some continuous
  // events, like pointerover, can queue or clear a replay. Movement and
  // wheel events do neither, even if the target hasn't hydrated yet.
  return (
    _enabled &&
    (eventReplaying === null ||
      type === 'pointermove' ||
      type === 'mousemove' ||
      type === 'touchmove' ||
      type === 'wheel')
  );
}

// These are the listeners for every event and every root. The browser tells which event
// it is, and where it was caught.
export function onCapturedEvent(nativeEvent: AnyNativeEvent): void {
  // Keep the native listener in its original order, but skip the traversal
  // until a capture prop is used. Hydration can block an event even then.
  const type = nativeEvent.type;
  if (canSkipUnhandledEvent(type)) {
    const event = simpleEvents.get(type as any);
    if (event !== undefined && registrationNames[event.captureName] !== true) {
      return;
    }
  }
  dispatchEventWithPriority(
    IS_CAPTURE_PHASE,
    nativeEvent.currentTarget as any,
    nativeEvent,
  );
}

export function onBubbledEvent(nativeEvent: AnyNativeEvent): void {
  const type = nativeEvent.type;
  if (canSkipUnhandledEvent(type)) {
    const event = simpleEvents.get(type as any);
    if (event !== undefined && registrationNames[event.reactName] !== true) {
      return;
    }
  }
  dispatchEventWithPriority(0, nativeEvent.currentTarget as any, nativeEvent);
}

export function onNonDelegatedEvent(nativeEvent: AnyNativeEvent): void {
  if (nativeEvent.type === 'cancel' && nativeEvent.bubbles) {
    // This is from a file input inside of a dialog, and will also get to the root.
    return;
  }
  dispatchEventWithPriority(
    IS_NON_DELEGATED,
    nativeEvent.currentTarget as any,
    nativeEvent,
  );
}

function dispatchEventWithPriority(
  eventSystemFlags: EventSystemFlags,
  container: EventTarget,
  nativeEvent: AnyNativeEvent,
) {
  const domEventName: DOMEventName = nativeEvent.type as any;
  const priority = eventPriorities.get(domEventName) || DefaultEventPriority;
  if (priority === DefaultEventPriority) {
    dispatchEvent(domEventName, eventSystemFlags, container, nativeEvent);
    return;
  }
  const prevTransition = ReactSharedInternals.T;
  ReactSharedInternals.T = null;
  const previousPriority = getCurrentUpdatePriority();
  try {
    setCurrentUpdatePriority(priority);
    dispatchEvent(domEventName, eventSystemFlags, container, nativeEvent);
  } finally {
    setCurrentUpdatePriority(previousPriority);
    ReactSharedInternals.T = prevTransition;
  }
}

export function dispatchEvent(
  domEventName: DOMEventName,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
  nativeEvent: AnyNativeEvent,
): void {
  if (!_enabled) {
    if (domEventName === 'load') {
      // Some browsers load an empty iframe right when it's inserted. The component
      // didn't mount yet then, so this waits until the commit is done.
      const target = nativeEvent.target;
      queueMicrotask(() => {
        // Chromium removes the target once the browser has dispatched the event.
        Object.defineProperty(nativeEvent as any, 'target', {
          configurable: true,
          value: target,
        });
        dispatchEvent(
          domEventName,
          eventSystemFlags,
          targetContainer,
          nativeEvent,
        );
      });
    }
    return;
  }

  const nativeEventTarget = getEventTarget(nativeEvent);
  const blockedOn = findInstanceBlockingTarget(
    nativeEventTarget,
    // Then the target is in this root. The others can be for something that isn't on the
    // page yet, or for the whole document.
    (eventSystemFlags & IS_NON_DELEGATED) === 0 &&
      domEventName !== 'selectionchange',
  );
  if (blockedOn !== null) {
    (eventReplaying as any as EventReplaying).dispatchBlockedEvent(
      blockedOn,
      domEventName,
      eventSystemFlags,
      targetContainer,
      nativeEvent,
    );
    return;
  }
  dispatchEventForPluginEventSystem(
    domEventName,
    eventSystemFlags,
    nativeEvent,
    return_targetInst,
    targetContainer,
    nativeEventTarget,
  );
  if (eventReplaying !== null) {
    eventReplaying.clearIfContinuousEvent(domEventName, nativeEvent);
  }
}

export let return_targetInst: null | Fiber = null;

// Returns a SuspenseInstance, ActivityInstance or Container if it's blocked.
// The return_targetInst field above is conceptually part of the return value.
export function findInstanceBlockingTarget(
  targetNode: Node,
  isInRoot?: boolean,
): null | Container | SuspenseInstance | ActivityInstance {
  // TODO: Warn if _enabled is false.

  return_targetInst = null;

  const targetInst = getClosestInstanceFromNode(targetNode);
  if (targetInst !== null && isInRoot && eventReplaying === null) {
    // Something in the page can only be not mounted while it hydrates, or if it was removed and
    // something else put it back. dispatchEventForPluginEventSystem looks for the root later, and
    // doesn't find one then.
    if (!canBeDehydrated(targetInst)) {
      return_targetInst = targetInst;
    }
  } else if (targetInst !== null) {
    // If this is null, the tree has been unmounted already.
    const nearestMounted = getNearestMountedFiber(targetInst);
    if (nearestMounted !== null) {
      const blockedOn =
        eventReplaying === null ? null : getDehydratedInstance(nearestMounted);
      if (blockedOn !== null) {
        // Queue the event to be replayed later. Abort dispatching since we
        // don't want this event dispatched twice through the event system.
        // TODO: If this is the first discrete event in the queue. Schedule an increased
        // priority for this boundary.
        return blockedOn;
      }
      // If we get an event (ex: img onload) before committing that
      // component's mount, ignore it for now (that is, treat it as if it was an
      // event on a non-React tree). We might also consider queueing events and
      // dispatching them after the mount.
      // A boundary or root that isn't dehydrated shouldn't be a target.
      // Something went wrong but to avoid blocking the whole system, dispatch
      // the event without a target.
      // TODO: Warn.
      if (nearestMounted === targetInst && !canBeDehydrated(targetInst)) {
        return_targetInst = targetInst;
      }
    }
  }
  // We're not blocked on anything.
  return null;
}

function canBeDehydrated(fiber: Fiber): boolean {
  const tag = fiber.tag;
  return (
    tag === SuspenseComponent || tag === ActivityComponent || tag === HostRoot
  );
}

// Returns what events inside of this mounted fiber have to wait for.
export function getDehydratedInstance(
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

export function getEventPriority(domEventName: string): EventPriority {
  if (domEventName === 'message') {
    // We might be in the Scheduler callback.
    // Eventually this mechanism will be replaced by a check
    // of the current priority on the native scheduler.
    switch (getCurrentSchedulerPriorityLevel()) {
      case ImmediateSchedulerPriority:
        return DiscreteEventPriority;
      case UserBlockingSchedulerPriority:
        return ContinuousEventPriority;
      // TODO: Handle LowSchedulerPriority, somehow. Maybe the same lane as hydration.
      case IdleSchedulerPriority:
        return IdleEventPriority;
    }
  }
  return eventPriorities.get(domEventName) || DefaultEventPriority;
}

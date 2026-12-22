/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {DOMEventName} from '../../events/DOMEventNames';
import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';
import type {AnyNativeEvent} from '../../events/PluginModuleType';
import type {DispatchQueue} from '../DOMPluginEventSystem';
import type {EventSystemFlags} from '../EventSystemFlags';
import {simpleEvents, registerSimpleEvents} from '../DOMEventProperties';
import {
  accumulateListeners,
  accumulateEventHandleNonManagedNodeListeners,
  queueEvent,
} from '../DOMPluginEventSystem';
import {
  IS_EVENT_HANDLE_NON_MANAGED_NODE,
  IS_CAPTURE_PHASE,
} from '../EventSystemFlags';

import getEventCharCode from '../getEventCharCode';

import {enableCreateEventHandleAPI} from 'shared/ReactFeatureFlags';

function extractEvents(
  dispatchQueue: DispatchQueue,
  domEventName: DOMEventName,
  targetInst: null | Fiber,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
): void {
  const simpleEvent = simpleEvents.get(domEventName);
  if (simpleEvent === undefined) {
    return;
  }
  if (
    // Firefox creates a keypress event for function keys too. This removes
    // the unwanted keypress events. Enter is however both printable and
    // non-printable. One would expect Tab to be as well (but it isn't).
    // TODO: Fixed in https://bugzilla.mozilla.org/show_bug.cgi?id=968056. Can
    // probably remove.
    (domEventName === 'keypress' &&
      getEventCharCode(nativeEvent as any as KeyboardEvent) === 0) ||
    // Firefox creates a click event on right mouse clicks. This removes the
    // unwanted click events.
    // TODO: Fixed in https://phabricator.services.mozilla.com/D26793. Can
    // probably remove.
    (domEventName === 'click' && nativeEvent.button === 2)
  ) {
    return;
  }
  // TODO: Disabled elements should not respond to mouse events
  const {reactName, type, EventCtor} = simpleEvent;

  const inCapturePhase = (eventSystemFlags & IS_CAPTURE_PHASE) !== 0;
  let listeners;
  if (
    enableCreateEventHandleAPI &&
    eventSystemFlags & IS_EVENT_HANDLE_NON_MANAGED_NODE
  ) {
    listeners = accumulateEventHandleNonManagedNodeListeners(
      // TODO: this cast may not make sense for events like
      // "focus" where React listens to e.g. "focusin".
      type as any as DOMEventName,
      targetContainer,
      inCapturePhase,
    );
  } else {
    // Some events don't bubble in the browser.
    // In the past, React has always bubbled them, but this can be surprising.
    // We're going to try aligning closer to the browser behavior by not bubbling
    // them in React either. We'll start by not bubbling onScroll, and then expand.
    const accumulateTargetOnly =
      !inCapturePhase &&
      // TODO: ideally, we'd eventually add all events from
      // nonDelegatedEvents list in DOMPluginEventSystem.
      // Then we can remove this special list.
      // This is a breaking change that can wait until React 18.
      (domEventName === 'scroll' ||
        domEventName === 'scrollend' ||
        domEventName === 'toggle' ||
        domEventName === 'beforetoggle');

    listeners = accumulateListeners(
      targetInst,
      // If the event has no props, there's no prop with this name either.
      inCapturePhase ? (reactName || '') + 'Capture' : null,
      inCapturePhase ? null : reactName,
      null,
      accumulateTargetOnly,
      nativeEvent,
    );
  }
  queueEvent(
    dispatchQueue,
    listeners,
    EventCtor,
    reactName,
    type,
    nativeEvent,
    nativeEventTarget,
  );
}

export {registerSimpleEvents as registerEvents, extractEvents};

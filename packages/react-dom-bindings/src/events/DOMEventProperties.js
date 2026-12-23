/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {EventPriority} from 'react-reconciler/src/ReactEventPriorities';
import type {DOMEventName} from './DOMEventNames';

import {
  allNativeEvents,
  registrationNames,
  registerTwoPhaseEvent,
} from './EventRegistry';
import {
  SyntheticEvent,
  SyntheticKeyboardEvent,
  SyntheticFocusEvent,
  SyntheticMouseEvent,
  SyntheticDragEvent,
  SyntheticTouchEvent,
  SyntheticAnimationEvent,
  SyntheticTransitionEvent,
  SyntheticUIEvent,
  SyntheticWheelEvent,
  SyntheticClipboardEvent,
  SyntheticPointerEvent,
  SyntheticSubmitEvent,
  SyntheticToggleEvent,
} from './SyntheticEvent';
import {
  DiscreteEventPriority,
  ContinuousEventPriority,
  DefaultEventPriority,
} from 'react-reconciler/src/ReactEventPriorities';

import {enableScrollEndPolyfill} from 'shared/ReactFeatureFlags';

type SimpleEvent = {
  reactName: string,
  // Kept, because browsers have to look up a new string for each element around the target.
  captureName: string,
  type: string,
  EventCtor: $FlowFixMe,
};

// The native events that React only wraps, without a plugin that decides when
// they fire.
export const simpleEvents: Map<DOMEventName, SimpleEvent> = new Map();

// Has every native event with another priority than the default, also those that
// only plugins or user code listen to.
export const eventPriorities: Map<string, EventPriority> = new Map();

// Discrete events that wait until their target is hydrated.
const discreteReplayableEvents: Set<string> = new Set();

export function isDiscreteEventThatRequiresHydration(
  eventType: DOMEventName,
): boolean {
  return discreteReplayableEvents.has(eventType);
}

function setEventPriorities(
  priority: EventPriority,
  isReplayable: boolean,
  domEventNames: Array<string>,
): void {
  domEventNames.forEach(domEventName => {
    eventPriorities.set(domEventName, priority);
    if (isReplayable) {
      discreteReplayableEvents.add(domEventName);
    }
  });
}

function registerSimpleEvent(
  EventCtor: $FlowFixMe,
  domEventName: DOMEventName,
  reactName: string,
  type: string,
): void {
  const captureName = registerTwoPhaseEvent(reactName);
  simpleEvents.set(domEventName, {reactName, captureName, type, EventCtor});
  allNativeEvents.add(domEventName);
  // These events have no other plugin that needs to observe bubbling.
  // Leave the native listener in place so later handlers keep their order.
  switch (domEventName) {
    case 'pointermove':
    case 'pointerdown':
    case 'pointerup':
    case 'pointercancel':
    case 'mousemove':
    case 'touchmove':
    case 'wheel':
      registrationNames[reactName] = domEventName;
  }
  // The scrollend polyfill tracks these during capture even without a
  // capture listener. For other events the first capture prop enables
  // dispatch, through listenToLateEvent.
  if (
    !enableScrollEndPolyfill ||
    (domEventName !== 'scroll' &&
      domEventName !== 'touchstart' &&
      domEventName !== 'touchcancel' &&
      domEventName !== 'touchend' &&
      domEventName !== 'mousedown' &&
      domEventName !== 'mouseup' &&
      domEventName !== 'dragend')
  ) {
    registrationNames[captureName] = domEventName;
  }
}

function registerLateEvents(
  EventCtor: $FlowFixMe,
  prefix: string,
  suffixes: string,
): void {
  suffixes.split(' ').forEach(suffix => {
    const reactName = 'on' + prefix + suffix;
    const type: DOMEventName = (prefix + suffix).toLowerCase() as any;
    const captureName = registerTwoPhaseEvent(reactName, type);
    simpleEvents.set(type, {reactName, captureName, type, EventCtor});
  });
}

export function registerSimpleEvents(): void {
  // NOTE: Capitalization is important in these lists!
  //
  // E.g. it needs "pointerDown", not "pointerdown".
  // This is because we derive both React name ("onPointerDown")
  // and DOM name ("pointerdown") from the same list.
  //
  // Exceptions that don't match this convention are listed separately.
  const eventsByPriority: Array<[any, EventPriority, boolean, string]> = [
    [SyntheticEvent, DiscreteEventPriority, true, 'input reset'],
    [
      SyntheticEvent,
      DiscreteEventPriority,
      false,
      'cancel close fullscreenChange fullscreenError invalid pause play ' +
        'rateChange seeked volumeChange',
    ],
    [SyntheticEvent, ContinuousEventPriority, false, 'resize'],
    [
      SyntheticEvent,
      DefaultEventPriority,
      false,
      'abort canPlay canPlayThrough durationChange emptied encrypted ended ' +
        'error load loadedData loadedMetadata loadStart playing progress ' +
        'seeking stalled suspend timeUpdate waiting',
    ],
    [
      SyntheticMouseEvent,
      DiscreteEventPriority,
      true,
      'auxClick click contextMenu mouseDown mouseUp',
    ],
    [
      SyntheticMouseEvent,
      ContinuousEventPriority,
      false,
      'mouseMove mouseOut mouseOver',
    ],
    [
      SyntheticPointerEvent,
      DiscreteEventPriority,
      true,
      'pointerCancel pointerDown pointerUp',
    ],
    [
      SyntheticPointerEvent,
      ContinuousEventPriority,
      false,
      'pointerMove pointerOut pointerOver',
    ],
    [
      SyntheticPointerEvent,
      DefaultEventPriority,
      false,
      'gotPointerCapture lostPointerCapture',
    ],
    [
      SyntheticTouchEvent,
      DiscreteEventPriority,
      true,
      'touchCancel touchEnd touchStart',
    ],
    [SyntheticTouchEvent, ContinuousEventPriority, false, 'touchMove'],
    [SyntheticDragEvent, DiscreteEventPriority, true, 'dragEnd dragStart drop'],
    [
      SyntheticDragEvent,
      ContinuousEventPriority,
      false,
      'drag dragEnter dragExit dragLeave dragOver',
    ],
    [
      SyntheticKeyboardEvent,
      DiscreteEventPriority,
      true,
      'keyDown keyPress keyUp',
    ],
    [SyntheticClipboardEvent, DiscreteEventPriority, true, 'copy cut paste'],
    [
      SyntheticSubmitEvent,
      DiscreteEventPriority,
      // stopPropagation blocks the replay mechanism
      false,
      'submit',
    ],
    [
      SyntheticToggleEvent,
      // MDN claims <details> should not receive ToggleEvent contradicting the spec: https://html.spec.whatwg.org/multipage/indices.html#event-toggle
      DiscreteEventPriority,
      false,
      'beforeToggle toggle',
    ],
    [SyntheticUIEvent, ContinuousEventPriority, false, 'scroll'],
    [SyntheticWheelEvent, ContinuousEventPriority, false, 'wheel'],
  ];
  if (!enableScrollEndPolyfill) {
    eventsByPriority.push([
      SyntheticUIEvent,
      DefaultEventPriority,
      false,
      'scrollEnd',
    ]);
  }
  eventsByPriority.forEach(
    ([EventCtor, priority, isReplayable, eventNames]) => {
      setEventPriorities(
        priority,
        isReplayable,
        eventNames.split(' ').map(eventName => {
          const domEventName: DOMEventName = eventName.toLowerCase() as any;
          registerSimpleEvent(
            EventCtor,
            domEventName,
            'on' + eventName[0].toUpperCase() + eventName.slice(1),
            domEventName,
          );
          return domEventName;
        }),
      );
    },
  );

  // Special cases where event names don't match.
  registerSimpleEvent(
    SyntheticMouseEvent,
    'dblclick',
    'onDoubleClick',
    'dblclick',
  );
  registerSimpleEvent(SyntheticFocusEvent, 'focusin', 'onFocus', 'focus');
  registerSimpleEvent(SyntheticFocusEvent, 'focusout', 'onBlur', 'blur');
  // A change of the theme can start thousands of these at once, and most apps don't
  // listen to them.
  registerLateEvents(
    SyntheticAnimationEvent,
    'Animation',
    'Cancel End Iteration Start',
  );
  registerLateEvents(
    SyntheticTransitionEvent,
    'Transition',
    'Cancel End Run Start',
  );

  // Besides `dblclick`, these are used by polyfills. The one in camelCase is intentional.
  setEventPriorities(
    DiscreteEventPriority,
    true,
    'dblclick change textInput compositionstart compositionend'.split(' '),
  );
  // The first line has `onFocus`, `onBlur` and events for polyfills. React doesn't use the
  // others, but user code could.
  setEventPriorities(
    DiscreteEventPriority,
    false,
    (
      'focusin focusout selectionchange compositionupdate ' +
      'afterblur beforeblur beforeinput blur focus hashchange popstate select selectstart'
    ).split(' '),
  );
  // Not used by React but could be by user code:
  setEventPriorities(
    ContinuousEventPriority,
    false,
    'mouseenter mouseleave pointerenter pointerleave'.split(' '),
  );
}

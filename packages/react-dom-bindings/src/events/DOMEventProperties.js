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

import {registerTwoPhaseEvent} from './EventRegistry';
import {
  ANIMATION_CANCEL,
  ANIMATION_END,
  ANIMATION_ITERATION,
  ANIMATION_START,
  TRANSITION_CANCEL,
  TRANSITION_END,
  TRANSITION_RUN,
  TRANSITION_START,
} from './DOMEventNames';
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

import {
  enableCreateEventHandleAPI,
  enableScrollEndPolyfill,
} from 'shared/ReactFeatureFlags';

type SimpleEvent = {
  // It's null if there's no on* prop for it, and it's only accessible via the
  // createEventHandle API.
  reactName: string | null,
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
  simpleEvents.set(domEventName, {reactName, type, EventCtor});
  registerTwoPhaseEvent(reactName, [domEventName]);
}

// NOTE: Capitalization is important in these lists!
//
// E.g. it needs "pointerDown", not "pointerdown".
// This is because we derive both React name ("onPointerDown")
// and DOM name ("pointerdown") from the same list.
//
// Exceptions that don't match this convention are listed separately.
function registerSimpleEventsOfType(
  EventCtor: $FlowFixMe,
  priority: EventPriority,
  isReplayable: boolean,
  eventNames: string,
): void {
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
}

export function registerSimpleEvents(): void {
  if (enableCreateEventHandleAPI) {
    // Special case: these two events don't have on* React handler
    // and are only accessible via the createEventHandle API.
    ['beforeblur', 'afterblur'].forEach(type => {
      simpleEvents.set(type as any, {
        reactName: null,
        type,
        EventCtor: SyntheticFocusEvent,
      });
    });
  }

  registerSimpleEventsOfType(
    SyntheticEvent,
    DiscreteEventPriority,
    true,
    'input reset',
  );
  registerSimpleEventsOfType(
    SyntheticEvent,
    DiscreteEventPriority,
    false,
    'cancel close fullscreenChange fullscreenError invalid pause play ' +
      'rateChange seeked volumeChange',
  );
  registerSimpleEventsOfType(
    SyntheticEvent,
    ContinuousEventPriority,
    false,
    'resize',
  );
  registerSimpleEventsOfType(
    SyntheticEvent,
    DefaultEventPriority,
    false,
    'abort canPlay canPlayThrough durationChange emptied encrypted ended ' +
      'error load loadedData loadedMetadata loadStart playing progress ' +
      'seeking stalled suspend timeUpdate waiting',
  );
  registerSimpleEventsOfType(
    SyntheticMouseEvent,
    DiscreteEventPriority,
    true,
    'auxClick click contextMenu mouseDown mouseUp',
  );
  registerSimpleEventsOfType(
    SyntheticMouseEvent,
    ContinuousEventPriority,
    false,
    'mouseMove mouseOut mouseOver',
  );
  registerSimpleEventsOfType(
    SyntheticPointerEvent,
    DiscreteEventPriority,
    true,
    'pointerCancel pointerDown pointerUp',
  );
  registerSimpleEventsOfType(
    SyntheticPointerEvent,
    ContinuousEventPriority,
    false,
    'pointerMove pointerOut pointerOver',
  );
  registerSimpleEventsOfType(
    SyntheticPointerEvent,
    DefaultEventPriority,
    false,
    'gotPointerCapture lostPointerCapture',
  );
  registerSimpleEventsOfType(
    SyntheticTouchEvent,
    DiscreteEventPriority,
    true,
    'touchCancel touchEnd touchStart',
  );
  registerSimpleEventsOfType(
    SyntheticTouchEvent,
    ContinuousEventPriority,
    false,
    'touchMove',
  );
  registerSimpleEventsOfType(
    SyntheticDragEvent,
    DiscreteEventPriority,
    true,
    'dragEnd dragStart drop',
  );
  registerSimpleEventsOfType(
    SyntheticDragEvent,
    ContinuousEventPriority,
    false,
    'drag dragEnter dragExit dragLeave dragOver',
  );
  registerSimpleEventsOfType(
    SyntheticKeyboardEvent,
    DiscreteEventPriority,
    true,
    'keyDown keyPress keyUp',
  );
  registerSimpleEventsOfType(
    SyntheticClipboardEvent,
    DiscreteEventPriority,
    true,
    'copy cut paste',
  );
  registerSimpleEventsOfType(
    SyntheticSubmitEvent,
    DiscreteEventPriority,
    // stopPropagation blocks the replay mechanism
    false,
    'submit',
  );
  registerSimpleEventsOfType(
    SyntheticToggleEvent,
    // MDN claims <details> should not receive ToggleEvent contradicting the spec: https://html.spec.whatwg.org/multipage/indices.html#event-toggle
    DiscreteEventPriority,
    false,
    'beforeToggle toggle',
  );
  registerSimpleEventsOfType(
    SyntheticUIEvent,
    ContinuousEventPriority,
    false,
    'scroll',
  );
  if (!enableScrollEndPolyfill) {
    registerSimpleEventsOfType(
      SyntheticUIEvent,
      DefaultEventPriority,
      false,
      'scrollEnd',
    );
  }
  registerSimpleEventsOfType(
    SyntheticWheelEvent,
    ContinuousEventPriority,
    false,
    'wheel',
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
  [
    [ANIMATION_CANCEL, 'onAnimationCancel'],
    [ANIMATION_END, 'onAnimationEnd'],
    [ANIMATION_ITERATION, 'onAnimationIteration'],
    [ANIMATION_START, 'onAnimationStart'],
  ].forEach(([domEventName, reactName]) => {
    registerSimpleEvent(
      SyntheticAnimationEvent,
      domEventName,
      reactName,
      domEventName,
    );
  });
  [
    [TRANSITION_RUN, 'onTransitionRun'],
    [TRANSITION_START, 'onTransitionStart'],
    [TRANSITION_CANCEL, 'onTransitionCancel'],
    [TRANSITION_END, 'onTransitionEnd'],
  ].forEach(([domEventName, reactName]) => {
    registerSimpleEvent(
      SyntheticTransitionEvent,
      domEventName,
      reactName,
      domEventName,
    );
  });

  setEventPriorities(DiscreteEventPriority, true, [
    'dblclick',
    // Used by polyfills:
    'change',
    'textInput', // Intentionally camelCase
    'compositionstart',
    'compositionend',
  ]);
  setEventPriorities(DiscreteEventPriority, false, [
    'focusin',
    'focusout',
    // Used by polyfills:
    'selectionchange',
    'compositionupdate',
    // Only enableCreateEventHandleAPI:
    'beforeblur',
    'afterblur',
    // Not used by React but could be by user code:
    'beforeinput',
    'blur',
    'focus',
    'hashchange',
    'popstate',
    'select',
    'selectstart',
  ]);
  setEventPriorities(ContinuousEventPriority, false, [
    // Not used by React but could be by user code:
    'mouseenter',
    'mouseleave',
    'pointerenter',
    'pointerleave',
  ]);
}

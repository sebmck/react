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

// Each group shares a constructor, priority and replay policy. Simple events
// use the React prop suffix (PointerDown yields onPointerDown and pointerdown).
// For events handled elsewhere, pass null and the exact native event names.
function registerEventGroup(
  EventCtor: $FlowFixMe,
  priority: EventPriority,
  isReplayable: boolean,
  names: string,
): void {
  const eventNames = names.split(' ');
  for (let i = 0; i < eventNames.length; i++) {
    const name = eventNames[i];
    let domEventName: DOMEventName;
    if (EventCtor === null) {
      domEventName = name as any;
    } else {
      domEventName = name.toLowerCase() as any;
      registerSimpleEvent(EventCtor, domEventName, 'on' + name, domEventName);
    }
    eventPriorities.set(domEventName, priority);
    if (isReplayable) {
      discreteReplayableEvents.add(domEventName);
    }
  }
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
  registerEventGroup(
    SyntheticEvent,
    DiscreteEventPriority,
    true,
    'Input Reset',
  );
  registerEventGroup(
    SyntheticEvent,
    DiscreteEventPriority,
    false,
    'Cancel Close FullscreenChange FullscreenError Invalid Pause Play ' +
      'RateChange Seeked VolumeChange',
  );
  registerEventGroup(SyntheticEvent, ContinuousEventPriority, false, 'Resize');
  registerEventGroup(
    SyntheticEvent,
    DefaultEventPriority,
    false,
    'Abort CanPlay CanPlayThrough DurationChange Emptied Encrypted Ended ' +
      'Error Load LoadedData LoadedMetadata LoadStart Playing Progress ' +
      'Seeking Stalled Suspend TimeUpdate Waiting',
  );
  registerEventGroup(
    SyntheticMouseEvent,
    DiscreteEventPriority,
    true,
    'AuxClick Click ContextMenu MouseDown MouseUp',
  );
  registerEventGroup(
    SyntheticMouseEvent,
    ContinuousEventPriority,
    false,
    'MouseMove MouseOut MouseOver',
  );
  registerEventGroup(
    SyntheticPointerEvent,
    DiscreteEventPriority,
    true,
    'PointerCancel PointerDown PointerUp',
  );
  registerEventGroup(
    SyntheticPointerEvent,
    ContinuousEventPriority,
    false,
    'PointerMove PointerOut PointerOver',
  );
  registerEventGroup(
    SyntheticPointerEvent,
    DefaultEventPriority,
    false,
    'GotPointerCapture LostPointerCapture',
  );
  registerEventGroup(
    SyntheticTouchEvent,
    DiscreteEventPriority,
    true,
    'TouchCancel TouchEnd TouchStart',
  );
  registerEventGroup(
    SyntheticTouchEvent,
    ContinuousEventPriority,
    false,
    'TouchMove',
  );
  registerEventGroup(
    SyntheticDragEvent,
    DiscreteEventPriority,
    true,
    'DragEnd DragStart Drop',
  );
  registerEventGroup(
    SyntheticDragEvent,
    ContinuousEventPriority,
    false,
    'Drag DragEnter DragExit DragLeave DragOver',
  );
  registerEventGroup(
    SyntheticKeyboardEvent,
    DiscreteEventPriority,
    true,
    'KeyDown KeyPress KeyUp',
  );
  registerEventGroup(
    SyntheticClipboardEvent,
    DiscreteEventPriority,
    true,
    'Copy Cut Paste',
  );
  registerEventGroup(
    SyntheticSubmitEvent,
    DiscreteEventPriority,
    // stopPropagation blocks the replay mechanism
    false,
    'Submit',
  );
  registerEventGroup(
    SyntheticToggleEvent,
    // MDN claims <details> should not receive ToggleEvent contradicting the spec: https://html.spec.whatwg.org/multipage/indices.html#event-toggle
    DiscreteEventPriority,
    false,
    'BeforeToggle Toggle',
  );
  registerEventGroup(
    SyntheticUIEvent,
    ContinuousEventPriority,
    false,
    'Scroll',
  );
  registerEventGroup(
    SyntheticWheelEvent,
    ContinuousEventPriority,
    false,
    'Wheel',
  );
  if (!enableScrollEndPolyfill) {
    registerEventGroup(
      SyntheticUIEvent,
      DefaultEventPriority,
      false,
      'ScrollEnd',
    );
  }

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
  registerEventGroup(
    null,
    DiscreteEventPriority,
    true,
    'dblclick change textInput compositionstart compositionend',
  );
  // The first line has `onFocus`, `onBlur` and events for polyfills. React doesn't use the
  // others, but user code could.
  registerEventGroup(
    null,
    DiscreteEventPriority,
    false,
    'focusin focusout selectionchange compositionupdate ' +
      'afterblur beforeblur beforeinput blur focus hashchange popstate select selectstart',
  );
  // Not used by React but could be by user code:
  registerEventGroup(
    null,
    ContinuousEventPriority,
    false,
    'mouseenter mouseleave pointerenter pointerleave',
  );
}

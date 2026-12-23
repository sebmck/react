/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

/* eslint valid-typeof: 0 */

import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';

import assign from 'shared/assign';
import noop from 'shared/noop';
import getEventCharCode from './getEventCharCode';

type NormalizerType = (event: any, nativeEvent: any) => void;

function functionThatReturnsTrue() {
  return true;
}

function functionThatReturnsFalse() {
  return false;
}

const baseMethods = {
  // $FlowFixMe[missing-this-annot]
  preventDefault: function () {
    this.defaultPrevented = true;
    const event = this.nativeEvent;
    if (!event) {
      return;
    }

    event.preventDefault();
    this.isDefaultPrevented = functionThatReturnsTrue;
  },

  // $FlowFixMe[missing-this-annot]
  stopPropagation: function () {
    const event = this.nativeEvent;
    if (!event) {
      return;
    }

    event.stopPropagation();
    this.isPropagationStopped = functionThatReturnsTrue;
  },

  /**
   * We release all dispatched `SyntheticEvent`s after each event loop, adding
   * them back into the pool. This allows a way to hold onto a reference that
   * won't be added back into the pool.
   */
  persist: noop,

  /**
   * Checks if this event should be released back into the pool.
   *
   * @return {boolean} True if this should not be released, false otherwise.
   */
  isPersistent: functionThatReturnsTrue,
};

// This is intentionally a factory so that we have different returned constructors.
// If we had a single constructor, it would be megamorphic and engines would deopt.
function createSyntheticEvent(
  props: Array<string>,
  normalize?: NormalizerType,
  hasModifierState?: boolean,
) {
  // $FlowFixMe[missing-this-annot]
  function SyntheticBaseEvent(
    reactName: string | null,
    reactEventType: string,
    targetInst: Fiber | null,
    nativeEvent: {[propName: string]: mixed, ...},
    nativeEventTarget: null | EventTarget,
  ) {
    this._reactName = reactName;
    this._targetInst = targetInst;
    this.type = reactEventType;
    this.nativeEvent = nativeEvent;
    this.target = nativeEventTarget;
    this.currentTarget = null;
    this.timeStamp = nativeEvent.timeStamp || Date.now();

    for (let i = 0; i < props.length; i++) {
      const propName = props[i];
      this[propName] = nativeEvent[propName];
    }

    if (normalize !== undefined) {
      normalize(this, nativeEvent);
    }

    this.isDefaultPrevented = this.defaultPrevented
      ? functionThatReturnsTrue
      : functionThatReturnsFalse;
    this.isPropagationStopped = functionThatReturnsFalse;
    return this;
  }

  assign(SyntheticBaseEvent.prototype, baseMethods);
  if (hasModifierState) {
    SyntheticBaseEvent.prototype.getModifierState = modifierStateGetter;
  }
  return SyntheticBaseEvent;
}

function extendProps(base: Array<string>, extra: string): Array<string> {
  return base.concat(extra.split(' '));
}

/**
 * @interface Event
 * @see http://www.w3.org/TR/DOM-Level-3-Events/
 */
const eventProps =
  'eventPhase bubbles cancelable defaultPrevented isTrusted'.split(' ');
export const SyntheticEvent: $FlowFixMe = createSyntheticEvent(eventProps);

const uiEventProps = extendProps(eventProps, 'view detail');
export const SyntheticUIEvent: $FlowFixMe = createSyntheticEvent(uiEventProps);

let lastMovementX;
let lastMovementY;
let lastMouseEvent: ?{[propName: string]: mixed};

/** @noinline */
function updateMouseMovementPolyfillState(event: {[propName: string]: mixed}) {
  if (event !== lastMouseEvent) {
    if (lastMouseEvent && event.type === 'mousemove') {
      // $FlowFixMe[unsafe-arithmetic] assuming this is a number
      lastMovementX = event.screenX - lastMouseEvent.screenX;
      // $FlowFixMe[unsafe-arithmetic] assuming this is a number
      lastMovementY = event.screenY - lastMouseEvent.screenY;
    } else {
      lastMovementX = 0;
      lastMovementY = 0;
    }
    lastMouseEvent = event;
  }
}

/**
 * Translation from modifier key to the associated property in the event.
 * @see http://www.w3.org/TR/DOM-Level-3-Events/#keys-Modifiers
 */
export const modifierKeyToProp: {[string]: string} = {
  Alt: 'altKey',
  Control: 'ctrlKey',
  Meta: 'metaKey',
  Shift: 'shiftKey',
};

// Older browsers (Safari <= 10, iOS Safari <= 10.2) do not support
// getModifierState. If getModifierState is not supported, we map it to a set of
// modifier keys exposed by the event. In this case, Lock-keys are not supported.
// $FlowFixMe[missing-local-annot]
// $FlowFixMe[missing-this-annot]
function modifierStateGetter(keyArg) {
  const nativeEvent = this.nativeEvent;
  if (nativeEvent.getModifierState) {
    return nativeEvent.getModifierState(keyArg);
  }
  const keyProp = modifierKeyToProp[keyArg];
  return keyProp ? !!nativeEvent[keyProp] : false;
}

function normalizeMouseEvent(event: any, nativeEvent: any) {
  if ('movementX' in nativeEvent) {
    event.movementX = nativeEvent.movementX;
  } else {
    updateMouseMovementPolyfillState(nativeEvent);
    event.movementX = lastMovementX;
  }
  // Don't need to call updateMouseMovementPolyfillState() here
  // because it's guaranteed to have already run when movementX
  // was copied.
  event.movementY =
    'movementY' in nativeEvent ? nativeEvent.movementY : lastMovementY;
}

/**
 * @interface MouseEvent
 * @see http://www.w3.org/TR/DOM-Level-3-Events/
 */
const mouseEventProps = extendProps(
  uiEventProps,
  'screenX screenY clientX clientY pageX pageY ctrlKey shiftKey altKey metaKey button buttons relatedTarget',
);

export const SyntheticMouseEvent: $FlowFixMe = createSyntheticEvent(
  mouseEventProps,
  normalizeMouseEvent,
  true,
);

/**
 * @interface DragEvent
 * @see http://www.w3.org/TR/DOM-Level-3-Events/
 */
export const SyntheticDragEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(mouseEventProps, 'dataTransfer'),
  normalizeMouseEvent,
  true,
);

/**
 * @interface FocusEvent
 * @see http://www.w3.org/TR/DOM-Level-3-Events/
 */
export const SyntheticFocusEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(uiEventProps, 'relatedTarget'),
);

/**
 * @interface Event
 * @see http://www.w3.org/TR/css3-animations/#AnimationEvent-interface
 * @see https://developer.mozilla.org/en-US/docs/Web/API/AnimationEvent
 */
export const SyntheticAnimationEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(eventProps, 'animationName elapsedTime pseudoElement'),
);

/**
 * @interface Event
 * @see http://www.w3.org/TR/clipboard-apis/
 */
export const SyntheticClipboardEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(eventProps, 'clipboardData'),
);

/**
 * @interface Event
 * @see http://www.w3.org/TR/DOM-Level-3-Events/#events-compositionevents
 */
export const SyntheticCompositionEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(eventProps, 'data'),
);

/**
 * @interface Event
 * @see http://www.w3.org/TR/2013/WD-DOM-Level-3-Events-20131105
 *      /#events-inputevents
 */
// Happens to share the same list for now.
export const SyntheticInputEvent = SyntheticCompositionEvent;

/**
 * Normalization of deprecated HTML5 `key` values
 * @see https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent#Key_names
 */
const normalizeKey = {
  Esc: 'Escape',
  Spacebar: ' ',
  Left: 'ArrowLeft',
  Up: 'ArrowUp',
  Right: 'ArrowRight',
  Down: 'ArrowDown',
  Del: 'Delete',
  Win: 'OS',
  Menu: 'ContextMenu',
  Apps: 'ContextMenu',
  Scroll: 'ScrollLock',
  MozPrintableKey: 'Unidentified',
};

/**
 * Translation from legacy `keyCode` to HTML5 `key`
 * Only special keys supported, all others depend on keyboard layout or browser
 * @see https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent#Key_names
 */
const translateToKey = {
  '8': 'Backspace',
  '9': 'Tab',
  '12': 'Clear',
  '13': 'Enter',
  '16': 'Shift',
  '17': 'Control',
  '18': 'Alt',
  '19': 'Pause',
  '20': 'CapsLock',
  '27': 'Escape',
  '32': ' ',
  '33': 'PageUp',
  '34': 'PageDown',
  '35': 'End',
  '36': 'Home',
  '37': 'ArrowLeft',
  '38': 'ArrowUp',
  '39': 'ArrowRight',
  '40': 'ArrowDown',
  '45': 'Insert',
  '46': 'Delete',
  '144': 'NumLock',
  '145': 'ScrollLock',
  '224': 'Meta',
};

/**
 * @param {object} nativeEvent Native browser event.
 * @return {string} Normalized `key` property.
 */
function getEventKey(nativeEvent: {[propName: string]: mixed}) {
  if (nativeEvent.key) {
    // Normalize inconsistent values reported by browsers due to
    // implementations of a working draft specification.

    // FireFox implements `key` but returns `MozPrintableKey` for all
    // printable characters (normalized to `Unidentified`), ignore it.
    const key =
      // $FlowFixMe[invalid-computed-prop] unable to index with a `mixed` value
      normalizeKey[nativeEvent.key] || nativeEvent.key;
    if (key !== 'Unidentified') {
      return key;
    }
  }

  // Browser does not implement `key`, polyfill as much of it as we can.
  if (nativeEvent.type === 'keypress') {
    const charCode = getEventCharCode(
      // $FlowFixMe[incompatible-type] unable to narrow to `KeyboardEvent`
      nativeEvent,
    );

    // The enter-key is technically both printable and non-printable and can
    // thus be captured by `keypress`, no other non-printable key should.
    return charCode === 13 ? 'Enter' : String.fromCharCode(charCode);
  }
  if (nativeEvent.type === 'keydown' || nativeEvent.type === 'keyup') {
    const keyCode: any = nativeEvent.keyCode;
    if (keyCode >= 112 && keyCode <= 123) {
      return 'F' + (keyCode - 111);
    }
    // While user keyboard layout determines the actual meaning of each
    // `keyCode` value, almost all function keys have a universal value.
    return translateToKey[keyCode] || 'Unidentified';
  }
  return '';
}

function normalizeKeyboardEvent(event: any, nativeEvent: any) {
  event.key = getEventKey(nativeEvent);
  const type = nativeEvent.type;
  const charCode = type === 'keypress' ? getEventCharCode(nativeEvent) : 0;
  const keyCode =
    type === 'keydown' || type === 'keyup' ? nativeEvent.keyCode : 0;
  // Legacy Interface
  event.charCode = charCode;
  event.keyCode = keyCode;
  event.which = charCode || keyCode;
}

/**
 * @interface KeyboardEvent
 * @see http://www.w3.org/TR/DOM-Level-3-Events/
 */
export const SyntheticKeyboardEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(
    uiEventProps,
    'code location ctrlKey shiftKey altKey metaKey repeat locale',
  ),
  normalizeKeyboardEvent,
  true,
);

/**
 * @interface PointerEvent
 * @see http://www.w3.org/TR/pointerevents/
 */
export const SyntheticPointerEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(
    mouseEventProps,
    'pointerId width height pressure tangentialPressure tiltX tiltY twist pointerType isPrimary',
  ),
  normalizeMouseEvent,
  true,
);

/**
 * @interface SubmitEvent
 * @see https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#the-submitevent-interface
 */
export const SyntheticSubmitEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(eventProps, 'submitter'),
);

/**
 * @interface TouchEvent
 * @see http://www.w3.org/TR/touch-events/
 */
export const SyntheticTouchEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(
    uiEventProps,
    'touches targetTouches changedTouches altKey metaKey ctrlKey shiftKey',
  ),
  undefined,
  true,
);

/**
 * @interface Event
 * @see http://www.w3.org/TR/2009/WD-css3-transitions-20090320/#transition-events-
 * @see https://developer.mozilla.org/en-US/docs/Web/API/TransitionEvent
 */
export const SyntheticTransitionEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(eventProps, 'propertyName elapsedTime pseudoElement'),
);

/**
 * @interface WheelEvent
 * @see http://www.w3.org/TR/DOM-Level-3-Events/
 */
export const SyntheticWheelEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(mouseEventProps, 'deltaX deltaY deltaZ deltaMode'),
  normalizeMouseEvent,
  true,
);

export const SyntheticToggleEvent: $FlowFixMe = createSyntheticEvent(
  extendProps(eventProps, 'newState oldState source'),
);

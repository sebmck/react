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

import {canUseDOM} from 'shared/ExecutionEnvironment';

import {registerTwoPhaseEvent} from '../EventRegistry';
import {
  SyntheticCompositionEvent,
  SyntheticInputEvent,
} from '../SyntheticEvent';
import {queueTwoPhaseEvent} from '../DOMPluginEventSystem';

// Firefox only has the `textInput` event since version 129.
const canUseTextInputEvent = canUseDOM && 'TextEvent' in window;

function registerEvents() {
  registerTwoPhaseEvent('onBeforeInput');
  registerTwoPhaseEvent('onCompositionEnd');
  registerTwoPhaseEvent('onCompositionStart');
  registerTwoPhaseEvent('onCompositionUpdate');
}

// Track whether we've ever handled a keypress on the space key.
let hasSpaceKeypress = false;

// Firefox used to fire `keypress` for key commands (cut, copy, select-all, etc.) even
// though no character is inserted. Both Ctrl and Alt together are the same as AltGr, and
// not a command.
function isKeypressCommand(nativeEvent: any): boolean {
  const {ctrlKey, altKey, metaKey} = nativeEvent;
  return (ctrlKey || altKey || metaKey) && !(ctrlKey && altKey);
}

// Google Input Tools fires composition events that are a CustomEvent, with the text in
// its details.
function getDataFromCustomEvent(nativeEvent: any): ?string {
  const detail = nativeEvent.detail;
  return typeof detail === 'object' && detail !== null && 'data' in detail
    ? detail.data
    : null;
}

// Returns the text that a native event is about to insert.
function getBeforeInputChars(
  domEventName: DOMEventName,
  nativeEvent: any,
): ?string {
  if (domEventName === 'compositionend') {
    return canUseTextInputEvent
      ? getDataFromCustomEvent(nativeEvent)
      : nativeEvent.data;
  }
  if (domEventName === 'keypress') {
    const which = nativeEvent.which;
    if (canUseTextInputEvent) {
      // If a handler prevents the `textInput` event of the spacebar, the browser scrolls
      // the page instead. It doesn't if the `keypress` event is prevented.
      // https://code.google.com/p/chromium/issues/detail?id=355103
      if (which !== 32) {
        return null;
      }
      hasSpaceKeypress = true;
      return ' ';
    }
    // `which` is 0 for keys that don't insert anything.
    return which && !isKeypressCommand(nativeEvent)
      ? String.fromCharCode(which)
      : null;
  }
  const chars = nativeEvent.data;
  return canUseTextInputEvent &&
    // Android doesn't fire `keypress`, so there this is the only event for it.
    !(chars === ' ' && hasSpaceKeypress)
    ? chars
    : null;
}

/**
 * Creates the composition events, and an `onBeforeInput` event for text that is about to
 * be inserted. That's older than the native `beforeinput` event, which also fires if
 * something is removed or formatted.
 */
function extractEvents(
  dispatchQueue: DispatchQueue,
  domEventName: DOMEventName,
  targetInst: null | Fiber,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
): void {
  switch (domEventName) {
    case 'compositionstart':
    case 'compositionupdate':
    case 'compositionend': {
      const event = queueTwoPhaseEvent(
        dispatchQueue,
        targetInst,
        SyntheticCompositionEvent,
        'onComposition' +
          domEventName[11].toUpperCase() +
          domEventName.slice(12),
        domEventName,
        nativeEvent,
        nativeEventTarget,
      );
      const customData = getDataFromCustomEvent(nativeEvent);
      if (event !== null && customData !== null) {
        event.data = customData;
      }
      if (domEventName !== 'compositionend') {
        return;
      }
      break;
    }
    case 'keypress':
    case 'textInput':
      break;
    default:
      return;
  }
  const chars = getBeforeInputChars(domEventName, nativeEvent);
  if (chars) {
    const event = queueTwoPhaseEvent(
      dispatchQueue,
      targetInst,
      SyntheticInputEvent,
      'onBeforeInput',
      'beforeinput',
      nativeEvent,
      nativeEventTarget,
    );
    if (event !== null) {
      event.data = chars;
    }
  }
}

export {registerEvents, extractEvents};

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {AnyNativeEvent} from '../PluginModuleType';
import type {DOMEventName} from '../DOMEventNames';
import type {DispatchQueue} from '../DOMPluginEventSystem';
import type {EventSystemFlags} from '../EventSystemFlags';
import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';

import {SyntheticEvent} from '../../events/SyntheticEvent';
import isTextInputElement from '../isTextInputElement';
import shallowEqual from 'shared/shallowEqual';

import {registerTwoPhaseEvent} from '../EventRegistry';
import {getNodeFromInstance} from '../../client/ReactDOMComponentTree';
import {
  hasSelectionCapabilities,
  isEditingHost,
} from '../../client/ReactInputSelection';
import {DOCUMENT_NODE} from '../../client/HTMLNodeType';
import {queueTwoPhaseEvent} from '../DOMPluginEventSystem';

function registerEvents() {
  registerTwoPhaseEvent('onSelect');
}

let activeElement: any = null;
let activeElementInst = null;
let lastSelection = null;
let mouseDown = false;

const modifierKeys: Set<string> = new Set(['Alt', 'Control', 'Meta', 'Shift']);

/**
 * Get an object which is a unique representation of the current selection.
 *
 * The return value will not be consistent across nodes or browsers, but
 * two identical selections on the same node will return identical objects.
 */
/** @noinline */
function getSelection(node: any) {
  if ('selectionStart' in node && hasSelectionCapabilities(node)) {
    return {
      start: node.selectionStart,
      end: node.selectionEnd,
    };
  } else {
    const win =
      (node.ownerDocument && node.ownerDocument.defaultView) || window;
    const root = node.getRootNode();
    // In Chromium, the window doesn't know what's selected in a shadow root.
    const selection =
      typeof root.getSelection === 'function'
        ? root.getSelection()
        : win.getSelection();
    return {
      anchorNode: selection.anchorNode,
      anchorOffset: selection.anchorOffset,
      focusNode: selection.focusNode,
      focusOffset: selection.focusOffset,
    };
  }
}

// Whether something that can be selected has the focus.
function isTracking(): boolean {
  return activeElement !== null;
}

/**
 * Get document associated with the event target.
 */
function getEventTargetDocument(eventTarget: any) {
  return eventTarget.window === eventTarget
    ? eventTarget.document
    : eventTarget.nodeType === DOCUMENT_NODE
      ? eventTarget
      : eventTarget.ownerDocument;
}

/**
 * Poll selection to see whether it's changed.
 *
 * @param {object} nativeEvent
 * @param {object} nativeEventTarget
 * @return {?SyntheticEvent}
 */
function constructSelectEvent(
  dispatchQueue: DispatchQueue,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
) {
  // Ensure we have the right element, and that the user is not dragging a
  // selection (this matches native `select` event behavior). In HTML5, select
  // fires only on input and textarea thus if there's no focused element we
  // won't dispatch. Outside of a shadow root, the active element is the one that
  // has the shadow root, so this has to look inside.
  if (
    mouseDown ||
    activeElement == null ||
    activeElement.ownerDocument !== getEventTargetDocument(nativeEventTarget) ||
    activeElement.getRootNode().activeElement !== activeElement
  ) {
    return;
  }

  // Only fire when selection has actually changed.
  const currentSelection = getSelection(activeElement);
  if (!lastSelection || !shallowEqual(lastSelection, currentSelection)) {
    lastSelection = currentSelection;

    const event = queueTwoPhaseEvent(
      dispatchQueue,
      activeElementInst,
      SyntheticEvent,
      'onSelect',
      'select',
      nativeEvent,
      nativeEventTarget,
    );
    if (event !== null) {
      event.target = activeElement;
    }
  }
}

/**
 * This plugin creates an `onSelect` event that normalizes select events
 * across form elements.
 *
 * Supported elements are:
 * - input (see `isTextInputElement`)
 * - textarea
 * - contentEditable
 *
 * This differs from native browser implementations in the following ways:
 * - Fires on contentEditable fields as well as inputs.
 * - Fires for collapsed selection.
 * - Fires after user input.
 */
function extractEvents(
  dispatchQueue: DispatchQueue,
  domEventName: DOMEventName,
  targetInst: null | Fiber,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
) {
  switch (domEventName) {
    // Track the input node that has focus.
    case 'focusin': {
      const targetNode = targetInst ? getNodeFromInstance(targetInst) : window;
      if (isTextInputElement(targetNode as any) || isEditingHost(targetNode)) {
        activeElement = targetNode;
        activeElementInst = targetInst;
        lastSelection = null;
      }
      break;
    }
    case 'focusout':
      activeElement = null;
      activeElementInst = null;
      lastSelection = null;
      break;
    // Don't fire the event while the user is dragging. This matches the
    // semantics of the native select event.
    case 'mousedown':
      mouseDown = true;
      break;
    case 'contextmenu':
    case 'mouseup':
    case 'dragend':
      mouseDown = false;
      constructSelectEvent(dispatchQueue, nativeEvent, nativeEventTarget);
      break;
    // Chrome fires a non-standard event when selection is changed (and
    // sometimes when it hasn't).
    //
    // Firefox doesn't support selectionchange, so check selection status
    // after each key entry. The selection changes after keydown and before
    // keyup, but we check on keydown as well in the case of holding down a
    // key, when multiple keydown events are fired but only one keyup is.
    case 'keydown':
      // If the mouse was released over an iframe, there was no `mouseup` event. Someone
      // can hold a modifier key while they drag, but doesn't type then.
      if (!modifierKeys.has((nativeEvent as any).key)) {
        mouseDown = false;
      }
    // Fallthrough
    case 'selectionchange':
    case 'keyup':
      constructSelectEvent(dispatchQueue, nativeEvent, nativeEventTarget);
  }
}

// If the field with the focus is removed, there's no focusout event, or React ignores it,
// because it was the one that removed it. Then this would keep the field in memory, and all
// that was removed with it, until another one has the focus.
function forgetRemovedField(): void {
  // In a frame that was removed, everything is still connected.
  if (
    !activeElement.isConnected ||
    activeElement.ownerDocument.defaultView === null
  ) {
    activeElement = null;
    activeElementInst = null;
    lastSelection = null;
  }
}

export {
  activeElement as focusedField,
  registerEvents,
  extractEvents,
  forgetRemovedField,
  isTracking,
};

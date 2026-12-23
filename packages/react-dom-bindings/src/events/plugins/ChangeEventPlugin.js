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

import {registerTwoPhaseEvent} from '../EventRegistry';
import {SyntheticEvent} from '../SyntheticEvent';
import isTextInputElement from '../isTextInputElement';

import {
  isCheckable,
  startComposition,
  updateValueIfChanged,
} from '../../client/inputValueTracking';
import {
  callsOnChangeNow,
  enqueueStateRestore,
  restoreStateIfNeeded,
  startChange,
} from '../ReactDOMControlledComponent';

import {detachOutputs} from '../../client/ReactDOMComponent';
import {queueTwoPhaseEvent} from '../DOMPluginEventSystem';
import isCustomElement from '../../shared/isCustomElement';

function registerEvents() {
  registerTwoPhaseEvent('onChange');
}

/**
 * Whether this is the event that `onChange` fires for. Browsers only fire a
 * `change` event for text once the field loses focus, so `onChange` follows the
 * `input` event there. The `change` event after it, or a click on a radio button
 * that was checked before, doesn't change the value anymore, and is ignored.
 */
function isChangeEvent(
  domEventName: DOMEventName,
  targetInst: Fiber,
  target: any,
): boolean {
  switch (targetInst.type) {
    case 'select':
      return domEventName === 'change';
    case 'input':
      if (target.type === 'file') {
        return domEventName === 'change';
      }
      if (isCheckable(target)) {
        return domEventName === 'click' && updateValueIfChanged(target);
      }
    // Fallthrough
    case 'textarea':
      return (
        domEventName !== 'click' &&
        isTextInputElement(target) &&
        updateValueIfChanged(target)
      );
    default:
      return (
        domEventName === 'change' &&
        isCustomElement(targetInst.type, targetInst.memoizedProps)
      );
  }
}

/**
 * This plugin creates an `onChange` event that normalizes change events
 * across form elements. This event fires at a time when it's possible to
 * change the element's value without seeing a flicker.
 *
 * Supported elements are:
 * - input (see `isTextInputElement`)
 * - textarea
 * - select
 */
function extractEvents(
  dispatchQueue: DispatchQueue,
  domEventName: DOMEventName,
  targetInst: null | Fiber,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  eventSystemFlags: EventSystemFlags,
  targetContainer: null | EventTarget,
) {
  switch (domEventName) {
    case 'change':
    case 'click':
    case 'input':
      if (
        targetInst === null ||
        !isChangeEvent(domEventName, targetInst, targetInst.stateNode)
      ) {
        return;
      }
      break;
    case 'compositionstart':
      if (targetInst !== null && targetInst.stateNode === nativeEventTarget) {
        startComposition(nativeEventTarget);
      }
      return;
    case 'reset':
      if (
        targetInst !== null &&
        targetInst.stateNode === nativeEventTarget &&
        // Scripts and custom elements can have an event of their own with this name.
        targetInst.type === 'form'
      ) {
        // The browser resets the fields after this event, but only if no handler
        // prevents that. Handlers can still find every field in the form.
        runAfterHandlers(dispatchQueue, nativeEvent, nativeEventTarget, () => {
          if (!nativeEvent.defaultPrevented) {
            detachOutputs(nativeEventTarget as any);
            enqueueStateRestore(nativeEventTarget as any as Node);
          }
        });
      }
      return;
    default:
      return;
  }
  (nativeEvent as any)._reactHandled = true;
  // Handlers for the same event, like onClick of a parent, run before onChange. If they
  // update something, that doesn't know about the change yet.
  const field: Node = nativeEventTarget as any;
  startChange(field);
  const changeIndex = dispatchQueue.length + 1;
  runAfterHandlers(dispatchQueue, nativeEvent, nativeEventTarget, () => {
    callsOnChangeNow(field);
    if (domEventName === 'click' && nativeEvent.defaultPrevented) {
      // The browser is going to undo the change, so there won't be one. It does
      // that after the event, also if the state is something else by then.
      dispatchQueue.splice(changeIndex, 1);
      setTimeout(restoreAfterClick, 0, nativeEventTarget);
    }
  });
  queueTwoPhaseEvent(
    dispatchQueue,
    targetInst,
    SyntheticEvent,
    'onChange',
    'change',
    nativeEvent,
    nativeEventTarget,
  );
}

// Handlers of the same native event that were found later still run after this.
function runAfterHandlers(
  dispatchQueue: DispatchQueue,
  nativeEvent: AnyNativeEvent,
  target: any,
  callback: () => void,
) {
  dispatchQueue.push({
    event: new SyntheticEvent('onChange', 'change', null, nativeEvent, target),
    listeners: [{instance: null, listener: callback, currentTarget: target}],
  });
}

function restoreAfterClick(target: any) {
  updateValueIfChanged(target);
  enqueueStateRestore(target);
  restoreStateIfNeeded();
}

export {registerEvents, extractEvents};

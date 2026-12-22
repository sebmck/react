/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {checkFormFieldValueStringCoercion} from 'shared/CheckStringCoercion';
import wasChangedBeforeHydration from './wasChangedBeforeHydration';
import {waitForQueuedChangeEvent} from '../events/ReactDOMEventReplaying';
import {enqueueStateRestore} from '../events/ReactDOMControlledComponent';
import {batchedUpdates} from '../events/ReactDOMUpdateBatching';

type ValueTracker = {
  getValue(): string,
  setValue(value: string | boolean): void,
};
interface ElementWithValueTracker extends HTMLInputElement {
  _valueTracker?: ?ValueTracker;
}

// A <textarea> also has a type, but it's always "textarea".
export function isCheckable(node: HTMLInputElement): boolean {
  const type = node.type;
  return type === 'checkbox' || type === 'radio';
}

export function getTrackedValue(node: HTMLInputElement): string {
  return isCheckable(node) ? (node.checked ? 'true' : 'false') : node.value;
}

/**
 * Remembers the value that React knows about, to tell later if a person changed
 * it. Values that are set by code are known, so this also follows the setter.
 */
export function track(node: ElementWithValueTracker, knownValue: string): void {
  const valueField = isCheckable(node) ? 'checked' : 'value';
  const descriptor = Object.getOwnPropertyDescriptor(
    node.constructor.prototype,
    valueField,
  );
  // If someone else defined the property already, or it isn't one that can be
  // followed, there's no tracker. Then a change can be reported twice, but that's
  // better than a hard failure.
  if (
    node._valueTracker ||
    node.hasOwnProperty(valueField) ||
    !descriptor ||
    !descriptor.get ||
    !descriptor.set
  ) {
    return;
  }
  const {get, set} = descriptor;
  const setValue = (value: any) => {
    if (__DEV__) {
      checkFormFieldValueStringCoercion(value);
    }
    knownValue = '' + value;
  };
  Object.defineProperty(node, valueField, {
    configurable: true,
    enumerable: descriptor.enumerable,
    get,
    // $FlowFixMe[missing-local-annot]
    // $FlowFixMe[missing-this-annot]
    set: function (value) {
      setValue(value);
      if (this === composingField && this.value !== knownValue) {
        // This ends the composition, and Chromium doesn't have an event for that.
        composingField = null;
      }
      set.call(this, value);
    },
  });
  node._valueTracker = {
    getValue() {
      return knownValue;
    },
    setValue,
  };
}

/**
 * Returns whether a person changed the field before it hydrated. Then the value
 * that React knows is still the one from the server.
 */
export function trackHydrated(
  node: ElementWithValueTracker,
  serverValue: string,
): boolean {
  const value = getTrackedValue(node);
  const changed =
    !node._valueTracker &&
    value !== serverValue &&
    wasChangedBeforeHydration(node);
  track(node, changed ? serverValue : value);
  return changed;
}

export function updateValueIfChanged(node: ElementWithValueTracker): boolean {
  const tracker = node._valueTracker;
  // if there is no tracker at this point it's unlikely
  // that trying again will succeed
  if (!tracker) {
    return true;
  }

  const nextValue = getTrackedValue(node);
  if (nextValue !== tracker.getValue()) {
    tracker.setValue(nextValue);
    return true;
  }
  return false;
}

// Checking a radio button also unchecks another one.
export function isSameField(target: any, node: any): boolean {
  return (
    target === node ||
    (target.type === 'radio' &&
      node.type === 'radio' &&
      target.name === node.name)
  );
}

// The field in which an input method composes text, for example Japanese, before it's
// final. Writing to the field would end that, and the input method would then add what
// it had so far once more.
let composingField: any = null;

export function startComposition(node: any): void {
  composingField = node;
  // On the field itself, so that nothing can keep these events from getting here.
  node.addEventListener('compositionend', endComposition, {once: true});
  node.addEventListener('blur', endComposition, {once: true});
}

function endComposition(): void {
  if (composingField !== null) {
    const node = composingField;
    composingField = null;
    batchedUpdates(enqueueStateRestore, node);
  }
}

/**
 * Whether a person changed this field, and the event about it is still on its
 * way to React. Another listener can hear it first and update some state. That
 * update doesn't know about the change yet, so it must not overwrite the field,
 * or the change is lost. Call restoreAfterEvent then.
 *
 * An update with another value than before does know what it wants, unless the event
 * is from before hydration.
 */
export function isChanging(
  node: any,
  hasNewValue: boolean,
  nextValue: mixed,
): boolean {
  // An app clears a field when it's done with the text, for example after it sent a
  // message. If that stayed in the field, it would be a part of the next one.
  const isCleared = hasNewValue && nextValue === '';
  if (node === composingField) {
    if (node.getRootNode().activeElement !== node) {
      // Someone removed or moved it. Only Chromium has an event for that.
      composingField = null;
    } else if (!isCleared) {
      return true;
    }
  }
  if (waitForQueuedChangeEvent(node)) {
    return true;
  }
  const event: any = window.event;
  if (hasNewValue || !event || event._reactHandled) {
    return false;
  }
  switch (event.type) {
    case 'click':
    case 'input':
    case 'change':
    case 'compositionend': // In Firefox, the last input event comes after this one.
      const target = event.target;
      const tracker = node._valueTracker;
      return (
        isSameField(target, node) &&
        !!tracker &&
        tracker.getValue() !== getTrackedValue(node)
      );
    default:
      return false;
  }
}

// Before a form is reset, because that changes the values without the setter.
export function resetTrackedValue(node: ElementWithValueTracker): void {
  if (node === composingField && node.value !== node.defaultValue) {
    composingField = null;
  }
  const tracker = node._valueTracker;
  if (tracker) {
    tracker.setValue(
      isCheckable(node) ? node.defaultChecked : node.defaultValue,
    );
  }
}

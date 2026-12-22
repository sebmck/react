/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {checkFormFieldValueStringCoercion} from 'shared/CheckStringCoercion';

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

// Before a form is reset, because that changes the values without the setter.
export function resetTrackedValue(node: ElementWithValueTracker): void {
  const tracker = node._valueTracker;
  if (tracker) {
    tracker.setValue(
      isCheckable(node) ? node.defaultChecked : node.defaultValue,
    );
  }
}

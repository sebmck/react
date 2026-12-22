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
import {restoreAfterEvent} from '../events/ReactDOMControlledComponent';
import {waitForQueuedChangeEvent} from '../events/ReactDOMMissedChanges';
import {isSelectionChanged} from './ReactDOMSelect';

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

// Whether something else is in the field than what React knows about.
export function wasChanged(node: any): boolean {
  const tracker = node._valueTracker;
  return tracker
    ? tracker.getValue() !== getTrackedValue(node)
    : node.options !== undefined && isSelectionChanged(node);
}

/**
 * Whether a person changed this field, and the event about it is still on its
 * way to React. Another listener can hear it first and update some state. That
 * update doesn't know about the change yet, so it must not overwrite the field,
 * or the change is lost. It's restored after the event.
 *
 * An update with another value than before does know what it wants, unless the app
 * still has to hear about a change that had no event.
 */
export function isChanging(node: any, hasNewValue: boolean): boolean {
  if (waitForQueuedChangeEvent(node)) {
    return true;
  }
  const event: any = window.event;
  if (hasNewValue || !event || event._reactHandled) {
    return false;
  }
  const {target, type} = event;
  if (node.options !== undefined) {
    // Between the first event of a click on a select and its `change` event, browsers
    // show the new option already.
    if (!target || !target.nodeType || !node.contains(target)) {
      return false;
    }
    if (type !== 'change') {
      return true;
    }
  } else if (!target || !isSameField(target, node) || !wasChanged(node)) {
    return false;
  }
  restoreAfterEvent(node, event);
  return true;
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

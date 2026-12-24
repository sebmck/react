/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {checkFormFieldValueStringCoercion} from 'shared/CheckStringCoercion';
import {toFieldString} from './ToStringValue';
import wasChangedBeforeHydration from './wasChangedBeforeHydration';
import {
  hasMissedChange,
  restoreLater,
  restoreUnwrittenFields,
} from '../events/ReactDOMMissedChanges';
import {isBeforeChange} from '../events/ReactDOMControlledComponent';
import {isSelectionChanged} from './ReactDOMSelect';

type Setter = (value: any) => void;
type ValueTracker = {
  setter: Setter,
  [key: symbol]: string,
  getValue(): string,
  setValue(value: string | boolean): void,
};
interface ElementWithValueTracker extends HTMLInputElement {
  _valueTracker?: ?ValueTracker;
}

// The tracker is on the element, so keep its value out of JSON. The
// methods can be shared without allocating two closures for each field.
const trackedValue = Symbol();

function getValue(this: ValueTracker): string {
  return this[trackedValue];
}

function setValue(this: ValueTracker, value: any): void {
  if (__DEV__) {
    checkFormFieldValueStringCoercion(value);
  }
  this[trackedValue] = '' + value;
}

// A <textarea> also has a type, but it's always "textarea".
export function isCheckable(node: HTMLInputElement): boolean {
  const type = node.type;
  return type === 'checkbox' || type === 'radio';
}

export function getTrackedValue(node: HTMLInputElement): string {
  return isCheckable(node) ? (node.checked ? 'true' : 'false') : node.value;
}

// Avoid closing over the field. V8 can retain a setter after the page is removed.
// Sharing the accessor lets the engine use the same shape for all the fields
// with this property. Other windows and custom elements can have their own
// accessors. A script can also replace just one of the pair.
type TrackedDescriptor = {
  get: () => any,
  set: Setter,
  enumerable: boolean | void,
  configurable: boolean,
};
const trackedDescriptors: WeakMap<Setter, TrackedDescriptor> = new WeakMap();

function getTrackedDescriptor(
  get: () => any,
  set: Setter,
  enumerable: boolean | void,
): TrackedDescriptor {
  const cached = trackedDescriptors.get(set);
  if (cached && cached.get === get) {
    // Changing enumerability alone must not change which setter is tracked.
    return cached.enumerable === enumerable ? cached : {...cached, enumerable};
  }
  function setTrackedValue(this: ElementWithValueTracker, value: any): void {
    const tracker = this._valueTracker;
    // A borrowed setter might write to a field that tracks another property.
    if (!tracker || tracker.setter !== setTrackedValue) {
      set.call(this, value);
      return;
    }
    // Asking for the event is slow, and a commit can write many fields.
    const event: any =
      // eslint-disable-next-line react-internal/safe-string-coercion
      '' + (get.call(this) as any) !== tracker.getValue() ? window.event : null;
    if (
      event &&
      !event._reactHandled &&
      event.target === this &&
      wasChanged(this)
    ) {
      // A person changed the field, and a listener outside of React does it again
      // before React knows. So the event remembers the value from before both.
      event._reactValueBefore = getKnownValue(this, event);
      event._reactField = this;
    }
    tracker.setValue(value);
    if (isComposingIn(this) && this.value !== tracker.getValue()) {
      // This ends the composition, and Chromium doesn't have an event for that.
      forgetComposition();
    }
    set.call(this, value);
    // The browser may have changed it, for example because a number is too high.
    tracker.setValue(get.call(this));
  }
  const descriptor = {
    get,
    set: setTrackedValue,
    configurable: true,
    enumerable,
  };
  trackedDescriptors.set(set, descriptor);
  return descriptor;
}

/**
 * Remembers the value that React knows about, to tell later if a person changed
 * it. Values that are set by code are known, so this also follows the setter. Without a
 * value, it's the one that the field has.
 */
export function track(
  node: ElementWithValueTracker,
  serverValue: null | string,
): void {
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
  const knownValue =
    serverValue === null
      ? // eslint-disable-next-line react-internal/safe-string-coercion
        '' + (get.call(node) as any)
      : serverValue;
  const tracked = getTrackedDescriptor(get, set, descriptor.enumerable);
  Object.defineProperty(node, valueField, tracked);
  const tracker: ValueTracker = {setter: tracked.set, getValue, setValue};
  tracker[trackedValue] = knownValue;
  node._valueTracker = tracker;
}

/**
 * Returns whether a person changed the field before it hydrated. Then the value
 * that React knows is still the one from the server.
 *
 * Otherwise, the field shows what it would if it mounted in the browser. The HTML
 * can have another value, for example if it was made from the current time.
 */
export function trackHydrated(
  node: ElementWithValueTracker,
  serverValue: string,
  defaultValue: null | string,
): boolean {
  const changed =
    !node._valueTracker &&
    getTrackedValue(node) !== serverValue &&
    wasChangedBeforeHydration(node);
  if (defaultValue !== null && node.defaultValue !== defaultValue) {
    // This doesn't change what a person typed.
    node.defaultValue = defaultValue;
  }
  track(node, changed ? serverValue : null);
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
  const event: any = window.event;
  if (nextValue !== getKnownValue(node, event)) {
    if (event && event._reactField != null) {
      event._reactField = null;
    }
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

export function hasSameField(fields: Set<any>, node: any): boolean {
  if (fields.size === 0) {
    return false;
  }
  if (fields.has(node)) {
    return true;
  }
  // Only a radio button can be affected by another field's queued change.
  if (node.type === 'radio') {
    const iterator = fields.values();
    for (let entry = iterator.next(); !entry.done; entry = iterator.next()) {
      if (isSameField(entry.value, node)) {
        return true;
      }
    }
  }
  return false;
}

function getKnownValue(node: any, event: any): string {
  return event && event._reactField === node
    ? event._reactValueBefore
    : node._valueTracker.getValue();
}

// Whether something else is in the field than what React knows about.
export function wasChanged(node: any): boolean {
  return node._valueTracker
    ? getKnownValue(node, window.event) !== getTrackedValue(node)
    : node.options !== undefined && isSelectionChanged(node);
}

// The field in which an input method composes text, for example Japanese, before it's
// final. Writing to the field would end that, and the input method would then add what
// it had so far once more.
// It can be removed without any event. So this must not keep it in memory, with everything that
// was removed with it.
let composingField: null | interface {deref(): any} = null;
// React had another value for it meanwhile.
let isUnwritten: boolean = false;

function isComposingIn(node: any): boolean {
  return composingField !== null && composingField.deref() === node;
}

function forgetComposition(): void {
  const field = composingField !== null ? composingField.deref() : null;
  composingField = null;
  if (isUnwritten && field) {
    restoreLater(field);
  }
  isUnwritten = false;
}

export function startComposition(node: any): void {
  forgetComposition();
  composingField =
    typeof WeakRef === 'function' ? new WeakRef(node) : {deref: () => node};
  // On the field itself, so that nothing can keep these events from getting here.
  node.addEventListener('compositionend', endComposition, {once: true});
  node.addEventListener('blur', endComposition, {once: true});
}

function endComposition(): void {
  forgetComposition();
  restoreUnwrittenFields();
}

/**
 * Whether a person changed this field, and the event about it is still on its
 * way to React. Another listener can hear it first and update some state. That
 * update doesn't know about the change yet, so it must not overwrite the field,
 * or the change is lost. It's restored once React knows about the change.
 *
 * An update with another value than before does know what it wants, unless the app
 * still has to hear about a change that had no event.
 */
export function isChanging(
  node: any,
  hasNewValue: boolean,
  nextValue: mixed,
): boolean {
  // An app clears a field when it's done with the text, for example after it sent a
  // message. If that stayed in the field, it would be a part of the next one.
  const isCleared = hasNewValue && nextValue === '';
  if (isComposingIn(node)) {
    if (node.getRootNode().activeElement !== node) {
      // Someone removed or moved it. Only Chromium has an event for that.
      forgetComposition();
    } else if (!isCleared) {
      isUnwritten = true;
      return true;
    }
  }
  if (hasMissedChange(node)) {
    return restoreLater(node);
  }
  if (hasNewValue) {
    return false;
  }
  if (isBeforeChange(node)) {
    // Other handlers of the same event run before onChange, such as onClick of a parent.
    // If they render something, that doesn't know about the change yet.
    return true;
  }
  const event: any = window.event;
  if (!event || event._reactHandled) {
    return false;
  }
  // Which event it is doesn't matter. In Firefox for example, it can also be
  // compositionend, because the last input event comes after that.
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
  // If something stops the event, React never hears it.
  setTimeout(restoreUnwrittenFields);
  return restoreLater(node);
}

/**
 * As long as nobody changed a field, it shows its default. So if that changes, React
 * knows the new value.
 */
export function updateDefaultValue(
  node: ElementWithValueTracker,
  // Without one, it's removed.
  value: any,
  // Whether the value is written already, so that this doesn't change it. There can be many
  // of these in a commit, and reading the value from each is slow.
  isWritten: boolean,
): void {
  const defaultValue = value == null ? null : toFieldString(value);
  if (node.defaultValue === defaultValue) {
    return;
  }
  const tracker = isWritten ? null : node._valueTracker;
  const lastValue = tracker ? getTrackedValue(node) : '';
  if (defaultValue === null) {
    node.removeAttribute('value');
  } else {
    node.defaultValue = defaultValue;
  }
  if (tracker) {
    const newValue = getTrackedValue(node);
    if (newValue !== lastValue) {
      tracker.setValue(newValue);
    }
  }
}

// Before a form is reset, because that changes the values without the setter.
export function resetTrackedValue(node: ElementWithValueTracker): void {
  if (isComposingIn(node) && node.value !== node.defaultValue) {
    forgetComposition();
  }
  const tracker = node._valueTracker;
  if (tracker) {
    tracker.setValue(
      isCheckable(node) ? node.defaultChecked : node.defaultValue,
    );
  }
}

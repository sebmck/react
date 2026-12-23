/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import isArray from 'shared/isArray';

import {getCurrentFiberOwnerNameInDevOrNull} from 'react-reconciler/src/ReactCurrentFiber';
import {getToStringValue, toString} from './ToStringValue';

import {
  isChanging,
  track,
  trackHydrated,
  updateDefaultValue,
} from './inputValueTracking';
import {queueChangeEvent} from '../events/ReactDOMMissedChanges';

let didWarnValDefaultVal = false;

/**
 * Implements a <textarea> host component that allows setting `value`, and
 * `defaultValue`. This differs from the traditional DOM API because value is
 * usually set as PCDATA children.
 *
 * If `value` is not supplied (or null/undefined), user actions that affect the
 * value will trigger updates to the element.
 *
 * If `value` is supplied (and not null/undefined), the rendered element will
 * not trigger updates to the element. Instead, the `value` prop must change in
 * order for the rendered element to be updated.
 *
 * The rendered element will be initialized with an empty value, the prop
 * `defaultValue` if specified, or the children content (deprecated).
 */

export function validateTextareaProps(element: Element, props: Object) {
  if (__DEV__) {
    if (
      props.value !== undefined &&
      props.defaultValue !== undefined &&
      !didWarnValDefaultVal
    ) {
      console.error(
        '%s contains a textarea with both value and defaultValue props. ' +
          'Textarea elements must be either controlled or uncontrolled ' +
          '(specify either the value prop, or the defaultValue prop, but not ' +
          'both). Decide between using a controlled or uncontrolled textarea ' +
          'and remove one of these props. More info: ' +
          'https://react.dev/link/controlled-components',
        getCurrentFiberOwnerNameInDevOrNull() || 'A component',
      );
      didWarnValDefaultVal = true;
    }
    if (props.children != null && props.value == null) {
      console.error(
        'Use the `defaultValue` or `value` props instead of setting ' +
          'children on <textarea>.',
      );
    }
  }
}

// Children are like a default value, see initTextarea.
function getOnlyChild(children: any): any {
  return isArray(children) ? children[0] : children;
}

export function updateTextarea(
  element: Element,
  {value, defaultValue, children}: Object,
  lastProps: Object,
): void {
  const node: HTMLTextAreaElement = element as any;
  const stringValue = value != null ? toString(getToStringValue(value)) : null;
  // To avoid side effects (such as losing text selection), only set value if changed
  if (
    stringValue !== null &&
    stringValue !== node.value &&
    !isChanging(node, value !== lastProps.value, value)
  ) {
    node.value = stringValue;
  }
  // Without the children, the next render would empty a field that the server sent.
  updateDefaultValue(
    node as any,
    defaultValue ?? stringValue ?? getOnlyChild(children) ?? '',
    defaultValue == null && stringValue !== null,
  );
}

/** @noinline */
export function initTextarea(element: Element, props: Object): void {
  const node: HTMLTextAreaElement = element as any;

  let initialValue = props.value;
  let defaultValue = props.defaultValue;
  let children = props.children;

  // Only bother fetching default value if we're going to use it
  if (initialValue == null) {
    if (children != null) {
      if (defaultValue != null) {
        throw new Error(
          'If you supply `defaultValue` on a <textarea>, do not pass children.',
        );
      }

      if (isArray(children)) {
        if (children.length > 1) {
          throw new Error('<textarea> can only have at most one child.');
        }

        children = children[0];
      }

      defaultValue = children;
    }
    if (defaultValue == null) {
      defaultValue = '';
    }
    initialValue = defaultValue;
  }

  const stringValue = getToStringValue(initialValue);
  node.defaultValue = stringValue as any; // This will be toString:ed.

  // This is in postMount because we need access to the DOM node, which is not
  // available until after the component has mounted.
  const textContent = node.textContent;

  // Only set node.value if textContent is equal to the expected
  // initial value. In IE10/IE11 there is a bug where the placeholder attribute
  // will populate textContent as well.
  // https://developer.microsoft.com/microsoft-edge/platform/issues/101525/
  // $FlowFixMe[invalid-compare]
  if (textContent === stringValue) {
    // $FlowFixMe[invalid-compare]
    if (textContent !== '' && textContent !== null) {
      node.value = textContent;
    }
  }

  track(node as any, null);
}

/** @noinline */
export function hydrateTextarea(
  element: Element,
  {value, defaultValue, children}: Object,
): void {
  const node: HTMLTextAreaElement = element as any;
  const initialValue = value ?? defaultValue ?? getOnlyChild(children) ?? '';
  // Track the value that we last observed which is the hydrated value so
  // that any change event that fires will trigger onChange on the actual
  // current value.
  const stringValue = toString(getToStringValue(initialValue));
  if (trackHydrated(node as any, stringValue, stringValue)) {
    // If the current value is different, that suggests that the user
    // changed it before hydration. Queue a replay of the change event.
    queueChangeEvent(node);
  } else if (initialValue !== '' && node.textContent === initialValue) {
    // As in initTextarea. Until something sets the value, each new default value also changes
    // what the field shows, which is right for an empty one.
    node.value = initialValue;
  }
}

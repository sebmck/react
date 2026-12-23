/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// TODO: direct imports like some-package/src/* are bad. Fix me.
import {getCurrentFiberOwnerNameInDevOrNull} from 'react-reconciler/src/ReactCurrentFiber';

import {getFiberCurrentPropsFromNode} from './ReactDOMComponentTree';
import {isAttributeValue} from './DOMPropertyOperations';
import {getToStringValue, toString} from './ToStringValue';
import {
  isCheckable,
  isChanging,
  track,
  updateDefaultValue,
  trackHydrated,
  updateValueIfChanged,
} from './inputValueTracking';
import {enableHydrationChangeEvent} from 'shared/ReactFeatureFlags';
import {checkAttributeStringCoercion} from 'shared/CheckStringCoercion';

import escapeSelectorAttributeValueInsideDoubleQuotes from './escapeSelectorAttributeValueInsideDoubleQuotes';
import {queueChangeEvent} from '../events/ReactDOMMissedChanges';

let didWarnValueDefaultValue = false;
let didWarnCheckedDefaultChecked = false;

/**
 * Implements an <input> host component that allows setting these optional
 * props: `checked`, `value`, `defaultChecked`, and `defaultValue`.
 *
 * If `checked` or `value` are not supplied (or null/undefined), user actions
 * that affect the checked state or value will trigger updates to the element.
 *
 * If they are supplied (and not null/undefined), the rendered element will not
 * trigger updates to the element. Instead, the props must change in order for
 * the rendered element to be updated.
 *
 * The rendered element will be initialized as unchecked (or `defaultChecked`)
 * with an empty value (or `defaultValue`).
 *
 * See http://www.w3.org/TR/2012/WD-html5-20121025/the-input-element.html
 */

export function validateInputProps(element: Element, props: Object) {
  if (__DEV__) {
    // Normally we check for undefined and null the same, but explicitly specifying both
    // properties, at all is probably worth warning for. We could move this either direction
    // and just make it ok to pass null or just check hasOwnProperty.
    if (
      props.checked !== undefined &&
      props.defaultChecked !== undefined &&
      !didWarnCheckedDefaultChecked
    ) {
      console.error(
        '%s contains an input of type %s with both checked and defaultChecked props. ' +
          'Input elements must be either controlled or uncontrolled ' +
          '(specify either the checked prop, or the defaultChecked prop, but not ' +
          'both). Decide between using a controlled or uncontrolled input ' +
          'element and remove one of these props. More info: ' +
          'https://react.dev/link/controlled-components',
        getCurrentFiberOwnerNameInDevOrNull() || 'A component',
        props.type,
      );
      didWarnCheckedDefaultChecked = true;
    }
    if (
      props.value !== undefined &&
      props.defaultValue !== undefined &&
      !didWarnValueDefaultValue
    ) {
      console.error(
        '%s contains an input of type %s with both value and defaultValue props. ' +
          'Input elements must be either controlled or uncontrolled ' +
          '(specify either the value prop, or the defaultValue prop, but not ' +
          'both). Decide between using a controlled or uncontrolled input ' +
          'element and remove one of these props. More info: ' +
          'https://react.dev/link/controlled-components',
        getCurrentFiberOwnerNameInDevOrNull() || 'A component',
        props.type,
      );
      didWarnValueDefaultValue = true;
    }
  }
}

export function toChecked(checked: mixed): boolean {
  return (
    !!checked && typeof checked !== 'function' && typeof checked !== 'symbol'
  );
}

function setOrRemoveAttribute(
  node: HTMLInputElement,
  name: 'type' | 'name',
  value: any,
  isNew: boolean,
): void {
  if (!isAttributeValue(value)) {
    if (!isNew) {
      node.removeAttribute(name);
    }
    return;
  }
  if (__DEV__) {
    checkAttributeStringCoercion(value, name);
  }
  const stringValue = '' + value;
  if (isNew || node.getAttribute(name) !== stringValue) {
    node[name] = stringValue;
  }
}

export function updateInput(
  element: Element,
  {value, defaultValue, checked, defaultChecked, type, name}: Object,
  lastProps: Object,
) {
  const node: HTMLInputElement = element as any;
  const hasNewValue =
    value !== lastProps.value || checked !== lastProps.checked;
  let canWrite = checked == null || !isChanging(node, hasNewValue, value);

  // Temporarily disconnect the input from any radio buttons.
  // Changing the type or name as the same time as changing the checked value
  // needs to be atomically applied. We can only ensure that by disconnecting
  // the name while do the mutations and then reapply the name after that's done.
  // Reading a property of an element is slow, so this only does it if it can have changed.
  let currentType = node.type;
  const isOtherType = currentType !== (type || 'text');
  if (currentType === 'radio' || isOtherType) {
    node.name = '';
  }

  if (isOtherType || type !== lastProps.type) {
    setOrRemoveAttribute(node, 'type', type, false);
    currentType = node.type;
  }

  if (value != null) {
    if (currentType === 'number') {
      canWrite = canWrite && !isChanging(node, hasNewValue, value);
      if (
        canWrite &&
        // "" == 0, so a cleared field wouldn't otherwise be restored to 0.
        // $FlowFixMe[incompatible-type]
        // $FlowFixMe[invalid-compare]
        ((value === 0 && node.value === '') ||
          // We explicitly want to coerce to number here if possible, so that
          // other spellings of the same number (e.g. "0.0" mid-edit) aren't
          // clobbered while the user types.
          // eslint-disable-next-line
          (node.value != (value as any) &&
            // NaN is what Number(event.target.value) gives for unfinished text in
            // some browsers. The field has no valid number either, but writing NaN
            // would remove the text.
            (!Number.isNaN(value) || node.value !== '')))
      ) {
        node.value = toString(getToStringValue(value));
      }
    } else {
      const nextValue = toString(getToStringValue(value));
      if (node.value !== nextValue) {
        // This needs the current event, which is slow to read. Most fields of a form show
        // their value already.
        canWrite = canWrite && !isChanging(node, hasNewValue, value);
        if (canWrite) {
          node.value = nextValue;
        }
      }
    }
  } else if (currentType === 'submit' || currentType === 'reset') {
    // Submit/reset inputs need the attribute removed completely to avoid
    // blank-text buttons.
    node.removeAttribute('value');
  }

  // The value attribute is synced with the property. It comes from a cascade of
  // properties:
  //  1. The value React property
  //  2. The defaultValue React property
  //  3. Otherwise there should be no change
  if (value != null) {
    // Then the default doesn't change the value anymore. It does for a range in WebKit,
    // because its steps start at the default.
    const isWritten = canWrite && currentType !== 'range';
    if (
      currentType === 'number' &&
      // We explicitly want to coerce to number here if possible.
      // eslint-disable-next-line
      node.value == (value as any)
    ) {
      // node.value may be a different spelling of the same number (e.g.
      // "0.0" for 0). Mirror what's displayed, like the value setter does.
      // Not redundant with the assignment above: browsers sanitize invalid
      // assigned values to "", in which case we sync the React value below.
      updateDefaultValue(node, node.value, isWritten);
    } else {
      updateDefaultValue(node, value, isWritten);
    }
  } else if (defaultValue != null) {
    updateDefaultValue(node, defaultValue, false);
  } else if (lastProps.defaultValue != null) {
    updateDefaultValue(node, null, false);
  }

  // The checked attribute only changes when it needs
  // to be removed, such as transitioning from a checkbox into a text input
  if (
    checked == null &&
    defaultChecked != null &&
    node.defaultChecked !== !!defaultChecked
  ) {
    node.defaultChecked = !!defaultChecked;
  }

  if (checked != null && canWrite) {
    // Important to set this even if it's not a change in order to update input
    // value tracking with radio buttons
    // TODO: Should really update input value tracking for the whole radio
    // button group in an effect or something (similar to #27024)
    node.checked = toChecked(checked);
  }

  setOrRemoveAttribute(node, 'name', name, false);
}

export function initInput(
  element: Element,
  {value, defaultValue, checked, defaultChecked, type, name}: Object,
  isHydrating: boolean,
) {
  const node: HTMLInputElement = element as any;

  setOrRemoveAttribute(node, 'type', type, !isHydrating);

  if (value != null || defaultValue != null) {
    const defaultValueStr =
      defaultValue != null ? toString(getToStringValue(defaultValue)) : '';
    const initialValue =
      value != null ? toString(getToStringValue(value)) : defaultValueStr;

    // Do not assign value if it is already set. This prevents user text input
    // from being lost during SSR hydration.
    if (!isHydrating || enableHydrationChangeEvent) {
      // The value property should use
      // the wrapperState._initialValue property. This uses:
      //
      //   1. The value React property when present
      //   2. The defaultValue React property when present
      //   3. An empty string
      if (initialValue !== node.value) {
        node.value = initialValue;
      }
    }

    // The value attribute is synchronized to the property,
    // so we assign defaultValue to the same thing as the value property
    // assignment step above.
    node.defaultValue = initialValue;
  }

  // Normally, we'd just do `node.checked = node.checked` upon initial mount, less this bug
  // this is needed to work around a chrome bug where setting defaultChecked
  // will sometimes influence the value of checked (even after detachment).
  // Reference: https://bugs.chromium.org/p/chromium/issues/detail?id=608416
  // We need to temporarily unset name to avoid disrupting radio button groups.

  const checkedOrDefault = checked != null ? checked : defaultChecked;
  // TODO: This 'function' or 'symbol' check isn't replicated in other places
  // so this semantic is inconsistent.
  const initialChecked = toChecked(checkedOrDefault);

  if (isHydrating && !enableHydrationChangeEvent) {
    // Detach .checked from .defaultChecked but leave user input alone
    node.checked = node.checked;
  } else {
    node.checked = initialChecked;
  }

  // Both the checked property and attribute are assigned at the same time using defaultChecked. This uses:
  //
  //   1. The checked React property when present
  //   2. The defaultChecked React property when present
  //   3. Otherwise, false
  node.defaultChecked = !node.defaultChecked;
  node.defaultChecked = initialChecked;

  // Name needs to be set at the end so that it applies atomically to connected radio buttons.
  setOrRemoveAttribute(node, 'name', name, !isHydrating);
  track(node, null);
}

/** @noinline */
export function hydrateInput(
  element: Element,
  value: ?string,
  defaultValue: ?string,
  checked: ?boolean,
  defaultChecked: ?boolean,
): void {
  const node: HTMLInputElement = element as any;

  const defaultValueStr =
    defaultValue != null ? toString(getToStringValue(defaultValue)) : '';
  const initialValue =
    value != null ? toString(getToStringValue(value)) : defaultValueStr;

  const checkedOrDefault = checked != null ? checked : defaultChecked;
  // TODO: This 'function' or 'symbol' check isn't replicated in other places
  // so this semantic is inconsistent.
  const initialChecked = toChecked(checkedOrDefault);

  // Detach .checked from .defaultChecked but leave user input alone
  node.checked = node.checked;

  // The value that we last observed is the one from the server.
  const knownValue = isCheckable(node)
    ? initialChecked
      ? 'true'
      : 'false'
    : initialValue;
  const changed = trackHydrated(
    node,
    knownValue,
    value != null || defaultValue != null ? initialValue : null,
  );
  if (node.defaultChecked !== initialChecked) {
    node.defaultChecked = initialChecked;
  }
  if (changed) {
    // If the current value is different, that suggests that the user
    // changed it before hydration. Queue a replay of the change event.
    queueChangeEvent(node);
  }
}

export function restoreControlledInputState(element: Element, props: Object) {
  const rootNode: HTMLInputElement = element as any;
  updateInput(rootNode, props, props);
  const name = props.name;
  if (rootNode.type === 'radio' && name != null) {
    // The other radio buttons can be outside of a form, or in it only because of
    // the `form` attribute, and neither has to be in the document.
    if (__DEV__) {
      checkAttributeStringCoercion(name, 'name');
    }
    const group = (rootNode.getRootNode() as any).querySelectorAll(
      'input[name="' +
        escapeSelectorAttributeValueInsideDoubleQuotes('' + name) +
        '"][type="radio"]',
    );

    for (let i = 0; i < group.length; i++) {
      const otherNode = group[i] as any as HTMLInputElement;
      if (otherNode === rootNode || otherNode.form !== rootNode.form) {
        continue;
      }
      // This will throw if radio buttons rendered by different copies of React
      // and the same name are rendered into the same form (same as #1939).
      // That's probably okay; we don't support it just as we don't support
      // mixing React radio buttons with non-React ones.
      const otherProps: any = getFiberCurrentPropsFromNode(otherNode);

      if (!otherProps) {
        throw new Error(
          'ReactDOMInput: Mixing React and non-React radio inputs with the ' +
            'same `name` is not supported.',
        );
      }

      // If this is a controlled radio button group, forcing the input that
      // was previously checked to update will cause it to be come re-checked
      // as appropriate.
      updateInput(otherNode, otherProps, otherProps);
    }

    // If any updateInput() call set .checked to true, an input in this group
    // (often, `rootNode` itself) may have become unchecked
    for (let i = 0; i < group.length; i++) {
      const otherNode = group[i] as any as HTMLInputElement;
      if (otherNode.form !== rootNode.form) {
        continue;
      }
      updateValueIfChanged(otherNode);
    }
  }
}

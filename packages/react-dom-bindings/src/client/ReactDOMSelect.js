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

import {getToStringValue, toString} from './ToStringValue';
import isArray from 'shared/isArray';
import {getFiberCurrentPropsFromNode} from './ReactDOMComponentTree';
import {isChanging} from './inputValueTracking';
import {queueChangeEvent} from '../events/ReactDOMMissedChanges';
import wasChangedBeforeHydration from './wasChangedBeforeHydration';

let didWarnValueDefaultValue;

if (__DEV__) {
  didWarnValueDefaultValue = false;
}

function getDeclarationErrorAddendum() {
  const ownerName = getCurrentFiberOwnerNameInDevOrNull();
  if (ownerName) {
    return '\n\nCheck the render method of `' + ownerName + '`.';
  }
  return '';
}

const valuePropNames = ['value', 'defaultValue'];

/**
 * Validation function for `value` and `defaultValue`.
 */
function checkSelectPropTypes(props: any) {
  if (__DEV__) {
    for (let i = 0; i < valuePropNames.length; i++) {
      const propName = valuePropNames[i];
      if (props[propName] == null) {
        continue;
      }
      const propNameIsArray = isArray(props[propName]);
      if (props.multiple && !propNameIsArray) {
        console.error(
          'The `%s` prop supplied to <select> must be an array if ' +
            '`multiple` is true.%s',
          propName,
          getDeclarationErrorAddendum(),
        );
      } else if (!props.multiple && propNameIsArray) {
        console.error(
          'The `%s` prop supplied to <select> must be a scalar ' +
            'value if `multiple` is false.%s',
          propName,
          getDeclarationErrorAddendum(),
        );
      }
    }
  }
}

function getExpectedOptions(
  node: HTMLSelectElement,
  multiple: boolean,
  propValue: any,
): Set<HTMLOptionElement> {
  const expected: Set<HTMLOptionElement> = new Set();
  const options = node.options;
  if (multiple) {
    const values = new Set(
      (propValue == null ? [] : Array.from(propValue)).map(value =>
        toString(getToStringValue(value)),
      ),
    );
    for (let i = 0; i < options.length; i++) {
      if (values.has(options[i].value)) {
        expected.add(options[i]);
      }
    }
    return expected;
  }
  if (propValue != null) {
    const value = toString(getToStringValue(propValue));
    for (let i = 0; i < options.length; i++) {
      if (options[i].value === value) {
        return expected.add(options[i]);
      }
    }
  }
  // A dropdown always shows an option. A list, which is what a select with a size
  // looks like, can have none that's selected.
  if (!(node.size > 1)) {
    for (let i = 0; i < options.length; i++) {
      if (!options[i].disabled) {
        return expected.add(options[i]);
      }
    }
  }
  return expected;
}

// The options that React selected last, or found in the HTML.
const knownOptions: WeakMap<
  HTMLSelectElement,
  Set<HTMLOptionElement>,
> = new WeakMap();

function selectOptions(
  node: HTMLSelectElement,
  expected: Set<HTMLOptionElement>,
) {
  const options = node.options;
  knownOptions.set(node, expected);
  // These come first. Unless it can have several, that deselects the previous one. Doing that
  // before would make the browser select another one until then.
  expected.forEach(option => {
    if (!option.selected) {
      option.selected = true;
    }
  });
  if (expected.size === 1 && !node.multiple) {
    return;
  }
  for (let i = 0; i < options.length; i++) {
    const option = options[i];
    if (option.selected && !expected.has(option)) {
      option.selected = false;
    }
  }
}

function updateDefaultOptions(
  node: HTMLSelectElement,
  multiple: boolean,
  defaultValue: any,
  keepSelection: boolean,
) {
  const options = Array.from(node.options);
  const expected = getExpectedOptions(node, multiple, defaultValue);
  const selection = keepSelection
    ? new Set(options.filter(option => option.selected))
    : expected;
  // This comes first, because it can change what's selected.
  options.forEach(option => {
    option.defaultSelected =
      expected.has(option) &&
      (multiple ||
        (defaultValue != null &&
          option.value === toString(getToStringValue(defaultValue))));
  });
  selectOptions(node, selection);
}

/**
 * Whether a person or a script selected something else than React did. If the options
 * that React selected were removed or moved, the browser did that.
 */
function hasOtherChoice(
  node: HTMLSelectElement,
  addedNodes: Set<Node>,
): boolean {
  const known = knownOptions.get(node);
  if (known === undefined) {
    return false;
  }
  const wasAdded = (option: HTMLOptionElement) => {
    // It can also be in something that was added, such as an <optgroup>.
    let parent: ?Node = option;
    while (parent && parent !== node) {
      if (addedNodes.has(parent)) {
        return true;
      }
      parent = parent.parentNode;
    }
    // Or it was removed.
    return !parent;
  };
  return (
    !Array.from(known).some(wasAdded) &&
    Array.from(node.options).some(
      option => option.selected !== known.has(option) && !wasAdded(option),
    )
  );
}

let optionObserver: any = null;

/**
 * Options can come from components that render without the select, for example
 * after they loaded. The browser doesn't know that one of them should be
 * selected, so the select has to be restored when its options change.
 */
function observeOptions(node: HTMLSelectElement) {
  if (optionObserver === null) {
    // All selects share this, so it can't come from the window of the select. That one
    // could be an iframe, and then it stops when the iframe is removed. If only the
    // window is a global, as in some setups with JSDOM, there's no global one.
    const Observer =
      typeof MutationObserver === 'function'
        ? MutationObserver
        : (node.ownerDocument.defaultView as any).MutationObserver;
    optionObserver = new Observer(records => {
      const changedSelects: Map<any, Set<Node>> = new Map();
      records.forEach(({target, addedNodes}: any) => {
        // It's null for a text that was removed after it changed.
        const element = target.closest ? target : target.parentNode;
        const select = element && element.closest('select');
        if (select) {
          const allAddedNodes = changedSelects.get(select) || new Set();
          addedNodes.forEach(addedNode => allAddedNodes.add(addedNode));
          changedSelects.set(select, allAddedNodes);
        }
      });
      changedSelects.forEach((addedNodes, select) => {
        const props = getFiberCurrentPropsFromNode(select);
        // React doesn't know yet what a person chose before the `change` event, but the
        // options can change by then. In Chrome they always do if the select has a
        // <selectedcontent>, because it copies the option into that.
        if (props && !hasOtherChoice(select, addedNodes)) {
          updateSelect(select, props, null);
        }
      });
    });
  }
  optionObserver.observe(node, {
    attributeFilter: ['value'],
    characterData: true,
    childList: true,
    subtree: true,
  });
}

/**
 * Implements a <select> host component that allows optionally setting the
 * props `value` and `defaultValue`. If `multiple` is false, the prop must be a
 * stringable. If `multiple` is true, the prop must be an array of stringables.
 *
 * If `value` is not supplied (or null/undefined), user actions that change the
 * selected option will trigger updates to the rendered options.
 *
 * If it is supplied (and not null/undefined), the rendered options will not
 * update in response to user actions. Instead, the `value` prop must change in
 * order for the rendered options to update.
 *
 * If `defaultValue` is provided, any options with the supplied values will be
 * selected.
 */

export function validateSelectProps(element: Element, props: Object) {
  if (__DEV__) {
    checkSelectPropTypes(props);
    if (
      props.value !== undefined &&
      props.defaultValue !== undefined &&
      !didWarnValueDefaultValue
    ) {
      console.error(
        'Select elements must be either controlled or uncontrolled ' +
          '(specify either the value prop, or the defaultValue prop, but not ' +
          'both). Decide between using a controlled or uncontrolled select ' +
          'element and remove one of these props. More info: ' +
          'https://react.dev/link/controlled-components',
      );
      didWarnValueDefaultValue = true;
    }
  }
}

export function initSelect(
  element: Element,
  {value, defaultValue, multiple}: Object,
): void {
  const node: HTMLSelectElement = element as any;
  node.multiple = !!multiple;
  if (value != null) {
    selectOptions(node, getExpectedOptions(node, !!multiple, value));
    observeOptions(node);
  } else if (defaultValue != null) {
    updateDefaultOptions(node, !!multiple, defaultValue, false);
  }
}

/** @noinline */
export function hydrateSelect(
  element: Element,
  value: ?string,
  defaultValue: ?string,
  multiple: ?boolean,
): void {
  const node: HTMLSelectElement = element as any;
  if (value != null) {
    observeOptions(node);
  }
  knownOptions.set(
    node,
    getExpectedOptions(node, !!multiple, value != null ? value : defaultValue),
  );
  if (hasOtherSelection(node) && wasChangedBeforeHydration(node)) {
    // If the current selection is different than our initial that suggests that the user
    // changed it before hydration. Queue a replay of the change event.
    queueChangeEvent(node);
  }
}

function hasOtherSelection(node: HTMLSelectElement): boolean {
  const known: any = knownOptions.get(node);
  return Array.from(node.options).some(
    option => option.selected !== known.has(option),
  );
}

// If it isn't controlled, React doesn't know what a person has selected since then.
export function isSelectionChanged(node: any): boolean {
  const props: any = getFiberCurrentPropsFromNode(node);
  return !!props && props.value != null && hasOtherSelection(node);
}

export function updateSelect(
  element: Element,
  {value, defaultValue, multiple}: Object,
  lastProps: null | Object,
): void {
  const node: HTMLSelectElement = element as any;

  if (value != null) {
    const hasNewValue =
      lastProps === null ||
      toString(getToStringValue(value)) !==
        toString(getToStringValue(lastProps.value));
    if (!isChanging(node, hasNewValue)) {
      selectOptions(node, getExpectedOptions(node, !!multiple, value));
    }
    if (lastProps !== null && lastProps.value == null) {
      observeOptions(node);
    }
  } else if (lastProps !== null) {
    const hasNewMultiple = !!lastProps.multiple !== !!multiple;
    if (
      hasNewMultiple ||
      toString(getToStringValue(defaultValue)) !==
        toString(getToStringValue(lastProps.defaultValue))
    ) {
      // A new default is what a reset of the form gives. It's not selected before
      // that, unless `multiple` is toggled.
      updateDefaultOptions(node, !!multiple, defaultValue, !hasNewMultiple);
    }
  }
}

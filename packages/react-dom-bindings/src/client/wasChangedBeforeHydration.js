/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

/**
 * Whether a field from the server has something else in it than when the browser
 * created it.
 *
 * Comparing with the props isn't enough, because browsers change what's in a field.
 * For example, a range without a value starts at 50, a color becomes lowercase, and a
 * select without a value has its first option selected. That isn't a change by the
 * user. So this asks the browser, by resetting a copy.
 */
export default function wasChangedBeforeHydration(
  node: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
): boolean {
  const form = node.ownerDocument.createElement('form');
  const initial: any = node.cloneNode(true);
  form.appendChild(initial);
  form.reset();
  const {options, value, checked} = node as any;
  if (options !== undefined) {
    for (let i = 0; i < options.length; i++) {
      if (options[i].selected !== initial.options[i].selected) {
        return true;
      }
    }
    return false;
  }
  return value !== initial.value || checked !== initial.checked;
}

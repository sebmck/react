/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// The name of a node in lower case. In a form, every field is also a property of the
// form, even if it's called "nodeName". The same goes for the window and elements with
// an id, but the window doesn't have a name anyway.
export default function getNodeName(node: any): string {
  const nodeName = node.nodeName;
  return typeof nodeName === 'string' ? nodeName.toLowerCase() : 'form';
}

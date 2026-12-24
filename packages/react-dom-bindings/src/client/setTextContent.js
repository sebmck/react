/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {TEXT_NODE} from './HTMLNodeType';

/**
 * Set the textContent property of a node. For text updates, it's faster
 * to set the `data` of the Text node directly instead of using
 * `.textContent` which will remove the existing node and create a new one.
 *
 * @param {DOMElement} node
 * @param {string} text
 * @internal
 */
function setTextContent(node: Element, text: string): void {
  if (text) {
    const firstChild = node.firstChild;

    if (
      firstChild &&
      firstChild.nextSibling === null &&
      firstChild.nodeType === TEXT_NODE
    ) {
      // The node type check above narrows this to a Text node.
      const textNode: Text = firstChild as any;
      textNode.data = text;
      return;
    }
  }
  node.textContent = text;
}

// With Trusted Types, the textContent of a script needs a policy, even if the
// script is only data. A text node doesn't.
export function setScriptText(node: Element, text: string): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
  if (text) {
    node.appendChild(node.ownerDocument.createTextNode(text));
  }
}

export default setTextContent;

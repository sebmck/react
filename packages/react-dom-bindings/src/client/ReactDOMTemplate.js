/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ElementTemplate} from 'shared/ReactElementTemplate';

import {
  Attribute,
  Handler,
  TextContent,
  TextNode,
} from 'shared/ReactElementTemplate';

import {
  trapClickOnNonInteractiveElement,
  updateProperties,
} from './ReactDOMComponent';
import setTextContent from './setTextContent';

// Returns null if something else added or removed nodes next to it.
function getNode(root: any, templateRoot: any, path: Array<number>): any {
  let node = root;
  let templateNode = templateRoot;
  for (let i = 0; i < path.length; i++) {
    let child = node.firstChild;
    let templateChild = templateNode.firstChild;
    let position = path[i];
    while (templateChild !== null) {
      if (child === null) {
        return null;
      }
      if (position-- === 0) {
        node = child;
        templateNode = templateChild;
      }
      child = child.nextSibling;
      templateChild = templateChild.nextSibling;
    }
    if (child !== null) {
      return null;
    }
  }
  return node;
}

// What the template itself is created with. It has to have all nodes.
export function getPlaceholders(template: ElementTemplate): Array<any> {
  return template.holes.map(hole =>
    hole[1] === TextContent || hole[1] === TextNode ? ' ' : undefined,
  );
}

// Returns false if it can't be updated by position.
export function fillTemplate(
  root: any,
  template: ElementTemplate,
  prevValues: Array<any> | null,
  values: Array<any>,
  isNew: boolean,
): boolean {
  const holes = template.holes;
  for (let i = 0; i < holes.length; i++) {
    const value = values[i];
    const prevValue = prevValues !== null ? prevValues[i] : undefined;
    if (value === prevValue && (isNew || prevValues !== null)) {
      continue;
    }
    const [path, kind, type, name] = holes[i];
    if (kind === Handler && (name !== 'onClick' || value == null)) {
      // Events look for these in the props.
      continue;
    }
    const node = getNode(root, template.node, path);
    if (node === null) {
      return false;
    }
    switch (kind) {
      case TextContent:
        // eslint-disable-next-line react-internal/safe-string-coercion
        setTextContent(node, '' + value);
        break;
      case TextNode:
        // eslint-disable-next-line react-internal/safe-string-coercion
        node.nodeValue = '' + value;
        break;
      case Attribute:
        updateProperties(node, type, {[name]: prevValue}, {[name]: value});
        break;
      case Handler:
        if (prevValue == null) {
          trapClickOnNonInteractiveElement(node);
        }
        break;
    }
  }
  return true;
}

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

function getNode(root: any, path: Array<number>): any {
  let node = root;
  for (let i = 0; i < path.length; i++) {
    node = node.firstChild;
    for (let j = path[i]; j > 0; j--) {
      node = node.nextSibling;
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

export function fillTemplate(
  root: any,
  template: ElementTemplate,
  prevValues: Array<any> | null,
  values: Array<any>,
  isNew: boolean,
): void {
  const holes = template.holes;
  for (let i = 0; i < holes.length; i++) {
    const value = values[i];
    const prevValue = prevValues !== null ? prevValues[i] : undefined;
    if (value === prevValue && (isNew || prevValues !== null)) {
      continue;
    }
    const [path, kind, type, name] = holes[i];
    switch (kind) {
      case TextContent:
        // eslint-disable-next-line react-internal/safe-string-coercion
        setTextContent(getNode(root, path), '' + value);
        break;
      case TextNode:
        // eslint-disable-next-line react-internal/safe-string-coercion
        getNode(root, path).nodeValue = '' + value;
        break;
      case Attribute:
        updateProperties(
          getNode(root, path),
          type,
          {[name]: prevValue},
          {[name]: value},
        );
        break;
      case Handler:
        // Events look for these in the props.
        if (name === 'onClick' && prevValue == null && value != null) {
          trapClickOnNonInteractiveElement(getNode(root, path));
        }
        break;
    }
  }
}

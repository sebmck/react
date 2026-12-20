/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Instance, Props} from './ReactFiberConfigDOM';

import isArray from 'shared/isArray';

// This is separate from ReactDOMPlainChildren because events need it, and those are
// loaded before the reconciler.

// Whether a child has no node.
export function isNothing(child: any): boolean {
  return (
    child === null ||
    child === undefined ||
    child === '' ||
    typeof child === 'boolean'
  );
}

// Something else may have added nodes in between, or replaced one. So this looks
// for the next one that fits.
export function findNextNode(start: Node | null, child: any): Node | null {
  let node = start;
  while (node !== null) {
    if (
      typeof child === 'object'
        ? node.nodeType === 1 && (node as any).localName === child.type
        : node.nodeType === 3
    ) {
      return node;
    }
    node = node.nextSibling;
  }
  return null;
}

// Calls back for every element without a fiber from the target of an event up to
// the one that has a fiber, starting at the target.
export function forEachPlainParent(
  target: Node,
  root: Instance,
  children: any,
  callback: (node: Instance, type: string, props: Props) => void,
): boolean {
  const path: Array<Node> = [];
  let node: Node | null = target;
  while (node !== null && node !== root) {
    path.push(node);
    node = node.parentNode;
  }
  const found: Array<any> = [];
  let parent: Node = root;
  let siblings = children;
  search: for (let i = path.length - 1; i >= 0; i--) {
    const isList = isArray(siblings);
    const count = isList ? siblings.length : 1;
    let next: Node | null = parent.firstChild;
    for (let j = 0; j < count; j++) {
      const child = isList ? siblings[j] : siblings;
      if (isNothing(child)) {
        continue;
      }
      const childNode = findNextNode(next, child);
      if (childNode === null) {
        break search;
      }
      if (childNode === path[i]) {
        if (typeof child !== 'object') {
          break search;
        }
        found.push(childNode, child);
        parent = childNode;
        siblings = child.props.children;
        continue search;
      }
      next = childNode.nextSibling;
    }
    // It's not from React.
    break;
  }
  for (let i = found.length - 2; i >= 0; i -= 2) {
    callback(found[i], found[i + 1].type, found[i + 1].props);
  }
  return found.length > 0;
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {REACT_ELEMENT_TYPE} from './ReactSymbols';

// Prototype. A compiler splits an element into what's always the same and the
// values that can change. `render` creates the normal element.
export type ElementTemplate = {
  type: string,
  render: (values: Array<any>, key: any) => any,
  holes: Array<TemplateHole>,
  // For the renderer.
  node: any,
};

export const TextContent = 0;
export const TextNode = 1;
export const Attribute = 2;
export const Handler = 3;

// The path from the element to a node (at each level its position, and how many
// nodes there are), what it's for, the type of the node, and
// the name of the prop.
export type TemplateHole = [Array<number>, 0 | 1 | 2 | 3, string, string];

function canFillHole(kind: 0 | 1 | 2 | 3, value: any): boolean {
  switch (kind) {
    case TextContent:
    case TextNode:
      return (
        typeof value === 'number' || (typeof value === 'string' && value !== '')
      );
    case Handler:
      return value == null || typeof value === 'function';
    default:
      return true;
  }
}

// The result creates an element from a key and the values of the holes.
export function createTemplate(
  type: string,
  render: (values: Array<any>, key: any) => any,
  holes: Array<TemplateHole>,
): (key: any, values: Array<any>) => any {
  const template: ElementTemplate = {type, render, holes, node: null};
  return (key, values) => {
    if (__DEV__) {
      return render(values, key);
    }
    for (let i = 0; i < holes.length; i++) {
      if (!canFillHole(holes[i][1], values[i])) {
        return render(values, key);
      }
    }
    return {
      $$typeof: REACT_ELEMENT_TYPE,
      type,
      // eslint-disable-next-line react-internal/safe-string-coercion
      key: key === undefined ? null : '' + key,
      ref: null,
      props: {$t: template, $v: values},
    };
  };
}

export function isTemplate(props: any): boolean {
  return !__DEV__ && props.$t !== undefined;
}

// Returns the props that the normal element would have.
export function expandTemplate(props: any): any {
  return isTemplate(props) ? props.$t.render(props.$v, undefined).props : props;
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import hasOwn from 'shared/hasOwn';
import is from 'shared/objectIs';

import {canSkipUpdate} from './ReactFiberConfig';

// Whether all props are the same, except for the children and the ref. Whether there are
// any children counts, because the ones that can't have some throw when they're updated.
export function hasSameAttributes(prevProps: any, nextProps: any): boolean {
  if ((prevProps.children == null) !== (nextProps.children == null)) {
    return false;
  }
  let count = 0;
  for (const name in nextProps) {
    if (name !== 'children' && name !== 'ref' && hasOwn(nextProps, name)) {
      if (!is(prevProps[name], nextProps[name]) || !hasOwn(prevProps, name)) {
        return false;
      }
      count++;
    }
  }
  for (const name in prevProps) {
    if (name !== 'children' && name !== 'ref' && hasOwn(prevProps, name)) {
      count--;
    }
  }
  return count === 0;
}

// If nothing changed, or only the elements inside did, there's nothing to do for the one
// around them. A text is a prop of that one.
export function needsHostUpdate(
  type: any,
  prevProps: any,
  nextProps: any,
): boolean {
  const prevChildren = prevProps.children;
  const nextChildren = nextProps.children;
  return (
    (prevChildren !== nextChildren &&
      (typeof prevChildren !== 'object' || typeof nextChildren !== 'object')) ||
    !canSkipUpdate(type) ||
    !hasSameAttributes(prevProps, nextProps)
  );
}

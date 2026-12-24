/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Transitions share an ordered array across nested actions. Keep that shape
// for renderers and the browser, and only index unusually long lists.
let indexes: WeakMap<Array<string>, Set<string>> | null = null;

export default function pushTransitionType(
  types: Array<string>,
  type: string,
): void {
  if (types.length < 16) {
    if (types.indexOf(type) === -1) {
      types.push(type);
    }
    return;
  }

  let lists = indexes;
  if (lists === null) {
    indexes = lists = new WeakMap();
  }
  let seen = lists.get(types);
  if (seen === undefined) {
    seen = new Set(types);
    lists.set(types, seen);
  }
  if (!seen.has(type)) {
    seen.add(type);
    types.push(type);
  }
}

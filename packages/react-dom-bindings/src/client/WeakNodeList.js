/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Nodes to do something with later. This doesn't keep a node in memory that was removed.
export type WeakNodeList<T: interface {}> = {
  refs: Array<WeakRef<T>>,
  // How many there can be before looking for ones that are gone.
  limit: number,
};

export function createWeakNodeList<T: interface {}>(): WeakNodeList<T> {
  return {refs: [], limit: 100};
}

export function addToWeakNodeList<T: interface {}>(
  list: WeakNodeList<T>,
  node: T,
): void {
  if (typeof WeakRef === 'function') {
    list.refs.push(new WeakRef(node));
    if (list.refs.length > list.limit) {
      list.refs = list.refs.filter(ref => ref.deref() !== undefined);
      list.limit = Math.max(100, list.refs.length * 2);
    }
  }
}

export function forEachInWeakNodeList<T: interface {}>(
  list: WeakNodeList<T>,
  callback: (node: T) => void,
): void {
  list.refs.forEach(ref => {
    const node = ref.deref();
    if (node !== undefined) {
      callback(node);
    }
  });
}

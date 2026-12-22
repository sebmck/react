/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// TODO: Move to sub-classing ReadableStream.
export function defineAllReady(
  stream: Object,
  allReady: Promise<void>,
  onRead: () => void,
): void {
  Object.defineProperty(stream, 'allReady', {
    configurable: true,
    enumerable: true,
    get() {
      // Whoever reads this waits for the whole page.
      onRead();
      return allReady;
    },
    // It can be replaced, like any other property.
    set(value: mixed) {
      Object.defineProperty(stream, 'allReady', {
        configurable: true,
        enumerable: true,
        writable: true,
        value,
      });
    },
  } as any);
}

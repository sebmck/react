/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// What a class gets as its context if it has none.
export const emptyContextObject: {} = {};
if (__DEV__) {
  Object.freeze(emptyContextObject);
}

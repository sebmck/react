/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// See hasOwn.
function objectIs(x: any, y: any): boolean {
  return Object.is(x, y);
}

export default objectIs;

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

declare function isArray<T>(
  v: T,
  // eslint-disable-next-line
): v is T extends $ReadOnlyArray<mixed> ? T : empty;

// See hasOwn.
function isArray(a: mixed): boolean {
  return Array.isArray(a);
}

export default isArray;

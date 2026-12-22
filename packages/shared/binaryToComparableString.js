/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Each byte is an argument, and engines only allow a limited number of them.
const MAX_BYTES_PER_CALL = 8192;

// Turns a TypedArray or DataView into a string with one character for each byte.
// It can be used for comparison in a Map to see if the bytes are the same, or
// passed to btoa().
export default function binaryToComparableString(
  view: $ArrayBufferView,
): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  let result = '';
  for (let i = 0; i < bytes.length; i += MAX_BYTES_PER_CALL) {
    result += String.fromCharCode.apply(
      String,
      bytes.subarray(i, i + MAX_BYTES_PER_CALL),
    );
  }
  return result;
}

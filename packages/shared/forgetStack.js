/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// For an error that's created while the script loads. Its stack only says where that was, but
// V8 keeps the code of every function in it until someone reads it. One of them is the script
// itself, and in an app that's bundled, that has the code of all modules. So this only leaves
// the first line.
export default function forgetStack(error: Error): mixed {
  error.stack = error.toString();
  return error;
}

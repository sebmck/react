/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Fully qualified stack traces on the server use the path of the file. We turn
// those into URLs so that they aren't relative to the current host. Everything
// else is returned as is.
export function getFileURL(filename: string): string {
  if (filename.startsWith('/')) {
    return 'file://' + filename;
  }
  if (/^[a-z]:[\\/]/i.test(filename)) {
    // A path on Windows, like C:\app\index.js.
    return 'file:///' + filename.replace(/\\/g, '/');
  }
  return filename;
}

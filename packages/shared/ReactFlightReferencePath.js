/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// A reference to an object that's inside of another one is the ID of its row and
// the names of the properties that lead to it, with a colon between them. A colon
// in a name is escaped, and so is the character that escapes it.

export function escapeReferenceKey(key: string): string {
  return key.indexOf(':') === -1 && key.indexOf('%') === -1
    ? key
    : key.replace(/[%:]/g, encodeURIComponent);
}

export function parseReferencePath(reference: string): Array<string> {
  const path = reference.split(':');
  return reference.indexOf('%') === -1 ? path : path.map(decodeURIComponent);
}

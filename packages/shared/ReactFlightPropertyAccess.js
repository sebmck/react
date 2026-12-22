/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

export const OMITTED_PROP_ERROR =
  'This object has been omitted by React in the console log ' +
  'to avoid sending too much data from the server. Try logging smaller ' +
  'or more specific objects.';

// Values that are only sent for debugging are loaded when something reads them.
// This tells such a getter from one of the app, which React must not call only to
// log an object. The Flight Client and the renderer that logs can be in different
// packages, so it has to be on the function.
export function markDebugValueGetter(getter: () => mixed): void {
  (getter as any)._isDebugValueGetter = true;
}

export function isDebugValueGetter(getter: () => mixed): boolean {
  return (getter as any)._isDebugValueGetter === true;
}

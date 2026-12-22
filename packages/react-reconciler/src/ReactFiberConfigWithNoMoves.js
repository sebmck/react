/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Renderers that can't move an instance to another parent
// can re-export everything from this module.

function shim(...args: any): any {
  throw new Error(
    'The current renderer does not support moving instances. ' +
      'This error is likely caused by a bug in React. ' +
      'Please file an issue.',
  );
}

// Moves (when unsupported). A Movable mounts again in its new place instead.
export const supportsMoves: boolean = false;
export const isSameKindOfHostContext = shim;
export const createHoldingParent = shim;
export const removeHoldingParent = shim;
export const setPreserveStateOnMove = shim;

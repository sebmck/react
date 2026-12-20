/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Renderers that always need a fiber for every element
// can re-export everything from this module.

function shim(...args: any): any {
  throw new Error(
    'The current renderer does not support elements without fibers. ' +
      'This error is likely caused by a bug in React. ' +
      'Please file an issue.',
  );
}

// Elements without fibers (when unsupported)
export const supportsPlainChildren = false;
export const arePlainChildren = shim;
export const appendPlainChildren = shim;
export const comparePlainChildren = shim;
export const updatePlainChildren = shim;
export const hydratePlainChildren = shim;
export const findPlainNode = shim;
export const connectPlainNode = shim;

export const updatePlainChildAt: any = shim;
export const startComparison: any = shim;
export const getChangedPath: any = shim;

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';

import {enableFreeingSpareFibers} from 'shared/ReactFeatureFlags';

import {SpareFiberMode} from './ReactTypeOfMode';

// This doesn't import the rest of the reconciler, because some of what uses it
// is loaded before that.

// Returns the current fiber of a node or its alternate. Something may still have
// one that was freed.
export function getLiveFiber(fiber: Fiber): Fiber {
  if (enableFreeingSpareFibers && (fiber.mode & SpareFiberMode) !== 0) {
    const alternate = fiber.alternate;
    if (alternate !== null && alternate.alternate !== fiber) {
      return alternate;
    }
  }
  return fiber;
}

export function isSameNode(a: Fiber, b: Fiber): boolean {
  if (a === b || a.alternate === b) {
    return true;
  }
  if (enableFreeingSpareFibers) {
    const liveA = getLiveFiber(a);
    const liveB = getLiveFiber(b);
    return liveA === liveB || liveA.alternate === liveB;
  }
  return false;
}

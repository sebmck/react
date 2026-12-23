/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {FragmentInstanceType} from './ReactFiberConfig';
import type {Fiber} from './ReactInternalTypes';

import {
  HostRoot,
  HostComponent,
  HostSingleton,
  HostText,
  Fragment,
} from './ReactWorkTags';
import {
  supportsSingletons,
  createFragmentInstance,
  commitNewChildToFragmentInstance,
  deleteChildFromFragmentInstance,
} from './ReactFiberConfig';

export let hasFragmentInstance: boolean = false;

export function createFragmentInstanceForFiber(
  fiber: Fiber,
): FragmentInstanceType {
  hasFragmentInstance = true;
  return createFragmentInstance(fiber);
}

export function commitNewChildToFragmentInstances(
  fiber: Fiber,
  parentFragmentInstances: null | Array<FragmentInstanceType>,
): void {
  if (
    (fiber.tag !== HostComponent &&
      fiber.tag !== HostSingleton &&
      fiber.tag !== HostText) ||
    // Only run fragment insertion effects for initial insertions
    fiber.alternate !== null ||
    parentFragmentInstances === null
  ) {
    return;
  }
  for (let i = 0; i < parentFragmentInstances.length; i++) {
    const fragmentInstance = parentFragmentInstances[i];
    commitNewChildToFragmentInstance(fiber.stateNode, fragmentInstance);
  }
}

function forEachParentFragmentInstance(
  fiber: Fiber,
  callback: (instance: any, fragmentInstance: FragmentInstanceType) => void,
): void {
  if (!hasFragmentInstance) {
    return;
  }
  let parent = fiber.return;
  while (parent !== null) {
    if (isFragmentInstanceParent(parent)) {
      callback(fiber.stateNode, parent.stateNode);
    }
    if (isFragmentInstanceHostBoundary(parent)) {
      return;
    }
    parent = parent.return;
  }
}

export function commitFragmentInstanceInsertionEffects(fiber: Fiber): void {
  forEachParentFragmentInstance(fiber, commitNewChildToFragmentInstance);
}

export function commitFragmentInstanceDeletionEffects(fiber: Fiber): void {
  forEachParentFragmentInstance(fiber, deleteChildFromFragmentInstance);
}

export function getParentFragmentInstances(
  fiber: Fiber,
): null | Array<FragmentInstanceType> {
  let parentFragmentInstances: null | Array<FragmentInstanceType> = null;
  forEachParentFragmentInstance(fiber, (child, fragmentInstance) => {
    parentFragmentInstances = parentFragmentInstances || [];
    parentFragmentInstances.push(fragmentInstance);
  });
  return parentFragmentInstances;
}

// HostPortal / HostHoistable are host parents for placement, but not for
// fragment instance ancestry — commit bookkeeping walks past them so it
// matches getFragmentParentInstanceOrContainerFiber. HostSingleton is a
// fragment host boundary (and a collected child) even when it is not a
// placement scope.
function isFragmentInstanceHostBoundary(fiber: Fiber): boolean {
  return (
    fiber.tag === HostComponent ||
    fiber.tag === HostRoot ||
    (supportsSingletons ? fiber.tag === HostSingleton : false)
  );
}

function isFragmentInstanceParent(fiber: Fiber): boolean {
  return fiber && fiber.tag === Fragment && fiber.stateNode !== null;
}

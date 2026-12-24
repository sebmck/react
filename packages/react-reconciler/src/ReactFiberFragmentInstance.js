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
  commitNewChildToFragmentInstance,
  deleteChildFromFragmentInstance,
} from './ReactFiberConfig';

// Nearest first, in the order that listeners are updated. Siblings can
// share this list when a hidden tree is visited as a whole.
export type FragmentParents = {
  instance: FragmentInstanceType,
  next: FragmentParents | null,
};

export function commitNewChildToFragmentInstances(
  fiber: Fiber,
  parents: FragmentParents | null,
): void {
  if (
    (fiber.tag === HostComponent ||
      fiber.tag === HostSingleton ||
      fiber.tag === HostText) &&
    fiber.alternate === null
  ) {
    commitFragmentInstanceInsertionEffects(fiber, parents);
  }
}

export function commitFragmentInstanceInsertionEffects(
  fiber: Fiber,
  parents: FragmentParents | null,
): void {
  for (let item = parents; item !== null; item = item.next) {
    commitNewChildToFragmentInstance(fiber.stateNode, item.instance);
  }
}

export function commitFragmentInstanceDeletionEffects(
  fiber: Fiber,
  parents: FragmentParents | null,
): void {
  for (let item = parents; item !== null; item = item.next) {
    deleteChildFromFragmentInstance(fiber.stateNode, item.instance);
  }
}

// A single placement or the top of a tree whose visibility changed.
export function getParentFragmentInstances(
  fiber: Fiber,
  getParent?: Fiber => Fiber | null,
): FragmentParents | null {
  let first: FragmentParents | null = null;
  let last: FragmentParents | null = null;
  let parent = getParent === undefined ? fiber.return : getParent(fiber);
  while (parent !== null && !isFragmentInstanceHostBoundary(parent)) {
    if (isFragmentInstanceParent(parent)) {
      const item: FragmentParents = {instance: parent.stateNode, next: null};
      if (last === null) {
        first = item;
      } else {
        last.next = item;
      }
      last = item;
    }
    parent = getParent === undefined ? parent.return : getParent(parent);
  }
  return first;
}

export function getChildFragmentInstances(
  parent: Fiber,
  parents: FragmentParents | null,
): FragmentParents | null {
  if (isFragmentInstanceHostBoundary(parent)) {
    return null;
  }
  const hasInstance = isFragmentInstanceParent(parent);
  const child = parent.child;
  if (
    (parents !== null || hasInstance) &&
    child !== null &&
    child.return !== parent
  ) {
    // Reused children still point to the previous tree. A Fragment ref
    // just attached above them already registered its visible children.
    // Follow their own ancestry once for the list, so we don't register
    // those children a second time.
    return getParentFragmentInstances(child);
  }
  return hasInstance ? {instance: parent.stateNode, next: parents} : parents;
}

// HostPortal / HostHoistable are host parents for placement, but not for
// fragment instance ancestry — commit bookkeeping walks past them so it
// matches getFragmentParentInstanceOrContainerFiber. HostSingleton is a
// fragment host boundary (and a collected child) even when it is not a
// placement scope.
export function isFragmentInstanceHostBoundary(fiber: Fiber): boolean {
  return (
    fiber.tag === HostComponent ||
    fiber.tag === HostRoot ||
    (supportsSingletons ? fiber.tag === HostSingleton : false)
  );
}

export function isFragmentInstanceParent(fiber: Fiber): boolean {
  return fiber && fiber.tag === Fragment && fiber.stateNode !== null;
}

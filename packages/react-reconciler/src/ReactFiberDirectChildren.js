/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {HostContext} from './ReactFiberConfig';
import type {Flags} from './ReactFiberFlags';

import {enableProfilerTimer} from 'shared/ReactFeatureFlags';

import {commitHostPlacement} from './ReactFiberCommitHostEffects';
import {
  commitDirectDeletion,
  commitDirectPlacement,
  detachFiberAfterEffects,
} from './ReactFiberCommitWork';
import {getChildHostContext} from './ReactFiberConfig';
import {NoFlags, Placement, StaticMask} from './ReactFiberFlags';
import {NoLanes} from './ReactFiberLane';
import {canPauseRender} from './ReactFiberWorkLoop';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextConsumer,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostPortal,
  HostSingleton,
  HostText,
  MemoComponent,
  Mode,
  OffscreenComponent,
  SimpleMemoComponent,
  SuspenseComponent,
} from './ReactWorkTags';

// Things like `{isOpen ? <b>open</b> : null}` add or remove an element in an update.
// If it's only made of elements, text and components, that's all there is to do. So it
// doesn't need fibers for the elements around it. The new ones are created while
// comparing, and added to the permanent tree and the page when that commits.

// Whether something can be removed without a fiber around it.
export function canRemoveTree(fiber: Fiber): boolean {
  if ((fiber.lanes | fiber.childLanes) !== NoLanes) {
    // Its parents have to forget these updates.
    return false;
  }
  switch (fiber.tag) {
    case HostText:
    case MemoComponent:
    case ContextProvider:
    case ContextConsumer:
    case Mode:
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
    case ClassComponent:
      break;
    case HostPortal:
    case SuspenseComponent:
    case OffscreenComponent:
      if (
        // It's often a whole page that another one replaces. That one doesn't fit between
        // two pauses, and would need fibers in the end.
        canPauseRender() ||
        // It shows its fallback, or it's hidden.
        (fiber.tag !== HostPortal && fiber.memoizedState !== null)
      ) {
        return false;
      }
      break;
    case Fragment:
      if (fiber.ref !== null) {
        return false;
      }
      break;
    case HostComponent:
      if (fiber.memoizedState !== null) {
        return false;
      }
      break;
    default:
      return false;
  }
  let child = fiber.child;
  while (child !== null) {
    if (!canRemoveTree(child)) {
      return false;
    }
    child = child.sibling;
  }
  return true;
}

export function getFlagsOfTree(fiber: Fiber): Flags {
  return fiber.flags | fiber.subtreeFlags;
}

// The host context inside of an element that has no fiber in this render, from the one of
// the parent that does.
export function getHostContextInside(
  node: Fiber | null,
  parentWithFiber: Fiber,
  contextOfParent: HostContext,
): HostContext {
  if (node === null || node === parentWithFiber) {
    return contextOfParent;
  }
  const context = getHostContextInside(
    node.return,
    parentWithFiber,
    contextOfParent,
  );
  return node.tag === HostComponent || node.tag === HostSingleton
    ? getChildHostContext(context, node.type)
    : context;
}

// The closest portal around something that's added, if it has no fiber in this render either.
export function getPortalAround(
  node: Fiber | null,
  parentWithFiber: Fiber,
): Fiber | null {
  while (node !== null && node !== parentWithFiber) {
    if (node.tag === HostPortal) {
      return node;
    }
    node = node.return;
  }
  return null;
}

function detachTree(fiber: Fiber): void {
  let child = fiber.child;
  while (child !== null) {
    const sibling = child.sibling;
    detachTree(child);
    child = sibling;
  }
  detachFiberAfterEffects(fiber);
}

// DevTools looks at what was removed when it's told about the commit.
const removedTrees: Array<Fiber> = [];

// Called after everything has seen the commit.
export function detachRemovedTrees(): void {
  forgetPreviousSiblings();
  while (removedTrees.length > 0) {
    detachTree(removedTrees.pop() as any);
  }
}

function addToTreeDuration(
  parent: Fiber,
  parentWithFiber: Fiber | null,
  duration: number,
): void {
  let node: Fiber | null = parent;
  while (node !== null && node !== parentWithFiber) {
    (node as any).treeBaseDuration += duration;
    node = node.return;
  }
}

// By parent, the child that's before the last one that was added or removed. They're in
// order, so a long list isn't searched from the start each time. What's inside of its
// children is added and removed in between. In a short list, searching is faster.
const previousSiblings: Map<Fiber, Fiber> = new Map();
const LONG_LIST = 32;

// They're only right during one commit.
export function forgetPreviousSiblings(): void {
  if (previousSiblings.size !== 0) {
    previousSiblings.clear();
  }
}

function setPreviousSibling(parent: Fiber, child: Fiber | null): void {
  if (child !== null && child.index >= LONG_LIST) {
    previousSiblings.set(parent, child);
  }
}

function getChildBefore(parent: Fiber, index: number): Fiber | null {
  const previous = index > LONG_LIST ? previousSiblings.get(parent) : undefined;
  let before =
    previous !== undefined && previous.index < index ? previous : null;
  let child = before !== null ? before.sibling : parent.child;
  while (child !== null && child.index < index) {
    before = child;
    child = child.sibling;
  }
  return before;
}

/** @noinline */
export function commitRemoved(
  removed: Fiber,
  parent: Fiber,
  parentWithFiber: Fiber | null,
): void {
  const before = getChildBefore(parent, removed.index);
  if (before === null) {
    parent.child = removed.sibling;
  } else {
    before.sibling = removed.sibling;
  }
  setPreviousSibling(parent, before);
  if (enableProfilerTimer && (parent.mode & ProfileMode) !== NoMode) {
    addToTreeDuration(
      parent,
      parentWithFiber,
      -(removed.treeBaseDuration as any),
    );
  }
  commitDirectDeletion(removed, parent);
  removedTrees.push(removed);
}

/** @noinline */
export function commitAdded(
  added: Fiber,
  parent: Fiber,
  parentWithFiber: Fiber | null,
): void {
  const staticFlags = getFlagsOfTree(added) & StaticMask;
  if (staticFlags !== NoFlags) {
    let node: Fiber | null = parent;
    while (node !== null && node !== parentWithFiber) {
      node.subtreeFlags |= staticFlags;
      node = node.return;
    }
  }
  if (enableProfilerTimer && (parent.mode & ProfileMode) !== NoMode) {
    addToTreeDuration(parent, parentWithFiber, added.treeBaseDuration as any);
  }
  const before = getChildBefore(parent, added.index);
  if (before === null) {
    added.sibling = parent.child;
    parent.child = added;
  } else {
    added.sibling = before.sibling;
    before.sibling = added;
  }
  setPreviousSibling(parent, added);
  commitDirectPlacement(added);
}

// It's in its new place in the permanent tree already.
export function commitMoved(moved: Fiber): void {
  commitHostPlacement(moved, true);
  moved.flags &= ~Placement;
}

// Gives the children of a node their next index, and the ones that move their next place.
// Their DOM nodes only move after what's in them changed. Until then they have a flag, so
// that nothing is inserted before them.
/** @noinline */
export function commitIndexes(changes: Array<any>): void {
  let hasMoved = false;
  for (let i = 1; i < changes.length; i += 2) {
    changes[i].index = changes[i + 1];
    hasMoved = hasMoved || changes[i + 1] < 0;
  }
  if (!hasMoved) {
    return;
  }
  const parent: Fiber = changes[0];
  previousSiblings.delete(parent);
  let child = parent.child;
  let before: Fiber | null = null;
  while (child !== null) {
    const next: Fiber | null = child.sibling;
    if (child.index < 0) {
      child.index = ~child.index;
      child.flags |= Placement;
    } else {
      before = addAfter(before, child, parent);
    }
    child = next;
  }
  // They're in the order of their next index. At least one stayed, because the others
  // move past it.
  child = parent.child;
  before = null;
  for (let i = 1; i < changes.length; i += 2) {
    if (changes[i + 1] < 0) {
      while (child !== null && child.index < changes[i].index) {
        before = child;
        child = child.sibling;
      }
      before = addAfter(before, changes[i], parent);
      before.sibling = child;
    }
  }
}

function addAfter(before: Fiber | null, child: Fiber, parent: Fiber): Fiber {
  if (before === null) {
    parent.child = child;
  } else {
    before.sibling = child;
  }
  child.sibling = null;
  return child;
}

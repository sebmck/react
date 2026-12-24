/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';

import {
  NoMode,
  PartialChildrenMode,
  TrackedChildrenMode,
} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextConsumer,
  ForwardRef,
  FunctionComponent,
  SimpleMemoComponent,
} from './ReactWorkTags';

// This doesn't import the rest of the reconciler, because some of what uses it
// is loaded before that.

// The renderId of a permanent fiber that a render has worked on. The fibers of a
// render have its id.
export const PermanentFiberId = 0;

// Something may still have a fiber that was only used for one render. Returns
// the one that stays.
export function getPermanentFiber(fiber: Fiber): Fiber {
  const alternate = fiber.alternate;
  if (alternate !== null && fiber.renderId !== PermanentFiberId) {
    return alternate;
  }
  return fiber;
}

export function isSameNode(a: Fiber, b: Fiber): boolean {
  return a === b || a.alternate === b || b.alternate === a;
}

// Whether the children of this work-in-progress fiber are only those that have
// work. All the others are in the permanent fiber.
export function hasPartialChildren(workInProgress: Fiber): boolean {
  return (workInProgress.mode & PartialChildrenMode) !== NoMode;
}

// Children that a fiber shares with the permanent one point to that one. To walk
// through them, use what this returns as their parent.
export function getParentOfChildren(fiber: Fiber): Fiber {
  const permanent = fiber.alternate;
  return fiber.renderId !== PermanentFiberId &&
    permanent !== null &&
    permanent.child === fiber.child
    ? permanent
    : fiber;
}

// If a fiber was worked on in the render that's committing, returns the fiber
// that has the result.
function getFinishedFiber(fiber: Fiber | null, renderId: number): Fiber | null {
  if (fiber !== null && fiber.renderId !== renderId) {
    const work = fiber.alternate;
    if (work !== null && work.renderId === renderId) {
      return work;
    }
  }
  return fiber;
}

// An earlier attempt of the same render can have worked on a child that the parent
// left out in the end. That one has another parent.
function getFinishedChild(child: Fiber | null, parent: Fiber): Fiber | null {
  const finished = getFinishedFiber(child, parent.renderId);
  return finished !== null && finished !== child && finished.return !== parent
    ? child
    : finished;
}

// To go through all the children of a node in a tree that's committing. If only
// some of them were worked on, the others are found through the permanent fibers.
export function getFirstChildInFinishedTree(parent: Fiber): Fiber | null {
  if (hasPartialChildren(parent)) {
    const permanentParent: Fiber = parent.alternate as any;
    return getFinishedChild(permanentParent.child, parent);
  }
  return parent.child;
}

export function getSiblingInFinishedTree(
  fiber: Fiber,
  parent: Fiber,
): Fiber | null {
  if (hasPartialChildren(parent)) {
    const renderId = parent.renderId;
    const permanent: Fiber =
      fiber.alternate !== null && fiber.renderId === renderId
        ? fiber.alternate
        : fiber;
    return getFinishedChild(permanent.sibling, parent);
  }
  return fiber.sibling;
}

// The render that committed last, until its result has moved into the permanent
// tree. Layout and passive effects run in between.
let unsettledRenderId: number = PermanentFiberId;
export let unsettledRootFiber: Fiber | null = null;
// While effects run the finished tree stays the same. A state update or
// fragment read can share the part of the path already checked for another.
let committedParents: Set<Fiber> | null = null;

export function markTreeUnsettled(finishedWork: Fiber): void {
  unsettledRenderId = finishedWork.renderId;
  unsettledRootFiber = finishedWork;
}

// While something commits, the permanent fibers have to point to the ones in its tree.
// Otherwise, what reads the tree from outside of the commit, like refs of fragments and
// DevTools, gets the version from before.
export function warnIfPermanentFibersPointElsewhereInDEV(
  finishedWork: Fiber,
): void {
  if (__DEV__) {
    const nodes = [finishedWork];
    while (nodes.length > 0) {
      const node: Fiber = nodes.pop() as any;
      const permanent = node.alternate;
      if (permanent !== null && permanent.alternate !== node) {
        console.error(
          'Internal React error: Expected the alternate of a permanent fiber to be ' +
            'the finished work. This is a bug in React. Please file an issue.',
        );
        return;
      }
      let child = node.child;
      while (child !== null && child.renderId === finishedWork.renderId) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

export function markTreeSettled(): void {
  unsettledRenderId = PermanentFiberId;
  unsettledRootFiber = null;
  committedParents = null;
}

// Before something suspends, some of what's next to it may have rendered. That's
// abandoned when the fallback shows, but the permanent fibers still point to it.
// What's in the tree has parents that didn't go back to their previous children.
/** @noinline */
function isInCommittedTree(work: Fiber): boolean {
  let parent = work.return;
  let depth = 0;
  while (parent !== null) {
    const permanent = parent.alternate;
    if (
      permanent !== null &&
      (permanent.child === parent.child ||
        // The render continued after a pause without this one.
        permanent.alternate !== parent)
    ) {
      return false;
    }
    if (
      parent === unsettledRootFiber ||
      (committedParents !== null && committedParents.has(parent))
    ) {
      break;
    }
    parent = parent.return;
    depth++;
  }
  // Don't allocate a set for short paths or remember a detached subtree.
  if (depth > 8 && parent !== null) {
    let parents = committedParents;
    if (parents === null) {
      committedParents = parents = new Set();
    }
    let node = work.return;
    while (node !== null && node !== parent) {
      parents.add(node);
      node = node.return;
    }
  }
  return true;
}

// Returns the fiber with what's on the screen, for any fiber of a node.
export function getCurrentFiber(fiber: Fiber): Fiber {
  const permanent = getPermanentFiber(fiber);
  if (unsettledRenderId === PermanentFiberId) {
    return permanent;
  }
  const finished: Fiber = getFinishedFiber(permanent, unsettledRenderId) as any;
  return finished === permanent || isInCommittedTree(finished)
    ? finished
    : permanent;
}

// To go through what's on the screen from outside of a render or commit. These
// work with any fiber of a node, and also while effects run.
export function getCurrentFirstChild(fiber: Fiber): Fiber | null {
  return getFirstChildInFinishedTree(getCurrentFiber(fiber));
}

export function getCurrentSibling(fiber: Fiber): Fiber | null {
  const current = getCurrentFiber(fiber);
  const parent = current.return;
  return parent === null
    ? current.sibling
    : getSiblingInFinishedTree(current, getCurrentFiber(parent));
}

// A wide list often has work in only a few rows. Remember them until the
// next commit so a render can skip the rest. Never build a second list of
// every child when the whole list updates.
const childrenWithWork: WeakMap<Fiber, Array<Fiber>> = new WeakMap();
const MANY_CHILDREN = 32;
const MAX_TRACKED_CHILDREN = 32;
// The same as in ReactFiberLane, which has to be loaded later.
const NoLanes: Lanes = 0;

// Called before an update is added to the lanes of a parent.
export function markChildWithWork(parent: Fiber, child: Fiber): void {
  if (parent.childLanes === NoLanes) {
    // The first update can be near the start of a long list. Look ahead
    // only as far as needed to tell it apart from a short one.
    let row = child;
    while (row.index < MANY_CHILDREN) {
      if (row.sibling === null) {
        return;
      }
      row = row.sibling;
    }
    forgetChildrenWithWork(parent);
    childrenWithWork.set(parent, [child]);
    parent.mode |= TrackedChildrenMode;
  } else if ((parent.mode & TrackedChildrenMode) !== NoMode) {
    const rows = childrenWithWork.get(parent);
    if (rows !== undefined && !rows.includes(child)) {
      if (rows.length === MAX_TRACKED_CHILDREN) {
        forgetChildrenWithWork(parent);
      } else {
        rows.push(child);
      }
    }
  }
}

export function forgetChildrenWithWork(parent: Fiber): void {
  if ((parent.mode & TrackedChildrenMode) !== NoMode) {
    parent.mode &= ~TrackedChildrenMode;
    childrenWithWork.delete(parent);
  }
}

export function getChildrenWithWork(parent: Fiber): Array<Fiber> | null {
  if ((parent.mode & TrackedChildrenMode) === NoMode) {
    return null;
  }
  const rows = childrenWithWork.get(parent);
  if (rows === undefined) {
    return null;
  }
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].return !== parent) {
      return null;
    }
  }
  // Effects follow tree order, not the order of the updates.
  if (rows.length > 1) {
    rows.sort((a, b) => a.index - b.index);
  }
  return rows;
}

// Whether it calls code of the app when it renders.
export function isComponentFiber(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
    case ClassComponent:
    case ContextConsumer:
      return true;
    default:
      return false;
  }
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';

// A node used to have two fibers that took turns being the current one. Now it
// has one that stays. A render creates another one for
// each node that it works on, and that's only used until its result has moved
// into the permanent one, after the effects have run.
//
// DevTools is told about a commit before that. So the tree that it gets is made
// of fibers that won't be used again. And if only some of the children of a node
// have changed, it only has those. The others are in the permanent fibers.
//
// With other versions of React, all of these return what the fiber says.

// These are the same as in ReactFiberPermanentFiber and ReactTypeOfMode.
const PermanentFiberId = 0;
const PartialChildrenMode = 0b1000000;
// This is the same as in ReactFiberDirectUpdates.
const Added = 1;
// These are the same as in ReactWorkTags.
const SuspenseComponent = 13;
const ActivityComponent = 31;

// Returns the fiber of a node that stays. That's the only one to remember, or to
// compare with.
export function getPermanentFiber(fiber: Fiber): Fiber {
  return typeof fiber.renderId === 'number' &&
    fiber.renderId !== PermanentFiberId &&
    fiber.alternate !== null
    ? fiber.alternate
    : fiber;
}

// Before something suspends, some of what's next to it may have rendered. That's
// abandoned when the fallback shows, but the permanent fibers still point to it.
// What's in the tree has parents that didn't go back to their previous children.
function isInCommittedTree(work: Fiber): boolean {
  let parent = work.return;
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
    parent = parent.return;
  }
  return true;
}

// React calls back with each thing that an update changed without creating a fiber for
// it: the permanent fiber, its props from before, and a fiber with the state from before
// if it's a component. If it was added or removed, it's the fiber, its parent, null, and
// which of both it is. What's inside of something comes before it.
export type ForEachDirectUpdate = (
  fiber: Fiber,
  callback: (
    permanent: Fiber,
    previousProps: any,
    previousFiber: Fiber | null,
    change: number | null,
  ) => void,
) => void;

type DirectUpdate = {
  previousFiber: Fiber,
  // Whether something inside of it changed as well.
  didChildrenChange: boolean,
  // With what's inside of it, like for other fibers.
  actualDuration: number,
  // Whether only something inside of it changed. Then React went through it without
  // rendering it, and didn't call back with it.
  isUnchanged: boolean,
};

export type CommittedTree = {
  // Called with the root fiber of each commit.
  markCommitted: (root: Fiber) => void,
  // Whether the last commit worked on this fiber.
  wasWorkedOn: (fiber: Fiber) => boolean,
  // Returns the fiber with what's on the screen, for any fiber of a node.
  getLatestFiber: (fiber: Fiber) => Fiber,
  // Returns the fiber with what was there before the last commit, or null if it
  // was mounted.
  getPreviousFiber: (fiber: Fiber) => Fiber | null,
  // If something was updated without a fiber, its previous fiber is the same one. This
  // returns one with what it had before then, and the previous fiber otherwise.
  getPreviousVersion: (previousFiber: Fiber, fiber: Fiber) => Fiber,
  // Whether anything below a fiber may be different from before.
  didChildrenChange: (previousFiber: Fiber, fiber: Fiber) => boolean,
  // Whether only something inside of a fiber changed. It keeps the flags of its last render,
  // so they don't tell whether it rendered in this commit.
  isUnchanged: (fiber: Fiber) => boolean,
  getActualDuration: (fiber: Fiber) => number | null,
  getFirstChild: (fiber: Fiber) => Fiber | null,
  // The same for what was there before the last commit. The `child` of a previous fiber
  // can't be used, because it may have the new children, or none if those have no fibers.
  // Returns null if it isn't known. Then every child is compared.
  getPreviousFirstChild: (previousFiber: Fiber, fiber: Fiber) => Fiber | null,
  getSibling: (fiber: Fiber) => Fiber | null,
};

// Each renderer has its own, because it's them who number the renders.
export function createCommittedTree(
  forEachDirectUpdate: ForEachDirectUpdate | void,
  // Elements that only have elements and text in them have no fibers for those. React creates
  // them when this is called, and returns the first one.
  getFirstStandIn: ((fiber: Fiber) => Fiber | null) | void,
): CommittedTree {
  let committedId: number | null = null;
  const directUpdates: Map<Fiber, DirectUpdate> = new Map();
  // What trackDirectUpdates returned for the fibers of this commit.
  const trackedFibers: Map<Fiber, boolean> = new Map();
  // Fibers that had children added or removed without a fiber.
  const fibersWithOtherChildren: Set<Fiber> = new Set();

  function markCommitted(root: Fiber): void {
    committedId = typeof root.renderId === 'number' ? root.renderId : null;
    directUpdates.clear();
    trackedFibers.clear();
    fibersWithOtherChildren.clear();
  }

  function wasWorkedOn(fiber: Fiber): boolean {
    return (
      committedId === null ||
      fiber.renderId === committedId ||
      directUpdates.has(fiber)
    );
  }

  function getLatestFiber(fiber: Fiber): Fiber {
    if (committedId === null) {
      return fiber;
    }
    const permanent = getPermanentFiber(fiber);
    const work = permanent.alternate;
    return work !== null &&
      work.renderId === committedId &&
      isInCommittedTree(work)
      ? work
      : permanent;
  }

  function getPreviousFiber(fiber: Fiber): Fiber | null {
    if (committedId === null) {
      return fiber.alternate;
    }
    if (fiber.alternate === null) {
      return fiber.renderId === committedId ? null : fiber;
    }
    return getPermanentFiber(fiber);
  }

  // Remembers what a fiber of this commit updated. Returns whether there was anything.
  function trackDirectUpdates(fiber: Fiber): boolean {
    if (
      forEachDirectUpdate === undefined ||
      committedId === null ||
      fiber.renderId !== committedId
    ) {
      return false;
    }
    const trackedResult = trackedFibers.get(fiber);
    if (trackedResult !== undefined) {
      return trackedResult;
    }
    const parent = getPermanentFiber(fiber);
    const updated: Set<Fiber> = new Set();
    forEachDirectUpdate(fiber, (permanent, _, __, change) => {
      if (change === null) {
        updated.add(permanent);
      }
    });
    // What's inside of something comes first, so this has the sum when we get to it.
    const durations: Map<Fiber, number> = new Map();
    const addDuration = (returnFiber: Fiber | null, duration: number) => {
      let node = returnFiber;
      while (node !== null && node !== parent) {
        const sum = (durations.get(node) || 0) + duration;
        durations.set(node, sum);
        if (updated.has(node)) {
          // It adds this to its own parent.
          return;
        }
        const previousFiber: Fiber = Object.create(node) as any;
        previousFiber.treeBaseDuration = -1;
        directUpdates.set(node, {
          previousFiber,
          didChildrenChange: true,
          actualDuration: sum,
          isUnchanged: true,
        });
        node = node.return;
      }
    };
    let didUpdate = false;
    forEachDirectUpdate(fiber, (permanent, previousProps, previous, change) => {
      didUpdate = true;
      if (change !== null) {
        const changedParent: Fiber = previousProps;
        if (changedParent === parent) {
          fibersWithOtherChildren.add(fiber);
        }
        addDuration(
          changedParent,
          change === Added ? permanent.actualDuration || 0 : 0,
        );
        return;
      }
      const durationInside = durations.get(permanent);
      const actualDuration =
        (durationInside || 0) +
        (previous !== null ? previous.actualDuration || 0 : 0);
      let previousFiber = previous;
      if (previousFiber === null) {
        // It has everything that didn't change.
        previousFiber = Object.create(permanent) as any as Fiber;
        previousFiber.memoizedProps = previousProps;
        // This isn't known, so that it's always sent.
        previousFiber.treeBaseDuration = -1;
      }
      directUpdates.set(permanent, {
        previousFiber,
        didChildrenChange: durationInside !== undefined,
        actualDuration,
        isUnchanged: false,
      });
      addDuration(permanent.return, actualDuration);
    });
    trackedFibers.set(fiber, didUpdate);
    return didUpdate;
  }

  function getPreviousVersion(previousFiber: Fiber, fiber: Fiber): Fiber {
    const update = directUpdates.get(fiber);
    return update !== undefined ? update.previousFiber : previousFiber;
  }

  function didStandInsChange(previousFiber: Fiber, fiber: Fiber): boolean {
    return (
      fiber.child === null &&
      getFirstStandIn !== undefined &&
      previousFiber.memoizedProps !== fiber.memoizedProps &&
      getFirstStandIn(fiber) !== null
    );
  }

  function didChildrenChange(previousFiber: Fiber, fiber: Fiber): boolean {
    const update = directUpdates.get(fiber);
    if (update !== undefined) {
      return (
        update.didChildrenChange ||
        didStandInsChange(update.previousFiber, fiber)
      );
    }
    const didUpdate = trackDirectUpdates(fiber);
    return (
      didUpdate ||
      fiber.child !== previousFiber.child ||
      didStandInsChange(previousFiber, fiber)
    );
  }

  function isUnchanged(fiber: Fiber): boolean {
    const update = directUpdates.get(fiber);
    return update !== undefined && update.isUnchanged;
  }

  function getActualDuration(fiber: Fiber): number | null {
    const update = directUpdates.get(fiber);
    const actualDuration =
      update !== undefined ? update.actualDuration : fiber.actualDuration;
    return actualDuration != null ? actualDuration : null;
  }

  function hasPartialChildren(fiber: Fiber): boolean {
    return (
      committedId !== null &&
      fiber.alternate !== null &&
      (fiber.mode & PartialChildrenMode) !== 0
    );
  }

  function getFirstChild(fiber: Fiber): Fiber | null {
    const parent = getLatestFiber(fiber);
    if (hasPartialChildren(parent)) {
      const child = getPermanentFiber(parent).child;
      return child === null ? null : getLatestFiber(child);
    }
    return parent.child === null && getFirstStandIn !== undefined
      ? getFirstStandIn(parent)
      : parent.child;
  }

  function getPreviousFirstChild(
    previousFiber: Fiber,
    fiber: Fiber,
  ): Fiber | null {
    if (!didChildrenChange(previousFiber, fiber)) {
      return getFirstChild(fiber);
    }
    if (directUpdates.has(fiber)) {
      // The permanent fiber has the new ones. A boundary always has the same one, with its
      // content in it. If it shows or hides that, it has a fiber.
      return fiber.tag === SuspenseComponent || fiber.tag === ActivityComponent
        ? fiber.child
        : null;
    }
    return fibersWithOtherChildren.has(fiber) ? null : previousFiber.child;
  }

  function getSibling(fiber: Fiber): Fiber | null {
    if (committedId !== null && fiber.return !== null) {
      const parent = getLatestFiber(fiber.return);
      if (hasPartialChildren(parent)) {
        const sibling = getPermanentFiber(fiber).sibling;
        return sibling === null ? null : getLatestFiber(sibling);
      }
      return getLatestFiber(fiber).sibling;
    }
    return fiber.sibling;
  }

  return {
    markCommitted,
    wasWorkedOn,
    getLatestFiber,
    getPreviousFiber,
    getPreviousVersion,
    didChildrenChange,
    isUnchanged,
    getActualDuration,
    getFirstChild,
    getPreviousFirstChild,
    getSibling,
  };
}

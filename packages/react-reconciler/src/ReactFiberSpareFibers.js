/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';

import {
  enableFreeingSpareFibers,
  enableProfilerTimer,
  enableResumingInterruptedRenders,
} from 'shared/ReactFeatureFlags';

import {updateFragmentInstanceFiber} from './ReactFiberConfig';
import {Fragment} from './ReactWorkTags';

// While there are updates, every node that updated has a second
// fiber, which the next render writes to. That doubles the size of the tree, and
// it's kept for as long as the page is open. This frees it when React is idle.
//
// The fiber that a node was mounted with is the one that stays, because other
// things, like state setters and host instances, point to it.

// Moves everything but the pointers to other fibers.
function moveContent(from: Fiber, to: Fiber): void {
  to.type = from.type;
  to.stateNode = from.stateNode;
  to.index = from.index;
  to.ref = from.ref;
  to.refCleanup = from.refCleanup;
  to.pendingProps = from.pendingProps;
  to.memoizedProps = from.memoizedProps;
  to.updateQueue = from.updateQueue;
  to.memoizedState = from.memoizedState;
  to.dependencies = from.dependencies;
  to.flags = from.flags;
  to.subtreeFlags = from.subtreeFlags;
  to.deletions = null;
  to.lanes = from.lanes;
  to.childLanes = from.childLanes;
  if (enableProfilerTimer) {
    to.actualDuration = from.actualDuration;
    to.actualStartTime = from.actualStartTime;
    to.selfBaseDuration = from.selfBaseDuration;
    to.treeBaseDuration = from.treeBaseDuration;
  }
}

// Returns the fiber of a node that stays, with the current content.
function freeSpareFiber(current: Fiber): Fiber {
  const alternate = current.alternate;
  if (alternate === null) {
    return current;
  }
  let kept = current;
  if (current.isSpare) {
    kept = alternate;
    moveContent(current, kept);
    // Something may still have this one. It keeps pointing to the other as its
    // alternate, see getLiveFiber.
  }
  kept.alternate = null;
  if (kept !== current && kept.tag === Fragment && kept.stateNode !== null) {
    updateFragmentInstanceFiber(kept, kept.stateNode);
  }
  if (enableResumingInterruptedRenders) {
    const versions = current.versions;
    kept.versions = versions;
    if (versions !== null) {
      versions.live = kept;
    }
  }
  return kept;
}

// Only call this if there's no render in progress, nothing is paused, and all
// effects have run.
export function freeSpareFibers(root: FiberRoot): void {
  if (!enableFreeingSpareFibers || root.current.alternate === null) {
    return;
  }
  const child = root.current.child;
  const rootFiber = freeSpareFiber(root.current);
  rootFiber.child = child;
  root.current = rootFiber;
  // Fibers that stay, whose children haven't been looked at. If a node has only
  // one fiber, then so does everything below it.
  const parents: Array<Fiber> = [rootFiber];
  while (parents.length > 0) {
    const parent: Fiber = parents.pop() as any;
    let current = parent.child;
    let previous: Fiber | null = null;
    while (current !== null) {
      const next: Fiber | null = current.sibling;
      const hadSpare = current.alternate !== null;
      const childOfCurrent = current.child;
      const kept = freeSpareFiber(current);
      kept.return = parent;
      if (hadSpare) {
        kept.child = childOfCurrent;
        if (childOfCurrent !== null) {
          parents.push(kept);
        }
      }
      if (previous === null) {
        parent.child = kept;
      } else {
        previous.sibling = kept;
      }
      kept.sibling = null;
      previous = kept;
      current = next;
    }
  }
}

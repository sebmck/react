/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';

import {enableProfilerTimer} from 'shared/ReactFeatureFlags';

import {updateFragmentInstanceFiber} from './ReactFiberConfig';
import {Fragment} from './ReactWorkTags';
import {SpareFiberMode} from './ReactTypeOfMode';

// While there are updates, every node that updated has a second fiber, which the
// next render writes to. That doubles the size of the tree. This frees it when
// React is idle, so that it's not kept for as long as the page is open.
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
  if (__DEV__) {
    to._debugInfo = from._debugInfo;
    to._debugOwner = from._debugOwner;
    to._debugStack = from._debugStack;
    to._debugTask = from._debugTask;
    to._debugHookTypes = from._debugHookTypes;
  }
}

// Returns the fiber of a node that stays, with the current content.
function freeSpareFiber(current: Fiber, alternate: Fiber): Fiber {
  let kept = current;
  let spare = alternate;
  if ((current.mode & SpareFiberMode) !== 0) {
    kept = alternate;
    spare = current;
    moveContent(current, kept);
    if (kept.tag === Fragment && kept.stateNode !== null) {
      updateFragmentInstanceFiber(kept, kept.stateNode);
    }
  }
  kept.alternate = null;
  // Something may still have this one, like a store subscription. It keeps
  // pointing to the one that stays, see getLiveFiber. Nothing else should stay
  // alive because of it.
  spare.return = null;
  spare.child = null;
  spare.sibling = null;
  spare.pendingProps = null;
  spare.memoizedProps = null;
  spare.memoizedState = null;
  spare.updateQueue = null;
  spare.dependencies = null;
  spare.deletions = null;
  spare.stateNode = null;
  return kept;
}

// Only call this if there's no render in progress, and all effects have run.
export function freeSpareFibers(root: FiberRoot): void {
  const current = root.current;
  const alternate = current.alternate;
  if (alternate === null) {
    return;
  }
  const firstChild = current.child;
  const rootFiber = freeSpareFiber(current, alternate);
  rootFiber.child = firstChild;
  root.current = rootFiber;
  // Nodes whose children haven't been looked at. If a node has only one fiber,
  // then so does everything below it.
  const parents: Array<Fiber> = [rootFiber];
  while (parents.length > 0) {
    const parent: Fiber = parents.pop() as any;
    let previous: Fiber | null = null;
    let child = parent.child;
    while (child !== null) {
      const next: Fiber | null = child.sibling;
      const grandchild = child.child;
      const childAlternate = child.alternate;
      let kept: Fiber = child;
      if (childAlternate !== null) {
        kept = freeSpareFiber(child, childAlternate);
        kept.child = grandchild;
        if (grandchild !== null) {
          parents.push(kept);
        }
      }
      kept.return = parent;
      if (previous === null) {
        parent.child = kept;
      } else {
        previous.sibling = kept;
      }
      previous = kept;
      child = next;
    }
    if (previous !== null) {
      previous.sibling = null;
    }
  }
}

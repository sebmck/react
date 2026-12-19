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
  enableProfilerTimer,
  enableResumingInterruptedRenders,
} from 'shared/ReactFeatureFlags';

import {NoFlags, PerformedWork} from './ReactFiberFlags';

// EXPERIMENT. Every node has one permanent fiber. A render uses scratch fibers,
// and once it has committed, and its effects have run, their content moves into
// the permanent ones.

export const enablePermanentTree: boolean = false;
export const enableScratchPool: boolean = false;

const visitStack: Array<Fiber> = [];

const MAX_POOL_SIZE = 4096;
let pool: Fiber | null = null;
let poolSize: number = 0;

export function takeScratchFiber(): Fiber | null {
  const fiber = pool;
  if (fiber !== null) {
    pool = fiber.sibling;
    poolSize--;
    fiber.sibling = null;
  }
  return fiber;
}

function release(fiber: Fiber): void {
  fiber.return = null;
  fiber.child = null;
  fiber.ref = null;
  fiber.refCleanup = null;
  fiber.pendingProps = null;
  fiber.memoizedProps = null;
  fiber.updateQueue = null;
  fiber.memoizedState = null;
  fiber.dependencies = null;
  fiber.deletions = null;
  fiber.stateNode = null;
  if (enableResumingInterruptedRenders) {
    fiber.versions = null;
  }
  if (enableScratchPool && poolSize < MAX_POOL_SIZE) {
    fiber.alternate = null;
    fiber.elementType = null;
    fiber.type = null;
    fiber.sibling = pool;
    pool = fiber;
    poolSize++;
  } else {
    fiber.sibling = null;
  }
}

// Returns the permanent fiber. Its siblings are set by the caller.
function moveContent(scratch: Fiber, permanent: Fiber): void {
  permanent.index = scratch.index;
  permanent.flags = scratch.flags;
  permanent.subtreeFlags = scratch.subtreeFlags;
  permanent.lanes = scratch.lanes;
  permanent.childLanes = scratch.childLanes;
  permanent.alternate = null;
  if (
    scratch.memoizedProps === permanent.memoizedProps &&
    scratch.memoizedState === permanent.memoizedState &&
    scratch.updateQueue === permanent.updateQueue &&
    scratch.ref === permanent.ref &&
    (scratch.flags & PerformedWork) === NoFlags
  ) {
    // It bailed out. The rest is the same.
    return;
  }
  permanent.type = scratch.type;
  permanent.stateNode = scratch.stateNode;
  permanent.ref = scratch.ref;
  permanent.refCleanup = scratch.refCleanup;
  permanent.pendingProps = scratch.pendingProps;
  permanent.memoizedProps = scratch.memoizedProps;
  permanent.updateQueue = scratch.updateQueue;
  permanent.memoizedState = scratch.memoizedState;
  permanent.dependencies = scratch.dependencies;
  permanent.deletions = null;
  if (enableProfilerTimer) {
    permanent.actualDuration = scratch.actualDuration;
    permanent.actualStartTime = scratch.actualStartTime;
    permanent.selfBaseDuration = scratch.selfBaseDuration;
    permanent.treeBaseDuration = scratch.treeBaseDuration;
  }
  if (enableResumingInterruptedRenders) {
    const versions = scratch.versions;
    permanent.versions = versions;
    if (versions !== null) {
      versions.live = permanent;
    }
  }
}

export function settlePermanentTree(root: FiberRoot): void {
  if (!enablePermanentTree) {
    return;
  }
  const rootScratch = root.current;
  const rootPermanent = rootScratch.alternate;
  if (rootPermanent === null) {
    return;
  }
  // `node` is a scratch fiber. Goes through the nodes that the render worked on.
  let node: Fiber = rootScratch;
  let permanent: Fiber = rootPermanent;
  while (true) {
    const child = node.child;
    const worked = child !== permanent.child;
    moveContent(node, permanent);
    if (worked && child !== null) {
      // Replace the scratch fibers in the list of children.
      let previous: Fiber | null = null;
      let current: Fiber | null = child;
      while (current !== null) {
        const next: Fiber | null = current.sibling;
        const childPermanent = current.alternate;
        const kept: Fiber = childPermanent !== null ? childPermanent : current;
        kept.return = permanent;
        if (previous === null) {
          permanent.child = kept;
        } else {
          previous.sibling = kept;
        }
        previous = kept;
        if (childPermanent !== null) {
          visitStack.push(current);
        }
        current = next;
      }
      (previous as any).sibling = null;
    } else if (worked) {
      permanent.child = null;
    }
    release(node);
    const nextNode = visitStack.pop();
    if (nextNode === undefined) {
      break;
    }
    node = nextNode;
    permanent = nextNode.alternate as any;
  }
  root.current = rootPermanent;
}

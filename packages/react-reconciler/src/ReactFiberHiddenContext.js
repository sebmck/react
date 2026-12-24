/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {StackCursor} from './ReactFiberStack';
import type {Lanes} from './ReactFiberLane';

import {createCursor, push, pop} from './ReactFiberStack';

import {
  getEntangledRenderLanes,
  setEntangledRenderLanes,
} from './ReactFiberWorkLoop';
import {NoLanes, mergeLanes} from './ReactFiberLane';
import {markLanesOfHiddenTree} from './ReactFiberPausedRender';

// Only a tree that was hidden adds lanes. Keep track of which fiber
// pushed them so nested visible trees can leave both stacks alone.
const hiddenTreeCursor: StackCursor<Fiber | null> = createCursor(null);
const prevEntangledRenderLanesCursor: StackCursor<Lanes> =
  createCursor(NoLanes);

// How many trees on the stack were hidden and are about to be shown. That
// mounts effects and refs, so the finished tree has to include every child
// with those, even if it didn't have work.
let revealedTrees: number = 0;

export function isInRevealedTree(): boolean {
  return revealedTrees > 0;
}

export function pushHiddenContext(fiber: Fiber, baseLanes: Lanes): void {
  if (fiber.memoizedProps.mode !== 'hidden') {
    revealedTrees++;
  }
  const prevEntangledRenderLanes = getEntangledRenderLanes();
  push(prevEntangledRenderLanesCursor, prevEntangledRenderLanes, fiber);
  push(hiddenTreeCursor, fiber, fiber);

  // When rendering a subtree that's currently hidden, we must include all
  // lanes that would have rendered if the hidden subtree hadn't been deferred.
  // That is, in order to reveal content from hidden -> visible, we must commit
  // all the updates that we skipped when we originally hid the tree.
  const lanes = mergeLanes(prevEntangledRenderLanes, baseLanes);
  setEntangledRenderLanes(lanes);
  markLanesOfHiddenTree(fiber, lanes);
}

export function popHiddenContext(fiber: Fiber): void {
  if (hiddenTreeCursor.current !== fiber) {
    return;
  }
  if (fiber.memoizedProps.mode !== 'hidden') {
    revealedTrees--;
  }
  // Restore the previous render lanes from the stack
  setEntangledRenderLanes(prevEntangledRenderLanesCursor.current);

  pop(hiddenTreeCursor, fiber);
  pop(prevEntangledRenderLanesCursor, fiber);
}

export function isCurrentTreeHidden(): boolean {
  return hiddenTreeCursor.current !== null;
}

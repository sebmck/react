/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Wakeable, SuspenseListTailMode} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';
import type {HeldLaneStorage} from './ReactFiberLaneStorage';
import type {SuspenseInstance} from './ReactFiberConfig';
import type {Lane} from './ReactFiberLane';
import type {TreeContext} from './ReactFiberTreeContext';
import type {CapturedValue} from './ReactCapturedValue';

import {
  OffscreenComponent,
  SuspenseComponent,
  SuspenseListComponent,
} from './ReactWorkTags';
import {NoFlags, DidCapture} from './ReactFiberFlags';
import {getParentOfChildren} from './ReactFiberPermanentFiber';
import {
  isSuspenseInstancePending,
  isSuspenseInstanceFallback,
} from './ReactFiberConfig';

// A null SuspenseState represents an unsuspended normal Suspense boundary.
// A non-null SuspenseState means that it is blocked for one reason or another.
// - A non-null dehydrated field means it's blocked pending hydration.
//   - A non-null dehydrated field can use isSuspenseInstancePending or
//     isSuspenseInstanceFallback to query the reason for being dehydrated.
// - A null dehydrated field means it's blocked by something suspending and
//   we're currently showing a fallback instead.
export type SuspenseState = {
  // If this boundary is still dehydrated, we store the SuspenseInstance
  // here to indicate that it is dehydrated (flag) and for quick access
  // to check things like isSuspenseInstancePending.
  dehydrated: null | SuspenseInstance,
  treeContext: null | TreeContext,
  // Represents the lane we should attempt to hydrate a dehydrated boundary at.
  // OffscreenLane is the default for dehydrated boundaries.
  // NoLane is the default for normal boundaries, which turns into "normal" pri.
  retryLane: Lane,
  // A suspended update that already tried to hydrate this boundary.
  waitingUpdateOrder?: number,
  // Stashed Errors that happened while attempting to hydrate this boundary.
  hydrationErrors: Array<CapturedValue<mixed>> | null,
  // Storage captured when this dehydrated boundary mounted, for hydration.
  laneStorage: HeldLaneStorage | null,
};

export type SuspenseListRenderState = {
  laneStorage: HeldLaneStorage | null,
  isBackwards: boolean,
  // The currently rendering tail row.
  rendering: null | Fiber,
  // The absolute time when we started rendering the most recent tail row.
  renderingStartTime: number,
  // The last of the already rendered children.
  last: null | Fiber,
  // Remaining rows on the tail of the list.
  tail: null | Fiber,
  // Tail insertions setting.
  tailMode: SuspenseListTailMode,
  // Keep track of total number of forks during multiple passes
  treeForkCount: number,
  // enableSuspenseThrottleConfig only. What the render would show outside of this list.
  revealsBefore?: Array<BoundaryReveal>,
};

// enableSuspenseThrottleConfig only. A boundary that finished, and when it can be shown.
export type BoundaryReveal = {
  // Its permanent fiber.
  boundary: Fiber,
  time: number,
};

// Retry listeners outlive a deleted boundary when a cache keeps data
// pending. Deletion clears both fields without waiting for the data.
export type RetryCache = {
  boundary: Fiber | null,
  wakeables: WeakSet<Wakeable> | null,
};

// A boundary usually suspends on just one wakeable. Keep it first, and
// only allocate a set if something else suspends too. SuspenseList can
// share the queue with a suspended row, so its identity must stay the same.
export class RetryQueue {
  first: Wakeable | null = null;
  rest: Set<Wakeable> | null = null;
  // These promises only unblock a discarded row before the list commits.
  dropped: Set<Wakeable> | void;

  addDroppedRow(queue: RetryQueue): void {
    const dropped = this.dropped || new Set();
    this.dropped = dropped;
    queue.forEachDuringRender(wakeable => {
      dropped.add(wakeable);
    });
  }

  forEachDuringRender(visit: Wakeable => void): void {
    this.forEach(visit);
    if (this.dropped !== undefined) {
      this.dropped.forEach(visit);
    }
  }

  add(wakeable: Wakeable): void {
    if (this.first === null) {
      this.first = wakeable;
    } else if (this.first !== wakeable) {
      if (this.rest === null) {
        this.rest = new Set();
      }
      this.rest.add(wakeable);
    }
  }

  forEach(visit: Wakeable => void): void {
    if (this.first !== null) {
      visit(this.first);
    }
    if (this.rest !== null) {
      this.rest.forEach(visit);
    }
  }
}

// Whether a boundary is about to hydrate the fallback of the server, because its content
// has to wait on the client too. It has both children then, like when it shows a fallback.
export function isHydratingFallback(boundary: Fiber): boolean {
  const state: SuspenseState | null = boundary.memoizedState;
  const child = boundary.child;
  return (
    state !== null &&
    state.dehydrated !== null &&
    child !== null &&
    child.sibling !== null
  );
}

export function findFirstSuspended(row: Fiber): null | Fiber {
  let node = row;
  // $FlowFixMe[invalid-compare]
  while (node !== null) {
    if (node.tag === SuspenseComponent) {
      const state: SuspenseState | null = node.memoizedState;
      if (state !== null) {
        const dehydrated: null | SuspenseInstance = state.dehydrated;
        if (
          dehydrated === null ||
          isSuspenseInstancePending(dehydrated) ||
          isSuspenseInstanceFallback(dehydrated)
        ) {
          return node;
        }
      }
    } else if (
      node.tag === SuspenseListComponent &&
      // Independent revealOrder can't be trusted because it doesn't
      // keep track of whether it suspended or not.
      node.memoizedProps.revealOrder !== 'independent'
    ) {
      const didSuspend = (node.flags & DidCapture) !== NoFlags;
      if (didSuspend) {
        return node;
      }
    } else if (
      node.child !== null &&
      // Nobody sees what's in a hidden Activity, so a list doesn't wait for it.
      (node.tag !== OffscreenComponent || node.memoizedState === null)
    ) {
      const child = node.child;
      const parent = getParentOfChildren(node);
      if (parent === node) {
        child.return = node;
        node = child;
        continue;
      }
      const suspended = findFirstSuspended(parent);
      if (suspended !== null) {
        return suspended;
      }
    }
    if (node === row) {
      return null;
    }
    while (node.sibling === null) {
      if (node.return === null || node.return === row) {
        return null;
      }
      node = node.return;
    }
    node.sibling.return = node.return;
    node = node.sibling;
  }
  return null;
}

// If anything is suspended in the rows that a SuspenseList has shown before, or in any row
// of one with revealOrder="together", it goes through them again. A list in such a row then
// leaves out its new rows, or shows their fallbacks. So a retry has to finish what's new in
// that list: if it left something for later, the next retry would start again, forever.
export function canBeLeftOut(boundaryOrList: Fiber): boolean {
  let isInList = boundaryOrList.tag === SuspenseListComponent;
  if (!isInList && boundaryOrList.alternate !== null) {
    // It's on the page already, so it stays.
    return false;
  }
  let parent = boundaryOrList.return;
  while (parent !== null) {
    if (
      parent.tag === SuspenseComponent ||
      (parent.tag === OffscreenComponent && parent.memoizedState !== null)
    ) {
      // A list only looks at this boundary, not at what's in it. And not at what's hidden.
      return false;
    }
    if (parent.tag === SuspenseListComponent) {
      const renderState: null | SuspenseListRenderState = parent.memoizedState;
      // With revealOrder="independent", it's as if there was no list.
      if (renderState !== null) {
        if (isInList && renderState.rendering === null) {
          return true;
        }
        isInList = true;
      }
    }
    parent = parent.return;
  }
  return false;
}

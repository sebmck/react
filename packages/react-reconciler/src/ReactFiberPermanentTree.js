/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';

import {
  enableOptimisticKey,
  enableProfilerTimer,
} from 'shared/ReactFeatureFlags';

import {
  currentRootRenderLanes,
  onPermanentTreeSettled,
} from './ReactFiberPausedRender';
import {
  forgetChildrenWithWork,
  markTreeSettled,
  settleExternalSideStorage,
  unsettledRootFiber,
} from './ReactFiberPermanentFiber';
import {
  supportsPersistence,
  updateFragmentInstanceFiber,
} from './ReactFiberConfig';
import {
  NoLanes,
  includesOnlyViewTransitionEligibleLanes,
  isGestureRender,
} from './ReactFiberLane';
import {
  ClassComponent,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostRoot,
  MemoComponent,
  Mode,
  SimpleMemoComponent,
} from './ReactWorkTags';
import {Forked, NoFlags, StaticMask} from './ReactFiberFlags';
import {isInRevealedTree} from './ReactFiberHiddenContext';
import {
  HasExternalStorageMode,
  HasViewTransitionMode,
  InsideViewTransitionMode,
  NoMode,
  PartialChildrenMode,
  SettledModeMask,
} from './ReactTypeOfMode';
// Every node has one permanent fiber. A render creates temporary work fibers, and
// once it has committed, and its effects have run, their content moves into the
// permanent ones. React used to keep both, and take turns between them.

export function canHavePartialChildren(fiber: Fiber): boolean {
  if (supportsPersistence) {
    // Host components are created again with all their children.
    return false;
  }
  switch (fiber.tag) {
    case FunctionComponent:
    case ClassComponent:
    case HostRoot:
    case HostComponent:
    case Fragment:
    case Mode:
    case ContextProvider:
    case ForwardRef:
    case MemoComponent:
    case SimpleMemoComponent:
      return true;
    default:
      return false;
  }
}

// Whether a render can leave out the children that have no work.
export function canRenderPartialChildren(
  current: Fiber,
  renderLanes: Lanes,
): boolean {
  if (
    !canHavePartialChildren(current) ||
    // A reveal has to reconnect effects and refs and check resources, even
    // on unchanged children. A host element handles visibility for everything
    // inside it when no such work is present. Forked only marks list items
    // for useId during hydration.
    (isInRevealedTree() &&
      (current.tag !== HostComponent ||
        (current.subtreeFlags & (StaticMask & ~Forked)) !== NoFlags)) ||
    // A gesture clones everything that's on the screen.
    isGestureRender(renderLanes)
  ) {
    return false;
  }
  // Unchanged children can still move. Check whether this fiber contains a
  // ViewTransition or contributes elements to one without walking its parents.
  return (
    (current.mode & (HasViewTransitionMode | InsideViewTransitionMode)) ===
      NoMode ||
    // Use the same lanes as the commit. A deferred render can be entangled.
    !includesOnlyViewTransitionEligibleLanes(currentRootRenderLanes)
  );
}

// Called when a ViewTransition mounts.
/** @noinline */
export function markViewTransitionInParents(viewTransition: Fiber): void {
  let parent = viewTransition.return;
  while (parent !== null && (parent.mode & HasViewTransitionMode) === NoMode) {
    parent.mode |= HasViewTransitionMode;
    if (parent.alternate !== null) {
      parent.alternate.mode |= HasViewTransitionMode;
    }
    parent = parent.return;
  }
}

// Moves everything but the pointers to other fibers.
function moveContent(work: Fiber, permanent: Fiber): void {
  permanent.memoizedProps = work.memoizedProps;
  permanent.flags = work.flags;
  permanent.lanes = work.lanes;
  permanent.alternate = null;
  if (enableProfilerTimer) {
    permanent.actualDuration = work.actualDuration;
    permanent.actualStartTime = work.actualStartTime;
    permanent.selfBaseDuration = work.selfBaseDuration;
    permanent.treeBaseDuration = work.treeBaseDuration;
  }
  if (__DEV__) {
    permanent._debugInfo = work._debugInfo;
    permanent._debugOwner = work._debugOwner;
  }
  if (permanent.childLanes !== NoLanes) {
    forgetChildrenWithWork(permanent);
  }
  permanent.childLanes = work.childLanes;
  permanent.subtreeFlags = work.subtreeFlags;
  if (enableOptimisticKey) {
    // It may have been filled in.
    permanent.key = work.key;
  }
  permanent.stateNode = work.stateNode;
  permanent.memoizedState = work.memoizedState;
  const workMode = work.mode;
  const prevMode = permanent.mode;
  permanent.mode = (prevMode & ~SettledModeMask) | (workMode & SettledModeMask);
  if (((workMode | prevMode) & HasExternalStorageMode) !== NoMode) {
    settleExternalSideStorage(work, permanent);
  }
}

// Nodes that are too deep to continue with recursion. The order in which nodes
// are settled doesn't matter.
const deepWork: Array<Fiber> = [];
const MAX_DEPTH = 500;

function settle(work: Fiber, permanent: Fiber, depth: number): void {
  for (;;) {
    const firstChild = work.child;
    const isShared = firstChild === permanent.child;
    moveContent(work, permanent);
    if (permanent.tag === Fragment && permanent.stateNode !== null) {
      updateFragmentInstanceFiber(permanent, permanent.stateNode);
    }
    if (isShared) {
      // It bailed out.
      return;
    }
    const isPartial = (work.mode & PartialChildrenMode) !== NoMode;
    if (firstChild === null) {
      if (!isPartial) {
        permanent.child = null;
      }
      return;
    }
    if (firstChild.sibling === null) {
      const childPermanent = firstChild.alternate;
      if (!isPartial) {
        const kept = childPermanent !== null ? childPermanent : firstChild;
        kept.return = permanent;
        permanent.child = kept;
        kept.sibling = null;
        if (childPermanent === null) {
          return;
        }
        childPermanent.index = firstChild.index;
      }
      work = firstChild;
      permanent = childPermanent as any;
      continue;
    }
    if (depth > MAX_DEPTH) {
      deepWork.push(work, permanent);
    } else {
      settleChildren(work, firstChild, permanent, depth + 1);
    }
    return;
  }
}

function settleChildren(
  work: Fiber,
  firstChild: Fiber | null,
  permanent: Fiber,
  depth: number,
): void {
  let child = firstChild;
  if ((work.mode & PartialChildrenMode) !== NoMode) {
    // The list of children stays as it is, and so does their index.
    while (child !== null) {
      const childPermanent: Fiber = child.alternate as any;
      if (
        child.child === null &&
        childPermanent.child === null &&
        childPermanent.tag === HostComponent
      ) {
        // Usually that's most of them.
        moveContent(child, childPermanent);
      } else {
        settle(child, childPermanent, depth);
      }
      child = child.sibling;
    }
    return;
  }
  let previous: Fiber | null = null;
  while (child !== null) {
    const next: Fiber | null = child.sibling;
    const childPermanent = child.alternate;
    let kept: Fiber = child;
    if (childPermanent !== null) {
      kept = childPermanent;
      settle(child, childPermanent, depth);
      kept.index = child.index;
    }
    kept.return = permanent;
    if (previous === null) {
      permanent.child = kept;
    } else {
      previous.sibling = kept;
    }
    previous = kept;
    child = next;
  }
  if (previous === null) {
    permanent.child = null;
  } else {
    previous.sibling = null;
  }
}

// Called when the effects of a commit are done, and before anything renders. If a
// callback like onRecoverableError renders right away, that has to start from
// the permanent tree as well.
export function settlePermanentTree(): void {
  const work = unsettledRootFiber;
  if (work === null) {
    return;
  }
  markTreeSettled();
  const permanent = work.alternate;
  if (permanent === null) {
    return;
  }
  settle(work, permanent, 0);
  while (deepWork.length > 0) {
    const deepPermanent: Fiber = deepWork.pop() as any;
    const deep: Fiber = deepWork.pop() as any;
    settleChildren(deep, deep.child, deepPermanent, 0);
  }
  const root: FiberRoot = permanent.stateNode;
  root.current = permanent;
  onPermanentTreeSettled();
}

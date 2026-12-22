/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {HostContext, Instance} from './ReactFiberConfig';
import type {Lanes} from './ReactFiberLane';
import type {OffscreenInstance} from './ReactFiberOffscreenComponent';

import is from 'shared/objectIs';

import {
  HostTransitionContext,
  appendChild,
  createHoldingParent,
  isPrimaryRenderer,
  isSameKindOfHostContext,
  removeHoldingParent,
  setPreserveStateOnMove,
  supportsMoves,
} from './ReactFiberConfig';
import {runWithFiberInDEV} from './ReactCurrentFiber';
import {commitHostPlacement, isHostParent} from './ReactFiberCommitHostEffects';
import {
  ChildDeletion,
  NoFlags,
  Placement,
  PlacementDEV,
  Visibility,
} from './ReactFiberFlags';
import {
  commitFragmentInstanceDeletionEffects,
  commitFragmentInstanceInsertionEffects,
} from './ReactFiberFragmentInstance';
import {getHostContext} from './ReactFiberHostContext';
import {getIsHydrating} from './ReactFiberHydrationContext';
import {NoLanes, OffscreenLane, includesSomeLane} from './ReactFiberLane';
import {OffscreenPassiveEffectsConnected} from './ReactFiberOffscreenComponent';
import {getAttempt, markFiberOwner} from './ReactFiberPausedRender';
import {getPermanentFiber} from './ReactFiberPermanentFiber';
import {markViewTransitionInParents} from './ReactFiberPermanentTree';
import {HasViewTransitionMode, NoMode} from './ReactTypeOfMode';
import {
  ContextProvider,
  DehydratedFragment,
  HostComponent,
  HostHoistable,
  HostPortal,
  HostSingleton,
  HostText,
  MovableComponent,
  OffscreenComponent,
  SuspenseComponent,
} from './ReactWorkTags';

// <Movable name="a"> keeps its state if the same update removes it from one place and
// adds it in another one.
//
// Every node has one permanent fiber, so that's all that has to move. When a new one
// begins, and another one with that name is mounted, it becomes the next version of
// that one: its work-in-progress fiber, in another place. From there on it's an update
// like any other. Only two things are different:
//
// 1. Whether the other place lets go of it is only known when the whole tree has
//    rendered. If it doesn't, both of them would be the same node. So then it renders
//    again, and nothing takes that one over. See checkMoves.
// 2. A commit removes before it adds. So before that, what moves is taken out of its old
//    parent. See startMoving and finishMoving.

export type MovableInstance = {
  hostContext: HostContext,
};

export type Move = {
  // The permanent fiber, and its next version.
  fiber: Fiber,
  work: Fiber,
  // The fiber in this render with `fiber` in its deletions. If it's gone because of
  // something around it, there's none.
  removedFrom: Fiber | null,
  // Whether its layout effects were disconnected, and will be.
  wasHidden: boolean,
  isHidden: boolean,
  // The same for the passive ones.
  wasDisconnected: boolean,
  // Whether its own nodes were hidden, and will be. Not if they're in another node that is.
  hadHiddenNodes: boolean,
  hasHiddenNodes: boolean,
};

// What this render took over so far.
const claims: Set<Fiber> = new Set();
// What it can't, because it's rendered in more than one place.
const unmovable: Set<Fiber> = new Set();

// Called when a render starts.
export function resetClaims(): void {
  if (claims.size !== 0) {
    claims.clear();
  }
}

export function resetUnmovable(): void {
  if (unmovable.size !== 0) {
    unmovable.clear();
  }
}

export function isMovingWork(workInProgress: Fiber): boolean {
  return claims.has(workInProgress);
}

// Whether it's another one, even if it's in the same place.
export function isOtherMovable(fiber: Fiber, nextProps: any): boolean {
  return (
    fiber.tag === MovableComponent &&
    fiber.memoizedProps.name !== nextProps.name
  );
}

function forEachHostChild(
  parent: Fiber,
  callback: (fiber: Fiber) => boolean | void,
): boolean {
  let child = parent.child;
  while (child !== null) {
    switch (child.tag) {
      case HostComponent:
      case HostText:
      case DehydratedFragment:
        if (callback(child) === true) {
          return true;
        }
        break;
      case HostPortal:
      case HostHoistable:
      case HostSingleton:
        // These are somewhere else on the page.
        break;
      default:
        if (forEachHostChild(child, callback)) {
          return true;
        }
    }
    child = child.sibling;
  }
  return false;
}

function isDehydrated(fiber: Fiber): boolean {
  return fiber.tag === DehydratedFragment;
}

// Called when a Movable begins that isn't mounted in this place. If it's mounted in
// another one, returns its permanent fiber.
export function claimMovable(
  root: FiberRoot,
  workInProgress: Fiber,
): Fiber | null {
  const hostContext = supportsMoves ? getHostContext() : (null as any);
  const instance: MovableInstance = {hostContext};
  workInProgress.stateNode = instance;
  const movables = root.movables;
  if (!supportsMoves || movables === null || getIsHydrating()) {
    return null;
  }
  const mounted = movables.get(workInProgress.pendingProps.name);
  if (mounted === undefined || mounted.length !== 1) {
    return null;
  }
  const fiber = mounted[0];
  if (
    unmovable.has(fiber) ||
    // An element can't change between HTML and SVG.
    !isSameKindOfHostContext(fiber.stateNode.hostContext, hostContext) ||
    // The nodes from the server aren't known yet.
    forEachHostChild(fiber, isDehydrated)
  ) {
    return null;
  }
  claims.add(workInProgress);
  // If this is interrupted, the other place may change before it continues.
  getAttempt().mustStartOver = true;

  workInProgress.alternate = fiber;
  fiber.alternate = workInProgress;
  markFiberOwner(fiber, workInProgress);
  workInProgress.mode = fiber.mode;
  workInProgress.stateNode = fiber.stateNode;
  workInProgress.child = fiber.child;
  workInProgress.childLanes = fiber.childLanes;
  workInProgress.lanes = NoLanes;
  workInProgress.memoizedProps = fiber.memoizedProps;
  // It didn't mount, so StrictMode doesn't run its effects twice. But if one of the places
  // is hidden, they have to be connected or disconnected.
  workInProgress.flags =
    (workInProgress.flags & ~PlacementDEV) | Placement | Visibility;
  return fiber;
}

function getContextValue(context: ReactContext<any>): any {
  // $FlowFixMe[constant-condition]
  return isPrimaryRenderer ? context._currentValue : context._currentValue2;
}

function getProvidedContext(fiber: Fiber): ReactContext<any> | null {
  return fiber.tag === ContextProvider
    ? fiber.type
    : fiber.tag === HostComponent && fiber.memoizedState !== null
      ? // It's a form, which provides its status.
        (HostTransitionContext as any)
      : null;
}

// The contexts that may have another value in the new place. Usually there are none, and
// then nothing has to look at what's in it.
export function getContextsChangedByMove(
  fiber: Fiber,
  workInProgress: Fiber,
): Array<ReactContext<any>> | null {
  const seen: Set<ReactContext<any>> = new Set();
  let changed: Array<ReactContext<any>> | null = null;
  let parent = fiber.return;
  while (parent !== null) {
    const permanent = getPermanentFiber(parent);
    const context = getProvidedContext(permanent);
    if (context !== null && !seen.has(context)) {
      seen.add(context);
      const previousValue =
        permanent.tag === ContextProvider
          ? permanent.memoizedProps.value
          : permanent.memoizedState.memoizedState;
      if (!is(previousValue, getContextValue(context))) {
        changed = changed || [];
        changed.push(context);
      }
    }
    parent = permanent.return;
  }
  // Those that it had no provider for. Nothing knows the default value while there's a
  // provider, so this may render something again that reads the same.
  parent = workInProgress.return;
  while (parent !== null) {
    const context = getProvidedContext(parent);
    if (context !== null && !seen.has(context)) {
      seen.add(context);
      changed = changed || [];
      changed.push(context);
    }
    parent = parent.return;
  }
  return changed;
}

export const MovesAreValid = 0;
// Something is still in its old place, or in two new ones.
export const RenderWithoutMove = 1;
// Something would unmount because its new place suspended.
export const WaitForNewPlace = 2;
// The old or the new place of something may be in a tree that's hidden, and those would
// render later.
export const RenderHiddenTrees = 3;

function undoClaims(): void {
  claims.forEach(work => {
    const fiber = work.alternate;
    if (fiber !== null && fiber.alternate === work) {
      fiber.alternate = null;
    }
  });
}

// Called when a render is complete. Decides what moves in its commit.
export function checkMoves(
  root: FiberRoot,
  finishedWork: Fiber,
  lanes: Lanes,
  didSuspend: boolean,
): 0 | 1 | 2 | 3 {
  root.moves = null;
  const movables = root.movables;
  if (movables === null) {
    return MovesAreValid;
  }
  const hasHiddenTrees =
    includesSomeLane(finishedWork.childLanes, OffscreenLane) &&
    !includesSomeLane(lanes, OffscreenLane);
  if (claims.size === 0 && !hasHiddenTrees) {
    return MovesAreValid;
  }

  const removed: Map<Fiber, Fiber> = new Map();
  const conflicts: Array<Fiber> = [];
  const moved: Map<Fiber, Move> = new Map();
  const nodes = [finishedWork];
  while (nodes.length > 0) {
    const node: Fiber = nodes.pop() as any;
    const {deletions, child, sibling} = node;
    if ((node.flags & ChildDeletion) !== NoFlags && deletions !== null) {
      for (let i = 0; i < deletions.length; i++) {
        removed.set(deletions[i], node);
      }
    }
    if (node.tag === MovableComponent && claims.has(node)) {
      const fiber: Fiber = node.alternate as any;
      if (moved.has(fiber)) {
        conflicts.push(fiber);
      }
      moved.set(fiber, {
        fiber,
        work: node,
        removedFrom: null,
        wasHidden: false,
        isHidden: false,
        wasDisconnected: false,
        hadHiddenNodes: false,
        hasHiddenNodes: false,
      });
    }
    // In the order of the tree.
    if (sibling !== null && node !== finishedWork) {
      nodes.push(sibling);
    }
    if (
      child !== null &&
      (node.alternate === null || node.alternate.child !== child)
    ) {
      nodes.push(child);
    }
  }

  // Whether this render removes it, or something around it that doesn't move itself.
  const isRemoved = (fiber: Fiber): boolean => {
    let node: Fiber | null = fiber;
    while (node !== null) {
      const permanent: Fiber = getPermanentFiber(node);
      if (permanent !== fiber && moved.has(permanent)) {
        return false;
      }
      if (removed.has(permanent)) {
        return true;
      }
      node = permanent.return;
    }
    return false;
  };

  moved.forEach((move, fiber) => {
    move.removedFrom = removed.get(fiber) || null;
    if (!isRemoved(fiber)) {
      conflicts.push(fiber);
    }
  });
  if (conflicts.length > 0) {
    undoClaims();
    if (hasHiddenTrees) {
      // The old place may be in one of those, and not know yet that it's gone.
      return RenderHiddenTrees;
    }
    conflicts.forEach(fiber => unmovable.add(fiber));
    return RenderWithoutMove;
  }

  // This only knows about new places that the render got to. If one is in a hidden tree
  // inside of a boundary that suspends, it unmounts.
  let isMissing = false;
  if (didSuspend) {
    claims.forEach(work => {
      const fiber: Fiber = work.alternate as any;
      isMissing = isMissing || (!moved.has(fiber) && isRemoved(fiber));
    });
    if (isMissing) {
      return WaitForNewPlace;
    }
  }
  if (hasHiddenTrees && removed.size > 0) {
    movables.forEach(mounted => {
      const fiber = mounted[0];
      isMissing = isMissing || (!moved.has(fiber) && isRemoved(fiber));
    });
    if (isMissing) {
      undoClaims();
      return RenderHiddenTrees;
    }
  }
  if (moved.size > 0) {
    root.moves = Array.from(moved.values());
  }
  return MovesAreValid;
}

// Called when one commits that didn't move.
export function trackMounted(root: FiberRoot, movable: Fiber): void {
  const {name} = movable.memoizedProps;
  if (name == null) {
    return;
  }
  let movables = root.movables;
  if (movables === null) {
    movables = root.movables = new Map();
  }
  const mounted = movables.get(name);
  if (mounted === undefined) {
    movables.set(name, [movable]);
  } else {
    mounted.push(movable);
    if (__DEV__) {
      mountedTwice.push(movable);
    }
  }
}

const mountedTwice: Array<Fiber> = [];

// The other one may unmount later in the same commit.
function warnAboutDuplicatesInDEV(root: FiberRoot): void {
  if (__DEV__) {
    while (mountedTwice.length > 0) {
      const movable: Fiber = mountedTwice.pop() as any;
      const {name} = movable.memoizedProps;
      const mounted =
        root.movables !== null ? root.movables.get(name) : undefined;
      if (mounted !== undefined && mounted.length > 1) {
        runWithFiberInDEV(movable, () => {
          console.error(
            'There are two <Movable name=%s> components mounted at the same time. ' +
              'The one that was there first keeps its state, and the other one has its ' +
              "own. While there are two, they don't keep their state if they move.",
            name,
          );
        });
      }
    }
  }
}

export function trackUnmounted(root: FiberRoot, movable: Fiber): void {
  const movables = root.movables;
  const {name} = movable.memoizedProps;
  const mounted = movables !== null ? movables.get(name) : undefined;
  if (movables === null || mounted === undefined) {
    return;
  }
  const remaining = mounted.filter(other => other !== movable);
  if (remaining.length > 0) {
    movables.set(name, remaining);
  } else {
    movables.delete(name);
    if (movables.size === 0) {
      root.movables = null;
    }
  }
}

// What moves in the current commit, by its next version. It's here until the next one,
// because passive effects need it too.
let currentMoves: Map<Fiber, Move> | null = null;
// Parents that were added in this commit, with something in them that wasn't.
let newParents: Set<Fiber> | null = null;
// Where its host nodes are while everything else changes.
let holdingParent: Instance | null = null;

export function getMove(finishedWork: Fiber): Move | null {
  return currentMoves !== null ? currentMoves.get(finishedWork) || null : null;
}

export function forEachMove(callback: (move: Move) => void): void {
  if (currentMoves !== null) {
    currentMoves.forEach(callback);
  }
}

// Called when the effects of a commit are done.
export function takeNewParentsOfMoves(): Set<Fiber> | null {
  const parents = newParents;
  newParents = null;
  currentMoves = null;
  return parents;
}

// While something moves, this has its host nodes.
export function getHoldingParent(fiber: Fiber): Instance | null {
  return fiber.tag === MovableComponent &&
    (fiber.flags & Placement) !== NoFlags &&
    getMove(fiber) !== null
    ? holdingParent
    : null;
}

function isInHiddenTree(fiber: Fiber): boolean {
  let parent = fiber.return;
  while (parent !== null) {
    if (parent.tag === OffscreenComponent && parent.memoizedState !== null) {
      return true;
    }
    parent = parent.return;
  }
  return false;
}

function areNodesHidden(fiber: Fiber): boolean {
  let parent = fiber.return;
  while (parent !== null && !isHostParent(parent)) {
    if (parent.tag === OffscreenComponent && parent.memoizedState !== null) {
      return true;
    }
    parent = parent.return;
  }
  return false;
}

// They stay connected in a boundary that suspends, unless something around it is hidden.
export function arePassiveEffectsDisconnected(fiber: Fiber): boolean {
  let parent = fiber.return;
  while (parent !== null) {
    if (parent.tag === OffscreenComponent && parent.memoizedState !== null) {
      const instance: OffscreenInstance = parent.stateNode;
      const boundary = parent.return;
      if (
        boundary === null ||
        boundary.tag !== SuspenseComponent ||
        (instance._visibility & OffscreenPassiveEffectsConnected) === 0
      ) {
        return true;
      }
    }
    parent = parent.return;
  }
  return false;
}

// Called before anything is removed.
export function startMoving(root: FiberRoot): void {
  const moves = root.moves;
  root.moves = null;
  currentMoves = null;
  if (moves === null) {
    return;
  }
  currentMoves = new Map();
  const fibers: Set<Fiber> = new Set();
  // One can be inside of another one, so first look at all of them.
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const {fiber} = move;
    currentMoves.set(move.work, move);
    fibers.add(fiber);
    move.wasHidden = isInHiddenTree(fiber);
    move.wasDisconnected = arePassiveEffectsDisconnected(fiber);
    move.hadHiddenNodes = areNodesHidden(fiber);
  }

  const holding = (holdingParent = createHoldingParent(root.containerInfo));
  setPreserveStateOnMove(true);
  for (let i = 0; i < moves.length; i++) {
    forEachHostChild(moves[i].fiber, child => {
      commitFragmentInstanceDeletionEffects(child);
      appendChild(holding, child.stateNode);
    });
  }
  setPreserveStateOnMove(false);

  // Take them out of their parents, each of which only once.
  const parents: Set<Fiber> = new Set();
  for (let i = 0; i < moves.length; i++) {
    const {fiber, removedFrom} = moves[i];
    if (removedFrom !== null && !parents.has(removedFrom)) {
      parents.add(removedFrom);
      removedFrom.deletions = (removedFrom.deletions as any).filter(
        child => !fibers.has(child),
      );
    }
    const oldParent = getPermanentFiber(fiber.return as any);
    if (!parents.has(oldParent)) {
      parents.add(oldParent);
      removeFromChildren(oldParent, fibers);
    }
  }
  for (let i = 0; i < moves.length; i++) {
    const {fiber, work} = moves[i];
    // Updates have to find the root from here.
    const parent: Fiber = work.return as any;
    fiber.return = getPermanentFiber(parent);
    if (parent.alternate === null) {
      newParents = newParents || new Set();
      newParents.add(parent);
    }
    fiber.sibling = null;
    fiber.key = work.key;
    if ((fiber.mode & HasViewTransitionMode) !== NoMode) {
      markViewTransitionInParents(fiber);
    }
  }
}

function removeFromChildren(parent: Fiber, fibers: Set<Fiber>): void {
  let previous: Fiber | null = null;
  let child = parent.child;
  while (child !== null) {
    const sibling = child.sibling;
    if (!fibers.has(child)) {
      if (previous === null) {
        parent.child = child;
      } else {
        previous.sibling = child;
      }
      previous = child;
    }
    child = sibling;
  }
  if (previous === null) {
    parent.child = null;
  } else {
    previous.sibling = null;
  }
}

// Called when everything else is in its place. The new parent may have been added in this
// commit, and something can only keep its state if it moves to a parent on the page.
export function finishMoving(
  root: FiberRoot,
  toggleVisibility: (parent: Fiber, isHidden: boolean) => void,
): void {
  warnAboutDuplicatesInDEV(root);
  if (currentMoves === null || holdingParent === null) {
    return;
  }
  setPreserveStateOnMove(true);
  currentMoves.forEach(({work, hadHiddenNodes, hasHiddenNodes}) => {
    work.flags &= ~Placement;
    commitHostPlacement(work);
    forEachHostChild(work, child => {
      if (child.alternate !== null || child.renderId !== work.renderId) {
        commitFragmentInstanceInsertionEffects(child);
      }
    });
    if (hasHiddenNodes !== hadHiddenNodes) {
      toggleVisibility(work, hasHiddenNodes);
    }
  });
  setPreserveStateOnMove(false);
  removeHoldingParent(holdingParent);
  holdingParent = null;
}

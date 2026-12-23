/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {PlainNodes} from './ReactFiberPlainElements';
import type {
  Instance,
  TextInstance,
  ActivityInstance,
  SuspenseInstance,
  Container,
  ChildSet,
  FragmentInstanceType,
} from './ReactFiberConfig';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Flags} from './ReactFiberFlags';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';

import {
  ClassComponent,
  HostRoot,
  HostComponent,
  HostHoistable,
  HostSingleton,
  HostText,
  HostPortal,
  DehydratedFragment,
  SuspenseComponent,
} from './ReactWorkTags';
import {
  ChildDeletion,
  StaticMask,
  Callback,
  ContentReset,
  NoFlags,
  Hydrating,
  Placement,
  Snapshot,
  Update,
} from './ReactFiberFlags';
import {
  supportsMutation,
  supportsResources,
  supportsSingletons,
  commitMount,
  setInstanceProps,
  commitUpdate,
  resetTextContent,
  commitTextUpdate,
  appendChild,
  appendChildToContainer,
  insertBefore,
  insertInContainerBefore,
  replaceContainerChildren,
  hideDehydratedBoundary,
  hideInstance,
  hideTextInstance,
  unhideDehydratedBoundary,
  unhideInstance,
  unhideTextInstance,
  commitHydratedInstance,
  commitHydratedContainer,
  commitHydratedActivityInstance,
  commitHydratedSuspenseInstance,
  removeChildFromContainer,
  removeChild,
  acquireSingletonInstance,
  releaseSingletonInstance,
  isSingletonScope,
} from './ReactFiberConfig';
import type {ListedUpdate} from './ReactFiberDirectUpdates';
import {
  commitDirectDeletion,
  commitDirectPlacement,
} from './ReactFiberCommitWork';
import {
  IndexChange,
  Move,
  getAddedStaticFlags,
  getFirstUpdate,
  needsHostUpdate,
} from './ReactFiberDirectUpdates';
import {
  commitClassSnapshot,
  commitHookEffectListMount,
  commitHookEffectListUnmount,
  commitHookLayoutUnmountEffects,
  safelyDetachRef,
} from './ReactFiberCommitEffects';
import {
  HasEffect as HookHasEffect,
  Insertion as HookInsertion,
  Layout as HookLayout,
} from './ReactHookEffectTags';
import {logComponentEffect} from './ReactFiberPerformanceTrack';
import {
  componentEffectDuration,
  componentEffectEndTime,
  componentEffectErrors,
  componentEffectSpawnedUpdate,
  componentEffectStartTime,
  popComponentEffectDidSpawnUpdate,
  popComponentEffectDuration,
  popComponentEffectErrors,
  popComponentEffectStart,
  pushComponentEffectDidSpawnUpdate,
  pushComponentEffectDuration,
  pushComponentEffectErrors,
  pushComponentEffectStart,
} from './ReactProfilerTimer';
import {NoMode, ProfileMode} from './ReactTypeOfMode';
import {
  enableComponentPerformanceTrack,
  enableProfilerCommitHooks,
  enableProfilerTimer,
} from 'shared/ReactFeatureFlags';
import {commitEarlyRender} from './ReactFiberEarlyRender';
import {discardBehindFallback} from './ReactFiberPausedRender';
import {
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
} from './ReactFiberPermanentFiber';
import {captureCommitPhaseError} from './ReactFiberWorkLoop';
import {checkMovedText, trackHostMutation} from './ReactFiberMutationTracking';
import {commitPlainChildren, getPlainNodes} from './ReactFiberPlainElements';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {
  commitNewChildToFragmentInstances,
  getParentFragmentInstances,
} from './ReactFiberFragmentInstance';

export function commitHostMount(finishedWork: Fiber) {
  const type = finishedWork.type;
  const props = finishedWork.memoizedProps;
  const instance: Instance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitMount,
        instance,
        type,
        props,
        finishedWork,
      );
    } else {
      commitMount(instance, type, props, finishedWork);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

// Finishes everything that was hydrated, children first. Refs and effects can expect that
// an element is complete, so this happens before all of them. It includes trees that are
// hidden or just appear, because this is the only commit that knows what was hydrated.
export function commitHostHydratedInstances(finishedWork: Fiber) {
  if ((finishedWork.subtreeFlags & Hydrating) !== NoFlags) {
    let child = finishedWork.child;
    while (child !== null) {
      commitHostHydratedInstances(child);
      child = child.sibling;
    }
  }
  if (
    finishedWork.tag === HostComponent &&
    (finishedWork.flags & Hydrating) !== NoFlags
  ) {
    commitHostHydratedInstance(finishedWork);
  }
}

function commitHostHydratedInstance(finishedWork: Fiber) {
  const type = finishedWork.type;
  const props = finishedWork.memoizedProps;
  const instance: Instance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedInstance,
        instance,
        type,
        props,
        finishedWork,
      );
    } else {
      commitHydratedInstance(instance, type, props, finishedWork);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostUpdate(
  finishedWork: Fiber,
  newProps: any,
  oldProps: any,
  // The nodes of what has no fibers, before and after.
  prevNodes: PlainNodes | null,
  nextNodes: PlainNodes | null,
): void {
  const {type, stateNode: instance} = finishedWork;
  try {
    commitPlainChildren(
      finishedWork,
      oldProps.children,
      newProps.children,
      prevNodes,
      nextNodes,
    );
    if (!needsHostUpdate(type, oldProps, newProps)) {
      // Only something inside of it changed.
      setInstanceProps(instance, newProps);
    } else if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitUpdate,
        instance,
        type,
        oldProps,
        newProps,
        finishedWork,
      );
    } else {
      commitUpdate(instance, type, oldProps, newProps, finishedWork);
    }
    // Mutations are tracked manually from within commitUpdate.
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

function commitDirectUpdate(
  leaf: Fiber,
  nextProps: any,
  work: Fiber | null,
  nextRef: any,
  isHidden: boolean,
  permanentParent: Fiber | null,
  plainNodes: PlainNodes | null,
): void {
  const addedFlags =
    work !== null || nextRef !== undefined
      ? getAddedStaticFlags(leaf, work, nextRef)
      : NoFlags;
  if (addedFlags !== NoFlags) {
    leaf.flags |= addedFlags;
    let parent = leaf.return;
    while (parent !== null && parent !== permanentParent) {
      parent.subtreeFlags |= addedFlags;
      parent = parent.return;
    }
  }
  if (leaf.tag === HostText) {
    commitHostTextUpdate(leaf, nextProps, leaf.memoizedProps);
  } else if (leaf.tag === HostComponent) {
    if (nextRef !== undefined && !isHidden) {
      safelyDetachRef(leaf, leaf.return);
    }
    commitHostUpdate(
      leaf,
      nextProps,
      leaf.memoizedProps,
      getPlainNodes(leaf),
      plainNodes,
    );
    if (plainNodes !== null) {
      leaf.updateQueue = plainNodes;
    }
  } else if (work !== null) {
    if (leaf.tag === ClassComponent && nextRef !== undefined && !isHidden) {
      safelyDetachRef(leaf, leaf.return);
    }
    commitEarlyRender(leaf, work, permanentParent);
  } else if (leaf.tag === SuspenseComponent) {
    discardBehindFallback(leaf);
  }
  if (nextRef !== undefined) {
    leaf.ref = nextRef;
  }
  // There's no other fiber for this commit, and effects can look at the props.
  leaf.pendingProps = nextProps;
  leaf.memoizedProps = nextProps;
  if (
    work !== null &&
    leaf.tag !== ClassComponent &&
    hasEffectsInPhase(work, Update)
  ) {
    commitEffects(leaf, work, commitHookMutationEffects);
  }
}

// The flags are those of the fiber that it rendered with.
export function hasEffectsInPhase(work: Fiber, flag: Flags): boolean {
  return (work.flags & flag) !== NoFlags;
}

// Parents and siblings can call these in an effect, so they change before anything else.
export function commitEffectEvents(finishedWork: Fiber): void {
  const updateQueue: FunctionComponentUpdateQueue | null =
    finishedWork.updateQueue as any;
  const eventPayloads = updateQueue !== null ? updateQueue.events : null;
  if (eventPayloads !== null) {
    for (let i = 0; i < eventPayloads.length; i++) {
      const {ref, nextImpl} = eventPayloads[i];
      ref.impl = nextImpl;
    }
  }
}

// Called before the children of the finished work commit.
export function commitDirectEffectEvents(finishedWork: Fiber): void {
  let update =
    (finishedWork.flags & Callback) !== NoFlags
      ? getFirstUpdate(finishedWork)
      : null;
  for (; update !== null; update = update.next) {
    const {work} = update;
    if (
      work !== null &&
      work.tag !== ClassComponent &&
      hasEffectsInPhase(work, Update)
    ) {
      commitEffectEvents(work);
    }
  }
}

// The same as what the commit phases do for a component with a fiber.
export function commitHookMutationEffects(finishedWork: Fiber): void {
  commitHookEffectListUnmount(
    HookInsertion | HookHasEffect,
    finishedWork,
    finishedWork.return,
  );
  // TODO: Use a commitHookInsertionUnmountEffects wrapper to record timings.
  commitHookEffectListMount(HookInsertion | HookHasEffect, finishedWork);
  commitHookLayoutUnmountEffects(
    finishedWork,
    finishedWork.return,
    HookLayout | HookHasEffect,
  );
}

export function commitEffects(
  leaf: Fiber,
  // It has the previous props and state once this commits.
  previous: Fiber,
  commit: (leaf: Fiber, previous: Fiber) => void,
): void {
  if (
    !enableProfilerTimer ||
    !enableProfilerCommitHooks ||
    (leaf.mode & ProfileMode) === NoMode
  ) {
    commit(leaf, previous);
    return;
  }
  const prevEffectStart = pushComponentEffectStart();
  const prevEffectDuration = pushComponentEffectDuration();
  const prevEffectErrors = pushComponentEffectErrors();
  const prevEffectDidSpawnUpdate = pushComponentEffectDidSpawnUpdate();
  commit(leaf, previous);
  if (
    enableComponentPerformanceTrack &&
    componentEffectStartTime >= 0 &&
    componentEffectEndTime >= 0 &&
    (componentEffectSpawnedUpdate || componentEffectDuration > 0.05)
  ) {
    logComponentEffect(
      leaf,
      componentEffectStartTime,
      componentEffectEndTime,
      componentEffectDuration,
      componentEffectErrors,
    );
  }
  popComponentEffectStart(prevEffectStart);
  popComponentEffectDuration(prevEffectDuration);
  popComponentEffectErrors(prevEffectErrors);
  popComponentEffectDidSpawnUpdate(prevEffectDidSpawnUpdate);
}

function addToTreeDuration(
  parent: Fiber,
  parentWithFiber: Fiber | null,
  duration: number,
): void {
  if (enableProfilerTimer && (parent.mode & ProfileMode) !== NoMode) {
    let node: Fiber | null = parent;
    while (node !== null && node !== parentWithFiber) {
      (node as any).treeBaseDuration += duration;
      node = node.return;
    }
  }
}

// The child before the last one that was added or removed, and its parent. They're in order,
// so a list isn't searched from the start each time.
let lastParent: Fiber | null = null;
let lastBefore: Fiber | null = null;
// The same for the other parents, because what's inside of the children is added and removed
// in between. In a short list, searching is faster.
const previousChildren: Map<Fiber, Fiber> = new Map();
const LONG_LIST = 8;

function getChildBefore(parent: Fiber, index: number): Fiber | null {
  if (parent !== lastParent) {
    if (
      lastParent !== null &&
      lastBefore !== null &&
      lastBefore.index >= LONG_LIST
    ) {
      previousChildren.set(lastParent, lastBefore);
    }
    lastParent = parent;
    lastBefore =
      index > LONG_LIST ? previousChildren.get(parent) || null : null;
  }
  let before =
    lastBefore !== null && lastBefore.index < index ? lastBefore : null;
  let child = before !== null ? before.sibling : parent.child;
  while (child !== null && child.index < index) {
    before = child;
    child = child.sibling;
  }
  lastBefore = before;
  return before;
}

function forgetPreviousChildren(): void {
  lastParent = lastBefore = null;
  if (previousChildren.size !== 0) {
    previousChildren.clear();
  }
}

function commitRemoved(removed: Fiber, finishedWork: Fiber): void {
  const parentWithFiber = finishedWork.alternate;
  const parent: Fiber = removed.return as any;
  const before = getChildBefore(parent, removed.index);
  if (before === null) {
    parent.child = removed.sibling;
  } else {
    before.sibling = removed.sibling;
  }
  addToTreeDuration(
    parent,
    parentWithFiber,
    -(removed.treeBaseDuration as any),
  );
  commitDirectDeletion(removed, parent);
}

// It runs its effects like everything else that mounts from here on.
function commitAdded(added: Fiber, finishedWork: Fiber): void {
  const parentWithFiber = finishedWork.alternate;
  const parent: Fiber = added.return as any;
  const staticFlags = (added.flags | added.subtreeFlags) & StaticMask;
  let node: Fiber | null = parent;
  while (node !== null && node !== parentWithFiber) {
    node.subtreeFlags |= staticFlags;
    node = node.return;
  }
  addToTreeDuration(parent, parentWithFiber, added.treeBaseDuration as any);
  const before = getChildBefore(parent, added.index);
  if (before === null) {
    added.sibling = parent.child;
    parent.child = added;
  } else {
    added.sibling = before.sibling;
    before.sibling = added;
  }
  ownerOfAdded = finishedWork;
  commitDirectPlacement(added);
  ownerOfAdded = null;
}

// Puts the children in their next order. Those that move have Placement until they're there,
// so that nothing is inserted before them until then.
function commitOrder(order: Array<any>): void {
  const parent: Fiber = order[1].return;
  let previous: Fiber | null = order[0];
  let lastIndex = -1;
  for (let i = 1; i < order.length; i += 2) {
    const child: Fiber = order[i];
    if (child.index < lastIndex) {
      child.flags |= Placement;
    } else {
      lastIndex = child.index;
    }
    child.index = order[i + 1];
    if (previous === null) {
      parent.child = child;
    } else {
      previous.sibling = child;
    }
    previous = child;
  }
  (previous as any).sibling = null;
  if (lastParent === parent) {
    lastParent = lastBefore = null;
  }
  previousChildren.delete(parent);
}

function commitMoved(moved: Fiber, finishedWork: Fiber): void {
  isMovingDirectly = true;
  ownerOfAdded = finishedWork;
  commitHostPlacement(moved);
  isMovingDirectly = false;
  ownerOfAdded = null;
  moved.flags &= ~Placement;
}

// Commits those from `first` on that are in children before the given index, and
// returns where to continue.
export function commitDirectUpdates(
  finishedWork: Fiber,
  first: ListedUpdate | null,
  beforeIndex: number,
  // Then its refs are detached already.
  isHidden: boolean,
): ListedUpdate | null {
  const permanentParent = finishedWork.alternate;
  let update = first;
  while (update !== null && update.child.index < beforeIndex) {
    const {fiber, flags, props} = update;
    if ((flags & Placement) !== NoFlags) {
      commitAdded(fiber, finishedWork);
      update = update.next;
      continue;
    }
    if ((flags & ChildDeletion) !== NoFlags) {
      commitRemoved(fiber, finishedWork);
      update = update.next;
      continue;
    }
    if ((flags & IndexChange) !== NoFlags) {
      if ((flags & Move) !== NoFlags) {
        commitOrder(props);
      } else {
        for (let i = 0; i < props.length; i += 2) {
          props[i].index = props[i + 1];
        }
      }
      update = update.next;
      continue;
    }
    if ((flags & Move) !== NoFlags) {
      commitMoved(fiber, finishedWork);
      update = update.next;
      continue;
    }
    // Its next props are in the fiber then. DevTools compares them with these.
    update.props = fiber.memoizedProps;
    commitDirectUpdate(
      fiber,
      props,
      update.work,
      update.ref,
      isHidden,
      permanentParent,
      update.plainNodes,
    );
    update = update.next;
  }
  // What was just added has no list, and comes here too.
  if (first !== null && update === null) {
    forgetPreviousChildren();
  }
  return update;
}

export function commitHostTextUpdate(
  finishedWork: Fiber,
  newText: string,
  oldText: string,
) {
  const textInstance: TextInstance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitTextUpdate,
        textInstance,
        oldText,
        newText,
      );
    } else {
      commitTextUpdate(textInstance, oldText, newText);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

/** @noinline */
export function commitHostResetTextContent(finishedWork: Fiber) {
  const instance: Instance = finishedWork.stateNode;
  try {
    if (__DEV__) {
      runWithFiberInDEV(finishedWork, resetTextContent, instance);
    } else {
      resetTextContent(instance);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitShowHideSuspenseBoundary(node: Fiber, isHidden: boolean) {
  try {
    const instance = node.stateNode;
    if (isHidden) {
      if (__DEV__) {
        runWithFiberInDEV(node, hideDehydratedBoundary, instance);
      } else {
        hideDehydratedBoundary(instance);
      }
    } else {
      if (__DEV__) {
        runWithFiberInDEV(node, unhideDehydratedBoundary, node.stateNode);
      } else {
        unhideDehydratedBoundary(node.stateNode);
      }
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(node, node.return, error);
  }
}

export function commitShowHideHostInstance(node: Fiber, isHidden: boolean) {
  try {
    const instance = node.stateNode;
    if (isHidden) {
      if (__DEV__) {
        runWithFiberInDEV(node, hideInstance, instance);
      } else {
        hideInstance(instance);
      }
    } else {
      if (__DEV__) {
        runWithFiberInDEV(
          node,
          unhideInstance,
          node.stateNode,
          node.memoizedProps,
        );
      } else {
        unhideInstance(node.stateNode, node.memoizedProps);
      }
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(node, node.return, error);
  }
}

/** @noinline */
export function commitShowHideHostTextInstance(node: Fiber, isHidden: boolean) {
  try {
    const instance = node.stateNode;
    if (isHidden) {
      if (__DEV__) {
        runWithFiberInDEV(node, hideTextInstance, instance);
      } else {
        hideTextInstance(instance);
      }
    } else {
      if (__DEV__) {
        runWithFiberInDEV(
          node,
          unhideTextInstance,
          instance,
          node.memoizedProps,
        );
      } else {
        unhideTextInstance(instance, node.memoizedProps);
      }
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(node, node.return, error);
  }
}

export function isHostParent(fiber: Fiber): boolean {
  return (
    fiber.tag === HostComponent ||
    fiber.tag === HostRoot ||
    (supportsResources ? fiber.tag === HostHoistable : false) ||
    (supportsSingletons
      ? fiber.tag === HostSingleton && isSingletonScope(fiber.type)
      : false) ||
    fiber.tag === HostPortal
  );
}

// When several empty components gain their first child, each insertion looks
// past the remaining empty siblings. Mutations run from left to right, so
// those searches share the same next host node until this commit finishes.
let emptySiblingTargets: Map<Fiber, Instance | null> | null = null;

// What's added without a fiber around it points to the permanent tree. Above that, other
// children can have changed.
let ownerOfAdded: Fiber | null = null;

function getFinishedParent(fiber: Fiber): Fiber | null {
  const parent = fiber.return;
  return ownerOfAdded !== null && ownerOfAdded.alternate === parent
    ? ownerOfAdded
    : parent;
}

function getHostSibling(fiber: Fiber): ?Instance {
  // We're going to search forward into the tree until we find a sibling host
  // node. If multiple insertions are done in a row, we have to search past them.
  // getInsertionPoint makes sure that this only happens once for all of them.
  let empty: Array<Fiber> | null = null;
  let before = null;
  let node: Fiber = fiber;
  let parent: Fiber | null = getFinishedParent(fiber);
  // The parents between a node and the one that has the sibling.
  const parents: Array<Fiber | null> = [];
  siblings: while (true) {
    let sibling = null;
    while (sibling === null) {
      if (parent === null) {
        break siblings;
      }
      sibling = getSiblingInFinishedTree(node, parent);
      if (sibling === null) {
        if (isHostParent(parent)) {
          break siblings;
        }
        node = parent;
        // A child is inserted before its parent moves. Once the search
        // leaves that parent, it has the same target as the move. Leave
        // the entry on the stack for the move itself.
        if (
          (node.flags & Placement) !== NoFlags &&
          nextInsertions[nextInsertions.length - 2] === node
        ) {
          before = nextInsertions[nextInsertions.length - 1];
          break siblings;
        }
        if (parents.length > 0) {
          // We entered this sibling from the outside and found no stable
          // host node anywhere in it. It may contain several placements.
          if (empty === null) {
            empty = [];
          }
          empty.push(node);
          parent = parents.pop() as any;
        } else {
          // We started inside this ancestor. Its earlier children weren't
          // searched, so we don't know whether it's empty.
          parent = getFinishedParent(node);
        }
      }
    }
    node = sibling;
    while (
      node.tag !== HostComponent &&
      node.tag !== HostText &&
      node.tag !== DehydratedFragment
    ) {
      if (
        (supportsSingletons &&
          node.tag === HostSingleton &&
          isSingletonScope(node.type)) ||
        node.flags & Placement ||
        node.tag === HostPortal
      ) {
        continue siblings;
      }
      if (emptySiblingTargets !== null) {
        const target = emptySiblingTargets.get(node);
        if (target !== undefined) {
          before = target;
          break siblings;
        }
      }
      const child = getFirstChildInFinishedTree(node);
      if (child === null) {
        if (empty === null) {
          empty = [];
        }
        empty.push(node);
        continue siblings;
      }
      parents.push(parent);
      parent = node;
      node = child;
    }
    if (!(node.flags & Placement)) {
      before = node.stateNode;
      break;
    }
  }
  if (empty !== null && empty.length > 1) {
    const targets: Map<Fiber, Instance | null> =
      emptySiblingTargets === null ? new Map() : emptySiblingTargets;
    emptySiblingTargets = targets;
    for (let i = 0; i < empty.length; i++) {
      targets.set(empty[i], before);
    }
  }
  return before;
}

// If several children in a row are inserted, all of them go before the same node.
// Each one would have to look past the rest of them to find it. So this has the
// next child to insert, followed by that node. There's one for each level, because
// what's in a child is inserted before the child itself.
const nextInsertions: Array<any> = [];

function getInsertionPoint(finishedWork: Fiber): ?Instance {
  let before;
  if (nextInsertions[nextInsertions.length - 2] === finishedWork) {
    before = nextInsertions.pop();
    nextInsertions.pop();
  } else {
    before = getHostSibling(finishedWork);
  }
  const sibling = finishedWork.sibling;
  if (sibling !== null && (sibling.flags & Placement) !== NoFlags) {
    nextInsertions.push(sibling, before);
  }
  return before;
}

// Called when everything is inserted. Some may be left if an effect threw.
export function resetInsertionPoints(): void {
  forgetPreviousChildren();
  if (nextInsertions.length !== 0) {
    nextInsertions.length = 0;
  }
  emptySiblingTargets = null;
}

// Calls getSnapshotBeforeUpdate for everything in the list from `first` on that comes
// before a child, and returns where to continue.
export function commitDirectSnapshots(
  first: ListedUpdate | null,
  // The next child with a fiber.
  before: Fiber | null,
): ListedUpdate | null {
  // The permanent children only get their next index after this phase, so this compares the
  // previous ones. Something new has none, but also no snapshot.
  const current = before !== null ? before.alternate : null;
  const beforeIndex =
    before === null ? Infinity : current !== null ? current.index : -1;
  let update = first;
  while (
    update !== null &&
    ((update.flags & Placement) !== NoFlags || update.child.index < beforeIndex)
  ) {
    const {work} = update;
    if (work !== null && (work.flags & Snapshot) !== NoFlags) {
      work.memoizedProps = update.props;
      commitClassSnapshot(work, update.fiber);
    }
    update = update.next;
  }
  return update;
}

export function getFirstSnapshot(finishedWork: Fiber): ListedUpdate | null {
  return (finishedWork.subtreeFlags & Snapshot) !== NoFlags
    ? getFirstUpdate(finishedWork)
    : null;
}

// Finds the closest fiber, starting with this one, whose node has the nodes of its children.
export function getHostParent(fiber: Fiber | null): Fiber | null {
  let parent = fiber;
  while (parent !== null && !isHostParent(parent)) {
    parent = parent.return;
  }
  return parent;
}

export function isHostContainer(hostParent: Fiber): boolean {
  return hostParent.tag === HostRoot || hostParent.tag === HostPortal;
}

// Whether what's inserted was already in the page.
let isMoving = false;
// The same if it has no temporary fiber.
let isMovingDirectly = false;

function insertOrAppendPlacementNode(
  node: Fiber,
  before: ?Instance,
  hostParent: Fiber,
  parentFragmentInstances: null | Array<FragmentInstanceType>,
): void {
  const {tag} = node;
  const isHost = tag === HostComponent || tag === HostText;
  if (isHost) {
    const stateNode = node.stateNode;
    const parent = hostParent.stateNode;
    if (isMoving && tag === HostText && checkMovedText !== null) {
      checkMovedText(stateNode, getPermanentFiber(node).memoizedProps);
    }
    if (isHostContainer(hostParent)) {
      if (before) {
        insertInContainerBefore(parent.containerInfo, stateNode, before);
      } else {
        appendChildToContainer(parent.containerInfo, stateNode);
      }
    } else if (before) {
      insertBefore(parent, stateNode, before);
    } else {
      appendChild(parent, stateNode);
    }
    commitNewChildToFragmentInstances(node, parentFragmentInstances);
    trackHostMutation();
    return;
  } else if (tag === HostPortal) {
    // If the insertion itself is a portal, then we don't want to traverse
    // down its children. Instead, we'll get insertions from each child in
    // the portal directly.
    return;
  }

  if (supportsSingletons ? tag === HostSingleton : false) {
    // The singleton is the fragment child. Its own children are not
    // attributed to the fragment instances above it.
    commitNewChildToFragmentInstances(node, parentFragmentInstances);
    parentFragmentInstances = null;
    if (isSingletonScope(node.type)) {
      // This singleton is the parent of deeper nodes and needs to become
      // the parent for child insertions and appends
      hostParent = node;
      before = null;
    }
  }

  let child = getFirstChildInFinishedTree(node);
  while (child !== null) {
    insertOrAppendPlacementNode(
      child,
      before,
      hostParent,
      parentFragmentInstances,
    );
    child = getSiblingInFinishedTree(child, node);
  }
}

function commitPlacement(finishedWork: Fiber): void {
  if (!supportsMutation) {
    commitUninsertedPlacement(finishedWork);
    return;
  }

  const hostParent = getHostParent(finishedWork.return);
  if (hostParent === null) {
    throw new Error(
      'Expected to find a host parent. This error is likely caused by a bug ' +
        'in React. Please file an issue.',
    );
  }
  // Fragment ancestry is collected separately so portals remain placement
  // parents while fragment bookkeeping still walks past them to ancestors.
  const parentFragmentInstances = getParentFragmentInstances(finishedWork);
  if (hostParent.tag === HostComponent && hostParent.flags & ContentReset) {
    // Reset the text content of the parent before doing any insertions
    resetTextContent(hostParent.stateNode);
    // Clear ContentReset from the effect tag
    hostParent.flags &= ~ContentReset;
  }
  isMoving = isMovingDirectly || finishedWork.alternate !== null;
  // We only have the top Fiber that was inserted but we need to recurse down its
  // children to find all the terminal nodes.
  insertOrAppendPlacementNode(
    finishedWork,
    getInsertionPoint(finishedWork),
    hostParent,
    parentFragmentInstances,
  );
}

// For nodes that aren't inserted, because the renderer doesn't do that or because
// they were hydrated.
function commitNewTreeToFragmentInstances(
  node: Fiber,
  parentFragmentInstances: Array<FragmentInstanceType>,
): void {
  commitNewChildToFragmentInstances(node, parentFragmentInstances);
  switch (node.tag) {
    // A singleton is the fragment child itself, so its own children are not
    // attributed to the fragment instances above it. We'll get insertions from
    // each child of a portal directly.
    case HostSingleton:
    case HostComponent:
    case HostText:
    case HostPortal:
      return;
  }
  let child = node.child;
  while (child !== null) {
    commitNewTreeToFragmentInstances(child, parentFragmentInstances);
    child = child.sibling;
  }
}

/** @noinline */
export function commitUninsertedPlacement(finishedWork: Fiber): void {
  const parentFragmentInstances = getParentFragmentInstances(finishedWork);
  if (parentFragmentInstances !== null) {
    commitNewTreeToFragmentInstances(finishedWork, parentFragmentInstances);
  }
}

export function commitHostPlacement(finishedWork: Fiber) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(finishedWork, commitPlacement, finishedWork);
    } else {
      commitPlacement(finishedWork);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostRemoveChild(
  deletedFiber: Fiber,
  nearestMountedAncestor: Fiber,
  hostParent: Fiber,
) {
  const parent = hostParent.stateNode;
  const node = deletedFiber.stateNode;
  try {
    if (isHostContainer(hostParent)) {
      if (__DEV__) {
        runWithFiberInDEV(
          deletedFiber,
          removeChildFromContainer,
          parent.containerInfo,
          node,
        );
      } else {
        removeChildFromContainer(parent.containerInfo, node);
      }
    } else if (__DEV__) {
      runWithFiberInDEV(deletedFiber, removeChild, parent, node);
    } else {
      removeChild(parent, node);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(deletedFiber, nearestMountedAncestor, error);
  }
}

export function commitHostRootContainerChildren(
  root: FiberRoot,
  finishedWork: Fiber,
) {
  const containerInfo = root.containerInfo;
  const pendingChildren = root.pendingChildren;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        replaceContainerChildren,
        containerInfo,
        pendingChildren,
      );
    } else {
      replaceContainerChildren(containerInfo, pendingChildren);
    }
    trackHostMutation();
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostPortalContainerChildren(
  portal: {
    containerInfo: Container,
    pendingChildren: ChildSet,
    ...
  },
  finishedWork: Fiber,
  pendingChildren: ChildSet,
) {
  const containerInfo = portal.containerInfo;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        replaceContainerChildren,
        containerInfo,
        pendingChildren,
      );
    } else {
      replaceContainerChildren(containerInfo, pendingChildren);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostHydratedContainer(
  root: FiberRoot,
  finishedWork: Fiber,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedContainer,
        root.containerInfo,
      );
    } else {
      commitHydratedContainer(root.containerInfo);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostHydratedActivity(
  activityInstance: ActivityInstance,
  finishedWork: Fiber,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedActivityInstance,
        activityInstance,
      );
    } else {
      commitHydratedActivityInstance(activityInstance);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostHydratedSuspense(
  suspenseInstance: SuspenseInstance,
  finishedWork: Fiber,
) {
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedSuspenseInstance,
        suspenseInstance,
      );
    } else {
      commitHydratedSuspenseInstance(suspenseInstance);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostSingletonAcquisition(finishedWork: Fiber) {
  const singleton = finishedWork.stateNode;
  const props = finishedWork.memoizedProps;
  // The DOM node keeps this.
  const permanent = getPermanentFiber(finishedWork);

  try {
    // This was a new mount, acquire the DOM instance and set initial properties
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        acquireSingletonInstance,
        finishedWork.type,
        props,
        singleton,
        permanent,
      );
    } else {
      acquireSingletonInstance(finishedWork.type, props, singleton, permanent);
    }
  } catch (error) {
    captureCommitPhaseError(finishedWork, finishedWork.return, error);
  }
}

export function commitHostSingletonRelease(releasingWork: Fiber) {
  if (__DEV__) {
    runWithFiberInDEV(
      releasingWork,
      releaseSingletonInstance,
      releasingWork.stateNode,
      releasingWork.type,
      releasingWork.memoizedProps,
    );
  } else {
    releaseSingletonInstance(
      releasingWork.stateNode,
      releasingWork.type,
      releasingWork.memoizedProps,
    );
  }
}

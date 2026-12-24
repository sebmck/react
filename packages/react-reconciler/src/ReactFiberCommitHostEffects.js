/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {FragmentParents} from './ReactFiberFragmentInstance';
import type {
  Instance,
  TextInstance,
  Container,
  ChildSet,
} from './ReactFiberConfig';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Flags} from './ReactFiberFlags';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';

import {
  FunctionComponent,
  HostRoot,
  HostComponent,
  HostHoistable,
  HostSingleton,
  HostText,
  HostPortal,
  DehydratedFragment,
  ActivityComponent,
} from './ReactWorkTags';
import {
  ContentReset,
  NoFlags,
  Hydrating,
  Insertion,
  Placement,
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
import {needsHostUpdate} from './ReactFiberHostUpdate';
import {
  commitHookEffectListMount,
  commitHookEffectListUnmount,
  commitHookLayoutUnmountEffects,
} from './ReactFiberCommitEffects';
import {
  HasEffect as HookHasEffect,
  Insertion as HookInsertion,
  Layout as HookLayout,
} from './ReactHookEffectTags';
import {
  getFiberUpdateQueue,
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
} from './ReactFiberPermanentFiber';
import {captureCommitPhaseError} from './ReactFiberWorkLoop';
import {checkMovedText, trackHostMutation} from './ReactFiberMutationTracking';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {
  commitNewChildToFragmentInstances,
  getParentFragmentInstances,
  isFragmentInstanceHostBoundary,
  isFragmentInstanceParent,
} from './ReactFiberFragmentInstance';

export function commitHostMount(finishedWork: Fiber) {
  const type = finishedWork.elementType;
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
//
// The mutation phase would visit all of their parents only for this flag. So it's gone
// afterwards, except for what else has it, which this returns. The root always keeps it,
// because the end of the commit has to agree with the start about whether anything mutates.
export function commitHostHydratedInstances(parent: Fiber): Flags {
  let remainingFlags: Flags = NoFlags;
  let child = parent.child;
  while (child !== null) {
    if ((child.subtreeFlags & Hydrating) !== NoFlags) {
      child.subtreeFlags =
        (child.subtreeFlags & ~Hydrating) | commitHostHydratedInstances(child);
    }
    if (child.tag === HostComponent && (child.flags & Hydrating) !== NoFlags) {
      commitHostHydratedInstance(child);
      child.flags &= ~Hydrating;
    }
    remainingFlags |= (child.flags | child.subtreeFlags) & Hydrating;
    child = child.sibling;
  }
  return remainingFlags;
}

function commitHostHydratedInstance(finishedWork: Fiber) {
  const type = finishedWork.elementType;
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
): void {
  const {elementType: type, stateNode: instance} = finishedWork;
  try {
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

// Parents and siblings can call these in an effect, so they change before anything else.
export function commitEffectEvents(finishedWork: Fiber): void {
  const updateQueue: FunctionComponentUpdateQueue | null = getFiberUpdateQueue(
    finishedWork,
  ) as any;
  const eventPayloads = updateQueue !== null ? updateQueue.events : null;
  if (eventPayloads !== null) {
    for (let i = 0; i < eventPayloads.length; i++) {
      const {ref, nextImpl} = eventPayloads[i];
      ref.impl = nextImpl;
    }
  }
}

// The same as what the commit phases do for a component with a fiber.
export function commitHookMutationEffects(finishedWork: Fiber): void {
  // Most components only have layout effects. Avoid scanning the entire
  // list twice for insertion effects when none of them changed.
  if ((finishedWork.flags & Insertion) !== NoFlags) {
    commitHookEffectListUnmount(
      HookInsertion | HookHasEffect,
      finishedWork,
      finishedWork.return,
    );
    // TODO: Use a commitHookInsertionUnmountEffects wrapper to record timings.
    commitHookEffectListMount(HookInsertion | HookHasEffect, finishedWork);
  }
  commitHookLayoutUnmountEffects(
    finishedWork,
    finishedWork.return,
    HookLayout | HookHasEffect,
  );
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
      ? fiber.tag === HostSingleton && isSingletonScope(fiber.elementType)
      : false) ||
    fiber.tag === HostPortal
  );
}

// A search can cross several levels before reaching a stable host node.
// A sibling entered from outside shares that target, even if we find it
// inside the sibling. An ancestor we climb out of can have earlier host
// children, so we only remember the placements we skip along the way.
let siblingTargets: Map<Fiber, Instance | null> | null = null;

function getHostSibling(fiber: Fiber): ?Instance {
  if (siblingTargets !== null) {
    const target = siblingTargets.get(fiber);
    if (target !== undefined) {
      return target;
    }
  }
  let visited: Array<Fiber> | null = null;
  let before = null;
  let node: Fiber = fiber;
  let parent: Fiber | null = fiber.return;
  // The parents between a node and the one that has the sibling.
  let parents: Array<Fiber | null> | null = null;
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
        // leaves that parent, it has the same target as the move.
        if ((node.flags & Placement) !== NoFlags) {
          if (nextInsertions[nextInsertions.length - 2] === node) {
            before = nextInsertions[nextInsertions.length - 1];
            break siblings;
          }
          if (siblingTargets !== null) {
            const target = siblingTargets.get(node);
            if (target !== undefined) {
              before = target;
              break siblings;
            }
          }
        }
        if (parents !== null && parents.length > 0) {
          parent = parents.pop() as any;
        } else {
          parent = node.return;
        }
      }
    }
    node = sibling;
    while (true) {
      if ((node.flags & Placement) !== NoFlags) {
        // getInsertionPoint already covers consecutive placements on
        // the same level. Remember those we pass on the way up.
        if (parent !== fiber.return) {
          if (visited === null) {
            visited = [];
          }
          visited.push(node);
        }
        continue siblings;
      }
      if (
        node.tag === HostComponent ||
        node.tag === HostText ||
        node.tag === DehydratedFragment
      ) {
        before = node.stateNode;
        break siblings;
      }
      if (
        supportsSingletons &&
        node.tag === HostSingleton &&
        isSingletonScope(node.elementType)
      ) {
        continue siblings;
      }
      if (siblingTargets !== null) {
        const target = siblingTargets.get(node);
        if (target !== undefined) {
          before = target;
          break siblings;
        }
      }
      if (visited === null) {
        visited = [];
      }
      visited.push(node);
      // A portal has no host children in this parent.
      const child =
        node.tag === HostPortal ? null : getFirstChildInFinishedTree(node);
      if (child === null) {
        continue siblings;
      }
      if (parents === null) {
        parents = [parent];
      } else {
        parents.push(parent);
      }
      parent = node;
      node = child;
    }
  }
  if (visited !== null && visited.length > 1) {
    const targets: Map<Fiber, Instance | null> =
      siblingTargets === null ? new Map() : siblingTargets;
    siblingTargets = targets;
    for (let i = 0; i < visited.length; i++) {
      targets.set(visited[i], before);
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
  if (nextInsertions.length !== 0) {
    nextInsertions.length = 0;
  }
  siblingTargets = null;
  hostAncestors = fragmentAncestors = null;
  previousParent = previousHost = null;
  previousFragmentParent = previousFragments = null;
}

// Siblings added or removed together share their ancestry. Portals
// are host parents, but fragments can have listeners across a portal,
// so the two walks have different stopping points.
let previousParent: Fiber | null = null;
let previousHost: Fiber | null = null;
let previousFragmentParent: Fiber | null = null;
let previousFragments: FragmentParents | null = null;

// Siblings at different depths can have the same host parent or fragment
// listeners. Remember long paths only for this mutation pass. The next
// lookup can stop when it reaches a path we've already followed.
let hostAncestors: Map<Fiber, Fiber | null> | null = null;
let fragmentAncestors: Map<Fiber, Fiber | null> | null = null;

function getMutationAncestor(
  start: Fiber | null,
  fragments: boolean,
): Fiber | null {
  let ancestors = fragments ? fragmentAncestors : hostAncestors;
  let node = start;
  let depth = 0;
  while (
    node !== null &&
    !(fragments
      ? isFragmentInstanceHostBoundary(node) || isFragmentInstanceParent(node)
      : isHostParent(node))
  ) {
    if (ancestors !== null) {
      const ancestor = ancestors.get(node);
      if (ancestor !== undefined) {
        node = ancestor;
        break;
      }
    }
    depth++;
    node = node.return;
  }
  // Keep short paths and ordinary sibling lists allocation-free.
  if (depth > 8) {
    if (ancestors === null) {
      ancestors = new Map();
      if (fragments) {
        fragmentAncestors = ancestors;
      } else {
        hostAncestors = ancestors;
      }
    }
    let parent = start;
    while (parent !== null && depth-- > 0) {
      ancestors.set(parent, node);
      parent = parent.return;
    }
  }
  return node;
}

export function getHostParent(fiber: Fiber | null): Fiber | null {
  if (fiber !== previousParent) {
    previousHost = getMutationAncestor(fiber, false);
    previousParent = fiber;
  }
  return previousHost;
}

function nextFragmentParent(fiber: Fiber): Fiber | null {
  return getMutationAncestor(fiber.return, true);
}

export function getMutationFragments(fiber: Fiber): FragmentParents | null {
  if (fiber.return !== previousFragmentParent) {
    previousFragmentParent = fiber.return;
    previousFragments = getParentFragmentInstances(fiber, nextFragmentParent);
  }
  return previousFragments;
}

export function isHostContainer(hostParent: Fiber): boolean {
  return hostParent.tag === HostRoot || hostParent.tag === HostPortal;
}

// Whether what's inserted was already in the page.
let isMoving = false;

export function skipSingleChildren(node: Fiber): Fiber {
  // A chain of components with a single child inserts just its output.
  // Use the finished tree here since a move can include partial children.
  while (node.tag === FunctionComponent) {
    const only = getFirstChildInFinishedTree(node);
    if (only === null) {
      break;
    }
    if (getSiblingInFinishedTree(only, node) !== null) {
      break;
    }
    node = only;
  }
  return node;
}

function insertOrAppendPlacementNode(
  node: Fiber,
  before: ?Instance,
  hostParent: Fiber,
  parentFragmentInstances: null | FragmentParents,
): void {
  node = skipSingleChildren(node);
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
    if (isSingletonScope(node.elementType)) {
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
  isMoving = finishedWork.alternate !== null;
  if (!supportsMutation) {
    if (!isMoving) {
      commitUninsertedPlacement(finishedWork);
    }
    return;
  }

  const hostParent = getHostParent(finishedWork.return);
  if (hostParent === null) {
    throw new Error(
      'Expected to find a host parent. This error is likely caused by a bug ' +
        'in React. Please file an issue.',
    );
  }
  if (hostParent.tag === HostComponent && hostParent.flags & ContentReset) {
    // Reset the text content of the parent before doing any insertions
    resetTextContent(hostParent.stateNode);
    // Clear ContentReset from the effect tag
    hostParent.flags &= ~ContentReset;
  }
  // Moving a child doesn't change which Fragments observe it. New
  // descendants have already been registered by their own placements.
  const parentFragmentInstances = isMoving
    ? null
    : getMutationFragments(finishedWork);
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
  parentFragmentInstances: FragmentParents,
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

/** @noinline */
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

export function commitHostHydratedBoundary(instance: any, finishedWork: Fiber) {
  const commitHydratedInstanceOfBoundary =
    finishedWork.tag === ActivityComponent
      ? commitHydratedActivityInstance
      : commitHydratedSuspenseInstance;
  try {
    if (__DEV__) {
      runWithFiberInDEV(
        finishedWork,
        commitHydratedInstanceOfBoundary,
        instance,
      );
    } else {
      commitHydratedInstanceOfBoundary(instance);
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
        finishedWork.elementType,
        props,
        singleton,
        permanent,
      );
    } else {
      acquireSingletonInstance(
        finishedWork.elementType,
        props,
        singleton,
        permanent,
      );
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
      releasingWork.elementType,
      releasingWork.memoizedProps,
    );
  } else {
    releaseSingletonInstance(
      releasingWork.stateNode,
      releasingWork.elementType,
      releasingWork.memoizedProps,
    );
  }
}

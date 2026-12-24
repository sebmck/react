/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {
  Container,
  ActivityInstance,
  SuspenseInstance,
} from './ReactFiberConfig';
import type {ActivityState} from './ReactFiberActivityComponent';
import type {SuspenseState} from './ReactFiberSuspenseComponent';

import {
  HostComponent,
  HostHoistable,
  HostSingleton,
  HostRoot,
  HostPortal,
  HostText,
  ActivityComponent,
  SuspenseComponent,
  OffscreenComponent,
} from './ReactWorkTags';
import {NoFlags, Placement, Hydrating} from './ReactFiberFlags';
import {
  getCurrentFiber,
  getPermanentFiber,
  isSameNode,
  getCurrentFirstChild,
  getCurrentSibling,
} from './ReactFiberPermanentFiber';

export function getNearestMountedFiber(fiberToFind: Fiber): null | Fiber {
  const fiber = getPermanentFiber(fiberToFind);
  let node = fiber;
  let nearestMounted: null | Fiber = fiber;
  // If there is no alternate, this might be a new tree that isn't inserted
  // yet. If it is, then it will have a pending insertion effect on it.
  let nextNode: Fiber = node;
  while (nextNode && !nextNode.alternate) {
    node = nextNode;
    if ((node.flags & (Placement | Hydrating)) !== NoFlags) {
      // This is an insertion or in-progress hydration. The nearest possible
      // mounted fiber is the parent but we need to continue to figure out
      // if that one is still mounted.
      nearestMounted = node.return;
    }
    // $FlowFixMe[incompatible-type] we bail out when we get a null
    nextNode = node.return;
  }
  // After we've reached an alternate, go the rest of the way to see if the
  // tree is still mounted. If it's not, its return pointer will be disconnected.
  while (node.return) {
    node = node.return;
  }
  if (node.tag === HostRoot) {
    // TODO: Check if this was a nested HostRoot when used with
    // renderContainerIntoSubtree.
    // Callers compare this with the fiber that they passed.
    return nearestMounted === fiber ? fiberToFind : nearestMounted;
  }
  // If we didn't hit the root, that means that we're in an disconnected tree
  // that has been unmounted.
  return null;
}

export function getSuspenseInstanceFromFiber(
  fiber: Fiber,
): null | SuspenseInstance {
  if (fiber.tag === SuspenseComponent) {
    let suspenseState: SuspenseState | null = fiber.memoizedState;
    if (suspenseState === null) {
      const current = fiber.alternate;
      if (current !== null) {
        suspenseState = current.memoizedState;
      }
    }
    if (suspenseState !== null) {
      return suspenseState.dehydrated;
    }
  }
  return null;
}

export function getActivityInstanceFromFiber(
  fiber: Fiber,
): null | ActivityInstance {
  if (fiber.tag === ActivityComponent) {
    let activityState: ActivityState | null = fiber.memoizedState;
    if (activityState === null) {
      const current = fiber.alternate;
      if (current !== null) {
        activityState = current.memoizedState;
      }
    }
    if (activityState !== null) {
      return activityState.dehydrated;
    }
  }
  // TODO: Implement this on ActivityComponent.
  return null;
}

export function getContainerFromFiber(fiber: Fiber): null | Container {
  return fiber.tag === HostRoot
    ? (fiber.stateNode.containerInfo as Container)
    : null;
}

/** @noinline */
export function findCurrentFiberUsingSlowPath(
  fiberToFind: Fiber,
): Fiber | null {
  const permanent = getPermanentFiber(fiberToFind);
  const nearestMounted = getNearestMountedFiber(permanent);
  if (nearestMounted === null) {
    throw new Error('Unable to find node on an unmounted component.');
  }
  return nearestMounted === permanent ? getCurrentFiber(permanent) : null;
}

export function findCurrentHostFiber(parent: Fiber): Fiber | null {
  const currentParent = findCurrentFiberUsingSlowPath(parent);
  return currentParent !== null
    ? findCurrentHostFiberImpl(currentParent)
    : null;
}

function findCurrentHostFiberImpl(node: Fiber): Fiber | null {
  // Next we'll drill down this component to find the first HostComponent/Text.
  const tag = node.tag;
  if (
    tag === HostComponent ||
    tag === HostHoistable ||
    tag === HostSingleton ||
    tag === HostText
  ) {
    return node;
  }

  let child = getCurrentFirstChild(node);
  while (child !== null) {
    const match = findCurrentHostFiberImpl(child);
    if (match !== null) {
      return match;
    }
    child = getCurrentSibling(child);
  }

  return null;
}

export function findCurrentHostFiberWithNoPortals(parent: Fiber): Fiber | null {
  const currentParent = findCurrentFiberUsingSlowPath(parent);
  return currentParent !== null
    ? findCurrentHostFiberWithNoPortalsImpl(currentParent)
    : null;
}

function findCurrentHostFiberWithNoPortalsImpl(node: Fiber): Fiber | null {
  // Next we'll drill down this component to find the first HostComponent/Text.
  const tag = node.tag;
  if (
    tag === HostComponent ||
    tag === HostHoistable ||
    tag === HostSingleton ||
    tag === HostText
  ) {
    return node;
  }

  let child = getCurrentFirstChild(node);
  while (child !== null) {
    if (child.tag !== HostPortal) {
      const match = findCurrentHostFiberWithNoPortalsImpl(child);
      if (match !== null) {
        return match;
      }
    }
    child = getCurrentSibling(child);
  }

  return null;
}

export function doesFiberContain(
  parentFiber: Fiber,
  childFiber: Fiber,
): boolean {
  let node: null | Fiber = childFiber;
  while (node !== null) {
    if (isSameNode(node, parentFiber)) {
      return true;
    }
    node = node.return;
  }
  return false;
}

export function traverseFragmentInstancesAndTextInstances<A>(
  fragmentFiber: Fiber,
  fn: (Fiber, A) => boolean,
  a: A,
): void {
  traverseVisibleHostNodes(getCurrentFirstChild(fragmentFiber), false, child =>
    fn(child, a),
  );
}

// Calls a function with each host node, until it returns true.
export function traverseVisibleHostNodes(
  child: Fiber | null,
  searchWithinHosts: boolean,
  fn: Fiber => boolean,
  fragmentPath?: Array<Fiber>,
): boolean {
  while (child !== null) {
    const {tag} = child;
    const hidden = tag === OffscreenComponent && child.memoizedState !== null;
    // For an empty fragment, consume the path as we encounter it. Its
    // visible neighbors surround the entire subtree if an ancestor hides it.
    if (
      fragmentPath !== undefined &&
      fragmentPath.length !== 0 &&
      isSameNode(child, fragmentPath[fragmentPath.length - 1])
    ) {
      if (hidden) {
        fragmentPath.length = 0;
      } else {
        fragmentPath.pop();
      }
    }
    const isHost = tag === HostComponent || tag === HostSingleton;
    if (
      ((isHost || tag === HostText) && fn(child)) ||
      ((searchWithinHosts || !isHost) &&
        !hidden &&
        traverseVisibleHostNodes(
          getCurrentFirstChild(child),
          searchWithinHosts,
          fn,
          fragmentPath,
        ))
    ) {
      return true;
    }
    child = getCurrentSibling(child);
  }
  return false;
}

export function getFragmentParentInstanceOrContainerFiber(
  fiber: Fiber,
): null | Fiber {
  let parent = fiber.return;
  while (parent !== null) {
    if (
      parent.tag === HostRoot ||
      parent.tag === HostComponent ||
      parent.tag === HostSingleton
    ) {
      return parent;
    }
    parent = parent.return;
  }

  return null;
}

// The closest host nodes before and after a fragment that has none itself.
export function getFragmentInstanceOrTextInstanceSiblings(
  fiber: Fiber,
): [Fiber | null, Fiber | null] {
  let previous: Fiber | null = null;
  let next: Fiber | null = null;
  const parentHostFiber = getFragmentParentInstanceOrContainerFiber(fiber);
  if (parentHostFiber !== null) {
    const path = getPathToAncestor(fiber, parentHostFiber);
    traverseVisibleHostNodes(
      getCurrentFirstChild(parentHostFiber),
      false,
      child => {
        if (path.length === 0) {
          next = child;
          return true;
        }
        previous = child;
        return false;
      },
      path,
    );
  }
  return [previous, next];
}

function getPathToAncestor(fiber: Fiber, ancestor: Fiber | null): Array<Fiber> {
  const path: Array<Fiber> = [];
  let node: Fiber | null = fiber;
  while (node !== null && node !== ancestor) {
    path.push(node);
    node = node.return;
  }
  return path;
}

// Less than 0 if the other one comes first, also if it's a parent of this one. More than 0
// if it comes later or is inside of this one. NaN if that can't be said, because it's hidden
// or in another tree.
export function compareTreePosition(fiber: Fiber, otherFiber: Fiber): number {
  const path = getPathToAncestor(fiber, null).reverse();
  const otherPath = getPathToAncestor(otherFiber, null).reverse();
  let i = 0;
  while (
    i < path.length &&
    i < otherPath.length &&
    isSameNode(path[i], otherPath[i])
  ) {
    i++;
  }
  if (i === 0) {
    return NaN;
  }
  for (let j = i; j < otherPath.length; j++) {
    const node = otherPath[j];
    if (node.tag === OffscreenComponent && node.memoizedState !== null) {
      return NaN;
    }
  }
  return i < path.length && i < otherPath.length
    ? otherPath[i].index - path[i].index
    : otherPath.length - path.length;
}

/**
 * Return the lowest common ancestor of A and B, or null if they are in
 * different trees.
 */
export function getLowestCommonAncestor(
  instA: Fiber,
  instB: Fiber,
  getParent: (inst: Fiber | null) => Fiber | null,
): Fiber | null {
  let nodeA: null | Fiber = instA;
  let nodeB: null | Fiber = instB;
  let depthA = 0;
  for (let tempA: null | Fiber = nodeA; tempA; tempA = getParent(tempA)) {
    depthA++;
  }
  let depthB = 0;
  for (let tempB: null | Fiber = nodeB; tempB; tempB = getParent(tempB)) {
    depthB++;
  }

  // If A is deeper, crawl up.
  while (depthA - depthB > 0) {
    nodeA = getParent(nodeA);
    depthA--;
  }

  // If B is deeper, crawl up.
  while (depthB - depthA > 0) {
    nodeB = getParent(nodeB);
    depthB--;
  }

  // Walk in lockstep until we find a match.
  let depth = depthA;
  while (depth--) {
    if (
      nodeA === nodeB ||
      (nodeA !== null && nodeB !== null && isSameNode(nodeA, nodeB))
    ) {
      return nodeA;
    }
    nodeA = getParent(nodeA);
    nodeB = getParent(nodeB);
  }
  return null;
}

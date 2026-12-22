/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {Container, HostContext, Instance} from './ReactFiberConfig';
import type {FunctionComponentUpdateQueue} from './ReactFiberHooks';
import type {Lanes} from './ReactFiberLane';
import type {Flags} from './ReactFiberFlags';

import {enableProfilerTimer} from 'shared/ReactFeatureFlags';
import {REACT_ELEMENT_TYPE} from 'shared/ReactSymbols';

import {runWithFiberInDEV} from './ReactCurrentFiber';
import {
  mountChildFibers,
  resetChildReconcilerOnUnwind,
} from './ReactChildFiber';
import {
  Added,
  MAX_COMPARED_DEPTH,
  canAddElement,
  needsFiberToAdd,
  forEachDirectUpdate,
  getComparedDepth,
  isText,
  setComparedDepth,
} from './ReactFiberDirectUpdates';
import {createFiberFromElement, createFiberFromText} from './ReactFiber';
import {
  commitMutationEffectsOfMount,
  commitHostRemoveChild,
  insertDirectly,
} from './ReactFiberCommitHostEffects';
import {
  commitDirectDeletion,
  detachFiberAfterEffects,
} from './ReactFiberCommitWork';
import {
  appendInitialChild,
  createInstance,
  createTextInstance,
  finalizeInitialChildren,
  getChildHostContext,
  isHostHoistableType,
  maySuspendCommit,
  shouldSetTextContent,
  supportsResources,
} from './ReactFiberConfig';
import {
  Callback,
  NoFlags,
  Ref,
  RefStatic,
  StaticMask,
  Update,
} from './ReactFiberFlags';
import {getHostContext, getRootHostContainer} from './ReactFiberHostContext';
import {
  finishEarlyMount,
  forgetMounts,
  isEarlyRenderedType,
  keepMounts,
  mountEarly,
  takeMount,
} from './ReactFiberEarlyRender';
import {NoLanes} from './ReactFiberLane';
import {
  NoPlainNodes,
  hasPlainChildren,
  mountPlainChildren,
  plainNodeCount,
} from './ReactFiberPlainElements';
import {NoMode, ProfileMode, StrictEffectsMode} from './ReactTypeOfMode';
import {
  ActivityComponent,
  ClassComponent,
  ContextConsumer,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostText,
  MemoComponent,
  Mode,
  OffscreenComponent,
  SimpleMemoComponent,
  SuspenseComponent,
} from './ReactWorkTags';

// Things like `{isOpen ? <b>open</b> : null}` add or remove an element in an update.
// If it's only made of elements, text and components, that's all there is to do. So it
// doesn't
// need fibers for the elements around it. The new ones are created while comparing,
// and added to the permanent tree and the page when that commits.

// The element that has the DOM nodes of these children. It has to be inside of the one
// with the list. Everything in there is in the permanent tree, so that's where to find
// what comes after them. Further up, this commit may have changed it.
export function getHostParentInList(
  parent: Fiber,
  parentWithFiber: Fiber | null,
): Fiber | null {
  let node: Fiber | null = parent;
  while (node !== null && node !== parentWithFiber) {
    switch (node.tag) {
      case HostComponent:
        return node;
      case FunctionComponent:
      case SimpleMemoComponent:
      case MemoComponent:
      case ForwardRef:
      case ClassComponent:
      case Fragment:
      case ContextProvider:
      case ContextConsumer:
      case Mode:
      case SuspenseComponent:
      case ActivityComponent:
      case OffscreenComponent:
        node = node.return;
        break;
      default:
        return null;
    }
  }
  return null;
}

function hasEffects(fiber: Fiber): boolean {
  const updateQueue: FunctionComponentUpdateQueue | null =
    fiber.updateQueue as any;
  return updateQueue !== null && updateQueue.lastEffect !== null;
}

export type RemovalKind = 0 | 1 | 2;
export const CannotRemove = 0;
export const CanRemove = 1;
export const CanRemoveWithEffects = 2;

// Whether something can be removed without a fiber around it, and whether something has
// to be told about it.
export function getRemovalKind(fiber: Fiber): RemovalKind {
  if ((fiber.lanes | fiber.childLanes) !== NoLanes) {
    // Its parents have to forget these updates.
    return CannotRemove;
  }
  let kind: RemovalKind =
    fiber.ref !== null || (fiber.flags & StaticMask) !== NoFlags
      ? CanRemoveWithEffects
      : CanRemove;
  switch (fiber.tag) {
    case HostText:
    case MemoComponent:
    case ContextProvider:
    case ContextConsumer:
    case Mode:
      break;
    case Fragment:
      if (fiber.ref !== null) {
        return CannotRemove;
      }
      break;
    case HostComponent:
      if (fiber.memoizedState !== null) {
        return CannotRemove;
      }
      break;
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
      if (hasEffects(fiber)) {
        kind = CanRemoveWithEffects;
      }
      break;
    case ClassComponent:
      kind = CanRemoveWithEffects;
      break;
    default:
      return CannotRemove;
  }
  let child = fiber.child;
  while (child !== null) {
    const childKind = getRemovalKind(child);
    if (childKind === CannotRemove) {
      return CannotRemove;
    }
    if (childKind === CanRemoveWithEffects) {
      kind = CanRemoveWithEffects;
    }
    child = child.sibling;
  }
  return kind;
}

export function getFlagsOfTree(fiber: Fiber): Flags {
  return fiber.flags | fiber.subtreeFlags;
}

// The host context inside of an element that has no fiber in this render. The stack
// only has the one of the parent that does.
function getHostContextInside(
  element: Fiber,
  parentWithFiber: Fiber,
): HostContext {
  const types = [];
  let node: Fiber | null = element;
  while (node !== null && node !== parentWithFiber) {
    if (node.tag === HostComponent) {
      types.push(node.type);
    }
    node = node.return;
  }
  let context = getHostContext();
  while (types.length > 0) {
    context = getChildHostContext(context, types.pop() as any);
  }
  return context;
}

function appendToInstance(instance: Instance, node: Fiber | null): void {
  let child = node;
  while (child !== null) {
    if (child.tag === Fragment || isEarlyRenderedType(child)) {
      appendToInstance(instance, child.child);
    } else {
      appendInitialChild(instance, child.stateNode);
    }
    child = child.sibling;
  }
}

// Creates the children of a new fiber. Returns false if it's made of anything else than
// elements, text and components. Its instances are created later, once it's sure that
// nothing next to it needs a fiber, or they would all be created again.
function mount(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  const depth = getComparedDepth();
  if (depth >= MAX_COMPARED_DEPTH) {
    return false;
  }
  setComparedDepth(depth + 1);
  if (!mountNode(fiber, hostContext, container, renderLanes)) {
    return false;
  }
  setComparedDepth(depth);
  let node = fiber.child;
  let subtreeFlags: Flags = NoFlags;
  while (node !== null) {
    subtreeFlags |= getFlagsOfTree(node);
    node = node.sibling;
  }
  fiber.subtreeFlags = subtreeFlags;
  if (enableProfilerTimer && (fiber.mode & ProfileMode) !== NoMode) {
    const ownDuration = isEarlyRenderedType(fiber)
      ? (fiber.selfBaseDuration as any)
      : 0;
    let duration = ownDuration;
    let child = fiber.child;
    while (child !== null) {
      duration += child.actualDuration as any;
      child = child.sibling;
    }
    fiber.actualDuration = fiber.treeBaseDuration = duration;
  }
  return true;
}

function mountNode(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  const props = fiber.pendingProps;
  fiber.memoizedProps = props;
  if (!isEarlyRenderedType(fiber)) {
    fiber.flags = NoFlags;
  }
  if (fiber.ref !== null) {
    if (__DEV__ && (fiber.mode & StrictEffectsMode) !== NoMode) {
      // It's attached twice when it mounts.
      return false;
    }
    if (fiber.tag === HostComponent) {
      fiber.flags = Ref | RefStatic;
    } else if (fiber.tag !== ClassComponent) {
      return false;
    }
  }
  switch (fiber.tag) {
    case HostText:
      return true;
    case Fragment:
      return mountChildren(fiber, props, hostContext, container, renderLanes);
    case ClassComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case ContextConsumer:
    case MemoComponent: {
      const render = mountEarly(fiber, renderLanes);
      if (fiber.ref !== null) {
        fiber.flags |= Ref | RefStatic;
      }
      return (
        render !== null &&
        mountChildren(
          fiber,
          render.children,
          hostContext,
          container,
          renderLanes,
        )
      );
    }
    case HostComponent: {
      const type = fiber.type;
      if (
        !canAddElement() ||
        // Its tag comes from the host context of the closest parent with a fiber. But
        // in here, it can be one that's hoisted, like a title in a foreignObject.
        (supportsResources && isHostHoistableType(type, props, hostContext)) ||
        maySuspendCommit(type, props) ||
        (!shouldSetTextContent(type, props) &&
          !mountPlain(fiber) &&
          !mountChildren(
            fiber,
            props.children,
            getChildHostContext(hostContext, type),
            container,
            renderLanes,
          ))
      ) {
        return false;
      }
      return true;
    }
    default:
      return false;
  }
}

// Everything in it is created at once, so that has to fit in what this render can add.
function mountPlain(fiber: Fiber): boolean {
  if (
    hasPlainChildren(fiber.type, fiber.pendingProps) &&
    canAddElement(plainNodeCount)
  ) {
    fiber.updateQueue = NoPlainNodes;
    return true;
  }
  return false;
}

function createInstances(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
): void {
  if (fiber.tag === HostText) {
    fiber.stateNode = createTextInstance(
      fiber.pendingProps,
      container,
      hostContext,
      fiber,
    );
    return;
  }
  const isElement = fiber.tag === HostComponent;
  let child = fiber.child;
  if (child !== null) {
    const childContext = isElement
      ? getChildHostContext(hostContext, fiber.type)
      : hostContext;
    let subtreeFlags: Flags = NoFlags;
    while (child !== null) {
      if (__DEV__) {
        runWithFiberInDEV(
          child,
          createInstances,
          child,
          childContext,
          container,
        );
      } else {
        createInstances(child, childContext, container);
      }
      subtreeFlags |= getFlagsOfTree(child);
      child = child.sibling;
    }
    fiber.subtreeFlags = subtreeFlags;
  }
  if (isElement) {
    const {type, pendingProps: props} = fiber;
    const instance = createInstance(type, props, container, hostContext, fiber);
    appendToInstance(instance, fiber.child);
    if (fiber.updateQueue !== null) {
      fiber.updateQueue = mountPlainChildren(
        fiber,
        instance,
        getChildHostContext(hostContext, type),
        false,
      );
    }
    fiber.stateNode = instance;
    if (finalizeInitialChildren(instance, type, props, hostContext)) {
      // There's more to do once it's on the page, like to focus it.
      fiber.flags |= Update;
    }
  }
}

// Called when everything in a list is known. Returns false if some of it couldn't be
// created. The parents of that need a fiber then, see needsFiberToAdd.
export function createAddedInstances(workInProgress: Fiber): boolean {
  const parentWithFiber: Fiber = workInProgress.alternate as any;
  const container = getRootHostContainer();
  let previousParent: Fiber | null = null;
  let hostContext: HostContext = null as any;
  let didCreateAll = true;
  forEachDirectUpdate(workInProgress, (added, parent, work, change) => {
    if (change !== Added) {
      return;
    }
    if (parent !== previousParent) {
      previousParent = parent;
      hostContext = getHostContextInside(parent, parentWithFiber);
    }
    try {
      if (__DEV__) {
        runWithFiberInDEV(
          added,
          createInstances,
          added,
          hostContext,
          container,
        );
      } else {
        createInstances(added, hostContext, container);
      }
    } catch {
      // It throws again when it renders with a fiber.
      needsFiberToAdd.add(parent);
      didCreateAll = false;
    }
    if ((getFlagsOfTree(added) & Update) !== NoFlags) {
      workInProgress.flags |= Callback;
    }
  });
  return didCreateAll;
}

function mountChildren(
  fiber: Fiber,
  children: any,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  let child = mountChildFibers(fiber, null, children, NoLanes);
  fiber.child = child;
  while (child !== null) {
    if (
      !(__DEV__
        ? runWithFiberInDEV(
            child,
            mount,
            child,
            hostContext,
            container,
            renderLanes,
          )
        : mount(child, hostContext, container, renderLanes))
    ) {
      return false;
    }
    child = child.sibling;
  }
  return true;
}

// Returns null if it needs more than that.
export function createDirectly(
  parent: Fiber,
  nextChild: any,
  index: number,
  parentWithFiber: Fiber,
  renderLanes: Lanes,
  // Components have to wait if one before them does, so that they render in order.
  canRenderNow: boolean,
): Fiber | null {
  let fiber;
  if (isText(nextChild)) {
    // eslint-disable-next-line react-internal/safe-string-coercion
    fiber = createFiberFromText('' + nextChild, parent.mode, NoLanes);
  } else if (
    nextChild.$$typeof === REACT_ELEMENT_TYPE &&
    (typeof nextChild.type === 'string' || canRenderNow) &&
    (!__DEV__ || nextChild._debugInfo == null)
  ) {
    fiber =
      takeMount(nextChild, parent.mode, NoLanes) ||
      createFiberFromElement(nextChild, parent.mode, NoLanes);
    const ref = nextChild.props.ref;
    fiber.ref = ref !== undefined ? ref : null;
  } else {
    return null;
  }
  fiber.return = parent;
  fiber.index = index;
  const hostContext = getHostContextInside(parent, parentWithFiber);
  const container = getRootHostContainer();
  let didMount = false;
  const depth = getComparedDepth();
  try {
    didMount = __DEV__
      ? runWithFiberInDEV(
          fiber,
          mount,
          fiber,
          hostContext,
          container,
          renderLanes,
        )
      : mount(fiber, hostContext, container, renderLanes);
  } catch {
    // It throws again when it renders with a fiber.
  }
  setComparedDepth(depth);
  if (!didMount) {
    // It may still have the promises that it unwrapped, for a next attempt. But the one
    // that comes next is for something else.
    resetChildReconcilerOnUnwind();
    keepMounts(fiber);
    return null;
  }
  return fiber;
}

function finishMount(fiber: Fiber): void {
  finishEarlyMount(fiber);
  let child = fiber.child;
  while (child !== null) {
    finishMount(child);
    child = child.sibling;
  }
}

function removeHostNodes(parent: Fiber, fiber: Fiber, hostParent: Fiber): void {
  if (fiber.tag === HostComponent || fiber.tag === HostText) {
    commitHostRemoveChild(fiber, parent, hostParent.stateNode, fiber.stateNode);
    return;
  }
  let child = fiber.child;
  while (child !== null) {
    removeHostNodes(parent, child, hostParent);
    child = child.sibling;
  }
}

function detachTree(fiber: Fiber): void {
  let child = fiber.child;
  while (child !== null) {
    const sibling = child.sibling;
    detachTree(child);
    child = sibling;
  }
  detachFiberAfterEffects(fiber);
}

// DevTools looks at what was removed when it's told about the commit.
const removedTrees: Array<Fiber> = [];

// Called after everything has seen the commit.
export function detachRemovedTrees(): void {
  previousSiblings.clear();
  forgetMounts();
  while (removedTrees.length > 0) {
    detachTree(removedTrees.pop() as any);
  }
}

function addToTreeDuration(
  parent: Fiber,
  parentWithFiber: Fiber | null,
  duration: number,
): void {
  let node: Fiber | null = parent;
  while (node !== null && node !== parentWithFiber) {
    (node as any).treeBaseDuration += duration;
    node = node.return;
  }
}

// By parent, the child that's before the last one that was added or removed. They're in
// order, so a long list isn't searched from the start each time. What's inside of its
// children is added and removed in between.
const previousSiblings: Map<Fiber, Fiber | null> = new Map();

function getChildBefore(parent: Fiber, index: number): Fiber | null {
  const previous = previousSiblings.get(parent);
  let before = previous != null && previous.index < index ? previous : null;
  let child = before !== null ? before.sibling : parent.child;
  while (child !== null && child.index < index) {
    before = child;
    child = child.sibling;
  }
  return before;
}

export function commitRemoved(
  removed: Fiber,
  parent: Fiber,
  parentWithFiber: Fiber | null,
): void {
  const before = getChildBefore(parent, removed.index);
  if (before === null) {
    parent.child = removed.sibling;
  } else {
    before.sibling = removed.sibling;
  }
  previousSiblings.set(parent, before);
  if (enableProfilerTimer && (parent.mode & ProfileMode) !== NoMode) {
    addToTreeDuration(
      parent,
      parentWithFiber,
      -(removed.treeBaseDuration as any),
    );
  }
  if (getRemovalKind(removed) === CanRemove) {
    const hostParent: Fiber = getHostParentInList(
      parent,
      parentWithFiber,
    ) as any;
    removeHostNodes(parent, removed, hostParent);
  } else {
    // It has effects, or got an update since it rendered.
    commitDirectDeletion(removed, parent);
  }
  removedTrees.push(removed);
}

export function commitAdded(
  added: Fiber,
  parent: Fiber,
  parentWithFiber: Fiber | null,
): void {
  finishMount(added);
  const flags = getFlagsOfTree(added);
  if ((flags & Update) !== NoFlags) {
    commitMutationEffectsOfMount(added);
  }
  const staticFlags = flags & StaticMask;
  if (staticFlags !== NoFlags) {
    let node: Fiber | null = parent;
    while (node !== null && node !== parentWithFiber) {
      node.subtreeFlags |= staticFlags;
      node = node.return;
    }
  }
  if (enableProfilerTimer && (parent.mode & ProfileMode) !== NoMode) {
    addToTreeDuration(parent, parentWithFiber, added.treeBaseDuration as any);
  }
  const before = getChildBefore(parent, added.index);
  if (before === null) {
    added.sibling = parent.child;
    parent.child = added;
  } else {
    added.sibling = before.sibling;
    before.sibling = added;
  }
  previousSiblings.set(parent, added);
  const hostParent: Fiber = getHostParentInList(parent, parentWithFiber) as any;
  insertDirectly(added, parent, hostParent);
}

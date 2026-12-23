/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';
import type {Container, HostContext} from './ReactFiberConfig';
import type {Lanes} from './ReactFiberLane';
import type {Flags} from './ReactFiberFlags';
import type {ListedUpdate} from './ReactFiberDirectUpdates';

import {enableProfilerTimer} from 'shared/ReactFeatureFlags';
import {REACT_ELEMENT_TYPE, REACT_PORTAL_TYPE} from 'shared/ReactSymbols';

import {runWithFiberInDEV} from './ReactCurrentFiber';

import {
  mountChildFibers,
  resetChildReconcilerOnUnwind,
} from './ReactChildFiber';
import {
  Added,
  canAddElement,
  needsFiberToAdd,
  isText,
} from './ReactFiberDirectUpdates';
import {commitHostPlacement} from './ReactFiberCommitHostEffects';
import {
  createOffscreenInstance,
  startsWithContent,
} from './ReactFiberBeginWork';
import {
  createFiberFromElement,
  createFiberFromOffscreen,
  createFiberFromPortal,
  createFiberFromText,
} from './ReactFiber';
import {
  commitDirectDeletion,
  commitDirectPlacement,
  detachFiberAfterEffects,
} from './ReactFiberCommitWork';
import {
  createInstance,
  createTextInstance,
  finalizeInitialChildren,
  getChildHostContext,
  isHostHoistableType,
  maySuspendCommit,
  preparePortalMount,
  shouldSetTextContent,
  supportsResources,
} from './ReactFiberConfig';
import {
  LayoutStatic,
  NoFlags,
  PassiveStatic,
  Placement,
  PortalStatic,
  Ref,
  RefStatic,
  StaticMask,
  Update,
} from './ReactFiberFlags';
import {appendAllChildren} from './ReactFiberCompleteWork';
import {
  getHostContext,
  getRootHostContainer,
  replaceHostContainer,
  restoreHostContainer,
} from './ReactFiberHostContext';
import {
  finishEarlyMount,
  isEarlyRenderedType,
  keepMounts,
  mountEarly,
  takeMount,
} from './ReactFiberEarlyRender';
import {isCurrentTreeHidden} from './ReactFiberHiddenContext';
import {NoLanes} from './ReactFiberLane';
import {
  OffscreenPassiveEffectsConnected,
  OffscreenVisible,
} from './ReactFiberOffscreenComponent';
import {popProvider, pushProvider} from './ReactFiberNewContext';
import {getProfilerTime} from './ReactProfilerTimer';
import {canPauseRender} from './ReactFiberWorkLoop';
import {NoMode, ProfileMode, StrictEffectsMode} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextConsumer,
  ContextProvider,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostPortal,
  HostSingleton,
  HostText,
  MemoComponent,
  Mode,
  OffscreenComponent,
  SimpleMemoComponent,
  SuspenseComponent,
} from './ReactWorkTags';

// Things like `{isOpen ? <b>open</b> : null}` add or remove an element in an update.
// If it's only made of elements, text and components, that's all there is to do. So it
// doesn't need fibers for the elements around it. The new ones are created while
// comparing, and added to the permanent tree and the page when that commits.

// Whether something can be removed without a fiber around it.
export function canRemoveTree(fiber: Fiber): boolean {
  if ((fiber.lanes | fiber.childLanes) !== NoLanes) {
    // Its parents have to forget these updates.
    return false;
  }
  switch (fiber.tag) {
    case HostText:
    case MemoComponent:
    case ContextProvider:
    case ContextConsumer:
    case Mode:
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
    case ClassComponent:
      break;
    case HostPortal:
    case SuspenseComponent:
    case OffscreenComponent:
      if (
        // It's often a whole page that another one replaces. That one doesn't fit between
        // two pauses, and would need fibers in the end.
        canPauseRender() ||
        // It shows its fallback, or it's hidden.
        (fiber.tag !== HostPortal && fiber.memoizedState !== null)
      ) {
        return false;
      }
      break;
    case Fragment:
      if (fiber.ref !== null) {
        return false;
      }
      break;
    case HostComponent:
      if (fiber.memoizedState !== null) {
        return false;
      }
      break;
    default:
      return false;
  }
  let child = fiber.child;
  while (child !== null) {
    if (!canRemoveTree(child)) {
      return false;
    }
    child = child.sibling;
  }
  return true;
}

export function getFlagsOfTree(fiber: Fiber): Flags {
  return fiber.flags | fiber.subtreeFlags;
}

// The host context inside of an element that has no fiber in this render. The stack
// only has the one of the parent that does.
export function getHostContextInside(
  node: Fiber | null,
  parentWithFiber: Fiber,
): HostContext {
  if (node === null || node === parentWithFiber) {
    return getHostContext();
  }
  const context = getHostContextInside(node.return, parentWithFiber);
  return node.tag === HostComponent || node.tag === HostSingleton
    ? getChildHostContext(context, node.type)
    : context;
}

// The closest portal around something that's added, if it has no fiber in this render either.
export function getPortalAround(
  node: Fiber | null,
  parentWithFiber: Fiber,
): Fiber | null {
  while (node !== null && node !== parentWithFiber) {
    if (node.tag === HostPortal) {
      return node;
    }
    node = node.return;
  }
  return null;
}

// This is recursive, but a tree can be deeper than the stack. What's deeper gets fibers.
const MAX_MOUNTED_DEPTH = 100;
let mountedDepth: number = 0;

// Creates the children of a new fiber. Returns false if it's made of anything else than
// elements, text and components. Its instances are created later, once it's sure that
// nothing next to it needs a fiber, or they would all be created again.
function mount(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  if (mountedDepth >= MAX_MOUNTED_DEPTH) {
    return false;
  }
  mountedDepth++;
  if (enableProfilerTimer && (fiber.mode & ProfileMode) !== NoMode) {
    // If it's a component, it sets this again when it renders.
    fiber.actualStartTime = getProfilerTime();
  }
  if (!mountNode(fiber, hostContext, container, renderLanes)) {
    return false;
  }
  mountedDepth--;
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

// Components have to wait if one before them does, so that they render in order. The same
// goes for those in new elements.
let canMountComponents = true;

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
    case ContextProvider: {
      if (__DEV__ && !('value' in props)) {
        // The normal way to mount it warns about this.
        return false;
      }
      const context: ReactContext<any> = fiber.type;
      try {
        pushProvider(fiber, context, props);
        return mountChildren(
          fiber,
          props.children,
          hostContext,
          container,
          renderLanes,
        );
      } finally {
        popProvider(context, fiber);
      }
    }
    case ClassComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case ContextConsumer:
    case MemoComponent: {
      if (!canMountComponents) {
        return false;
      }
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
      return mountRareNode(fiber, hostContext, container, renderLanes);
  }
}

// Most updates don't add these, so browsers don't have to compile this for them.
/** @noinline */
function mountRareNode(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
  renderLanes: Lanes,
): boolean {
  if (canPauseRender()) {
    // See canRemoveTree.
    return false;
  }
  const props = fiber.pendingProps;
  switch (fiber.tag) {
    case HostPortal: {
      const outside = replaceHostContainer(fiber);
      try {
        if (
          !mountChildren(
            fiber,
            props,
            getHostContext(),
            getRootHostContainer(),
            renderLanes,
          )
        ) {
          return false;
        }
      } finally {
        restoreHostContainer(outside);
      }
      // They aren't added together with what's around the portal.
      let child = fiber.child;
      while (child !== null) {
        child.flags |= Placement;
        child = child.sibling;
      }
      fiber.flags = PortalStatic;
      return true;
    }
    case SuspenseComponent: {
      if (!startsWithContent(fiber)) {
        return false;
      }
      // If something in it suspends, this isn't enough, and it gets its fibers.
      const content = createFiberFromOffscreen(
        {mode: 'visible', children: props.children},
        fiber.mode,
        NoLanes,
        null,
      );
      content.return = fiber;
      fiber.child = content;
      return mount(content, hostContext, container, renderLanes);
    }
    case OffscreenComponent: {
      if (isCurrentTreeHidden()) {
        return false;
      }
      fiber.flags = LayoutStatic | PassiveStatic;
      fiber.stateNode = createOffscreenInstance(
        OffscreenVisible | OffscreenPassiveEffectsConnected,
      );
      return mountChildren(
        fiber,
        props.children,
        hostContext,
        container,
        renderLanes,
      );
    }
    default:
      return false;
  }
}

function createInstancesOfChildren(
  fiber: Fiber,
  hostContext: HostContext,
  container: Container,
): void {
  let subtreeFlags: Flags = NoFlags;
  let child = fiber.child;
  while (child !== null) {
    if (__DEV__) {
      runWithFiberInDEV(child, createInstances, child, hostContext, container);
    } else {
      createInstances(child, hostContext, container);
    }
    subtreeFlags |= getFlagsOfTree(child);
    child = child.sibling;
  }
  fiber.subtreeFlags = subtreeFlags;
}

/** @noinline */
function createInstancesInPortal(portal: Fiber): void {
  const outside = replaceHostContainer(portal);
  try {
    createInstancesOfChildren(portal, getHostContext(), getRootHostContainer());
  } finally {
    restoreHostContainer(outside);
  }
  preparePortalMount(portal.stateNode.containerInfo);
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
  if (fiber.tag === HostPortal) {
    createInstancesInPortal(fiber);
    return;
  }
  const isElement = fiber.tag === HostComponent;
  createInstancesOfChildren(
    fiber,
    isElement && fiber.child !== null
      ? getChildHostContext(hostContext, fiber.type)
      : hostContext,
    container,
  );
  if (isElement) {
    const {type, pendingProps: props} = fiber;
    const instance = createInstance(type, props, container, hostContext, fiber);
    appendAllChildren(instance, fiber, false, false);
    fiber.stateNode = instance;
    if (finalizeInitialChildren(instance, type, props, hostContext)) {
      // There's more to do once it's on the page, like to focus it.
      fiber.flags |= Update;
    }
  }
}

// Called when everything in a list is known. Returns false if some of it couldn't be
// created. The parents of that need a fiber then, see needsFiberToAdd.
// Returns the flags of what was added, or null if something threw.
export function createAddedInstances(
  first: ListedUpdate | null,
  parentWithFiber: Fiber,
  hasPortal: boolean,
): Flags | null {
  let previousParent: Fiber | null = null;
  let portal: Fiber | null = null;
  let hostContext: HostContext | null = null;
  let didCreateAll = true;
  let flags = NoFlags;
  for (let update = first; update !== null; update = update.next) {
    if (update.change !== Added) {
      continue;
    }
    const added = update.fiber;
    const parent: Fiber = update.props;
    if (parent !== previousParent) {
      previousParent = parent;
      portal = hasPortal ? getPortalAround(parent, parentWithFiber) : null;
      hostContext = null;
    }
    const replaced = portal !== null ? replaceHostContainer(portal) : null;
    if (hostContext === null) {
      hostContext = getHostContextInside(parent, portal || parentWithFiber);
    }
    const container = getRootHostContainer();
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
    if (replaced !== null) {
      restoreHostContainer(replaced);
    }
    flags |= getFlagsOfTree(added);
  }
  return didCreateAll ? flags : null;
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
  hostContext: HostContext,
  renderLanes: Lanes,
  canRenderNow: boolean,
): Fiber | null {
  canMountComponents = canRenderNow;
  let fiber;
  if (isText(nextChild)) {
    // eslint-disable-next-line react-internal/safe-string-coercion
    fiber = createFiberFromText('' + nextChild, parent.mode, NoLanes);
  } else if (
    nextChild.$$typeof === REACT_ELEMENT_TYPE &&
    (!__DEV__ || nextChild._debugInfo == null)
  ) {
    fiber =
      takeMount(nextChild, parent.mode, NoLanes) ||
      createFiberFromElement(nextChild, parent.mode, NoLanes);
    const ref = nextChild.props.ref;
    fiber.ref = ref !== undefined ? ref : null;
  } else if (nextChild.$$typeof === REACT_PORTAL_TYPE) {
    fiber = createFiberFromPortal(nextChild, parent.mode, NoLanes);
  } else {
    return null;
  }
  fiber.return = parent;
  fiber.index = index;
  const container = getRootHostContainer();
  let didMount = false;
  mountedDepth = 0;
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
  forgetPreviousSiblings();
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
// children is added and removed in between. In a short list, searching is faster.
const previousSiblings: Map<Fiber, Fiber> = new Map();
const LONG_LIST = 32;

// They're only right during one commit.
export function forgetPreviousSiblings(): void {
  if (previousSiblings.size !== 0) {
    previousSiblings.clear();
  }
}

function setPreviousSibling(parent: Fiber, child: Fiber | null): void {
  if (child !== null && child.index >= LONG_LIST) {
    previousSiblings.set(parent, child);
  }
}

function getChildBefore(parent: Fiber, index: number): Fiber | null {
  const previous = index > LONG_LIST ? previousSiblings.get(parent) : undefined;
  let before =
    previous !== undefined && previous.index < index ? previous : null;
  let child = before !== null ? before.sibling : parent.child;
  while (child !== null && child.index < index) {
    before = child;
    child = child.sibling;
  }
  return before;
}

/** @noinline */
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
  setPreviousSibling(parent, before);
  if (enableProfilerTimer && (parent.mode & ProfileMode) !== NoMode) {
    addToTreeDuration(
      parent,
      parentWithFiber,
      -(removed.treeBaseDuration as any),
    );
  }
  commitDirectDeletion(removed, parent);
  removedTrees.push(removed);
}

/** @noinline */
export function commitAdded(
  added: Fiber,
  parent: Fiber,
  parentWithFiber: Fiber | null,
): void {
  finishMount(added);
  const staticFlags = getFlagsOfTree(added) & StaticMask;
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
  setPreviousSibling(parent, added);
  commitDirectPlacement(added);
}

// It's in its new place in the permanent tree already.
export function commitMoved(moved: Fiber): void {
  commitHostPlacement(moved, true);
  moved.flags &= ~Placement;
}

// Gives the children of a node their next index, and the ones that move their next place.
// Their DOM nodes only move after what's in them changed. Until then they have a flag, so
// that nothing is inserted before them.
/** @noinline */
export function commitIndexes(changes: Array<any>): void {
  let hasMoved = false;
  for (let i = 1; i < changes.length; i += 2) {
    changes[i].index = changes[i + 1];
    hasMoved = hasMoved || changes[i + 1] < 0;
  }
  if (!hasMoved) {
    return;
  }
  const parent: Fiber = changes[0];
  previousSiblings.delete(parent);
  let child = parent.child;
  let before: Fiber | null = null;
  while (child !== null) {
    const next: Fiber | null = child.sibling;
    if (child.index < 0) {
      child.index = ~child.index;
      child.flags |= Placement;
    } else {
      before = addAfter(before, child, parent);
    }
    child = next;
  }
  // They're in the order of their next index. At least one stayed, because the others
  // move past it.
  child = parent.child;
  before = null;
  for (let i = 1; i < changes.length; i += 2) {
    if (changes[i + 1] < 0) {
      while (child !== null && child.index < changes[i].index) {
        before = child;
        child = child.sibling;
      }
      before = addAfter(before, changes[i], parent);
      before.sibling = child;
    }
  }
}

function addAfter(before: Fiber | null, child: Fiber, parent: Fiber): Fiber {
  if (before === null) {
    parent.child = child;
  } else {
    before.sibling = child;
  }
  child.sibling = null;
  return child;
}

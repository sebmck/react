/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {Flags} from './ReactFiberFlags';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';

import hasOwnProperty from 'shared/hasOwnProperty';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import {enableOptimisticKey} from 'shared/ReactFeatureFlags';
import shallowEqual from 'shared/shallowEqual';
import {
  REACT_ELEMENT_TYPE,
  REACT_FRAGMENT_TYPE,
  REACT_LAZY_TYPE,
  REACT_OPTIMISTIC_KEY,
  REACT_PORTAL_TYPE,
} from 'shared/ReactSymbols';

import {
  canSkipUpdate,
  maySuspendCommit,
  shouldSetTextContent,
} from './ReactFiberConfig';
import {
  canRemoveTree,
  createDirectly,
  getFlagsOfTree,
} from './ReactFiberDirectChildren';
import {
  canRenderEarly,
  getEarlyRenderedChildren,
  getEarlyRenderedProps,
  isEarlyRenderedType,
  keepMounts,
  needsFiberAfterRender,
  releaseWork,
  renderEarly,
} from './ReactFiberEarlyRender';
import {ClassDidBailOut} from './ReactFiberBeginWork';
import {NoLanes, includesSomeLane} from './ReactFiberLane';
import {
  checkIfContextChanged,
  popProvider,
  pushProvider,
} from './ReactFiberNewContext';
import {isCompatibleFamilyForHotReloading} from './ReactFiberHotReloading';
import {shouldSuspend} from './ReactFiberReconciler';
import {canPauseRender, shouldPauseRender} from './ReactFiberWorkLoop';
import {
  currentRenderId,
  hasViewTransitions,
  isPausedRenderId,
  mayAnimateMoves,
} from './ReactFiberPausedRender';
import {
  Callback,
  DirectUpdate,
  HostUpdate,
  NoFlags,
  Passive,
  PassiveStatic,
  Ref,
  RefStatic,
  Snapshot,
  StaticMask,
  Update,
} from './ReactFiberFlags';
import {NeedsFiberMode, NeedsFiberOnceMode, NoMode} from './ReactTypeOfMode';
import {
  ActivityComponent,
  ClassComponent,
  ContextProvider,
  ForwardRef,
  Fragment,
  HostPortal,
  Mode,
  FunctionComponent,
  HostComponent,
  HostText,
  MemoComponent,
  OffscreenComponent,
  SimpleMemoComponent,
  SuspenseComponent,
} from './ReactWorkTags';

// Most of what components return are elements like `<div><b /><i /></div>`. They
// have no state and no effects. If only their props and text change, there's
// nothing to work on. All that a render has to remember is the next props of the
// ones that changed. So instead of creating fibers for them, it compares them
// with the permanent ones, and keeps a list on the nearest fiber that it does
// work on. That one updates them when it commits. Components in between are
// rendered on the way, see ReactFiberEarlyRender.

// The permanent fiber, its next props, the fiber that it was rendered with if it's a
// component, null, and its next ref, or undefined if that's the same.
//
// Something that's added, removed or only at another index has an entry too: its fiber,
// its parent, null, and which of them it is. They're in the order in which React visits the tree: a parent
// comes after its children, but what it removes comes before all of them.
type DirectUpdates = Array<any>;
export const DirectUpdateLength = 5;
export const Added = 1;
export const Removed = 2;
// It has another index now, which is in the place of the ref.
export const Reindexed = 3;

// Function components have no instance, and the others no update queue.
function isStoredOnInstance(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
      return true;
    default:
      return false;
  }
}

export function getDirectUpdates(workInProgress: Fiber): DirectUpdates {
  return isStoredOnInstance(workInProgress)
    ? workInProgress.stateNode
    : (workInProgress.updateQueue as any);
}

function setDirectUpdates(
  workInProgress: Fiber,
  updates: DirectUpdates | null,
): void {
  if (isStoredOnInstance(workInProgress)) {
    workInProgress.stateNode = updates;
  } else {
    workInProgress.updateQueue = updates;
  }
}

export function hasDirectUpdates(workInProgress: Fiber): boolean {
  return (
    (workInProgress.flags & DirectUpdate) !== NoFlags &&
    canHaveDirectUpdates(workInProgress) &&
    (getDirectUpdates(workInProgress) as DirectUpdates | null) !== null
  );
}

export function canHaveDirectUpdates(parent: Fiber): boolean {
  switch (parent.tag) {
    case HostComponent:
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent:
    case Fragment:
    case ContextProvider:
      return true;
    default:
      return false;
  }
}

// Whether all props are the same, except for the children and the ref.
export function hasSameAttributes(prevProps: any, nextProps: any): boolean {
  let count = 0;
  for (const name in nextProps) {
    if (
      name !== 'children' &&
      name !== 'ref' &&
      hasOwnProperty.call(nextProps, name)
    ) {
      if (
        !is(prevProps[name], nextProps[name]) ||
        !hasOwnProperty.call(prevProps, name)
      ) {
        return false;
      }
      count++;
    }
  }
  for (const name in prevProps) {
    if (
      name !== 'children' &&
      name !== 'ref' &&
      hasOwnProperty.call(prevProps, name)
    ) {
      count--;
    }
  }
  return count === 0;
}

// If only the elements inside changed, there's nothing to do for the one around
// them.
export function needsHostUpdate(
  type: any,
  prevProps: any,
  nextProps: any,
): boolean {
  return (
    typeof prevProps.children !== 'object' ||
    typeof nextProps.children !== 'object' ||
    !canSkipUpdate(type) ||
    !hasSameAttributes(prevProps, nextProps)
  );
}

const Unchanged = 0;
const UpdatedDirectly = 1;
const NeedsFiber = 2;
// It will need one the next time as well.
const AlwaysNeedsFiber = 3;

type DirectUpdateStatus = 0 | 1 | 2 | 3;

export function isText(children: mixed): boolean {
  return (
    typeof children === 'string' ||
    typeof children === 'number' ||
    typeof children === 'bigint'
  );
}

export function rendersNothing(children: mixed): boolean {
  return (
    children === null || children === undefined || typeof children === 'boolean'
  );
}

// The lanes of the current render, and whether no child before this one needs a
// fiber. Otherwise, a component has to wait, so that they render in order.
let renderLanes: Lanes = NoLanes;
let canRenderNow = true;
// Whether the parent already found out that the props of its child are different.
let didCompareProps = false;
// Whether a context above has a different value than before.
let didContextChange = false;
// The permanent fiber of the one that keeps the list.
let ownerOfList: Fiber = null as any;
// Where the next one goes in the list.
let endOfUpdates: number = 0;
// What the one with the list needs for these. The layout phase attaches refs and runs
// effects if it has Callback, because none of the types that have a list use that for
// something else. The static flags are only those that something has for the first time.
let flagsOfUpdates: Flags = NoFlags;
let staticFlagsOfUpdates: Flags = NoFlags;

// Whether what's compared now is in a portal that's in the list.
let isInPortal: boolean = false;

// If something has the same props as before, there's nothing to do for it, unless
// something in it reads a context that changed. Those get a fiber.
function getStatusOfUnchanged(fiber: Fiber): DirectUpdateStatus {
  return didContextChange && mayReadChangedContext(fiber, 0)
    ? NeedsFiber
    : Unchanged;
}

// The same if only its children are unchanged.
function getStatusOfUnchangedChildren(parent: Fiber): DirectUpdateStatus {
  return didContextChange && mayChildrenReadChangedContext(parent, 0)
    ? NeedsFiber
    : Unchanged;
}

function mayReadChangedContext(fiber: Fiber, depth: number): boolean {
  if (depth > MAX_COMPARED_DEPTH) {
    return true;
  }
  if (
    fiber.dependencies !== null &&
    checkIfContextChanged(fiber.dependencies)
  ) {
    return true;
  }
  switch (fiber.tag) {
    case HostComponent:
    case SuspenseComponent:
    case ActivityComponent:
    case OffscreenComponent:
      if (fiber.memoizedState !== null) {
        // It's a form, which can be a provider. Or it has content that's hidden, or not
        // hydrated yet, and that's told about a change in another way.
        return true;
      }
      break;
    case ContextProvider: {
      // What's in it reads this one instead.
      const context: ReactContext<any> = fiber.type;
      pushProvider(fiber, context, fiber.memoizedProps.value);
      const mayRead = mayChildrenReadChangedContext(fiber, depth + 1);
      popProvider(context, fiber);
      return mayRead;
    }
    default:
      if (!canUpdateDirectly(fiber)) {
        return fiber.tag !== HostText;
      }
  }
  return mayChildrenReadChangedContext(fiber, depth + 1);
}

function mayChildrenReadChangedContext(fiber: Fiber, depth: number): boolean {
  let child = fiber.child;
  while (child !== null) {
    if (mayReadChangedContext(child, depth)) {
      return true;
    }
    child = child.sibling;
  }
  return false;
}

// An update can go through these without a fiber and without rendering them. What
// renders is only in between.
export function canPassThrough(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case HostComponent:
    case HostPortal:
    case Fragment:
    case Mode:
    case MemoComponent:
    case ContextProvider:
    case SuspenseComponent:
    case ActivityComponent:
    case OffscreenComponent:
      return true;
    default:
      return false;
  }
}

// Whether there's a way to update this kind of node without a fiber.
function canUpdateDirectly(fiber: Fiber): boolean {
  return canPassThrough(fiber) || isEarlyRenderedType(fiber);
}

// This is recursive, but a tree can be deeper than the stack. The same for what's added.
export const MAX_COMPARED_DEPTH = 100;
let comparedDepth: number = 0;

export function getComparedDepth(): number {
  return comparedDepth;
}

export function setComparedDepth(depth: number): void {
  comparedDepth = depth;
}

// Compares an element with its permanent fiber, and adds what changed to the list.
// The caller has made sure that it has the same type and key.
function updateElement(
  fiber: Fiber,
  nextProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const prevProps: any = fiber.memoizedProps;
  if (prevProps === nextProps) {
    return getStatusOfUnchanged(fiber);
  }
  if ((fiber.mode & NeedsFiberMode) !== NoMode) {
    return AlwaysNeedsFiber;
  }
  if ((fiber.mode & NeedsFiberOnceMode) !== NoMode) {
    fiber.mode &= ~NeedsFiberOnceMode;
    return NeedsFiber;
  }
  if (comparedDepth >= MAX_COMPARED_DEPTH) {
    // It goes on from the fiber of this one.
    fiber.mode &= ~NeedsFiberOnceMode;
    return NeedsFiber;
  }
  comparedDepth++;
  let status: DirectUpdateStatus;
  if (!canUpdateRefDirectly(fiber, nextRef)) {
    status = AlwaysNeedsFiber;
  } else if (fiber.tag === HostComponent) {
    status = updateChangedElement(
      fiber,
      prevProps,
      nextProps,
      nextRef,
      updates,
    );
  } else if (fiber.tag === Fragment) {
    status = updateFragment(fiber, nextProps, updates);
  } else if (fiber.tag === MemoComponent) {
    status = updateMemo(fiber, nextProps, nextRef, updates);
  } else if (fiber.tag === ContextProvider) {
    status = updateProvider(fiber, prevProps, nextProps, updates);
  } else if (fiber.tag === Mode) {
    status = updateMode(fiber, prevProps, nextProps, updates);
  } else if (fiber.tag === HostPortal) {
    status = updatePortal(fiber, nextProps, updates);
  } else if (
    fiber.tag === SuspenseComponent ||
    fiber.tag === ActivityComponent
  ) {
    status = updateBoundary(fiber, prevProps, nextProps, updates);
  } else {
    status = updateComponent(fiber, prevProps, nextProps, nextRef, updates);
  }
  comparedDepth--;
  if (status === AlwaysNeedsFiber) {
    fiber.mode |= NeedsFiberMode;
  } else if (status === NeedsFiber) {
    // Every element around the one that needs it gets a fiber now, and then
    // compares its children. Without this, that would start over at each level.
    fiber.mode |= NeedsFiberOnceMode;
  }
  return status;
}

// Refs are detached and attached when this commits, in the same phases as always.
function canUpdateRefDirectly(fiber: Fiber, nextRef: any): boolean {
  if (fiber.ref === nextRef) {
    return true;
  }
  switch (fiber.tag) {
    case HostComponent:
    case ClassComponent:
      return typeof nextRef === 'function' || typeof nextRef === 'object';
    case Fragment:
    case ActivityComponent:
      return false;
    default:
      // For these, it's only a prop.
      return true;
  }
}

function pushUpdate(
  updates: DirectUpdates,
  fiber: Fiber,
  nextProps: any,
  work: Fiber | null,
  nextRef: any,
): void {
  updates[endOfUpdates++] = fiber;
  updates[endOfUpdates++] = nextProps;
  updates[endOfUpdates++] = work;
  updates[endOfUpdates++] = null;
  if (fiber.ref !== nextRef) {
    updates[endOfUpdates++] = nextRef;
    flagsOfUpdates |= Callback;
    if (nextRef !== null) {
      staticFlagsOfUpdates |= RefStatic & ~fiber.flags;
    }
  } else {
    updates[endOfUpdates++] = undefined;
  }
  if (work !== null) {
    const flags = work.flags;
    if ((flags & Update) !== NoFlags) {
      flagsOfUpdates |= Callback | HostUpdate;
    }
    flagsOfUpdates |= flags & Passive;
    // This is for what's inside of the owner. It can mean something else for itself.
    staticFlagsOfUpdates |=
      (flags & StaticMask & ~fiber.flags) | (flags & Snapshot);
  }
}

// How many elements the node that's compared now adds without fibers. They're all
// created at once, so if this render can pause, there can't be too many of them.
const MAX_ADDED_AT_ONCE = 200;
let addedElements: number = 0;
let didAddDirectly: boolean = false;

export function resetAddedElements(): void {
  addedElements = 0;
  didAddDirectly = false;
}

export function hasAddedElements(): boolean {
  return didAddDirectly;
}

export function canAddElement(): boolean {
  if (shouldPauseComparing()) {
    return false;
  }
  addedElements++;
  return addedElements <= MAX_ADDED_AT_ONCE || !canPauseRender();
}

// Something that's added runs its effects between those of its siblings.
function pushAdded(updates: DirectUpdates, added: Fiber, parent: Fiber): void {
  updates[endOfUpdates++] = added;
  updates[endOfUpdates++] = parent;
  updates[endOfUpdates++] = null;
  updates[endOfUpdates++] = Added;
  updates[endOfUpdates++] = undefined;
  didAddDirectly = true;
  flagsOfUpdates |= HostUpdate;
  const flags = getFlagsOfTree(added);
  if ((flags & (Update | Ref)) !== NoFlags) {
    flagsOfUpdates |= Callback;
  }
  flagsOfUpdates |= flags & Passive;
  staticFlagsOfUpdates |= flags & StaticMask;
}

// What a parent removes goes before everything else in it, followed by the ones that have
// another index now. So what it adds after that can go by the index.
function insertChangedChildren(
  updates: DirectUpdates,
  start: number,
  parent: Fiber,
  removed: Array<Fiber>,
  // Each one is followed by its next index.
  reindexed: Array<any>,
): void {
  const length = (removed.length + reindexed.length / 2) * DirectUpdateLength;
  for (let i = endOfUpdates - 1; i >= start; i--) {
    updates[i + length] = updates[i];
  }
  endOfUpdates += length;
  let position = start;
  for (let i = 0; i < removed.length; i++) {
    updates[position++] = removed[i];
    updates[position++] = parent;
    updates[position++] = null;
    updates[position++] = Removed;
    updates[position++] = undefined;
  }
  for (let i = 0; i < reindexed.length; i += 2) {
    updates[position++] = reindexed[i];
    updates[position++] = parent;
    updates[position++] = null;
    updates[position++] = Reindexed;
    updates[position++] = reindexed[i + 1];
  }
}

// Comparing and adding is a lot faster than rendering, but it also adds up.
const NODES_PER_CHECK = 16;
let nodesUntilCheck = 0;

export function shouldPauseComparing(): boolean {
  if (nodesUntilCheck > 0) {
    nodesUntilCheck--;
    return false;
  }
  if (shouldPauseRender()) {
    // The next one asks again, so everything up to the next unit of work stops.
    return true;
  }
  nodesUntilCheck = NODES_PER_CHECK;
  return false;
}

function updateChangedElement(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (shouldPauseComparing()) {
    return NeedsFiber;
  }
  const prevChildren = prevProps.children;
  const nextChildren = nextProps.children;
  const hasInnerHTML = nextProps.dangerouslySetInnerHTML != null;
  if (
    fiber.memoizedState !== null ||
    hasInnerHTML !== (prevProps.dangerouslySetInnerHTML != null) ||
    // It's only a property, unless there's also something else.
    (hasInnerHTML && (prevChildren != null || nextChildren != null))
  ) {
    return AlwaysNeedsFiber;
  }

  let didChildrenChange = false;
  if (
    isText(prevChildren) !== isText(nextChildren) ||
    shouldSetTextContent(fiber.type, prevProps) !==
      shouldSetTextContent(fiber.type, nextProps)
  ) {
    return NeedsFiber;
  }
  if (
    isText(nextChildren) &&
    fiber.child === null &&
    shouldSetTextContent(fiber.type, nextProps)
  ) {
    // It's a property of the element. In other renderers, it's a child.
    didChildrenChange = prevChildren !== nextChildren;
  } else if (prevChildren !== nextChildren) {
    const status = updateChildren(fiber, nextChildren, updates);
    if (status > UpdatedDirectly) {
      return status;
    }
    didChildrenChange = status === UpdatedDirectly;
  } else if (getStatusOfUnchangedChildren(fiber) !== Unchanged) {
    return NeedsFiber;
  }
  // If something below it changed, it needs the next props as well. Otherwise, it
  // would look unchanged if the previous ones are rendered again.
  if (
    didChildrenChange ||
    fiber.ref !== nextRef ||
    // It does more than to update its attributes.
    !canSkipUpdate(fiber.type) ||
    !hasSameAttributes(prevProps, nextProps)
  ) {
    if (maySuspendCommit(fiber.type, nextProps)) {
      return AlwaysNeedsFiber;
    }
    pushUpdate(updates, fiber, nextProps, null, nextRef);
    if (
      (flagsOfUpdates & HostUpdate) === NoFlags &&
      (mayAnimateMoves || needsHostUpdate(fiber.type, prevProps, nextProps))
    ) {
      flagsOfUpdates |= HostUpdate;
    }
    return UpdatedDirectly;
  }
  if (hasViewTransitions) {
    // It's not in the list, so this is the only chance to remember these. They're the
    // same as the previous ones. But if they render again, it has to know that nothing
    // rendered since, or that would count as an update.
    fiber.pendingProps = fiber.memoizedProps = nextProps;
    if (mayAnimateMoves) {
      flagsOfUpdates |= HostUpdate;
    }
  }
  return Unchanged;
}

function updateComponent(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (!canRenderEarly(fiber)) {
    return AlwaysNeedsFiber;
  }
  if (includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)) {
    return NeedsFiber;
  }
  if (fiber.tag === SimpleMemoComponent && shallowEqual(prevProps, nextProps)) {
    return getStatusOfUnchanged(fiber);
  }
  const work = renderEarly(
    fiber,
    nextProps,
    nextRef,
    renderLanes,
    canRenderNow,
  );
  if (work === null) {
    return NeedsFiber;
  }
  if (needsFiberAfterRender(work)) {
    return NeedsFiber;
  }
  let status: DirectUpdateStatus = Unchanged;
  const children = getEarlyRenderedChildren(work);
  if (children === ClassDidBailOut) {
    status = getStatusOfUnchangedChildren(fiber);
  } else {
    status = updateChildren(fiber, children, updates);
  }
  if (status > UpdatedDirectly) {
    return status;
  }
  // It isn't a part of the tree.
  fiber.alternate = null;
  pushUpdate(updates, fiber, work.pendingProps, work, nextRef);
  return UpdatedDirectly;
}

// It renders the component in it, unless the props are the same.
function updateMemo(
  fiber: Fiber,
  newProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  let nextProps = newProps;
  const component = fiber.child;
  if (component === null || !isEarlyRenderedType(component)) {
    return AlwaysNeedsFiber;
  }
  if (includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)) {
    return NeedsFiber;
  }
  const compare = fiber.type.compare;
  if (compare !== null && !didCompareProps) {
    // It's called when the parent compares its children, or when it begins. Not both.
    return NeedsFiber;
  }
  if (
    compare === null &&
    fiber.ref === nextRef &&
    shallowEqual(component.memoizedProps, nextProps)
  ) {
    return getStatusOfUnchanged(fiber);
  }
  didCompareProps = false;
  // If it finished before a pause, that's what these have to be the same as.
  const finishedProps = getEarlyRenderedProps(component);
  if (finishedProps !== null && shallowEqual(finishedProps, nextProps)) {
    nextProps = finishedProps;
  }
  const status = updateElement(component, nextProps, nextRef, updates);
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(updates, fiber, nextProps, null, nextRef);
  return UpdatedDirectly;
}

// Its props are its children.
function updateFragment(
  fiber: Fiber,
  nextChildren: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (fiber.ref !== null) {
    return AlwaysNeedsFiber;
  }
  const status = updateChildren(fiber, nextChildren, updates);
  if (status === UpdatedDirectly) {
    pushUpdate(updates, fiber, nextChildren, null, null);
  }
  return status;
}

// The components inside of it read the value while they render here.
function updateProvider(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (__DEV__ && !('value' in nextProps)) {
    // The normal way warns about this.
    return AlwaysNeedsFiber;
  }
  const context: ReactContext<any> = fiber.type;
  const didContextChangeAbove = didContextChange;
  didContextChange =
    didContextChangeAbove || !is(prevProps.value, nextProps.value);
  let status: DirectUpdateStatus = NeedsFiber;
  pushProvider(fiber, context, nextProps.value);
  try {
    status = updateChildrenOfProps(fiber, prevProps, nextProps, updates);
  } finally {
    popProvider(context, fiber);
    didContextChange = didContextChangeAbove;
  }
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(updates, fiber, nextProps, null, null);
  return UpdatedDirectly;
}

// It only tells what's in it to be strict, and those know that already.
function updateMode(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const status = updateChildrenOfProps(fiber, prevProps, nextProps, updates);
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(updates, fiber, nextProps, null, null);
  return UpdatedDirectly;
}

// Its props are its children. They're somewhere else on the page, so what's added in it
// needs another container than everything else in this list.
function updatePortal(
  fiber: Fiber,
  nextChildren: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (mayAnimateMoves) {
    // It isn't a part of the ViewTransition around it.
    return NeedsFiber;
  }
  const isInOtherPortal = isInPortal;
  isInPortal = true;
  let status: DirectUpdateStatus = NeedsFiber;
  try {
    status = updateChildren(fiber, nextChildren, updates);
  } finally {
    isInPortal = isInOtherPortal;
  }
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(updates, fiber, nextChildren, null, null);
  return UpdatedDirectly;
}

// If nothing in it suspends, a boundary that shows its content has nothing to do. If
// something does, it needs a fiber to show its fallback.
function updateBoundary(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const content = fiber.child;
  if (
    fiber.memoizedState !== null ||
    content === null ||
    content.sibling !== null ||
    content.memoizedState !== null ||
    nextProps.mode === 'hidden' ||
    nextProps.defer === true ||
    nextProps.unstable_throttle !== undefined ||
    (__DEV__ && shouldSuspend(fiber))
  ) {
    return NeedsFiber;
  }
  if (includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes)) {
    return NeedsFiber;
  }
  const status = updateChildrenOfProps(content, prevProps, nextProps, updates);
  if (status > UpdatedDirectly) {
    return status;
  }
  pushUpdate(
    updates,
    content,
    {mode: 'visible', children: nextProps.children},
    null,
    null,
  );
  pushUpdate(updates, fiber, nextProps, null, null);
  return UpdatedDirectly;
}

function updateChildrenOfProps(
  parent: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  return prevProps.children === nextProps.children
    ? getStatusOfUnchangedChildren(parent)
    : updateChildren(parent, nextProps.children, updates);
}

// Whether a child still is the fragment or nested array that has this fiber.
function isSameFragment(fiber: Fiber, nextChild: any): boolean {
  if (
    fiber.tag !== Fragment ||
    typeof nextChild !== 'object' ||
    nextChild === null
  ) {
    return false;
  }
  if (isArray(nextChild)) {
    return fiber.key === null;
  }
  const element: any = nextChild;
  return (
    element.$$typeof === REACT_ELEMENT_TYPE &&
    element.type === REACT_FRAGMENT_TYPE &&
    element.key === fiber.key &&
    element.props.ref === undefined
  );
}

// If all that something returns is a fragment without a key, its children are the
// children of the parent. They don't have a fiber in between.
export function unwrapTopLevelFragment(children: any): any {
  return typeof children === 'object' &&
    children !== null &&
    children.type === REACT_FRAGMENT_TYPE &&
    children.key === null &&
    children.props.ref === undefined
    ? children.props.children
    : children;
}

function isSamePortal(fiber: Fiber, nextChild: any): boolean {
  return (
    fiber.tag === HostPortal &&
    typeof nextChild === 'object' &&
    nextChild !== null &&
    nextChild.$$typeof === REACT_PORTAL_TYPE &&
    nextChild.key === fiber.key &&
    nextChild.containerInfo === fiber.stateNode.containerInfo &&
    nextChild.implementation === fiber.stateNode.implementation
  );
}

// Creating an element in these failed, for example because its type isn't a valid name.
// They get a fiber, so that it fails again there, and the right boundary handles the error.
export const needsFiberToAdd: WeakSet<Fiber> = new WeakSet();

// Whether the DOM nodes of these children are in an element that has no fiber.
// Everything in there is in the permanent tree, so that's where to find what comes after
// them. Further up, this commit may have changed it.
function canChangeChildrenDirectly(parent: Fiber): boolean {
  let node: Fiber | null = parent;
  while (node !== null && node !== ownerOfList && node.tag !== HostPortal) {
    if (node.tag === HostComponent) {
      return !needsFiberToAdd.has(parent);
    }
    node = node.return;
  }
  return false;
}

// Check the prefix we already saw, then scan only the siblings since the
// last addition. Those can include children that stayed in the list.
function hasDuplicateKey(
  children: Array<any>,
  start: number,
  index: number,
  knownKeys: Set<string> | null,
): boolean {
  const key = children[index].key;
  if (knownKeys !== null && knownKeys.has(key)) {
    return true;
  }
  for (let i = start; i < index; i++) {
    const other = children[i];
    if (typeof other === 'object' && other !== null) {
      const otherKey = other.key;
      if (otherKey === key) {
        return true;
      }
      if (knownKeys !== null) {
        knownKeys.add(otherKey);
      }
    }
  }
  return false;
}

function getKey(nextChild: any): any {
  return typeof nextChild === 'object' && nextChild.key !== undefined
    ? nextChild.key
    : null;
}

// Whether a node and the next child at an index are in the same place, by their keys if
// they have one. They can still be of another type. If there's only one next child, and
// not in a list, it's the first one without a key, wherever that was.
function isSamePlace(
  child: Fiber,
  nextChild: any,
  index: number,
  isList: boolean,
): boolean {
  return child.key === null
    ? (child.index === index || !isList) &&
        !rendersNothing(nextChild) &&
        nextChild !== '' &&
        getKey(nextChild) === null
    : !rendersNothing(nextChild) && child.key === getKey(nextChild);
}

// Whether this is another node than the one that was in its place. If it isn't clear,
// that needs a fiber.
function isReplaced(child: Fiber, nextChild: any): boolean {
  return typeof nextChild !== 'object'
    ? child.tag !== HostText
    : nextChild.$$typeof === REACT_ELEMENT_TYPE &&
        child.elementType !== nextChild.type &&
        nextChild.type !== REACT_FRAGMENT_TYPE &&
        // It can be the same once it's loaded.
        nextChild.type.$$typeof !== REACT_LAZY_TYPE &&
        (!__DEV__ || !isCompatibleFamilyForHotReloading(child, nextChild));
}

// To find out where everything is, it may have to look at all children for each of them.
const MAX_CHILDREN_TO_SEARCH = 32;

function canRemoveDirectly(removed: Fiber, parent: Fiber): boolean {
  if (
    !canChangeChildrenDirectly(parent) ||
    // It could be the same as one with another key.
    (enableOptimisticKey && removed.key === REACT_OPTIMISTIC_KEY) ||
    !canRemoveTree(removed)
  ) {
    return false;
  }
  flagsOfUpdates |= HostUpdate;
  if ((getFlagsOfTree(removed) & PassiveStatic) !== NoFlags) {
    flagsOfUpdates |= Passive;
  }
  return true;
}

const NONE: Array<any> = [];

function updateChildren(
  parent: Fiber,
  children: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const nextChildren = unwrapTopLevelFragment(children);
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  let status: DirectUpdateStatus = Unchanged;
  let child = parent.child;
  const start = endOfUpdates;
  let removed = NONE;
  let reindexed = NONE;
  let knownKeys: Set<string> | null = null;
  let firstUnchecked = 0;
  for (let i = 0; i < count; i++) {
    const nextChild = isList ? nextChildren[i] : nextChildren;
    if (rendersNothing(nextChild) || nextChild === '') {
      if (child !== null && child.key === null && child.index === i) {
        if (!canRemoveDirectly(child, parent)) {
          return NeedsFiber;
        }
        removed = removed === NONE ? [] : removed;
        removed.push(child);
        child = child.sibling;
      }
      continue;
    }
    let existing = child;
    if (child !== null && !isSamePlace(child, nextChild, i, isList)) {
      if (enableOptimisticKey && child.key === REACT_OPTIMISTIC_KEY) {
        // It's the same as the next one, whatever key that has.
        return NeedsFiber;
      }
      if (child.key === null && child.index > i && getKey(nextChild) === null) {
        // There was nothing in this place.
        existing = null;
      } else {
        if (count > MAX_CHILDREN_TO_SEARCH) {
          return NeedsFiber;
        }
        existing = child.sibling;
        while (
          existing !== null &&
          !isSamePlace(existing, nextChild, i, isList)
        ) {
          existing = existing.sibling;
        }
        // The ones before it are gone, unless they come later. Then they moved.
        while (existing !== null && child !== null && child !== existing) {
          for (let j = i + 1; j < count; j++) {
            if (isSamePlace(child, nextChildren[j], j, isList)) {
              return NeedsFiber;
            }
          }
          if (!canRemoveDirectly(child, parent)) {
            return NeedsFiber;
          }
          removed = removed === NONE ? [] : removed;
          removed.push(child);
          child = child.sibling;
        }
      }
    }
    if (existing !== null && isReplaced(existing, nextChild)) {
      if (!canRemoveDirectly(existing, parent)) {
        return NeedsFiber;
      }
      removed = removed === NONE ? [] : removed;
      removed.push(existing);
      child = existing.sibling;
      existing = null;
    }
    if (existing === null) {
      if (
        !canChangeChildrenDirectly(parent) ||
        (enableOptimisticKey && getKey(nextChild) === REACT_OPTIMISTIC_KEY)
      ) {
        return NeedsFiber;
      }
      if (__DEV__ && isList && typeof nextChild === 'object') {
        // Let the normal path warn about missing or duplicate keys.
        if (nextChild.key === null) {
          if (nextChild._store != null && !nextChild._store.validated) {
            return NeedsFiber;
          }
        } else if (i > 0) {
          // Remember earlier keys only if another addition can use them.
          if (knownKeys === null && i + 1 < count) {
            knownKeys = new Set();
          }
          if (hasDuplicateKey(nextChildren, firstUnchecked, i, knownKeys)) {
            return NeedsFiber;
          }
          firstUnchecked = i;
        }
      }
      const added = create(parent, nextChild, i);
      if (added === null) {
        return NeedsFiber;
      }
      pushAdded(updates, added, parent);
      status = UpdatedDirectly;
      continue;
    }
    if (enableOptimisticKey && existing.key === REACT_OPTIMISTIC_KEY) {
      return NeedsFiber;
    }
    if (existing.index !== i) {
      reindexed = reindexed === NONE ? [] : reindexed;
      reindexed.push(existing, i);
    }
    const childStatus = updateChild(existing, nextChild, updates);
    if (childStatus > UpdatedDirectly) {
      return childStatus;
    }
    if (childStatus === UpdatedDirectly) {
      status = UpdatedDirectly;
    }
    child = existing.sibling;
  }
  // All of the next ones are there already, so what's left was removed.
  while (child !== null) {
    if (!canRemoveDirectly(child, parent)) {
      return NeedsFiber;
    }
    removed = removed === NONE ? [] : removed;
    removed.push(child);
    child = child.sibling;
  }
  if (removed !== NONE || reindexed !== NONE) {
    insertChangedChildren(updates, start, parent, removed, reindexed);
    return UpdatedDirectly;
  }
  return status;
}

// The ref of the last child that getNextProps was called for.
export let refOfNextProps: any = null;

export const OtherNode: {} = {};

// The next props of a node, or `OtherNode` if the next child is another one.
export function getNextProps(child: Fiber, nextChild: any): any {
  refOfNextProps = null;
  if (typeof nextChild !== 'object') {
    // It's a string or a number.
    // eslint-disable-next-line react-internal/safe-string-coercion
    const nextText = isText(nextChild) ? '' + nextChild : '';
    return child.tag === HostText && nextText !== '' ? nextText : OtherNode;
  }
  switch (child.tag) {
    case HostText:
      return OtherNode;
    case HostPortal:
      return isSamePortal(child, nextChild)
        ? nextChild.children || []
        : OtherNode;
    case Fragment:
      return child.ref === null && isSameFragment(child, nextChild)
        ? isArray(nextChild)
          ? nextChild
          : nextChild.props.children
        : OtherNode;
  }
  if (
    nextChild.$$typeof !== REACT_ELEMENT_TYPE ||
    child.key !== nextChild.key ||
    child.elementType !== nextChild.type
  ) {
    return OtherNode;
  }
  const {props} = nextChild;
  if (props.ref !== undefined) {
    refOfNextProps = props.ref;
  }
  return props;
}

// Updates a node with the next child that's in the same place.
function updateChild(
  child: Fiber,
  nextChild: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (
    child.alternate !== null &&
    child.alternate.renderId !== currentRenderId &&
    !isPausedRenderId(child.alternate.renderId)
  ) {
    // From a render that was abandoned. It would stay in memory.
    releaseWork(child);
  }
  if (
    __DEV__ &&
    typeof nextChild === 'object' &&
    (nextChild as any)._debugInfo != null
  ) {
    // The fiber has a copy of this.
    return NeedsFiber;
  }
  const nextProps = getNextProps(child, nextChild);
  return nextProps === OtherNode
    ? NeedsFiber
    : updateNode(child, nextProps, refOfNextProps, updates);
}

function updateNode(
  fiber: Fiber,
  nextProps: any,
  nextRef: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (fiber.tag === HostText) {
    if (fiber.memoizedProps === nextProps) {
      return Unchanged;
    }
    pushUpdate(updates, fiber, nextProps, null, null);
    flagsOfUpdates |= HostUpdate;
    return UpdatedDirectly;
  }
  return canUpdateDirectly(fiber)
    ? updateElement(fiber, nextProps, nextRef, updates)
    : AlwaysNeedsFiber;
}

function create(parent: Fiber, nextChild: any, index: number): Fiber | null {
  if (isInPortal) {
    return null;
  }
  return createDirectly(
    parent,
    nextChild,
    index,
    ownerOfList,
    renderLanes,
    canRenderNow,
  );
}

// Called if a child was added, removed or moved. That often happens in every update,
// for example if something is shown every other time. So the next time, everything
// around it gets a fiber without comparing what's in it first.
export function markStructureChanged(permanentParent: Fiber): void {
  let fiber: Fiber | null = permanentParent;
  while (
    fiber !== null &&
    canHaveDirectUpdates(fiber) &&
    (fiber.mode & (NeedsFiberMode | NeedsFiberOnceMode)) === NoMode
  ) {
    fiber.mode |= NeedsFiberOnceMode;
    fiber = fiber.return;
  }
}

// A list that isn't used is only written over, so that this doesn't allocate for what
// turns out to need a fiber. Making it shorter would give its memory back.
let unusedList: DirectUpdates = [];

// Called when a commit is done. These are only for comparing, but what they point to would
// stay in memory until the next update, even if its root is gone.
export function releaseComparedFibers(): void {
  if (unusedList.length !== 0) {
    unusedList = [];
  }
  ownerOfList = null as any;
}

// If a child is an element or text that can be updated without a fiber, adds that
// to the list of the parent. Returns false if it needs one. The caller has made
// sure that it has the same type, key and ref.
export function updateDirectly(
  workInProgress: Fiber,
  child: Fiber,
  nextProps: any,
  nextRef: any,
  lanes: Lanes,
  isBeforeFibers: boolean,
  mayHaveContextChange: boolean,
  areDifferent: boolean,
): boolean {
  renderLanes = lanes;
  canRenderNow = isBeforeFibers;
  didContextChange = mayHaveContextChange;
  didCompareProps = areDifferent;
  ownerOfList = workInProgress.alternate as any;
  comparedDepth = 0;
  const isFirst = !hasDirectUpdates(workInProgress);
  const updates = isFirst ? unusedList : getDirectUpdates(workInProgress);
  const length = isFirst ? 0 : updates.length;
  endOfUpdates = length;
  flagsOfUpdates = staticFlagsOfUpdates = NoFlags;
  const status = updateNode(child, nextProps, nextRef, updates);
  // This one gets its fiber right away.
  child.mode &= ~NeedsFiberOnceMode;
  if (status > UpdatedDirectly) {
    keepEarlyRenders(updates, length, endOfUpdates);
    if (!isFirst && updates.length !== length) {
      updates.length = length;
    }
    return false;
  }
  if (updates.length !== endOfUpdates && status === UpdatedDirectly) {
    updates.length = endOfUpdates;
  }
  if (isFirst && status === UpdatedDirectly) {
    setDirectUpdates(workInProgress, updates);
    workInProgress.flags |= DirectUpdate;
    unusedList = [];
  }
  if (flagsOfUpdates !== NoFlags) {
    workInProgress.flags |= flagsOfUpdates;
  }
  if (staticFlagsOfUpdates !== NoFlags) {
    workInProgress.subtreeFlags |= staticFlagsOfUpdates;
  }
  return true;
}

// These say what has to be done when something is hidden or unmounted. So everything
// around it has to know about them.
export function getAddedStaticFlags(
  fiber: Fiber,
  work: Fiber | null,
  nextRef: any,
): Flags {
  let flags: Flags = work !== null ? work.flags & StaticMask : NoFlags;
  if (nextRef != null) {
    flags |= RefStatic;
  }
  return flags & ~fiber.flags;
}

// While a component is in the list, updates inside of it only reach its permanent fiber.
function connectWork(fiber: Fiber, work: Fiber): void {
  work.childLanes = fiber.childLanes;
  fiber.alternate = work;
}

// The components in the list are compared again, but they don't have to render again.
function keepEarlyRenders(
  updates: DirectUpdates,
  start: number,
  end: number,
): void {
  for (let i = start; i < end; i += DirectUpdateLength) {
    const work: Fiber | null = updates[i + 2];
    if (work !== null) {
      connectWork(updates[i], work);
    }
    if (updates[i + 3] === Added) {
      keepMounts(updates[i]);
    }
  }
}

// The children of a node that need a fiber after all, with what they render next.
export type OutdatedChildren = Map<Fiber, {props: any, ref: any}>;

// Removes what's outdated from the list. Returns the children that need a fiber for
// that, or null if there are none. The others stay updated.
export function takeOutdatedUpdates(
  workInProgress: Fiber,
  isOutdated: (fiber: Fiber) => boolean,
): OutdatedChildren | null {
  if (!hasDirectUpdates(workInProgress)) {
    return null;
  }
  const permanentParent = workInProgress.alternate;
  const updates = getDirectUpdates(workInProgress);
  let outdated: OutdatedChildren | null = null;
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    if (isOutdated(updates[i])) {
      outdated = outdated || new Map();
      const child = getChildOfUpdate(permanentParent, updates, i);
      outdated.set(child, {props: child.memoizedProps, ref: child.ref});
    }
  }
  if (outdated === null) {
    return null;
  }
  const outdatedChildren: OutdatedChildren = outdated;
  const remaining: DirectUpdates = [];
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    const fiber: Fiber = updates[i];
    const child = getChildOfUpdate(permanentParent, updates, i);
    if (child.return !== permanentParent) {
      // It was removed since, or something around it was.
      continue;
    }
    const next = outdatedChildren.get(child);
    if (next === undefined) {
      for (let j = i; j < i + DirectUpdateLength; j++) {
        remaining.push(updates[j]);
      }
      continue;
    }
    if (fiber === child) {
      // If something in it changed, it's always in the list itself.
      next.props = updates[i + 1];
      if (updates[i + 4] !== undefined) {
        next.ref = updates[i + 4];
      }
    }
    if (updates[i + 2] !== null) {
      connectWork(fiber, updates[i + 2]);
    }
  }
  if (remaining.length > 0) {
    setDirectUpdates(workInProgress, remaining);
  } else {
    clearDirectUpdates(workInProgress);
  }
  return outdatedChildren;
}

// The child that something in the list is in.
export function getChildOf(permanentParent: Fiber | null, fiber: Fiber): Fiber {
  let child = fiber;
  while (child.return !== null && child.return !== permanentParent) {
    child = child.return;
  }
  return child;
}

// Where the entries end that come before the child with this index. An effect of what's
// in a child runs between those of its siblings.
export function getEndOfUpdatesBefore(
  finishedWork: Fiber,
  updates: DirectUpdates,
  start: number,
  beforeIndex: number,
): number {
  if (beforeIndex === Infinity) {
    return updates.length;
  }
  let end = start;
  while (
    end < updates.length &&
    getChildOfUpdate(finishedWork.alternate, updates, end).index < beforeIndex
  ) {
    end += DirectUpdateLength;
  }
  return end;
}

// The same for an entry. Something that was removed doesn't have its parent anymore.
export function getChildOfUpdate(
  permanentParent: Fiber | null,
  updates: DirectUpdates,
  index: number,
): Fiber {
  return getChildOf(
    permanentParent,
    updates[index + 3] === null ? updates[index] : updates[index + 1],
  );
}

export function discardDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    const updates = getDirectUpdates(workInProgress);
    keepEarlyRenders(updates, 0, updates.length);
    clearDirectUpdates(workInProgress);
  }
}

// If a node is inside of something that this list removes, returns that.
export function findRemovedParent(
  finishedWork: Fiber,
  node: Fiber,
): Fiber | null {
  const updates = getDirectUpdates(finishedWork);
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    const removed: Fiber = updates[i];
    let parent: Fiber | null = updates[i + 3] === Removed ? node : null;
    while (parent !== null) {
      if (parent === removed) {
        return removed;
      }
      parent = parent.return;
    }
  }
  return null;
}

export function clearDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    setDirectUpdates(workInProgress, null);
    workInProgress.flags &= ~(DirectUpdate | HostUpdate | Callback);
  }
}

// Once this has committed, it's the previous props instead of the next ones, and the
// second fiber has the previous state. DevTools calls this too.
export function forEachDirectUpdate(
  finishedWork: Fiber,
  callback: (
    fiber: Fiber,
    nextProps: any,
    work: Fiber | null,
    // Whether it was added or removed. Then the props are its parent instead.
    change: 1 | 2 | null,
  ) => void,
): void {
  if (hasDirectUpdates(finishedWork)) {
    const list = getDirectUpdates(finishedWork);
    for (let i = 0; i < list.length; i += DirectUpdateLength) {
      if (list[i + 3] === Reindexed) {
        continue;
      }
      callback(list[i], list[i + 1], list[i + 2], list[i + 3]);
    }
  }
}

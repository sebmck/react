/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {HostContext} from './ReactFiberConfig';
import type {ReactContext} from 'shared/ReactTypes';
import type {Flags} from './ReactFiberFlags';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {EarlyRender} from './ReactFiberEarlyRender';

import hasOwnProperty from 'shared/hasOwnProperty';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import {enableOptimisticKey} from 'shared/ReactFeatureFlags';
import shallowEqual from 'shared/shallowEqual';
import {
  REACT_ELEMENT_TYPE,
  REACT_FRAGMENT_TYPE,
  REACT_OPTIMISTIC_KEY,
  REACT_PORTAL_TYPE,
} from 'shared/ReactSymbols';

import {isLazyType} from './ReactFiberThenable';
import {
  canSkipUpdate,
  maySuspendCommit,
  shouldSetTextContent,
} from './ReactFiberConfig';
import {
  canRemoveTree,
  createAddedInstances,
  createDirectly,
  getFlagsOfTree,
  getHostContextInside,
} from './ReactFiberDirectChildren';
import {
  canRenderEarly,
  connectEarlyWork,
  disconnectEarlyWork,
  getEarlyRender,
  getEarlyRenderedProps,
  isEarlyRenderedType,
  keepMounts,
  needsFiberAfterRender,
  releaseWork,
  renderEarly,
} from './ReactFiberEarlyRender';
import {DidBailOut} from './ReactFiberBeginWork';
import {NoLanes, includesSomeLane} from './ReactFiberLane';
import {getChildrenWithWork} from './ReactFiberPermanentFiber';
import {
  checkIfContextChanged,
  popProvider,
  pushProvider,
} from './ReactFiberNewContext';
import {isCompatibleFamilyForHotReloading} from './ReactFiberHotReloading';
import {shouldSuspend} from './ReactFiberReconciler';
import {
  canPauseRender,
  markSkippedUpdateLanes,
  shouldPauseRender,
} from './ReactFiberWorkLoop';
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
  RefStatic,
  Snapshot,
  StaticMask,
  Update,
} from './ReactFiberFlags';
import {
  PlainNeedsFibers,
  PlainNeedsOwnFiber,
  PlainUpdated,
  comparePlainChildren,
  nextPlainNodes,
  releasePlainNodes,
} from './ReactFiberPlainElements';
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
// component, or null, the child of the fiber with the list that it's in, its next ref, or
// undefined if that's the same, and the next nodes of an element that has no fibers for
// what's in it, or null.
//
// Something that's added, removed or only at another index has an entry too: its fiber,
// its parent, null, that child, its next index if it only has another one, and which of them
// it is. They're in the order in which React visits the tree: a parent comes after its
// children, but what it removes comes before all of them.
type DirectUpdates = Array<any>;
export const DirectUpdateLength = 6;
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

// Whether all props are the same, except for the children and the ref. Whether there are
// any children counts, because the ones that can't have some throw when they're updated.
export function hasSameAttributes(prevProps: any, nextProps: any): boolean {
  if ((prevProps.children == null) !== (nextProps.children == null)) {
    return false;
  }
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
// It has nothing to do, but something inside of it may. Only for updateUnchanged.
const GoInside = 4;

type DirectUpdateStatus = 0 | 1 | 2 | 3 | 4;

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
// The permanent fiber of the one that gets the list, and its child that's compared now.
let ownerOfList: Fiber = null as any;
let childOfOwner: Fiber = null as any;
// The list that's being made, and where the next one goes. If it turns out that there's
// nothing to update, the next one uses the same array, so that comparing doesn't allocate.
let comparedUpdates: DirectUpdates = [];
let endOfUpdates: number = 0;
// What the one with the list needs for these. The layout phase attaches refs and runs
// effects if it has Callback, because none of the types that have a list use that for
// something else. The static flags are only those that something has for the first time.
let flagsOfUpdates: Flags = NoFlags;
let staticFlagsOfUpdates: Flags = NoFlags;

// How many portals what's compared now is in, up to the one with the list.
let portalDepth: number = 0;

// What's between here and the node that needed a fiber the last time. The way down gets
// fibers now, one after the other, and each of them compares its children. Without this,
// that would look for the same node again at each level.
const parentsOfFailed: Set<Fiber> = new Set();

function hasWork(fiber: Fiber): boolean {
  return includesSomeLane(fiber.lanes | fiber.childLanes, renderLanes);
}

function hasOwnWork(fiber: Fiber): boolean {
  return (
    includesSomeLane(fiber.lanes, renderLanes) ||
    (didContextChange &&
      fiber.dependencies !== null &&
      checkIfContextChanged(fiber.dependencies))
  );
}

// If something has the same props as before, there's nothing to do for it. But something
// in it can have an update of its own, or read a context that changed. This goes there
// directly. What's in between doesn't change, so it doesn't get a fiber, and isn't in the
// list either.
function updateUnchanged(fiber: Fiber): DirectUpdateStatus {
  const status = compareUnchanged(fiber);
  return status === GoInside ? updateInside(fiber, true) : status;
}

function compareUnchanged(fiber: Fiber): DirectUpdateStatus {
  if (!didContextChange && !hasWork(fiber)) {
    return Unchanged;
  }
  releaseAbandonedWork(fiber);
  if (
    (parentsOfFailed.size !== 0 && parentsOfFailed.delete(fiber)) ||
    // DevTools changed them, or Fast Refresh replaces it.
    (__DEV__ &&
      (fiber.pendingProps !== fiber.memoizedProps || fiber._debugNeedsRemount))
  ) {
    return NeedsFiber;
  }
  if (hasOwnWork(fiber)) {
    return isEarlyRenderedType(fiber)
      ? compareNode(fiber, fiber.memoizedProps, fiber.memoizedProps, fiber.ref)
      : NeedsFiber;
  }
  markSkippedUpdateLanes(fiber.lanes);
  switch (fiber.tag) {
    case HostText:
      return Unchanged;
    case HostComponent:
      // A form that was submitted has state, and what's in it can read that.
      return fiber.memoizedState === null ? GoInside : NeedsFiber;
    case HostPortal:
      return mayAnimateMoves ? NeedsFiber : GoInside;
    case SuspenseComponent:
    case ActivityComponent:
      return showsContent(fiber) ? GoInside : NeedsFiber;
    default:
      return canUpdateDirectly(fiber) ? GoInside : NeedsFiber;
  }
}

// Goes through everything in a node that isn't in the list itself. This isn't recursive,
// because a tree can be deeper than the stack.
function updateInside(parent: Fiber, isUnchanged: boolean): DirectUpdateStatus {
  let status: DirectUpdateStatus = Unchanged;
  if (!didContextChange && !includesSomeLane(parent.childLanes, renderLanes)) {
    return status;
  }
  if (isUnchanged) {
    enterUnchanged(parent);
  }
  let node: Fiber = parent;
  let rows = didContextChange ? null : getChildrenWithWork(node);
  let child: Fiber | null = rows === null ? node.child : rows[0];
  try {
    while (child !== null || node !== parent) {
      let previous = child;
      if (child === null) {
        // Back to what's around it.
        previous = node;
        leaveUnchanged(node);
        node = node.return as any;
        rows = didContextChange ? null : getChildrenWithWork(node);
      } else {
        const childStatus = compareUnchanged(child);
        if (childStatus === GoInside) {
          enterUnchanged(child);
          node = child;
          rows = didContextChange ? null : getChildrenWithWork(node);
          child = rows === null ? node.child : rows[0];
          continue;
        }
        if (childStatus > UpdatedDirectly) {
          parentsOfFailed.add(child);
          return NeedsFiber;
        }
        if (childStatus === UpdatedDirectly) {
          status = UpdatedDirectly;
        }
      }
      child =
        rows === null
          ? (previous as any).sibling
          : rows[rows.indexOf(previous as any) + 1] || null;
    }
    return status;
  } finally {
    // If something needs a fiber, or there was an error.
    while (node !== parent) {
      leaveUnchanged(node);
      parentsOfFailed.add(node);
      node = node.return as any;
    }
    if (isUnchanged) {
      leaveUnchanged(parent);
    }
  }
}

function enterUnchanged(fiber: Fiber): void {
  if (fiber.tag === ContextProvider) {
    pushProvider(fiber, fiber.type, fiber.memoizedProps.value);
  } else if (fiber.tag === HostPortal) {
    portalDepth++;
  }
}

function leaveUnchanged(fiber: Fiber): void {
  if (fiber.tag === ContextProvider) {
    popProvider(fiber.type, fiber);
  } else if (fiber.tag === HostPortal) {
    portalDepth--;
  }
}

// The same for something with other props that has the same children. A context can be one
// of them. Then the parent itself is what reads it.
function updateInsideChanged(parent: Fiber): DirectUpdateStatus {
  return didContextChange &&
    parent.dependencies !== null &&
    checkIfContextChanged(parent.dependencies)
    ? NeedsFiber
    : updateInside(parent, false);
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

// This is recursive, but a tree can be deeper than the stack.
const MAX_COMPARED_DEPTH = 100;
let comparedDepth: number = 0;

// Compares an element with its permanent fiber, and adds what changed to the list.
// The caller has made sure that it has the same type and key.
function updateElement(
  fiber: Fiber,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  const prevProps: any = fiber.memoizedProps;
  return prevProps === nextProps
    ? updateUnchanged(fiber)
    : compareNode(fiber, prevProps, nextProps, nextRef);
}

// The props are only the same for a component that has an update of its own, or that reads
// a context that changed.
function compareNode(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  if ((fiber.mode & NeedsFiberMode) !== NoMode) {
    return AlwaysNeedsFiber;
  }
  if ((fiber.mode & NeedsFiberOnceMode) !== NoMode) {
    fiber.mode &= ~NeedsFiberOnceMode;
    return NeedsFiber;
  }
  if (comparedDepth >= MAX_COMPARED_DEPTH) {
    // It goes on from the fiber of this one. If it has other props, what's around it will be
    // as deep the next time, so then it gets fibers right away, instead of being compared
    // first.
    return prevProps !== nextProps ? AlwaysNeedsFiber : NeedsFiber;
  }
  comparedDepth++;
  const status = canUpdateRefDirectly(fiber, nextRef)
    ? updateByTag(fiber, prevProps, nextProps, nextRef)
    : AlwaysNeedsFiber;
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

function updateByTag(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  switch (fiber.tag) {
    case HostComponent:
      return updateChangedElement(fiber, prevProps, nextProps, nextRef);
    case Fragment:
      return updateFragment(fiber, nextProps);
    case MemoComponent:
      return updateMemo(fiber, nextProps, nextRef);
    case ContextProvider:
      return updateProvider(fiber, prevProps, nextProps);
    case Mode:
      // It only tells what's in it to be strict, and those know that already.
      return pushUpdate(
        updateChildrenOfProps(fiber, prevProps, nextProps),
        fiber,
        nextProps,
        null,
        null,
      );
    case HostPortal:
      return updatePortal(fiber, nextProps);
    case SuspenseComponent:
    case ActivityComponent:
      return updateBoundary(fiber, prevProps, nextProps);
    default:
      return updateComponent(fiber, prevProps, nextProps, nextRef);
  }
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

// Adds a node to the list, after what's in it. It needs a fiber if any of that does.
function pushUpdate(
  statusOfChildren: DirectUpdateStatus,
  fiber: Fiber,
  nextProps: any,
  work: Fiber | null,
  nextRef: any,
): DirectUpdateStatus {
  if (statusOfChildren > UpdatedDirectly) {
    return statusOfChildren;
  }
  comparedUpdates[endOfUpdates++] = fiber;
  comparedUpdates[endOfUpdates++] = nextProps;
  comparedUpdates[endOfUpdates++] = work;
  comparedUpdates[endOfUpdates++] = childOfOwner;
  if (fiber.ref !== nextRef) {
    comparedUpdates[endOfUpdates++] = nextRef;
    flagsOfUpdates |= Callback;
    if (nextRef !== null) {
      staticFlagsOfUpdates |= RefStatic & ~fiber.flags;
    }
  } else {
    comparedUpdates[endOfUpdates++] = undefined;
  }
  comparedUpdates[endOfUpdates++] = null;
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
  return UpdatedDirectly;
}

// How many elements the node that's compared now adds without fibers. They're all
// created at once, so if this render can pause, there can't be too many of them.
const MAX_ADDED_AT_ONCE = 200;
let addedElements: number = 0;
let didAddDirectly: boolean = false;

export function canAddElement(count: number = 1): boolean {
  if (shouldPauseComparing()) {
    return false;
  }
  addedElements += count;
  return addedElements <= MAX_ADDED_AT_ONCE || !canPauseRender();
}

function pushChangedChild(child: Fiber, parent: Fiber, change: 1 | 2): void {
  comparedUpdates[endOfUpdates++] = child;
  comparedUpdates[endOfUpdates++] = parent;
  comparedUpdates[endOfUpdates++] = null;
  comparedUpdates[endOfUpdates++] = childOfOwner;
  comparedUpdates[endOfUpdates++] = undefined;
  comparedUpdates[endOfUpdates++] = change;
}

// Something that's added runs its effects between those of its siblings.
function pushAdded(added: Fiber, parent: Fiber): void {
  pushChangedChild(added, parent, Added);
  didAddDirectly = true;
  flagsOfUpdates |= HostUpdate;
}

// What a parent removes goes before everything else in it, followed by the ones that have
// another index now. So what it adds after that can go by the index. If the list already
// has something from inside of the parent, making place for it would move all of that
// again for each parent around it. So then it's added at the end, in one go.
type ChangedChildren = {
  // Where it goes in the list.
  position: number,
  parent: Fiber,
  childOfOwner: Fiber,
  removed: Array<Fiber>,
  // Each one is followed by its next index.
  reindexed: Array<any>,
};
const changedChildren: Array<ChangedChildren> = [];

function addChangedChildren(updates: DirectUpdates): DirectUpdates {
  if (changedChildren.length === 0) {
    return updates;
  }
  // Parents come after what's inside of them, but at the same place, they go first.
  changedChildren.reverse();
  changedChildren.sort((a, b) => a.position - b.position);
  const result: DirectUpdates = [];
  let next = 0;
  for (let i = 0; i < changedChildren.length; i++) {
    const {position, parent, removed, reindexed} = changedChildren[i];
    const child = changedChildren[i].childOfOwner;
    while (next < position) {
      result.push(updates[next++]);
    }
    for (let j = 0; j < removed.length; j++) {
      result.push(removed[j], parent, null, child, undefined, Removed);
    }
    for (let j = 0; j < reindexed.length; j += 2) {
      result.push(
        reindexed[j],
        parent,
        null,
        child,
        reindexed[j + 1],
        Reindexed,
      );
    }
  }
  while (next < updates.length) {
    result.push(updates[next++]);
  }
  return result;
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

function getContextToAdd(fiber: Fiber, count: number): HostContext | null {
  return count === 0 || canAddElement(count)
    ? getHostContextInside(fiber, ownerOfList)
    : null;
}

function updateChangedElement(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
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

  let status: DirectUpdateStatus = Unchanged;
  let plainNodes = null;
  const hasTextContent = shouldSetTextContent(fiber.type, nextProps);
  if (
    isText(prevChildren) !== isText(nextChildren) ||
    shouldSetTextContent(fiber.type, prevProps) !== hasTextContent
  ) {
    return NeedsFiber;
  }
  if (hasTextContent && fiber.child === null) {
    // It's a property of the element. In other renderers, it's a child. A <textarea>
    // or <noscript> never has other children, also if they aren't text.
    status = prevChildren !== nextChildren ? UpdatedDirectly : Unchanged;
  } else if (prevChildren !== nextChildren) {
    let plainStatus;
    try {
      plainStatus = comparePlainChildren(
        fiber,
        nextChildren,
        true,
        portalDepth === 0,
        getContextToAdd,
      );
    } catch {
      // Something that it adds can't be created. It throws again when this element renders
      // with a fiber, so that the right boundary handles it.
      return NeedsFiber;
    }
    if (plainStatus === PlainNeedsOwnFiber) {
      return NeedsFiber;
    }
    if (plainStatus === PlainNeedsFibers) {
      status = updateChildren(fiber, nextChildren);
    } else if (plainStatus === PlainUpdated) {
      flagsOfUpdates |= HostUpdate;
      status = UpdatedDirectly;
      plainNodes = nextPlainNodes;
    }
  } else {
    status = updateInsideChanged(fiber);
  }
  if (status > UpdatedDirectly) {
    return status;
  }
  // If something below it changed, it needs the next props as well. Otherwise, it
  // would look unchanged if the previous ones are rendered again.
  if (
    status === UpdatedDirectly ||
    // That it rendered counts as a change then.
    mayAnimateMoves ||
    fiber.ref !== nextRef ||
    // It does more than to update its attributes.
    !canSkipUpdate(fiber.type) ||
    !hasSameAttributes(prevProps, nextProps)
  ) {
    if (maySuspendCommit(fiber.type, nextProps)) {
      return AlwaysNeedsFiber;
    }
    pushUpdate(UpdatedDirectly, fiber, nextProps, null, nextRef);
    comparedUpdates[endOfUpdates - 1] = plainNodes;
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
  }
  return Unchanged;
}

function updateComponent(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  if (!canRenderEarly(fiber)) {
    return AlwaysNeedsFiber;
  }
  if (
    __DEV__ &&
    prevProps === nextProps &&
    fiber.tag === ClassComponent &&
    fiber.updateQueue !== null &&
    (fiber.updateQueue as any).queue.pending === null
  ) {
    // DevTools can ask an error boundary to show its error, or to stop.
    return NeedsFiber;
  }
  const isUnchanged =
    prevProps === nextProps ||
    (fiber.tag === SimpleMemoComponent && shallowEqual(prevProps, nextProps));
  if (isUnchanged && !hasOwnWork(fiber)) {
    return updateInside(fiber, false);
  }
  const work = renderEarly(
    fiber,
    isUnchanged ? prevProps : nextProps,
    nextRef,
    renderLanes,
    canRenderNow,
  );
  if (work === null) {
    return NeedsFiber;
  }
  // That was only asked before it rendered. So it isn't given up again right after that for
  // the few elements that most components return.
  nodesUntilCheck = NODES_PER_CHECK;
  const render: EarlyRender = getEarlyRender(work) as any;
  const {children} = render;
  const status = needsFiberAfterRender(work, render)
    ? NeedsFiber
    : children === DidBailOut
      ? updateInside(fiber, false)
      : updateChildren(fiber, children);
  if (status > UpdatedDirectly) {
    connectEarlyWork(fiber, work);
    return status;
  }
  disconnectEarlyWork(fiber, work);
  return pushUpdate(status, fiber, work.pendingProps, work, nextRef);
}

// It renders the component in it, unless the props are the same.
function updateMemo(
  fiber: Fiber,
  newProps: any,
  nextRef: any,
): DirectUpdateStatus {
  let nextProps = newProps;
  const component = fiber.child;
  if (component === null || !isEarlyRenderedType(component)) {
    return AlwaysNeedsFiber;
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
    return updateInside(fiber, false);
  }
  didCompareProps = false;
  // If it finished before a pause, that's what these have to be the same as.
  const finishedProps = getEarlyRenderedProps(component);
  if (finishedProps !== null && shallowEqual(finishedProps, nextProps)) {
    nextProps = finishedProps;
  }
  return pushUpdate(
    updateElement(component, nextProps, nextRef),
    fiber,
    nextProps,
    null,
    nextRef,
  );
}

// Its props are its children.
function updateFragment(fiber: Fiber, nextChildren: any): DirectUpdateStatus {
  if (fiber.ref !== null) {
    return AlwaysNeedsFiber;
  }
  const status = updateChildren(fiber, nextChildren);
  return status === Unchanged
    ? status
    : pushUpdate(status, fiber, nextChildren, null, null);
}

// The components inside of it read the value while they render here.
function updateProvider(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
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
    status = updateChildrenOfProps(fiber, prevProps, nextProps);
  } finally {
    popProvider(context, fiber);
    didContextChange = didContextChangeAbove;
  }
  return pushUpdate(status, fiber, nextProps, null, null);
}

// Its props are its children. They're somewhere else on the page, so what's added in it
// needs another container than everything else in this list.
function updatePortal(fiber: Fiber, nextChildren: any): DirectUpdateStatus {
  if (mayAnimateMoves) {
    // It isn't a part of the ViewTransition around it.
    return NeedsFiber;
  }
  portalDepth++;
  const status = updateChildren(fiber, nextChildren);
  portalDepth--;
  return pushUpdate(status, fiber, nextChildren, null, null);
}

// Whether that's all that a boundary has, and nothing is about to change that.
function showsContent(boundary: Fiber): boolean {
  const content = boundary.child;
  return !(
    boundary.memoizedState !== null ||
    content === null ||
    content.sibling !== null ||
    content.memoizedState !== null ||
    includesSomeLane(content.lanes, renderLanes) ||
    (__DEV__ && shouldSuspend(boundary))
  );
}

// If nothing in it suspends, a boundary that shows its content has nothing to do. If
// something does, it needs a fiber to show its fallback.
function updateBoundary(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
): DirectUpdateStatus {
  if (
    !showsContent(fiber) ||
    includesSomeLane(fiber.lanes, renderLanes) ||
    nextProps.mode === 'hidden' ||
    nextProps.defer === true ||
    nextProps.unstable_throttle !== undefined
  ) {
    return NeedsFiber;
  }
  const content: Fiber = fiber.child as any;
  const status = pushUpdate(
    updateChildrenOfProps(content, prevProps, nextProps),
    content,
    {mode: 'visible', children: nextProps.children},
    null,
    null,
  );
  return pushUpdate(status, fiber, nextProps, null, null);
}

function updateChildrenOfProps(
  parent: Fiber,
  prevProps: any,
  nextProps: any,
): DirectUpdateStatus {
  return prevProps.children === nextProps.children
    ? updateInsideChanged(parent)
    : updateChildren(parent, nextProps.children);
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

// The normal way to add a child warns if it has no key.
export function needsKeyWarning(child: any): boolean {
  return (
    typeof child === 'object' &&
    child !== null &&
    child.key === null &&
    child._store != null &&
    !child._store.validated
  );
}

// Only for a warning.
export function hasDuplicateKeys(children: any): boolean {
  if (!isArray(children)) {
    return false;
  }
  const keys: Set<string> = new Set();
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (
      typeof child === 'object' &&
      child !== null &&
      typeof child.key === 'string'
    ) {
      if (keys.has(child.key)) {
        return true;
      }
      keys.add(child.key);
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
        !isLazyType(nextChild.type) &&
        !isLazyType(child.elementType) &&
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

// Returns where the next one goes.
function pushRemoved(removed: Array<Fiber>, parent: Fiber): number {
  for (let i = 0; i < removed.length; i++) {
    pushChangedChild(removed[i], parent, Removed);
  }
  return endOfUpdates;
}

function updateChildren(parent: Fiber, children: any): DirectUpdateStatus {
  const nextChildren = unwrapTopLevelFragment(children);
  if (__DEV__ && hasDuplicateKeys(nextChildren)) {
    return NeedsFiber;
  }
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  let status: DirectUpdateStatus = Unchanged;
  let child: Fiber | null = parent.child;
  // Where the next one that's removed goes.
  let position = endOfUpdates;
  let removed = NONE;
  let reindexed = NONE;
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
    // Usually it's the same element as before, in the same place.
    const isSameElement =
      child !== null &&
      child.index === i &&
      child.elementType !== null &&
      child.elementType === nextChild.type &&
      child.key === nextChild.key;
    if (
      !isSameElement &&
      child !== null &&
      !isSamePlace(child, nextChild, i, isList)
    ) {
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
          const missing: Fiber = child;
          for (let j = i + 1; j < count; j++) {
            if (isSamePlace(missing, nextChildren[j], j, isList)) {
              return NeedsFiber;
            }
          }
          if (!canRemoveDirectly(missing, parent)) {
            return NeedsFiber;
          }
          removed = removed === NONE ? [] : removed;
          removed.push(missing);
          child = missing.sibling;
        }
      }
    }
    if (
      !isSameElement &&
      existing !== null &&
      isReplaced(existing, nextChild)
    ) {
      if (!canRemoveDirectly(existing, parent)) {
        return NeedsFiber;
      }
      removed = removed === NONE ? [] : removed;
      removed.push(existing);
      child = existing.sibling;
      existing = null;
    }
    if (removed !== NONE && position === endOfUpdates) {
      position = pushRemoved(removed, parent);
      removed = NONE;
      status = UpdatedDirectly;
    }
    if (existing === null) {
      if (
        !canChangeChildrenDirectly(parent) ||
        (enableOptimisticKey && getKey(nextChild) === REACT_OPTIMISTIC_KEY) ||
        (__DEV__ && isList && needsKeyWarning(nextChild))
      ) {
        return NeedsFiber;
      }
      const added = create(parent, nextChild, i);
      if (added === null) {
        return NeedsFiber;
      }
      pushAdded(added, parent);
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
    const childStatus = updateChild(existing, nextChild);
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
  if (removed !== NONE && position === endOfUpdates) {
    position = pushRemoved(removed, parent);
    removed = NONE;
    status = UpdatedDirectly;
  }
  if (removed !== NONE || reindexed !== NONE) {
    changedChildren.push({
      position,
      parent,
      childOfOwner,
      removed,
      reindexed,
    });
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
      return isSamePortal(child, nextChild) ? nextChild.children : OtherNode;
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

// If a render was abandoned, what it had would stay in memory.
function releaseAbandonedWork(fiber: Fiber): void {
  const work = fiber.alternate;
  if (
    work !== null &&
    work.renderId !== currentRenderId &&
    !isPausedRenderId(work.renderId)
  ) {
    releaseWork(fiber);
  }
}

// Updates a node with the next child that's in the same place.
function updateChild(child: Fiber, nextChild: any): DirectUpdateStatus {
  releaseAbandonedWork(child);
  if (
    __DEV__ &&
    typeof nextChild === 'object' &&
    (nextChild as any)._debugInfo != null
  ) {
    // The fiber has a copy of this.
    return NeedsFiber;
  }
  const nextProps = getNextProps(child, nextChild);
  if (nextProps === OtherNode) {
    return NeedsFiber;
  }
  const status = updateNode(child, nextProps, refOfNextProps);
  if (status <= UpdatedDirectly) {
    releaseFinishedWork(child);
  }
  return status;
}

// An earlier attempt of this render may have paused in here, and it doesn't need that
// anymore.
function releaseFinishedWork(fiber: Fiber): void {
  if (
    fiber.alternate !== null &&
    fiber.alternate.renderId === currentRenderId
  ) {
    releaseWork(fiber);
  }
}

function updateNode(
  fiber: Fiber,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  if (fiber.tag === HostText) {
    if (fiber.memoizedProps === nextProps) {
      return Unchanged;
    }
    flagsOfUpdates |= HostUpdate;
    return pushUpdate(Unchanged, fiber, nextProps, null, null);
  }
  return canUpdateDirectly(fiber)
    ? updateElement(fiber, nextProps, nextRef)
    : AlwaysNeedsFiber;
}

function create(parent: Fiber, nextChild: any, index: number): Fiber | null {
  if (portalDepth > 0) {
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

// Called when a commit is done. These are only for comparing, but what they point to would
// stay in memory until the next update, even if its root is gone.
export function releaseComparedFibers(): void {
  if (comparedUpdates.length !== 0) {
    comparedUpdates = [];
  }
  changedChildren.length = 0;
  parentsOfFailed.clear();
  releasePlainNodes();
  ownerOfList = childOfOwner = null as any;
}

// Called before the children of a node are compared.
export function startDirectUpdates(
  current: Fiber,
  lanes: Lanes,
  mayHaveContextChange: boolean,
): void {
  ownerOfList = current;
  renderLanes = lanes;
  didContextChange = mayHaveContextChange;
  portalDepth = 0;
  didAddDirectly = false;
  addedElements = 0;
  comparedDepth = 0;
  endOfUpdates = 0;
  // Changing the length is slow, also if it's the same.
  if (changedChildren.length !== 0) {
    changedChildren.length = 0;
  }
  flagsOfUpdates = staticFlagsOfUpdates = NoFlags;
}

// Called if the children have to be compared in another way.
export function abandonDirectUpdates(): void {
  keepEarlyRenders(comparedUpdates, 0, endOfUpdates);
}

// Gives the list to the fiber that updates them when it commits. Returns false if
// something that was added couldn't be created.
export function finishDirectUpdates(workInProgress: Fiber): boolean {
  if (endOfUpdates > 0 || changedChildren.length > 0) {
    comparedUpdates.length = endOfUpdates;
    setDirectUpdates(workInProgress, addChangedChildren(comparedUpdates));
    workInProgress.flags |= DirectUpdate;
    comparedUpdates = [];
  }
  workInProgress.flags |= flagsOfUpdates;
  workInProgress.subtreeFlags |= staticFlagsOfUpdates;
  return !didAddDirectly || createAddedInstances(workInProgress);
}

// If a child is an element or text that can be updated without a fiber, adds that
// to the list of the parent. Returns false if it needs one. The caller has made
// sure that it has the same type, key and ref.
export function updateDirectly(
  child: Fiber,
  nextProps: any,
  nextRef: any,
  isBeforeFibers: boolean,
  areDifferent: boolean,
): boolean {
  childOfOwner = child;
  canRenderNow = isBeforeFibers;
  didCompareProps = areDifferent;
  const start = endOfUpdates;
  const changedBefore = changedChildren.length;
  const prevFlags = flagsOfUpdates;
  const prevStaticFlags = staticFlagsOfUpdates;
  const status = updateNode(child, nextProps, nextRef);
  // This one gets its fiber right away.
  child.mode &= ~NeedsFiberOnceMode;
  if (parentsOfFailed.size !== 0) {
    parentsOfFailed.delete(child);
  }
  if (status > UpdatedDirectly) {
    keepEarlyRenders(comparedUpdates, start, endOfUpdates);
    endOfUpdates = start;
    if (changedChildren.length !== changedBefore) {
      changedChildren.length = changedBefore;
    }
    flagsOfUpdates = prevFlags;
    staticFlagsOfUpdates = prevStaticFlags;
    return false;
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
  connectEarlyWork(fiber, work);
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
    if (updates[i + 5] === Added) {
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
  // Whether something in a child, or the child itself, changed.
  isOutdated: (child: Fiber) => boolean,
): OutdatedChildren | null {
  if (!hasDirectUpdates(workInProgress)) {
    return null;
  }
  const permanentParent = workInProgress.alternate;
  const updates = getDirectUpdates(workInProgress);
  let outdated: OutdatedChildren | null = null;
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    const child: Fiber = updates[i + 3];
    if (isOutdated(child)) {
      outdated = outdated || new Map();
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
    const child: Fiber = updates[i + 3];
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

// Where the entries end that come before the child with this index. An effect of what's
// in a child runs between those of its siblings.
export function getEndOfUpdatesBefore(
  updates: DirectUpdates,
  start: number,
  beforeIndex: number,
): number {
  if (beforeIndex === Infinity) {
    return updates.length;
  }
  let end = start;
  while (end < updates.length && updates[end + 3].index < beforeIndex) {
    end += DirectUpdateLength;
  }
  return end;
}

// The children that something in the list is in, or null if there's no list.
export function getUpdatedChildren(workInProgress: Fiber): Set<Fiber> | null {
  if (!hasDirectUpdates(workInProgress)) {
    return null;
  }
  const updates = getDirectUpdates(workInProgress);
  const children: Set<Fiber> = new Set();
  for (let i = 0; i < updates.length; i += DirectUpdateLength) {
    children.add(updates[i + 3]);
  }
  return children;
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
    let parent: Fiber | null = updates[i + 5] === Removed ? node : null;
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
      const change = list[i + 5];
      if (change !== Reindexed) {
        callback(
          list[i],
          list[i + 1],
          list[i + 2],
          change === Added || change === Removed ? change : null,
        );
      }
    }
  }
}

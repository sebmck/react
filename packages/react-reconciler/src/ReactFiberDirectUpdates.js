/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext, Wakeable} from 'shared/ReactTypes';
import type {Flags} from './ReactFiberFlags';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {OffscreenState} from './ReactFiberOffscreenComponent';

import hasOwn from 'shared/hasOwn';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import {
  enableCPUSuspense,
  enableOptimisticKey,
  enableSuspenseThrottleConfig,
} from 'shared/ReactFeatureFlags';
import shallowEqual from 'shared/shallowEqual';
import {
  REACT_ELEMENT_TYPE,
  REACT_FRAGMENT_TYPE,
  REACT_PORTAL_TYPE,
  isOptimisticKey,
  isFragmentType,
} from 'shared/ReactSymbols';

import {
  createFiberFromElement,
  createFiberFromPortal,
  createFiberFromText,
} from './ReactFiber';
import {isLazyType} from './ReactFiberThenable';
import {
  canSkipUpdate,
  getRootHostContext,
  isSingletonScope,
  maySuspendCommit,
  shouldSetTextContent,
} from './ReactFiberConfig';
import {
  canRemoveTree,
  getFlagsOfTree,
  getHostContextInside,
  getPortalAround,
} from './ReactFiberDirectChildren';
import {
  canRenderEarly,
  connectEarlyWork,
  disconnectEarlyWork,
  getEarlyRender,
  getEarlyRenderedProps,
  isEarlyRenderedType,
  keepUpdate,
  needsFiberAfterRender,
  releaseWork,
  renderEarly,
  lastFailure,
  childrenWithoutFiber,
  componentWithoutFiber,
  createWorkWithChildren,
  forgetComponentWithoutFiber,
  lateReaders,
} from './ReactFiberEarlyRender';
import {DidBailOut} from './ReactFiberBeginWork';
import {
  resolveClassComponentProps,
  setInstanceWithChangedProps,
} from './ReactFiberClassComponent';
import {NoLane, NoLanes, includesSomeLane} from './ReactFiberLane';
import {
  type HostPosition,
  getHostPosition,
  setHostPosition,
} from './ReactFiberHostContext';
import {
  PermanentFiberId,
  getChildrenWithWork,
  getPermanentFiber,
} from './ReactFiberPermanentFiber';
import {
  checkIfContextChanged,
  closestProvidedValue,
  mayReadContext,
  hasSameValue,
  popProvider,
  popProvidersInside,
  pushProvider,
} from './ReactFiberNewContext';
import {isCompatibleFamilyForHotReloading} from './ReactFiberHotReloading';
import {shouldSuspend} from './ReactFiberReconciler';
import {
  canPauseRender,
  markSkippedUpdateLanes,
  peekDeferredLane,
  renderAdded,
  shouldPauseRender,
} from './ReactFiberWorkLoop';
import {
  compareMemo,
  currentRenderId,
  keepAdded,
  takeAdded,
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
  Placement,
  Ref,
  RefStatic,
  MaySuspendCommit,
  ShouldSuspendCommit,
  Snapshot,
  StaticMask,
  StoreConsistency,
  Update,
  Visibility,
} from './ReactFiberFlags';
import {
  NeedsFiberMode,
  NeedsFiberOnceMode,
  NoMode,
  StrictEffectsMode,
} from './ReactTypeOfMode';
import {
  ActivityComponent,
  ClassComponent,
  ContextConsumer,
  ContextProvider,
  ForwardRef,
  Fragment,
  HostPortal,
  HostRoot,
  HostSingleton,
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

// One thing that changes. They're in the order in which React visits the tree: a parent
// comes after its children, but what it removes comes before all of them.
export type ListedUpdate = {
  // The permanent one.
  fiber: Fiber,
  change: DirectChange,
  // The child of the fiber with the list that it's in.
  child: Fiber,
  // Its next props, and the previous ones once this has committed. If it was added,
  // removed or moved, that's its parent, because it may not lead there anymore.
  props: any,
  // Its next ref, or undefined if that's the same. If it suspended, what it waits for.
  ref: any,
  // What a component without a fiber returned, and undefined for everything else.
  returned: any,
  // The fiber that it was rendered with if it's a component, unless nothing needs it.
  work: Fiber | null,
  next: ListedUpdate | null,
};

type DirectChange = 0 | 1 | 2 | 3 | 4 | 5;
export const Updated = 0;
export const Added = 1;
export const Removed = 2;
// Some have another index now. They're all in one update, and its props are a list with
// their parent, and then each of them followed by its next index. That's inverted if it
// moves. Then an update of its own moves its DOM nodes.
export const Reindexed = 3;
export const Moved = 4;
// A boundary that hides its content, because something in it suspended. Its fallback comes
// right after it, as something that's added.
export const Suspended = 5;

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

export function getFirstUpdate(workInProgress: Fiber): ListedUpdate | null {
  if ((workInProgress.flags & DirectUpdate) === NoFlags) {
    return null;
  }
  if (workInProgress.tag === HostRoot) {
    return workInProgress.elementType;
  }
  if (!canHaveDirectUpdates(workInProgress)) {
    return null;
  }
  return isStoredOnInstance(workInProgress)
    ? workInProgress.stateNode
    : (workInProgress.updateQueue as any);
}

function setFirstUpdate(
  workInProgress: Fiber,
  first: ListedUpdate | null,
): void {
  if (workInProgress.tag === HostRoot) {
    // It has an instance and a queue of its own, but no type. This one is never copied to
    // the permanent fiber.
    workInProgress.elementType = first;
  } else if (isStoredOnInstance(workInProgress)) {
    workInProgress.stateNode = first;
  } else {
    workInProgress.updateQueue = first as any;
  }
}

export function hasDirectUpdates(workInProgress: Fiber): boolean {
  return getFirstUpdate(workInProgress) !== null;
}

export function canHaveDirectUpdates(parent: Fiber): boolean {
  switch (parent.tag) {
    case HostRoot:
      // All of a small app would be one step then, and a render only pauses between them.
      return !canPauseRender();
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
    if (name !== 'children' && name !== 'ref' && hasOwn(nextProps, name)) {
      if (!is(prevProps[name], nextProps[name]) || !hasOwn(prevProps, name)) {
        return false;
      }
      count++;
    }
  }
  for (const name in prevProps) {
    if (name !== 'children' && name !== 'ref' && hasOwn(prevProps, name)) {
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
// Whether a context above has a different value than before.
let didContextChange = false;
// The permanent fiber of the one that gets the list, and its child that's compared now.
let ownerOfList: Fiber = null as any;
let childOfOwner: Fiber = null as any;
// The list that's being made.
let firstUpdate: ListedUpdate | null = null;
// Its end is in an object that's as new as the list. V8 has to remember each pointer from
// something old to something new, and a variable of this file is old. There's one of these for
// each component that updates.
let listEnd: {update: ListedUpdate | null} = {update: null};
// What the one with the list needs for these. The layout phase attaches refs and runs
// effects if it has Callback. Only a root uses that for something else as well, and both can
// be done in one commit. The static flags are only those that something has for the first time.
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
  if (!hasWork(fiber) && !(didContextChange && mayReadContext(fiber))) {
    return Unchanged;
  }
  if (fiber.alternate !== null) {
    releaseAbandonedWork(fiber);
  }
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
  return fiber.tag === HostText
    ? Unchanged
    : canGoInside(fiber)
      ? GoInside
      : NeedsFiber;
}

function canGoInside(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case HostComponent:
      // A form that was submitted has state, and what's in it can read that.
      return fiber.memoizedState === null;
    case HostSingleton:
      // What's in <head> can come from anywhere in the page.
      return !isSingletonScope(fiber.type);
    case HostPortal:
      return !mayAnimateMoves;
    case SuspenseComponent:
    case ActivityComponent:
      return showsContent(fiber);
    default:
      return canPassThrough(fiber) || isEarlyRenderedType(fiber);
  }
}

// The way down to a node gets fibers right away, without looking for it at each level.
function expectFibersUpTo(first: Fiber, root: Fiber): void {
  let node: Fiber | null = first;
  while (node !== null && node !== root) {
    parentsOfFailed.add(node);
    node = node.return;
  }
}

let comparedComponent: Fiber | null = null;
let comparedStatus: DirectUpdateStatus = Unchanged;

// Renders everything that was updated, and compares its children, before the root has a
// fiber. `updated` is the component, or if there are several, the closest one around all of
// them. What's between that and the root stays as it is. Returns false if it can't, and then
// nothing rendered. After it returned true, takeOnlyUpdates or giveOnlyUpdates has to
// be next.
export function compareOnlyComponent(
  updated: Fiber,
  root: Fiber,
  lanes: Lanes,
): boolean {
  if (
    (updated.mode & (NeedsFiberMode | NeedsFiberOnceMode)) !== NoMode ||
    // Fast Refresh. Its parent does that.
    (__DEV__ && (updated as any)._debugNeedsRemount)
  ) {
    return false;
  }
  startDirectUpdates(root, lanes, false);
  let providers: Array<Fiber> | null = null;
  let child = updated;
  let parent = child.return;
  // If something next to a new component suspends or throws, it never gets on the page. But
  // it still leads to the root. What a render has worked on did mount, with all around it.
  let mayBeUnmounted = true;
  while (true) {
    // If it was removed, it doesn't lead to the root anymore.
    if (parent === null) {
      return false;
    }
    mayBeUnmounted = mayBeUnmounted && child.renderId !== PermanentFiberId;
    const permanentParent: Fiber =
      parent.alternate !== null ? getPermanentFiber(parent) : parent;
    // If it's another one, a render that was given up worked on it, for example because of
    // an error. If the child was removed since, it still leads there.
    if (mayBeUnmounted || permanentParent !== parent) {
      parent = permanentParent;
      let sibling = parent.child;
      while (sibling !== child) {
        if (sibling === null) {
          return false;
        }
        sibling = sibling.sibling;
      }
      child.return = parent;
    }
    if (parent === root) {
      break;
    }
    if (
      !canGoInside(parent) ||
      (__DEV__ && (parent as any)._debugNeedsRemount)
    ) {
      portalDepth = 0;
      expectFibersUpTo(parent, root);
      return false;
    }
    markSkippedUpdateLanes(parent.lanes);
    if (parent.tag === ContextProvider) {
      providers = providers === null ? [] : providers;
      providers.push(parent);
    } else if (parent.tag === HostPortal) {
      portalDepth++;
    }
    child = parent;
    parent = parent.return;
  }
  // So this is only looked up in the first update of a component.
  updated.renderId = PermanentFiberId;
  childOfOwner = child;
  canRenderNow = true;
  comparedComponent = updated;
  comparedStatus = NeedsFiber;
  try {
    // From the outside to the inside.
    if (providers !== null) {
      for (let i = providers.length - 1; i >= 0; i--) {
        enterUnchanged(providers[i]);
      }
    }
    // Like updateUnchanged, which is only called in one place so that it's compiled with it.
    const status = compareUnchanged(updated);
    comparedStatus = status === GoInside ? updateInside(updated, true) : status;
  } catch {
    // The value of a provider around it throws now. It throws again when it renders from the
    // root, so that the right boundary handles it.
  }
  popProvidersInside(null);
  portalDepth = 0;
  return true;
}

// What all of the updates that takeOnlyUpdates returned have to do. It has Placement if a
// child was added, removed or moved.
export let flagsOfOnlyUpdates: Flags = NoFlags;

// What compareOnlyComponent found, if it can be committed without a fiber for the root.
export function takeOnlyUpdates(isTransition: boolean): ListedUpdate | null {
  // The stores have to be compared again before a render that can pause commits.
  const needsRoot = isTransition ? StoreConsistency : NoFlags;
  if (
    comparedStatus !== UpdatedDirectly ||
    // The commit may have to wait for an image or a stylesheet with the last one.
    (staticFlagsOfUpdates & (Snapshot | MaySuspendCommit)) !== NoFlags ||
    (flagsOfUpdates & needsRoot) !== NoFlags
  ) {
    return null;
  }
  flagsOfOnlyUpdates =
    flagsOfUpdates | (didChangeChildren ? Placement : NoFlags);
  const first = firstUpdate;
  comparedComponent = firstUpdate = listEnd.update = null;
  return first;
}

// Otherwise the root needs a fiber, and this gives it what was found. Returns false if
// the root has to render, but what rendered already doesn't have to do so again.
export function giveOnlyUpdates(workInProgressRoot: Fiber): boolean {
  const component: Fiber = comparedComponent as any;
  comparedComponent = null;
  if ((flagsOfUpdates & Visibility) !== NoFlags) {
    // The root can't show a fallback for a boundary without a fiber.
    comparedStatus = NeedsFiber;
  }
  if (
    comparedStatus > UpdatedDirectly ||
    // Only the commit without the root adds this lane to the parents.
    peekDeferredLane() !== NoLane
  ) {
    keepEarlyRenders(firstUpdate);
    expectFibersUpTo(component, ownerOfList);
    return false;
  }
  finishDirectUpdates(workInProgressRoot);
  return true;
}

// Goes through everything in a node that isn't in the list itself. This isn't recursive,
// because a tree can be deeper than the stack.
function updateInside(parent: Fiber, isUnchanged: boolean): DirectUpdateStatus {
  let status: DirectUpdateStatus = Unchanged;
  if (!didContextChange && !includesSomeLane(parent.childLanes, renderLanes)) {
    return status;
  }
  const providedAbove = closestProvidedValue;
  const portalDepthAbove = portalDepth;
  let node: Fiber = parent;
  let rows = didContextChange ? null : getChildrenWithWork(node);
  let child: Fiber | null = rows === null ? node.child : rows[0];
  try {
    if (isUnchanged) {
      enterUnchanged(parent);
    }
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
          node = child;
          enterUnchanged(node);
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
  } catch {
    // The value of a provider throws. That happens again when this one has a fiber, so that
    // the right boundary handles it.
    return NeedsFiber;
  } finally {
    // If something needs a fiber, or there was an error.
    while (node !== parent) {
      parentsOfFailed.add(node);
      node = node.return as any;
    }
    portalDepth = portalDepthAbove;
    popProvidersInside(providedAbove);
  }
}

function enterUnchanged(fiber: Fiber): void {
  if (fiber.tag === ContextProvider) {
    pushProvider(fiber, fiber.type, fiber.memoizedProps);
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
// of them. Then the parent itself is what reads it. If it was hidden when that changed, it
// only has a lane for it.
function updateInsideChanged(parent: Fiber): DirectUpdateStatus {
  return hasOwnWork(parent) ? NeedsFiber : updateInside(parent, false);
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

// This is recursive, but a tree can be deeper than the stack. In Chromium, that has room for
// about 850 levels before this code is optimized, and the app needs some of it too.
const MAX_COMPARED_DEPTH = 200;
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
  const depth = comparedDepth++;
  const providedAbove = closestProvidedValue;
  const didContextChangeAbove = didContextChange;
  const portalDepthAbove = portalDepth;
  let status: DirectUpdateStatus = NeedsFiber;
  try {
    status =
      fiber.ref === nextRef || canUpdateRefDirectly(fiber, nextRef)
        ? updateByTag(fiber, prevProps, nextProps, nextRef)
        : AlwaysNeedsFiber;
  } catch {
    // A prop can throw when it's read, or the comparison of a memo component, or something
    // that it adds can't be created. That happens again when this one has a fiber, so that
    // the right boundary handles it. The stack can also be full, at any place in there.
    didContextChange = didContextChangeAbove;
    portalDepth = portalDepthAbove;
    popProvidersInside(providedAbove);
  }
  comparedDepth = depth;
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
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
    case ClassComponent:
    case ContextConsumer:
      return updateComponent(fiber, prevProps, nextProps, nextRef);
    default:
      return AlwaysNeedsFiber;
  }
}

// Refs are detached and attached when this commits, in the same phases as always.
function canUpdateRefDirectly(fiber: Fiber, nextRef: any): boolean {
  switch (fiber.tag) {
    case HostComponent:
    case ClassComponent:
      return typeof nextRef === 'function' || typeof nextRef === 'object';
    case ActivityComponent:
      return false;
    default:
      // For these, it's only a prop.
      return true;
  }
}

// Adds something after another update, or first.
function addUpdate(
  previous: ListedUpdate | null,
  fiber: Fiber,
  change: DirectChange,
  props: any,
  ref: any,
  work: Fiber | null,
): ListedUpdate {
  const update: ListedUpdate = {
    fiber,
    change,
    child: childOfOwner,
    props,
    ref,
    returned: undefined,
    work,
    next: previous === null ? firstUpdate : previous.next,
  };
  if (previous === null) {
    firstUpdate = update;
  } else {
    previous.next = update;
  }
  if (previous === listEnd.update) {
    listEnd.update = update;
  }
  return update;
}

// Removes what was added after another update. What rendered for it doesn't render again.
function takeBackUpdates(previous: ListedUpdate | null): void {
  keepEarlyRenders(previous === null ? firstUpdate : previous.next);
  listEnd.update = previous;
  if (previous === null) {
    firstUpdate = null;
  } else {
    previous.next = null;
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
  const didRefChange = fiber.ref !== nextRef;
  if (didRefChange) {
    flagsOfUpdates |= Callback;
    if (nextRef !== null) {
      staticFlagsOfUpdates |= RefStatic & ~fiber.flags;
    }
  }
  addUpdate(
    listEnd.update,
    fiber,
    Updated,
    nextProps,
    didRefChange ? nextRef : undefined,
    work,
  );
  if (work !== null) {
    const flags = work.flags;
    if ((flags & Update) !== NoFlags) {
      flagsOfUpdates |= Callback | HostUpdate;
    }
    flagsOfUpdates |= flags & (Passive | StoreConsistency);
    // This is for what's inside of the owner. It can mean something else for itself.
    staticFlagsOfUpdates |=
      (flags & StaticMask & ~fiber.flags) | (flags & Snapshot);
  }
  return UpdatedDirectly;
}

// How many elements the node that's compared now adds. They're all
// created at once, so if this render can pause, there can't be too many of them.
const MAX_ADDED_AT_ONCE = 200;
let addedElements: number = 0;
// Whether a child was added, removed or moved.
let didChangeChildren: boolean = false;

export function canAddElement(): boolean {
  if (shouldPauseComparing()) {
    return false;
  }
  addedElements++;
  return addedElements <= MAX_ADDED_AT_ONCE || !canPauseRender();
}

// Something that's added runs its effects between those of its siblings.
function pushAdded(added: Fiber, parent: Fiber): void {
  addUpdate(listEnd.update, added, Added, parent, undefined, null);
  didChangeChildren = true;
  const flags = getFlagsOfTree(added);
  flagsOfUpdates |= HostUpdate | getFlagsToRunEffects(flags);
  staticFlagsOfUpdates |= flags & StaticMask;
}

// It moves after what's in it changed, and before its own props, ref and effects do.
function pushMoved(moved: Fiber, parent: Fiber): void {
  const own = listEnd.update;
  if (own !== null && own.fiber === moved) {
    addUpdate(own, moved, own.change, own.props, own.ref, own.work).returned =
      own.returned;
    own.change = Moved;
    own.props = parent;
    own.ref = own.returned = undefined;
    own.work = null;
  } else {
    addUpdate(own, moved, Moved, parent, undefined, null);
  }
  didChangeChildren = true;
  flagsOfUpdates |= HostUpdate;
}

// Comparing and adding is a lot faster than rendering, but it also adds up.
const NODES_PER_CHECK = 16;
let nodesUntilCheck = 0;

function shouldPauseComparing(): boolean {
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
  } else {
    status = updateChildrenOfProps(fiber, prevProps, nextProps);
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
    if (
      (flagsOfUpdates & HostUpdate) === NoFlags &&
      (mayAnimateMoves || needsHostUpdate(fiber.type, prevProps, nextProps))
    ) {
      flagsOfUpdates |= HostUpdate;
    }
    return UpdatedDirectly;
  }
  // It's not in the list, so this is the only chance to remember these. They're the same as
  // the previous ones. But if they render again, it has to know that nothing rendered
  // since. Otherwise, that would count as an update for a view transition, and an array in
  // there that the app changed would show up.
  fiber.pendingProps = fiber.memoizedProps = nextProps;
  return Unchanged;
}

// Whether it's a PureComponent that has nothing else to call or to read if its props are
// equal. Its state only changes in an update of its own.
function comparesOnlyProps(Component: any, instance: any): boolean {
  return (
    Component.prototype.isPureReactComponent === true &&
    typeof instance.shouldComponentUpdate !== 'function' &&
    typeof Component.getDerivedStateFromProps !== 'function' &&
    Component.contextType == null
  );
}

// In development, each element that a component creates gets an Error, for the stack of its
// owner. In Chrome that takes longer the deeper the stack is. Comparing calls itself for each
// level of the page, so a component far below gets a fiber: then it renders in the work loop.
// Tests also run without this, so that development and production take the same way there.
const MAX_LEVELS_IN_DEVELOPMENT = 1;

function isDeep(fiber: Fiber): boolean {
  let levels = 0;
  let node = fiber.return;
  while (node !== null && node !== ownerOfList) {
    levels++;
    if (levels > MAX_LEVELS_IN_DEVELOPMENT) {
      return true;
    }
    node = node.return;
  }
  return false;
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
    markSkippedUpdateLanes(fiber.lanes);
    return updateInside(fiber, false);
  }
  if (__DEV__ && __FLAT__ && isDeep(fiber)) {
    return NeedsFiber;
  }
  if (
    // Otherwise something before it may suspend. Then it has to begin like the others, so
    // that an update of its own that comes next doesn't wait for that.
    canRenderNow &&
    fiber.tag === ClassComponent &&
    fiber.ref === nextRef &&
    comparesOnlyProps(fiber.type, fiber.stateNode) &&
    !hasOwnWork(fiber)
  ) {
    const instance = fiber.stateNode;
    if (shallowEqual(prevProps, nextProps)) {
      // The same as if it had rendered. The next props are equal, so it doesn't matter if
      // this render is abandoned. An earlier one that was can have left other props and
      // state in the instance.
      fiber.pendingProps = fiber.memoizedProps = nextProps;
      instance.props = resolveClassComponentProps(fiber.type, nextProps);
      instance.state = fiber.memoizedState;
      markSkippedUpdateLanes(fiber.lanes);
      return updateInside(fiber, false);
    }
    if (!fiber.type.defaultProps) {
      // So it doesn't compare them again. With default props, they can be equal after all.
      setInstanceWithChangedProps(instance);
    }
  }
  const props = isUnchanged ? prevProps : nextProps;
  let work = renderEarly(fiber, props, nextRef, renderLanes, canRenderNow);
  setInstanceWithChangedProps(null);
  if (work === null) {
    return NeedsFiber;
  }
  // That was only asked before it rendered. So it isn't given up again right after that for
  // the few elements that most components return.
  nodesUntilCheck = NODES_PER_CHECK;
  let render = work !== fiber ? getEarlyRender(work) : null;
  const children = render !== null ? render.children : childrenWithoutFiber;
  const status =
    render !== null &&
    needsFiberAfterRender(
      work,
      render,
      comparedComponent !== null ? peekDeferredLane() : NoLane,
    )
      ? NeedsFiber
      : children === DidBailOut
        ? updateInside(fiber, false)
        : updateChildren(fiber, children);
  if (
    render === null &&
    (status > UpdatedDirectly ||
      // Something that it returned has read a context for it.
      (lateReaders !== null && lateReaders.has(fiber)))
  ) {
    render = createWorkWithChildren(fiber, props, children, renderLanes);
    work = render.work;
  }
  if (status > UpdatedDirectly) {
    connectEarlyWork(fiber, work);
    keepUpdate(work);
    return status;
  }
  if (render === null) {
    pushUpdate(status, fiber, props, null, nextRef);
    (listEnd.update as any).returned = children;
    return UpdatedDirectly;
  }
  if (children === DidBailOut) {
    // A context that's one of its children wasn't read this time.
    work.dependencies = fiber.dependencies;
  }
  disconnectEarlyWork(fiber, work);
  // It isn't one of those that need a fiber after all.
  render.isKept = false;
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
  let areEqual;
  if (compare === null) {
    areEqual = shallowEqual(component.memoizedProps, nextProps);
  } else if (canRenderNow) {
    areEqual = compareMemo(fiber, compare, nextProps);
  } else {
    // Like a component, it's called in the order of the tree.
    return NeedsFiber;
  }
  if (areEqual && fiber.ref === nextRef) {
    return updateInside(fiber, false);
  }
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
  const status = updateChildren(fiber, nextChildren);
  if (status === Unchanged) {
    // Like for an element, it has to know that these are the last ones that it showed.
    fiber.pendingProps = fiber.memoizedProps = nextChildren;
    return status;
  }
  return pushUpdate(status, fiber, nextChildren, null, null);
}

// The components inside of it read the value while they render here.
/** @noinline */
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
    didContextChangeAbove || !hasSameValue(prevProps, nextProps);
  // If something in here throws, compareNode takes it off again.
  pushProvider(fiber, context, nextProps);
  const status = updateChildrenOfProps(fiber, prevProps, nextProps);
  popProvider(context, fiber);
  didContextChange = didContextChangeAbove;
  return pushUpdate(status, fiber, nextProps, null, null);
}

// Its props are its children. They're somewhere else on the page, so what's added in it
// needs another container than everything else in this list.
/** @noinline */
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

// Returns what a component in the content waits for, if that's why it can't be updated.
function findSuspendedThenable(content: Fiber): Wakeable | null {
  const failed = lastFailure.component;
  const render = failed !== null ? getEarlyRender(failed) : null;
  const thenables =
    render !== null && render.failure !== null
      ? render.failure.thenables
      : null;
  if (thenables === null) {
    return null;
  }
  let node: Fiber = getPermanentFiber(failed as any);
  while (node !== content) {
    if (node.tag === SuspenseComponent) {
      // It's the one that shows a fallback.
      return null;
    }
    // It doesn't need a fiber for that.
    node.mode &= ~NeedsFiberOnceMode;
    node = getPermanentFiber(node.return as any);
  }
  return thenables[thenables.length - 1] as any;
}

// Whether it's hidden, and what's in there doesn't change. That's how an app looks with tabs
// or pages that it keeps, each time that something around them renders. If some of it still
// has to render, or waits for data, it renders again, so that it isn't forgotten.
function staysHidden(boundary: Fiber, prevProps: any, nextProps: any): boolean {
  if (
    nextProps.mode !== 'hidden' ||
    prevProps.mode !== 'hidden' ||
    (boundary.lanes | boundary.childLanes) !== NoLanes ||
    (didContextChange && mayReadContext(boundary))
  ) {
    return false;
  }
  const content = boundary.child;
  const state: OffscreenState | null =
    content !== null ? content.memoizedState : null;
  return (
    boundary.memoizedState === null &&
    content !== null &&
    state !== null &&
    state.baseLanes === NoLanes &&
    isSameContent(content, prevProps.children, nextProps.children)
  );
}

// If nothing in it suspends, a boundary that shows its content has nothing to do. If
// something does, it needs a fiber to show its fallback.
/** @noinline */
function updateBoundary(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
): DirectUpdateStatus {
  if (staysHidden(fiber, prevProps, nextProps)) {
    fiber.pendingProps = fiber.memoizedProps = nextProps;
    return Unchanged;
  }
  if (
    !showsContent(fiber) ||
    includesSomeLane(fiber.lanes, renderLanes) ||
    nextProps.mode === 'hidden' ||
    (enableCPUSuspense && nextProps.defer === true) ||
    (enableSuspenseThrottleConfig && nextProps.unstable_throttle !== undefined)
  ) {
    return NeedsFiber;
  }
  const content: Fiber = fiber.child as any;
  const previous = listEnd.update;
  lastFailure.component = null;
  const statusOfContent = updateChildrenOfProps(content, prevProps, nextProps);
  if (statusOfContent > UpdatedDirectly) {
    if (
      // A fiber for the root can't commit it, see giveOnlyUpdates.
      comparedComponent === null ||
      canPauseRender() ||
      didContextChange ||
      hasWork(content) ||
      // With a fiber, the boundary keeps the lane of a deferred value in there.
      peekDeferredLane() !== NoLane ||
      // An Activity has no fallback.
      fiber.tag !== SuspenseComponent
    ) {
      return statusOfContent;
    }
    const thenable = findSuspendedThenable(content);
    if (thenable === null) {
      return statusOfContent;
    }
    // Nothing in the content changes. What it had to do may still be in the flags, but then
    // the commit finds nothing for it.
    takeBackUpdates(previous);
    addUpdate(previous, fiber, Suspended, nextProps, thenable, null);
    flagsOfUpdates |= Visibility;
    return addChild(
      fiber,
      {
        $$typeof: REACT_ELEMENT_TYPE,
        type: REACT_FRAGMENT_TYPE,
        key: null,
        props: {children: nextProps.fallback},
      },
      1,
      false,
    )
      ? UpdatedDirectly
      : NeedsFiber;
  }
  const status = pushUpdate(
    statusOfContent,
    content,
    {mode: 'visible', children: nextProps.children},
    null,
    null,
  );
  return pushUpdate(status, fiber, nextProps, null, null);
}

// An app can change an array, or something else that it iterates, after it rendered. So
// what's in it is compared even if it's the same one.
function isSameContent(
  parent: Fiber,
  prevChildren: any,
  nextChildren: any,
): boolean {
  if (prevChildren !== nextChildren) {
    return false;
  }
  const children: any = unwrapTopLevelFragment(nextChildren);
  return isArray(children)
    ? hasSameChildren(parent, children)
    : rendersNothing(children) ||
        typeof children !== 'object' ||
        children.$$typeof !== undefined;
}

// Usually, nobody changed it. That's a lot faster to find out than to compare each child.
function hasSameChildren(parent: Fiber, children: Array<any>): boolean {
  let child = parent.child;
  for (let i = 0; i < children.length; i++) {
    const element = children[i];
    if (rendersNothing(element)) {
      continue;
    }
    if (
      child === null ||
      child.index !== i ||
      element.props !== child.memoizedProps ||
      element.type !== child.elementType ||
      element.key !== child.key
    ) {
      return false;
    }
    child = child.sibling;
  }
  return child === null;
}

function updateChildrenOfProps(
  parent: Fiber,
  prevProps: any,
  nextProps: any,
): DirectUpdateStatus {
  return isSameContent(parent, prevProps.children, nextProps.children)
    ? updateInsideChanged(parent)
    : updateChildren(parent, nextProps.children);
}

// Whether a child still is the fragment or nested array that has this fiber.
function isSameFragment(fiber: Fiber, nextChild: any): boolean {
  if (isArray(nextChild)) {
    return fiber.key === null;
  }
  const element: any = nextChild;
  return (
    element.$$typeof === REACT_ELEMENT_TYPE &&
    isFragmentType(element.type) &&
    element.key === fiber.key &&
    element.props.ref === undefined
  );
}

// If all that something returns is a fragment without a key, its children are the
// children of the parent. They don't have a fiber in between.
export function unwrapTopLevelFragment(children: any): any {
  return typeof children === 'object' &&
    children !== null &&
    isFragmentType(children.type) &&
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

// Whether the permanent tree has everything around the DOM nodes of these children, so that's
// where to find what comes after them. That's the case in an element that has no fiber.
// Further up, a fiber may change it in the same commit, unless the root has none. Then all
// changes are in the list, in the order of the tree, and each is done before the next one
// looks for its place.
function canChangeChildrenDirectly(parent: Fiber): boolean {
  let node: Fiber | null = parent;
  while (node !== null && node !== ownerOfList && node.tag !== HostPortal) {
    if (node.tag === HostComponent) {
      return true;
    }
    node = node.return;
  }
  return (
    comparedComponent !== null &&
    node === ownerOfList &&
    // What's added like this isn't kept if something interrupts it.
    !canPauseRender()
  );
}

// The normal way to add a child warns if it has no key.
function needsKeyWarning(child: any): boolean {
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
        !isFragmentType(nextChild.type) &&
        // It can be the same once it's loaded.
        !isLazyType(nextChild.type) &&
        !isLazyType(child.elementType) &&
        (!__DEV__ || !isCompatibleFamilyForHotReloading(child, nextChild));
}

// What identifies a child in a list: its key, or its index if it has none.
function getPlace(key: any, index: number): string | number {
  return key === null ? index : key;
}

// Without this, a long list would be searched for each child that isn't in its place.
// Returns null if some have the same key.
function findPlaces(firstChild: Fiber): Map<string | number, Fiber> | null {
  const places: Map<string | number, Fiber> = new Map();
  let child: Fiber | null = firstChild;
  while (child !== null) {
    const place = getPlace(child.key, child.index);
    if (
      places.has(place) ||
      (enableOptimisticKey && isOptimisticKey(child.key))
    ) {
      return null;
    }
    places.set(place, child);
    child = child.sibling;
  }
  return places;
}

// Before anything in the list is compared.
function willMove(
  places: Map<string | number, Fiber>,
  nextChildren: Array<any>,
  firstIndex: number,
): boolean {
  let lastIndex = -1;
  for (let i = firstIndex; i < nextChildren.length; i++) {
    const nextChild = nextChildren[i];
    if (!rendersNothing(nextChild) && nextChild !== '') {
      const child = places.get(getPlace(getKey(nextChild), i));
      if (child !== undefined) {
        if (child.index < lastIndex) {
          return true;
        }
        lastIndex = child.index;
      }
    }
  }
  return false;
}

function canRemoveDirectly(removed: Fiber, parent: Fiber): boolean {
  if (
    !canChangeChildrenDirectly(parent) ||
    // It could be the same as one with another key.
    (enableOptimisticKey && isOptimisticKey(removed.key)) ||
    !canRemoveTree(removed)
  ) {
    return false;
  }
  didChangeChildren = true;
  flagsOfUpdates |= HostUpdate;
  if ((getFlagsOfTree(removed) & PassiveStatic) !== NoFlags) {
    flagsOfUpdates |= Passive;
  }
  return true;
}

const NONE: Array<any> = [];

function addChild(
  parent: Fiber,
  nextChild: any,
  index: number,
  isList: boolean,
): boolean {
  if (
    !canChangeChildrenDirectly(parent) ||
    (enableOptimisticKey && isOptimisticKey(getKey(nextChild))) ||
    (__DEV__ && isList && needsKeyWarning(nextChild))
  ) {
    return false;
  }
  const added = create(parent, nextChild, index);
  if (added === null) {
    return false;
  }
  pushAdded(added, parent);
  return true;
}

// Updates the children of a list from the first one on that isn't in the same place as
// before. What's still in `places` after that was removed.
function updateRestOfChildren(
  parent: Fiber,
  places: Map<string | number, Fiber>,
  nextChildren: Array<any>,
  firstIndex: number,
  reindexed: Array<any>,
): DirectUpdateStatus {
  let status: DirectUpdateStatus = Unchanged;
  let lastIndex = -1;
  for (let i = firstIndex; i < nextChildren.length; i++) {
    const nextChild = nextChildren[i];
    if (rendersNothing(nextChild) || nextChild === '') {
      continue;
    }
    const place = getPlace(getKey(nextChild), i);
    const existing = places.get(place);
    if (existing === undefined || isReplaced(existing, nextChild)) {
      if (!addChild(parent, nextChild, i, true)) {
        return NeedsFiber;
      }
      status = UpdatedDirectly;
      continue;
    }
    places.delete(place);
    const hasMoved = existing.index < lastIndex;
    if (!hasMoved) {
      lastIndex = existing.index;
    } else if (mayAnimateMoves || !canChangeChildrenDirectly(parent)) {
      return NeedsFiber;
    }
    if (hasMoved || existing.index !== i) {
      reindexed.push(existing, hasMoved ? ~i : i);
    }
    const childStatus = updateChild(existing, nextChild);
    if (childStatus > UpdatedDirectly) {
      return childStatus;
    }
    if (childStatus === UpdatedDirectly) {
      status = UpdatedDirectly;
    }
    if (hasMoved) {
      pushMoved(existing, parent);
    }
  }
  return status;
}

function updateChildren(parent: Fiber, children: any): DirectUpdateStatus {
  const onlyChild = parent.child;
  if (
    onlyChild !== null &&
    onlyChild.sibling === null &&
    onlyChild.index === 0 &&
    onlyChild.elementType !== null &&
    typeof children === 'object' &&
    children !== null &&
    onlyChild.elementType === children.type &&
    onlyChild.key === children.key &&
    !(enableOptimisticKey && isOptimisticKey(onlyChild.key))
  ) {
    // Most components return one element, also each row of a list. So this leaves out what's
    // only needed for several children.
    return updateChild(onlyChild, children);
  }
  const nextChildren = unwrapTopLevelFragment(children);
  if (__DEV__ && hasDuplicateKeys(nextChildren)) {
    return NeedsFiber;
  }
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  let status: DirectUpdateStatus = Unchanged;
  let child: Fiber | null = parent.child;
  // What it removes goes right after what's before the parent, and then what has another
  // index now. So what it adds after that can go by the index.
  const before = listEnd.update;
  let removed = NONE;
  let reindexed: Array<any> = NONE;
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
      if (enableOptimisticKey && isOptimisticKey(child.key)) {
        // It's the same as the next one, whatever key that has.
        return NeedsFiber;
      }
      if (child.key === null && child.index > i && getKey(nextChild) === null) {
        // There was nothing in this place.
        existing = null;
      } else if (isList) {
        removed = removed === NONE ? [] : removed;
        reindexed = reindexed === NONE ? [parent as any] : reindexed;
        const statusOfRest = updateChildrenByPlace(
          parent,
          child,
          nextChildren as any,
          i,
          removed,
          reindexed,
        );
        if (statusOfRest > UpdatedDirectly) {
          return statusOfRest;
        }
        if (statusOfRest === UpdatedDirectly) {
          status = UpdatedDirectly;
        }
        child = null;
        break;
      } else {
        // The ones before it are gone.
        while (child !== null && !isSamePlace(child, nextChild, i, false)) {
          if (!canRemoveDirectly(child, parent)) {
            return NeedsFiber;
          }
          removed = removed === NONE ? [] : removed;
          removed.push(child);
          child = child.sibling;
        }
        existing = child;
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
    if (existing === null) {
      if (!addChild(parent, nextChild, i, isList)) {
        return NeedsFiber;
      }
      status = UpdatedDirectly;
      continue;
    }
    if (enableOptimisticKey && isOptimisticKey(existing.key)) {
      return NeedsFiber;
    }
    if (existing.index !== i) {
      reindexed = reindexed === NONE ? [parent as any] : reindexed;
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
  if (removed.length !== 0 || reindexed.length > 1) {
    addChangesOfList(before, parent, removed, reindexed);
    return UpdatedDirectly;
  }
  return status;
}

/** @noinline */
function addChangesOfList(
  before: ListedUpdate | null,
  parent: Fiber,
  removed: Array<Fiber>,
  reindexed: Array<any>,
): void {
  let previous = before;
  for (let i = 0; i < removed.length; i++) {
    previous = addUpdate(
      previous,
      removed[i],
      Removed,
      parent,
      undefined,
      null,
    );
  }
  if (reindexed.length > 1) {
    addUpdate(previous, reindexed[1], Reindexed, reindexed, undefined, null);
  }
}

// From the first child that isn't in its place, this finds the others by their place. It
// adds to what's removed and what has another index.
/** @noinline */
function updateChildrenByPlace(
  parent: Fiber,
  firstChild: Fiber,
  nextChildren: Array<any>,
  firstIndex: number,
  removed: Array<Fiber>,
  reindexed: Array<any>,
): DirectUpdateStatus {
  const places = findPlaces(firstChild);
  if (
    places === null ||
    // Something else can change the list before this commits.
    (canPauseRender() && willMove(places, nextChildren, firstIndex))
  ) {
    return NeedsFiber;
  }
  const status = updateRestOfChildren(
    parent,
    places,
    nextChildren,
    firstIndex,
    reindexed,
  );
  if (status > UpdatedDirectly) {
    return status;
  }
  const left = Array.from(places.values());
  for (let i = 0; i < left.length; i++) {
    if (!canRemoveDirectly(left[i], parent)) {
      return NeedsFiber;
    }
    removed.push(left[i]);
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
  if (child.alternate !== null) {
    releaseAbandonedWork(child);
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
  if (nextProps === OtherNode) {
    return NeedsFiber;
  }
  const status = updateNode(child, nextProps, refOfNextProps);
  if (status <= UpdatedDirectly && child.alternate !== null) {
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
  return updateElement(fiber, nextProps, nextRef);
}

// Often, several children are added to the same parent.
let lastParent: Fiber | null = null;
let positionInLastParent: HostPosition = null as any;

function getPositionInside(parent: Fiber): HostPosition {
  const portal = portalDepth > 0 ? getPortalAround(parent, ownerOfList) : null;
  // Only a comparison without a fiber for the root starts without its container.
  const root = portal || (comparedComponent !== null ? ownerOfList : null);
  const position = getHostPosition();
  if (root !== null) {
    position.container = root.stateNode.containerInfo;
    position.context = getRootHostContext(position.container as any);
  }
  position.context = getHostContextInside(
    parent,
    portal || ownerOfList,
    position.context as any,
  );
  return position;
}

// Renders something new, like everything else that mounts. Returns null if it needs a parent
// with a fiber.
function create(parent: Fiber, nextChild: any, index: number): Fiber | null {
  if (
    // It's attached and runs its effects twice there.
    (__DEV__ &&
      ((parent.mode & StrictEffectsMode) !== NoMode ||
        (__FLAT__ && isDeep(parent)))) ||
    (!isText(nextChild) &&
      nextChild.$$typeof !== REACT_PORTAL_TYPE &&
      (nextChild.$$typeof !== REACT_ELEMENT_TYPE ||
        (__DEV__ && nextChild._debugInfo != null)))
  ) {
    return null;
  }
  if (lastParent !== parent) {
    lastParent = parent;
    positionInLastParent = getPositionInside(parent);
  }
  const position = getHostPosition();
  setHostPosition(positionInLastParent);
  let added;
  if (isText(nextChild)) {
    // eslint-disable-next-line react-internal/safe-string-coercion
    added = createFiberFromText('' + nextChild, parent.mode, NoLanes);
  } else if (nextChild.$$typeof === REACT_PORTAL_TYPE) {
    added = createFiberFromPortal(nextChild, parent.mode, NoLanes);
  } else {
    added = createFiberFromElement(nextChild, parent.mode, NoLanes);
    const ref = nextChild.props.ref;
    added.ref = ref !== undefined ? ref : null;
  }
  added.return = parent;
  added.index = index;
  const kept = takeAdded(parent, added);
  const didRender =
    kept === undefined && renderAdded(added, parent, canRenderNow);
  setHostPosition(position);
  if (kept !== undefined) {
    return kept;
  }
  if (
    didRender &&
    (added.lanes | added.childLanes) === NoLanes &&
    // The commit only waits for what has a fiber.
    (getFlagsOfTree(added) & (MaySuspendCommit | ShouldSuspendCommit)) ===
      NoFlags
  ) {
    return added;
  }
  keepAdded(parent, added);
  return null;
}

// Called if a child was added, removed or moved. That often happens in every update,
// for example if something is shown every other time. So the next time, everything
// around it gets a fiber without comparing what's in it first.
export function markStructureChanged(permanentParent: Fiber): void {
  let fiber: Fiber | null = permanentParent;
  while (
    fiber !== null &&
    fiber.tag !== HostRoot &&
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
  firstUpdate = listEnd.update = null;
  if (parentsOfFailed.size !== 0) {
    parentsOfFailed.clear();
  }
  if (componentWithoutFiber !== undefined) {
    forgetComponentWithoutFiber();
  }
  ownerOfList = childOfOwner = null as any;
  lastFailure.component = null;
  lastParent = null;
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
  lastParent = null;
  didChangeChildren = false;
  addedElements = 0;
  comparedDepth = 0;
  firstUpdate = null;
  listEnd = {update: null};
  flagsOfUpdates = staticFlagsOfUpdates = NoFlags;
}

// Called if the children have to be compared in another way.
export function abandonDirectUpdates(): void {
  keepEarlyRenders(firstUpdate);
}

// What's added runs its effects between those of its siblings.
function getFlagsToRunEffects(added: Flags): Flags {
  return (
    ((added & (Update | Ref | Callback)) !== NoFlags ? Callback : NoFlags) |
    (added & (Passive | StoreConsistency))
  );
}

// Gives the list to the fiber that updates them when it commits.
export function finishDirectUpdates(workInProgress: Fiber): void {
  if (firstUpdate !== null) {
    setFirstUpdate(workInProgress, firstUpdate);
    workInProgress.flags |= DirectUpdate;
  }
  workInProgress.flags |= flagsOfUpdates;
  workInProgress.subtreeFlags |= staticFlagsOfUpdates;
}

// If a child is an element or text that can be updated without a fiber, adds that
// to the list of the parent. Returns false if it needs one. The caller has made
// sure that it has the same type, key and ref.
export function updateDirectly(
  child: Fiber,
  nextProps: any,
  nextRef: any,
  isBeforeFibers: boolean,
): boolean {
  childOfOwner = child;
  canRenderNow = isBeforeFibers;
  const previous = listEnd.update;
  const prevFlags = flagsOfUpdates;
  const prevStaticFlags = staticFlagsOfUpdates;
  const status = updateNode(child, nextProps, nextRef);
  // This one gets its fiber right away.
  child.mode &= ~NeedsFiberOnceMode;
  if (parentsOfFailed.size !== 0) {
    parentsOfFailed.delete(child);
  }
  if (status > UpdatedDirectly) {
    takeBackUpdates(previous);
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

// The fiber that a component in the list was rendered with, or null for everything else.
function getWorkOfUpdate(update: ListedUpdate): Fiber | null {
  const {fiber, props, returned} = update;
  return returned !== undefined
    ? createWorkWithChildren(fiber, props, returned, renderLanes).work
    : update.work;
}

// The components in the list are compared again, but they don't have to render again.
function keepEarlyRenders(first: ListedUpdate | null): void {
  for (let update = first; update !== null; update = update.next) {
    const work = getWorkOfUpdate(update);
    if (work !== null) {
      connectWork(update.fiber, work);
      keepUpdate(work);
    }
    if (update.change === Added) {
      keepAdded(update.props, update.fiber);
    }
  }
}

// The children of a node that need a fiber after all, with what they render next.
export type OutdatedChildren = Map<Fiber, {props: any, ref: any}>;

// Removes what's outdated from the list. Returns the children that need a fiber for
// that, or null if there are none. The others stay updated.
export function takeOutdatedUpdates(
  workInProgress: Fiber,
  isOutdated: (update: ListedUpdate) => boolean,
): OutdatedChildren | null {
  const permanentParent = workInProgress.alternate;
  const outdatedChildren: OutdatedChildren = new Map();
  let update = getFirstUpdate(workInProgress);
  for (let other = update; other !== null; other = other.next) {
    const {child} = other;
    if (!outdatedChildren.has(child) && isOutdated(other)) {
      outdatedChildren.set(child, {
        props: child.memoizedProps,
        ref: child.ref,
      });
    }
  }
  if (outdatedChildren.size === 0) {
    return null;
  }
  let first: ListedUpdate | null = null;
  let previous: ListedUpdate | null = null;
  while (update !== null) {
    const {fiber, child, next} = update;
    const outdated = outdatedChildren.get(child);
    // Otherwise it was removed since, or something around it was.
    const isThere = child.return === permanentParent;
    if (outdated !== undefined) {
      if (isThere && fiber === child) {
        // If something in it changed, it's always in the list itself.
        outdated.props = update.props;
        if (update.ref !== undefined) {
          outdated.ref = update.ref;
        }
      }
      const work = isThere ? getWorkOfUpdate(update) : null;
      if (work !== null) {
        connectWork(fiber, work);
      }
      if (isThere && update.change === Added) {
        // It's added again, but doesn't have to render again.
        keepAdded(update.props, fiber);
      }
    } else if (isThere) {
      if (previous === null) {
        first = update;
      } else {
        previous.next = update;
      }
      previous = update;
      update.next = null;
    }
    update = next;
  }
  if (first !== null) {
    setFirstUpdate(workInProgress, first);
  } else {
    clearDirectUpdates(workInProgress);
  }
  return outdatedChildren;
}

// The children that something in the list is in, or null if there's no list.
export function getUpdatedChildren(workInProgress: Fiber): Set<Fiber> | null {
  let update = getFirstUpdate(workInProgress);
  if (update === null) {
    return null;
  }
  const children: Set<Fiber> = new Set();
  for (; update !== null; update = update.next) {
    children.add(update.child);
  }
  return children;
}

export function discardDirectUpdates(workInProgress: Fiber): void {
  keepEarlyRenders(getFirstUpdate(workInProgress));
  clearDirectUpdates(workInProgress);
}

export function clearDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    setFirstUpdate(workInProgress, null);
    workInProgress.flags &= ~(DirectUpdate | HostUpdate);
    if (workInProgress.tag !== HostRoot) {
      // A root can also have one for the callback of its own update.
      workInProgress.flags &= ~Callback;
    }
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
    // Whether it was added, removed or moved. Then the props are its parent instead.
    change: 1 | 2 | 4 | null,
  ) => void,
): void {
  let update = getFirstUpdate(finishedWork);
  for (; update !== null; update = update.next) {
    const {fiber, change, props, work} = update;
    if (change !== Reindexed) {
      callback(fiber, props, work, change === Updated ? null : (change as any));
    }
  }
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {HostContext} from './ReactFiberConfig';
import type {PlainNodes} from './ReactFiberPlainElements';
import type {ReactContext} from 'shared/ReactTypes';
import type {Flags} from './ReactFiberFlags';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {EarlyRender} from './ReactFiberEarlyRender';

import hasOwnProperty from 'shared/hasOwnProperty';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import {createDelayedNodes, setDelayedNodes} from './ReactFiberCompleteWork';
import type {DelayedNodes} from './ReactFiberCompleteWork';
import {
  enableCPUSuspense,
  enableOptimisticKey,
  enableSuspenseThrottleConfig,
} from 'shared/ReactFeatureFlags';
import shallowEqual from 'shared/shallowEqual';
import {
  REACT_ELEMENT_TYPE,
  REACT_FRAGMENT_TYPE,
  REACT_OPTIMISTIC_KEY,
  REACT_PORTAL_TYPE,
} from 'shared/ReactSymbols';

import {createOrTakeFiber, reuseOrCreateWork} from './ReactChildFiber';
import {createFiberFromText, createWorkInProgress} from './ReactFiber';
import {
  getHostContext,
  getRootHostContainer,
  popHostContext,
  pushHostContext,
} from './ReactFiberHostContext';
import {
  isCompatibleFamilyForHotReloading,
  resolveTypeForHotReloading,
} from './ReactFiberHotReloading';
import {isLazyType} from './ReactFiberThenable';
import {
  canSkipUpdate,
  maySuspendCommit,
  shouldSetTextContent,
  supportsElementsWithoutFibers,
  supportsPersistence,
} from './ReactFiberConfig';
import {
  beginEarlyWork,
  canRenderEarly,
  connectEarlyWork,
  getEarlyRender,
  getEarlyRenderedProps,
  isEarlyRenderedType,
  needsFiberAfterRender,
  releaseWork,
  renderEarly,
} from './ReactFiberEarlyRender';
import {DidBailOut} from './ReactFiberBeginWork';
import {NoLanes, includesSomeLane} from './ReactFiberLane';
import {getChildrenWithWork} from './ReactFiberPermanentFiber';
import {
  checkIfContextChanged,
  hasChangedProvider,
  mayReadContext,
  popProvider,
  pushProvider,
} from './ReactFiberNewContext';
import {shouldSuspend} from './ReactFiberReconciler';
import {
  canPauseRender,
  markSkippedUpdateLanes,
  mountDirectly,
  shouldPauseRender,
} from './ReactFiberWorkLoop';
import {
  compareMemo,
  currentRenderId,
  hasChildToReuse,
  hasViewTransitions,
  isPausedRenderId,
  mayAnimateMoves,
  rememberReplacedWork,
} from './ReactFiberPausedRender';
import {
  Callback,
  ChildDeletion,
  ContentReset,
  DirectUpdate,
  HostUpdate,
  LayoutMask,
  NoFlags,
  Passive,
  PerformedWork,
  Placement,
  Ref,
  RefStatic,
  Snapshot,
  StaticMask,
  StoreConsistency,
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
import {
  BegunMode,
  NoMode,
  OtherChildrenMode,
  PartialChildrenMode,
  StrictEffectsMode,
} from './ReactTypeOfMode';
import {
  ActivityComponent,
  ClassComponent,
  ContextProvider,
  Fragment,
  HostPortal,
  HostRoot,
  Mode,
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
//
// If something needs a fiber, what was compared until then stays. It gets one, and so does
// everything around it, up to the node that this started with. Those have begun already,
// so the render goes on with what needed the fiber.

// One thing that changes. They're in the order in which React visits the tree, so a parent
// comes after its children.
export type ListedUpdate = {
  // The permanent one.
  fiber: Fiber,
  // The child of the fiber with the list that it's in.
  child: Fiber,
  // Its next props, and the previous ones once this has committed. If it was added or removed,
  // that's its parent, because it may not lead there anymore.
  props: any,
  // Its next ref, or undefined if that's the same.
  ref: any,
  // What the fiber with the list needs for it. The layout phase attaches refs and runs
  // effects if it has Callback. The static flags are only new ones.
  flags: Flags,
  // The next nodes of an element that has no fibers for what's in it.
  plainNodes: PlainNodes | null,
  // The fiber that it was rendered with if it's a component.
  work: Fiber | null,
  next: ListedUpdate | null,
};

// Some children have another index now. They're all in one entry, and its props are a list
// where each of them is followed by its next index. Nothing else in the list has this flag.
export const IndexChange: Flags = Ref;
// A child goes to another place. This comes after what changes in it. Together with
// IndexChange, the list has all children from the first difference on that stay, in their
// next order, and before them the child that they come after.
export const Move: Flags = ContentReset;

// A fiber with a list doesn't delete any of its children itself.
export function getFirstUpdate(workInProgress: Fiber): ListedUpdate | null {
  return !supportsPersistence &&
    (workInProgress.flags & DirectUpdate) !== NoFlags
    ? (workInProgress.deletions as any)
    : null;
}

// Whether all props are the same, except for the children and the ref. Whether there are
// any children counts, because the ones that can't have some throw when they're updated.
export function hasSameAttributes(prevProps: any, nextProps: any): boolean {
  if ((prevProps.children == null) !== (nextProps.children == null)) {
    return false;
  }
  let count = 0;
  for (const name in nextProps) {
    if (name !== 'children' && name !== 'ref') {
      // Whether it's its own only matters if it's the same, so this comes first.
      if (!is(prevProps[name], nextProps[name])) {
        return false;
      }
      if (hasOwnProperty.call(nextProps, name)) {
        if (!hasOwnProperty.call(prevProps, name)) {
          return false;
        }
        count++;
      }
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
// It got a fiber, which is in newWork.
const HasFiber = 2;
// It has nothing to do, but something inside of it may. Only for updateUnchanged.
const GoInside = 3;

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

let renderLanes: Lanes = NoLanes;
// Whether nothing before this needs a fiber. Otherwise, a component has to wait, so that
// they render in order.
let canRenderNow = true;
// Whether a context above has a different value than before.
let didContextChange = false;
// The fiber that gets the list, the permanent one, and its child that's compared now.
let owner: Fiber = null as any;
let permanentOwner: Fiber = null as any;
let childOfOwner: Fiber = null as any;
// The list that's being made.
let firstUpdate: ListedUpdate | null = null;
// Its end is in an object that's as new as the list. V8 has to remember each pointer from
// something old to something new, and a variable of this file is old. There's one of these for
// each component that updates.
let listEnd: {update: ListedUpdate | null} = {update: null};
// The flags of everything in the list. Going through it again for those takes long if it has
// thousands of updates. If something was taken out of it, they can be too many.
let flagsOfList: Flags = NoFlags;
let areFlagsExact: boolean = true;
let newWork: Fiber = null as any;
// Whether something between the owner and an update has a fiber too.
let hasOtherOwners = false;

function hasNoNode(child: any): boolean {
  return child === '' || rendersNothing(child);
}

// It begins like every other fiber.
function needFiber(
  fiber: Fiber,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  newWork = reuseOrCreateWork(fiber, nextProps);
  newWork.ref = nextRef;
  canRenderNow = false;
  return HasFiber;
}

// The fiber of a node that's compared now, if something in it needed one.
function getBegunWork(fiber: Fiber): Fiber | null {
  if (fiber === permanentOwner) {
    return owner;
  }
  const work = fiber.alternate;
  return work !== null &&
    (work.mode & BegunMode) !== NoMode &&
    work.renderId === currentRenderId
    ? work
    : null;
}

// Adds a child that has a fiber. Its parent gets one as well then, as if it had begun with
// these props. Until all of its children are compared, its sibling is its last child.
// Returns the fiber of the parent.
function addWork(
  parent: Fiber,
  nextProps: any,
  nextRef: any,
  earlyWork: Fiber | null,
  child: Fiber,
): Fiber {
  let work = getBegunWork(parent);
  if (work === null) {
    hasOtherOwners = true;
    if (earlyWork !== null) {
      connectEarlyWork(parent, earlyWork);
      beginEarlyWork(earlyWork);
      work = earlyWork;
    } else {
      rememberReplacedWork(parent.alternate);
      work = createWorkInProgress(parent, nextProps);
    }
    work.ref = nextRef;
    work.memoizedProps = work.pendingProps;
    work.mode |= BegunMode;
    if (parent.ref !== nextRef && canHaveRef(parent)) {
      work.flags |= Ref | RefStatic;
    }
  }
  if (work.child === null || (work.mode & PartialChildrenMode) === NoMode) {
    work.mode |= PartialChildrenMode;
    work.child = child;
  } else {
    (work.sibling as any).sibling = child;
  }
  work.sibling = child;
  child.return = work;
  child.sibling = null;
  return work;
}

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

function compareUnchanged(fiber: Fiber): DirectUpdateStatus {
  if (!hasWork(fiber) && !(didContextChange && mayReadContext(fiber))) {
    return Unchanged;
  }
  const props = fiber.memoizedProps;
  if (
    comparedDepth >= MAX_COMPARED_DEPTH ||
    hasChildToReuse(fiber) ||
    // DevTools changed them, or Fast Refresh replaces something.
    (__DEV__ &&
      (fiber.pendingProps !== props ||
        fiber._debugNeedsRemount ||
        needsToRemountChild(fiber)))
  ) {
    return needFiber(fiber, fiber.pendingProps, fiber.ref);
  }
  if (hasOwnWork(fiber)) {
    if (!isEarlyRenderedType(fiber)) {
      return needFiber(fiber, props, fiber.ref);
    }
    comparedDepth++;
    const status = updateComponent(fiber, props, props, fiber.ref);
    comparedDepth--;
    return status;
  }
  markSkippedUpdateLanes(fiber.lanes);
  switch (fiber.tag) {
    case HostText:
      return Unchanged;
    case HostComponent:
      // A form that was submitted has state, and what's in it can read that.
      if (fiber.memoizedState === null) {
        return fiber.child === null ? Unchanged : GoInside;
      }
      break;
    case HostPortal:
      if (!mayAnimateMoves) {
        return GoInside;
      }
      break;
    case SuspenseComponent:
    case ActivityComponent:
      if (showsContent(fiber)) {
        return GoInside;
      }
      break;
    default:
      if (canUpdateDirectly(fiber)) {
        return GoInside;
      }
  }
  return needFiber(fiber, props, fiber.ref);
}

// Finds the next sibling that there may be something to do for. Often only a few of thousands
// have an update.
function skipUnchanged(firstChild: Fiber | null): Fiber | null {
  let child = firstChild;
  if (!didContextChange) {
    while (child !== null && child.alternate === null && !hasWork(child)) {
      child = child.sibling;
    }
  }
  return child;
}

// If something has the same props as before, there's nothing to do for it. But something
// in it can have an update of its own, or read a context that changed. This goes there
// directly. What's in between doesn't change, so it only gets a fiber if something in it
// needs one, and isn't in the list. It isn't recursive, because a tree can be deeper than the
// stack.
function updateInside(
  parent: Fiber,
  nextProps: any,
  nextRef: any,
  earlyWork: Fiber | null,
): DirectUpdateStatus {
  let status: DirectUpdateStatus = Unchanged;
  if (!didContextChange && !includesSomeLane(parent.childLanes, renderLanes)) {
    return status;
  }
  let parentWork: Fiber | null = null;
  let node: Fiber = parent;
  let rows = didContextChange ? null : getChildrenWithWork(node);
  let child: Fiber | null = rows === null ? skipUnchanged(node.child) : rows[0];
  while (child !== null || node !== parent) {
    let previous: Fiber = child as any;
    let work = null;
    if (child === null) {
      // Back to what's around it.
      previous = node;
      leaveUnchanged(node);
      work = hasOtherOwners ? getBegunWork(node) : null;
      node = node.return as any;
      rows = didContextChange ? null : getChildrenWithWork(node);
    } else {
      if (node === permanentOwner) {
        childOfOwner = child;
      }
      if (child.alternate !== null) {
        releaseUnusedWork(child, false);
      }
      const childStatus = compareUnchanged(child);
      if (childStatus === GoInside) {
        enterUnchanged(child);
        node = child;
        rows = didContextChange ? null : getChildrenWithWork(node);
        child = rows === null ? skipUnchanged(node.child) : rows[0];
        continue;
      }
      if (childStatus === HasFiber) {
        work = newWork;
      } else {
        if (child.alternate !== null) {
          releaseUnusedWork(child, true);
        }
        if (childStatus === UpdatedDirectly) {
          status = UpdatedDirectly;
        }
      }
    }
    if (work !== null) {
      if (node === parent) {
        parentWork = addWork(node, nextProps, nextRef, earlyWork, work);
      } else {
        addWork(node, node.memoizedProps, node.ref, null, work);
      }
    }
    child =
      rows === null
        ? skipUnchanged(previous.sibling)
        : rows[rows.indexOf(previous) + 1] || null;
  }
  if (parentWork === null) {
    return status;
  }
  newWork = parentWork;
  return HasFiber;
}

function updateUnchanged(fiber: Fiber): DirectUpdateStatus {
  const status = compareUnchanged(fiber);
  if (status !== GoInside) {
    return status;
  }
  enterUnchanged(fiber);
  const statusInside = updateInside(
    fiber,
    fiber.memoizedProps,
    fiber.ref,
    null,
  );
  leaveUnchanged(fiber);
  return statusInside;
}

function enterUnchanged(fiber: Fiber): void {
  if (fiber.tag === ContextProvider) {
    pushProvider(OtherNode, fiber.type, fiber.memoizedProps.value);
  }
}

function leaveUnchanged(fiber: Fiber): void {
  if (fiber.tag === ContextProvider) {
    popProvider(fiber.type, OtherNode);
  }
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

// This is recursive, but a tree can be deeper than the stack. What's deeper begins with
// its own fiber.
const MAX_COMPARED_DEPTH = 100;
let comparedDepth: number = 0;

// Compares a node with its next props, and adds what changed to the list. The caller has
// made sure that it's the same one.
function updateNode(
  fiber: Fiber,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  const prevProps: any = fiber.memoizedProps;
  if (prevProps === nextProps) {
    return updateUnchanged(fiber);
  }
  if (fiber.tag === HostText) {
    return pushUpdate(Unchanged, fiber, nextProps, null, null, HostUpdate);
  }
  if (
    comparedDepth >= MAX_COMPARED_DEPTH ||
    hasChildToReuse(fiber) ||
    !canUpdateRefDirectly(fiber, nextRef)
  ) {
    return needFiber(fiber, nextProps, nextRef);
  }
  comparedDepth++;
  let status: DirectUpdateStatus;
  switch (fiber.tag) {
    case HostComponent:
      status = updateElement(fiber, prevProps, nextProps, nextRef);
      break;
    case Fragment:
      status =
        fiber.ref !== null
          ? needFiber(fiber, nextProps, nextRef)
          : updateChildren(fiber, nextProps, nextProps, null, null);
      if (status === UpdatedDirectly) {
        pushUpdate(status, fiber, nextProps, null, null, NoFlags);
      }
      break;
    case MemoComponent:
      status = updateMemo(fiber, nextProps, nextRef);
      break;
    case ContextProvider:
      status = updateProvider(fiber, prevProps, nextProps);
      break;
    case Mode:
      // It only tells what's in it to be strict, and those know that already.
      status = updateChildrenOfProps(fiber, prevProps, nextProps);
      status = pushUpdate(status, fiber, nextProps, null, null, NoFlags);
      break;
    case HostPortal:
      // It isn't a part of the ViewTransition around it.
      status = mayAnimateMoves
        ? needFiber(fiber, nextProps, nextRef)
        : updateChildren(fiber, nextProps, nextProps, null, null);
      status = pushUpdate(status, fiber, nextProps, null, null, NoFlags);
      break;
    case SuspenseComponent:
    case ActivityComponent:
      status = updateBoundary(fiber, prevProps, nextProps, nextRef);
      break;
    default:
      status = isEarlyRenderedType(fiber)
        ? updateComponent(fiber, prevProps, nextProps, nextRef)
        : needFiber(fiber, nextProps, nextRef);
  }
  comparedDepth--;
  return status;
}

function canHaveRef(fiber: Fiber): boolean {
  return fiber.tag === HostComponent || fiber.tag === ClassComponent;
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

// Adds a node to the list, after what's in it. If it has a fiber, that has its props.
function pushUpdate(
  status: DirectUpdateStatus,
  fiber: Fiber,
  nextProps: any,
  work: Fiber | null,
  nextRef: any,
  hostFlags: Flags,
): DirectUpdateStatus {
  if (status === HasFiber) {
    return status;
  }
  let flags = hostFlags;
  const didRefChange = fiber.ref !== nextRef;
  if (didRefChange) {
    flags |= Callback;
    if (nextRef !== null) {
      flags |= RefStatic & ~fiber.flags;
    }
  }
  if (work !== null) {
    const flagsOfWork = work.flags;
    if ((flagsOfWork & Update) !== NoFlags) {
      flags |= Callback | HostUpdate;
    }
    flags |=
      (flagsOfWork & (Passive | StoreConsistency | Snapshot)) |
      (flagsOfWork & StaticMask & ~fiber.flags);
  }
  const update: ListedUpdate = {
    fiber,
    child: childOfOwner,
    props: nextProps,
    ref: didRefChange ? nextRef : undefined,
    flags,
    plainNodes: null,
    work,
    next: null,
  };
  flagsOfList |= flags;
  const last = listEnd.update;
  if (last === null) {
    firstUpdate = update;
  } else {
    last.next = update;
  }
  listEnd.update = update;
  return UpdatedDirectly;
}

// Comparing is a lot faster than rendering, but it also adds up.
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

/** @noinline */
function updateElement(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  const {type} = fiber;
  const prevChildren = prevProps.children;
  const nextChildren = nextProps.children;
  const hasInnerHTML = nextProps.dangerouslySetInnerHTML != null;
  const hasTextContent = shouldSetTextContent(type, nextProps);
  if (
    shouldPauseComparing() ||
    fiber.memoizedState !== null ||
    hasInnerHTML !== (prevProps.dangerouslySetInnerHTML != null) ||
    // It's only a property, unless there's also something else.
    (hasInnerHTML && (prevChildren != null || nextChildren != null)) ||
    isText(prevChildren) !== isText(nextChildren) ||
    shouldSetTextContent(type, prevProps) !== hasTextContent ||
    (maySuspendCommit(type, nextProps) &&
      !hasSameAttributes(prevProps, nextProps))
  ) {
    return needFiber(fiber, nextProps, nextRef);
  }
  let status: DirectUpdateStatus = Unchanged;
  let plainNodes = null;
  if (hasTextContent && fiber.child === null) {
    // It's a property of the element. In other renderers, it's a child. A <textarea>
    // or <noscript> never has other children, also if they aren't text.
    status = prevChildren !== nextChildren ? UpdatedDirectly : Unchanged;
  } else if (prevChildren === nextChildren) {
    status = updateInsideChanged(fiber, nextProps, nextRef);
  } else {
    const plainStatus = comparePlainChildren(
      fiber,
      nextChildren,
      true,
      getContextToAdd,
    );
    if (plainStatus === PlainNeedsOwnFiber) {
      return needFiber(fiber, nextProps, nextRef);
    }
    if (plainStatus === PlainNeedsFibers) {
      status = updateChildren(fiber, nextChildren, nextProps, nextRef, null);
    } else if (plainStatus === PlainUpdated) {
      status = UpdatedDirectly;
      plainNodes = nextPlainNodes;
    }
  }
  if (status === HasFiber) {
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
    !canSkipUpdate(type) ||
    !hasSameAttributes(prevProps, nextProps)
  ) {
    pushUpdate(
      UpdatedDirectly,
      fiber,
      nextProps,
      null,
      nextRef,
      // Only a view transition has to know that nothing on the page changes.
      hasViewTransitions &&
        !mayAnimateMoves &&
        plainNodes === null &&
        !needsHostUpdate(type, prevProps, nextProps)
        ? NoFlags
        : HostUpdate,
    );
    (listEnd.update as any).plainNodes = plainNodes;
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
  if (
    !canRenderEarly(fiber) ||
    (__DEV__ &&
      prevProps === nextProps &&
      fiber.tag === ClassComponent &&
      fiber.updateQueue !== null &&
      (fiber.updateQueue as any).queue.pending === null)
  ) {
    // DevTools can ask an error boundary to show its error, or to stop.
    return needFiber(fiber, nextProps, nextRef);
  }
  const isUnchanged =
    prevProps === nextProps ||
    (fiber.tag === SimpleMemoComponent && shallowEqual(prevProps, nextProps));
  if (isUnchanged && !hasOwnWork(fiber)) {
    return updateInside(fiber, prevProps, nextRef, null);
  }
  const work = renderEarly(
    fiber,
    isUnchanged ? prevProps : nextProps,
    nextRef,
    renderLanes,
    canRenderNow,
  );
  if (work === null) {
    return needFiber(fiber, nextProps, nextRef);
  }
  if (fiber.alternate === work) {
    // It was kept, and may go in the list now.
    fiber.alternate = null;
  }
  // That was only asked before it rendered. So it isn't given up again right after that for
  // the few elements that most components return.
  nodesUntilCheck = NODES_PER_CHECK;
  const render: EarlyRender = getEarlyRender(work) as any;
  const {children} = render;
  if (needsFiberAfterRender(work, render)) {
    connectEarlyWork(fiber, work);
    return needFiber(fiber, work.pendingProps, nextRef);
  }
  const props = work.pendingProps;
  if (children === DidBailOut) {
    // A context that's one of its children wasn't read this time.
    work.dependencies = fiber.dependencies;
  }
  return pushUpdate(
    children === DidBailOut
      ? updateInside(fiber, props, nextRef, work)
      : updateChildren(fiber, children, props, nextRef, work),
    fiber,
    props,
    work,
    nextRef,
    NoFlags,
  );
}

// It renders the component in it, unless the props are the same.
function updateMemo(
  fiber: Fiber,
  newProps: any,
  nextRef: any,
): DirectUpdateStatus {
  let nextProps = newProps;
  const component = fiber.child;
  const type = __DEV__ ? resolveTypeForHotReloading(fiber.type) : fiber.type;
  const customCompare = type.compare;
  if (
    component === null ||
    !isEarlyRenderedType(component) ||
    // It's called in the order of the tree, like the components.
    (customCompare !== null && !canRenderNow)
  ) {
    return needFiber(fiber, nextProps, nextRef);
  }
  if (fiber.ref === nextRef) {
    try {
      if (
        customCompare !== null
          ? compareMemo(fiber, customCompare, nextProps)
          : shallowEqual(component.memoizedProps, nextProps)
      ) {
        return updateInside(fiber, nextProps, nextRef, null);
      }
    } catch {
      // It throws again when it begins, so that it's the one that failed.
      return needFiber(fiber, nextProps, nextRef);
    }
  }
  // If it finished before a pause, that's what these have to be the same as.
  const finishedProps = getEarlyRenderedProps(component);
  if (finishedProps !== null && shallowEqual(finishedProps, nextProps)) {
    nextProps = finishedProps;
  }
  releaseUnusedWork(component, false);
  if (updateNode(component, nextProps, nextRef) === HasFiber) {
    newWork = addWork(fiber, nextProps, nextRef, null, newWork);
    // React DevTools reads this flag.
    newWork.flags |= PerformedWork;
    return HasFiber;
  }
  releaseUnusedWork(component, true);
  return pushUpdate(UpdatedDirectly, fiber, nextProps, null, nextRef, NoFlags);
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
    return needFiber(fiber, nextProps, null);
  }
  const context: ReactContext<any> = fiber.type;
  const didContextChangeAbove = didContextChange;
  didContextChange =
    didContextChangeAbove || !is(prevProps.value, nextProps.value);
  pushProvider(OtherNode, context, nextProps.value);
  const status = updateChildrenOfProps(fiber, prevProps, nextProps);
  popProvider(context, OtherNode);
  didContextChange = didContextChangeAbove;
  return pushUpdate(status, fiber, nextProps, null, null, NoFlags);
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
// something may, it has a fiber to show its fallback.
/** @noinline */
function updateBoundary(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  if (
    !showsContent(fiber) ||
    includesSomeLane(fiber.lanes, renderLanes) ||
    nextProps.mode === 'hidden' ||
    (enableCPUSuspense && nextProps.defer === true) ||
    (enableSuspenseThrottleConfig && nextProps.unstable_throttle !== undefined)
  ) {
    return needFiber(fiber, nextProps, nextRef);
  }
  const content: Fiber = fiber.child as any;
  const contentProps = {mode: 'visible', children: nextProps.children};
  releaseUnusedWork(content, false);
  const status =
    prevProps.children === nextProps.children
      ? updateInsideChanged(content, contentProps, null)
      : updateChildren(content, nextProps.children, contentProps, null, null);
  if (status === HasFiber) {
    newWork = addWork(fiber, nextProps, nextRef, null, newWork);
    return status;
  }
  pushUpdate(status, content, contentProps, null, null, NoFlags);
  return pushUpdate(status, fiber, nextProps, null, null, NoFlags);
}

// Something with other props has the same children. A context can be one of them. Then the
// parent itself is what reads it. If it was hidden when that changed, it only has a lane for
// it.
function updateInsideChanged(
  parent: Fiber,
  nextProps: any,
  nextRef: any,
): DirectUpdateStatus {
  return hasOwnWork(parent)
    ? needFiber(parent, nextProps, nextRef)
    : updateInside(parent, nextProps, nextRef, null);
}

function updateChildrenOfProps(
  parent: Fiber,
  prevProps: any,
  nextProps: any,
): DirectUpdateStatus {
  return prevProps.children === nextProps.children
    ? updateInsideChanged(parent, nextProps, null)
    : updateChildren(parent, nextProps.children, nextProps, null, null);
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

// The ref of the last child that getNextProps was called for.
export let refOfNextProps: any = null;

// Providers are also pushed for this one while comparing. Theirs can get a work fiber until
// they're popped, and then it would look like the value changed only in between.
export const OtherNode: Fiber = {alternate: null} as any;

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

// Whether Fast Refresh is about to replace a child with a new one.
export function needsToRemountChild(parent: Fiber): boolean {
  if (__DEV__) {
    let child = parent.child;
    while (child !== null) {
      if (child._debugNeedsRemount) {
        return true;
      }
      child = child.sibling;
    }
  }
  return false;
}

// Most children are, and this is a lot faster than getNextProps.
function isSameElement(child: Fiber, nextChild: any): boolean {
  return (
    child.elementType !== null &&
    child.elementType === nextChild.type &&
    child.key === nextChild.key &&
    child.tag !== Fragment &&
    !(enableOptimisticKey && child.key === REACT_OPTIMISTIC_KEY)
  );
}

function isSameNode(child: Fiber, nextChild: any): boolean {
  return (
    isSameElement(child, nextChild) ||
    (getNextProps(child, nextChild) !== OtherNode &&
      !(enableOptimisticKey && child.key === REACT_OPTIMISTIC_KEY))
  );
}

// What identifies a child: its key, or its index if it has none.
function getPlace(key: any, index: number): string | number {
  return key === null ? index : key;
}

const MAX_ADDED_AT_ONCE = 20;

// What's removed, and what has another index now, comes before what changes in the children
// that were compared already. So the list is cut before those, and continues with them.
let lastCut: ListedUpdate | null = null;

function cutListAfter(before: ListedUpdate | null): ListedUpdate | null {
  const first = before === null ? firstUpdate : before.next;
  lastCut = listEnd.update;
  listEnd.update = before;
  if (before === null) {
    firstUpdate = null;
  } else {
    before.next = null;
  }
  return first;
}

function continueList(first: ListedUpdate | null): void {
  if (first !== null) {
    const last = listEnd.update;
    if (last === null) {
      firstUpdate = first;
    } else {
      last.next = first;
    }
    listEnd.update = lastCut;
  }
  lastCut = null;
}

// Finds the previous one of each next child from the first difference on, or null for those
// that are new. What's removed goes in the list before anything in the others
// does, and after that, what has another index now. Returns null if something can only
// be added, removed or moved with a fiber.
/** @noinline */
function matchChildren(
  parent: Fiber,
  nextChildren: Array<any>,
  isList: boolean,
  // Where the next children differ from the previous ones, which previous one is there, and
  // the one before that.
  firstIndex: number,
  firstChild: Fiber | null,
  childBefore: Fiber | null,
  // The last thing in the list that isn't about these children.
  before: ListedUpdate | null,
): Array<Fiber | null> | null {
  if (
    // They animate what enters and exits.
    mayAnimateMoves ||
    (__DEV__ && (hasDuplicateKeys(nextChildren) || needsToRemountChild(parent)))
  ) {
    return null;
  }
  if (firstIndex === nextChildren.length) {
    // Everything from here on was removed, so there's nothing to find.
    for (
      let removed = firstChild;
      removed !== null;
      removed = removed.sibling
    ) {
      if ((removed.lanes | removed.childLanes) !== NoLanes) {
        // Its parents have to forget these updates.
        return null;
      }
    }
    const first = cutListAfter(before);
    for (
      let removed = firstChild;
      removed !== null;
      removed = removed.sibling
    ) {
      pushChange(removed, parent, HostUpdate | ChildDeletion);
    }
    continueList(first);
    return [];
  }
  // Before the first children, there's nothing to find either.
  const existing: Map<string | number, Fiber> | null =
    firstChild !== null ? new Map() : null;
  let child = firstChild;
  while (existing !== null && child !== null) {
    if (enableOptimisticKey && child.key === REACT_OPTIMISTIC_KEY) {
      return null;
    }
    const place =
      !isList && child.key === null && !existing.has(0)
        ? // If it isn't in a list, the next one can be the first without a key, wherever that
          // was.
          0
        : getPlace(child.key, child.index);
    if (existing.has(place)) {
      // Only one of those with the same key would be found, and the others would stay in
      // the page for good.
      return null;
    }
    existing.set(place, child);
    child = child.sibling;
  }
  const matches: Array<Fiber | null> = [];
  const reindexed: Array<any> = [];
  let addedCount = 0;
  let hasMoved = false;
  let lastIndex = -1;
  for (let i = firstIndex; i < nextChildren.length; i++) {
    const nextChild = nextChildren[i];
    let match: Fiber | null = null;
    if (!hasNoNode(nextChild)) {
      const key = isText(nextChild) ? null : nextChild.key;
      const place = getPlace(key, i);
      const previous = existing !== null ? existing.get(place) : undefined;
      if (
        existing !== null &&
        previous !== undefined &&
        isSameNode(previous, nextChild) &&
        // Unlike an element, a text is only the same if nothing was before it.
        (isList || previous === firstChild || !isText(nextChild))
      ) {
        if (previous.index < lastIndex) {
          if (canPauseRender()) {
            // Something else can change it before this commits.
            return null;
          }
          hasMoved = true;
        } else {
          lastIndex = previous.index;
        }
        match = previous;
        existing.delete(place);
        if (previous.index !== i) {
          reindexed.push(previous, i);
        }
      } else if (
        !canAddTo(parent) ||
        !canAdd(nextChild) ||
        // A render that can pause only keeps all of what was finished if there are fibers
        // around it. So it's only for something small, and not for a whole page.
        (canPauseRender() &&
          (++addedCount > MAX_ADDED_AT_ONCE ||
            !supportsElementsWithoutFibers ||
            !isInElement(parent))) ||
        // It can be the same as this one once it's loaded.
        (previous !== undefined &&
          (isLazyType(previous.elementType) ||
            (__DEV__ &&
              isCompatibleFamilyForHotReloading(previous, nextChild))))
      ) {
        return null;
      }
    }
    matches.push(match);
  }
  // It has the order of the previous children.
  const removed: Array<Fiber> =
    existing !== null ? Array.from(existing.values()) : [];
  for (let i = 0; i < removed.length; i++) {
    const {lanes, childLanes} = removed[i];
    if ((lanes | childLanes) !== NoLanes) {
      // Its parents have to forget these updates.
      return null;
    }
  }
  const first = cutListAfter(before);
  for (let i = 0; i < removed.length; i++) {
    pushChange(removed[i], parent, HostUpdate | ChildDeletion);
  }
  if (hasMoved) {
    const order: Array<any> = [childBefore];
    for (let i = 0; i < matches.length; i++) {
      if (matches[i] !== null) {
        order.push(matches[i], firstIndex + i);
      }
    }
    // What moves can have the focus, and its value can change before that. So the renderer has
    // to know before the first change, like for getSnapshotBeforeUpdate.
    pushChange(order[1], order, IndexChange | Move | Snapshot);
  } else if (reindexed.length > 0) {
    pushChange(reindexed[0], reindexed, IndexChange);
  }
  continueList(first);
  return matches;
}

function isInElement(parent: Fiber): boolean {
  let node = parent;
  while (node !== permanentOwner && node.tag !== HostPortal) {
    if (node.tag === HostComponent) {
      return true;
    }
    node = node.return as any;
  }
  return false;
}

// If not, that's known before any of the other children are compared.
function canAddTo(parent: Fiber): boolean {
  return (
    canRenderNow &&
    // Its effects run twice.
    !(__DEV__ && (parent.mode & StrictEffectsMode) !== NoMode)
  );
}

function canAdd(nextChild: any): boolean {
  return (
    isText(nextChild) ||
    (nextChild.$$typeof === REACT_ELEMENT_TYPE &&
      nextChild.type !== REACT_FRAGMENT_TYPE &&
      !isLazyType(nextChild.type) &&
      !(enableOptimisticKey && nextChild.key === REACT_OPTIMISTIC_KEY) &&
      !(
        __DEV__ &&
        (nextChild._debugInfo != null || needsKeyWarning(nextChild))
      ))
  );
}

// What's removed, and what has another index now, comes before all children of the parent.
function getChildWithChange(fiber: Fiber, parent: Fiber, flags: Flags): Fiber {
  return (flags & (ChildDeletion | IndexChange)) !== NoFlags
    ? ({index: -1, return: parent} as any)
    : fiber;
}

function pushChange(fiber: Fiber, props: any, flags: Flags): void {
  const parent: Fiber = fiber.return as any;
  if (parent === permanentOwner) {
    if ((owner.mode & PartialChildrenMode) === NoMode) {
      // It can't share them anymore.
      owner.mode |= PartialChildrenMode;
      owner.child = null;
    }
    childOfOwner = getChildWithChange(fiber, parent, flags);
  }
  pushUpdate(Unchanged, fiber, props, null, fiber.ref, flags);
}

// The host context of a parent that has no fiber in this render is only on the stack while
// something is added to it. Returns false for what's in a portal.
function pushParents(parent: Fiber): boolean {
  if (parent === permanentOwner) {
    return true;
  }
  if (parent.tag === HostPortal || !pushParents(parent.return as any)) {
    return false;
  }
  if (parent.tag === HostComponent) {
    pushHostContext(parent);
  }
  return true;
}

function popParents(parent: Fiber): void {
  for (
    let node = parent;
    node !== permanentOwner && node.tag !== HostPortal;
    node = node.return as any
  ) {
    popHostContext(node);
  }
}

function getContextToAdd(parent: Fiber): HostContext | null {
  const canPush = pushParents(parent);
  const context = canPush ? getHostContext() : null;
  popParents(parent);
  return context;
}

// Creates a new child, and adds it to the page when this commits. Returns false if that
// failed, or has to wait. Then it's created again with a fiber around it.
/** @noinline */
function addChild(
  parent: Fiber,
  nextChild: any,
  index: number,
  nodes: DelayedNodes,
): boolean {
  // It waits if one of the children before it needs a fiber.
  if (!canRenderNow || shouldPauseRender()) {
    return false;
  }
  let fiber;
  if (isText(nextChild)) {
    // eslint-disable-next-line react-internal/safe-string-coercion
    fiber = createFiberFromText('' + nextChild, parent.mode, renderLanes);
  } else {
    fiber = createOrTakeFiber(nextChild, parent.mode, renderLanes);
    fiber.ref = nextChild.props.ref || null;
  }
  fiber.return = parent;
  fiber.index = index;
  setDelayedNodes(nodes);
  const didMount = mountDirectly(fiber);
  setDelayedNodes(null);
  if (!didMount) {
    return false;
  }
  const flags = fiber.flags | fiber.subtreeFlags;
  pushChange(
    fiber,
    parent,
    HostUpdate |
      Placement |
      ((flags & LayoutMask) !== NoFlags ? Callback : NoFlags) |
      (flags & (Passive | StoreConsistency | StaticMask)),
  );
  return true;
}

// Returns false if a node can't be created. It throws again when it has a fiber around it.
function createAddedNodes(
  nodes: DelayedNodes,
  before: ListedUpdate | null,
): boolean {
  try {
    createDelayedNodes(nodes);
  } catch {
    return false;
  }
  if (nodes.hasUpdate) {
    let update = before === null ? firstUpdate : before.next;
    while (update !== null) {
      const {fiber} = update;
      if (
        (update.flags & Placement) !== NoFlags &&
        ((fiber.flags | fiber.subtreeFlags) & Update) !== NoFlags
      ) {
        update.flags |= Callback;
      }
      update = update.next;
    }
    flagsOfList |= Callback;
  }
  return true;
}

// Its children have to be compared by the fiber of the parent. What's in the list for them
// is outdated then, and so are their fibers.
function compareWithFiber(
  parent: Fiber,
  nextProps: any,
  nextRef: any,
  earlyWork: Fiber | null,
  before: ListedUpdate | null,
): DirectUpdateStatus {
  connectUpdates(before === null ? firstUpdate : before.next);
  areFlagsExact = false;
  listEnd.update = before;
  if (before === null) {
    firstUpdate = null;
  } else {
    before.next = null;
  }
  const work = getBegunWork(parent);
  if (work !== null) {
    beginChildrenAgain(work, parent);
  }
  if (parent !== permanentOwner) {
    if (earlyWork !== null) {
      connectEarlyWork(parent, earlyWork);
    }
    needFiber(parent, nextProps, nextRef);
    newWork.mode |= OtherChildrenMode;
  }
  return HasFiber;
}

export function beginChildrenAgain(work: Fiber, permanent: Fiber): void {
  discardDirectUpdates(work);
  work.mode &= ~(BegunMode | PartialChildrenMode);
  work.child = permanent.child;
}

// Compares a child with its next element. The caller has made sure that it's the same one.
function updateChild(
  parent: Fiber,
  child: Fiber,
  nextChild: any,
): DirectUpdateStatus {
  let props: any;
  let ref = null;
  if (child.elementType !== null && child.tag !== Fragment) {
    props = nextChild.props;
    if (props.ref !== undefined) {
      ref = props.ref;
    }
  } else {
    props = getNextProps(child, nextChild);
    ref = refOfNextProps;
  }
  if (parent === permanentOwner) {
    childOfOwner = child;
  }
  if (child.alternate !== null) {
    releaseUnusedWork(child, false);
  }
  const status =
    __DEV__ && nextChild._debugInfo != null
      ? needFiber(child, props, ref)
      : updateNode(child, props, ref);
  if (status !== HasFiber) {
    if (child.alternate !== null) {
      releaseUnusedWork(child, true);
    }
  } else if (__DEV__) {
    newWork._debugInfo = nextChild._debugInfo;
    if (nextChild.$$typeof === REACT_ELEMENT_TYPE) {
      newWork._debugOwner = nextChild._owner;
    }
  }
  return status;
}

// Compares all children. If one of them needs a fiber, the parent has one after this.
function updateChildren(
  parent: Fiber,
  children: any,
  // What the parent renders next, and the fiber that it already rendered with.
  nextProps: any,
  nextRef: any,
  earlyWork: Fiber | null,
): DirectUpdateStatus {
  const onlyChild = parent.child;
  if (
    onlyChild !== null &&
    onlyChild.sibling === null &&
    onlyChild.index === 0 &&
    typeof children === 'object' &&
    children !== null &&
    isSameElement(onlyChild, children) &&
    !(__DEV__ && needsToRemountChild(parent))
  ) {
    // Most components return one element, also each row of a list. So this leaves out what's
    // only needed for several children.
    const onlyStatus = updateChild(parent, onlyChild, children);
    if (onlyStatus === HasFiber) {
      newWork.index = 0;
      newWork = addWork(parent, nextProps, nextRef, earlyWork, newWork);
    }
    return onlyStatus;
  }
  const nextChildren = unwrapTopLevelFragment(children);
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  const before = listEnd.update;
  let status: DirectUpdateStatus = Unchanged;
  let parentWork: Fiber | null = null;
  let previous: Fiber | null = null;
  let next: Fiber | null = parent.child;
  let index = 0;
  const isDifferent =
    __DEV__ && (hasDuplicateKeys(nextChildren) || needsToRemountChild(parent));
  // Usually they're the same nodes in the same places. A list can have thousands of them, so
  // this looks at each only once.
  for (; index < count && !isDifferent; index++) {
    const nextChild = isList ? nextChildren[index] : nextChildren;
    if (hasNoNode(nextChild)) {
      continue;
    }
    if (next === null || next.index !== index || !isSameNode(next, nextChild)) {
      break;
    }
    previous = next;
    next = previous.sibling;
    const childStatus = updateChild(parent, previous, nextChild);
    if (childStatus === HasFiber) {
      newWork.index = index;
      parentWork = addWork(parent, nextProps, nextRef, earlyWork, newWork);
    } else if (childStatus === UpdatedDirectly) {
      status = UpdatedDirectly;
    }
  }
  if (index < count || next !== null || isDifferent) {
    return updateDifferentChildren(
      parent,
      isList ? nextChildren : [nextChildren],
      isList,
      nextProps,
      nextRef,
      earlyWork,
      index,
      next,
      previous,
      before,
      parentWork,
    );
  }
  if (parentWork === null) {
    return status;
  }
  newWork = parentWork;
  return HasFiber;
}

// Goes on from the first child that isn't the same node as before.
function updateDifferentChildren(
  parent: Fiber,
  nextChildren: Array<any>,
  isList: boolean,
  nextProps: any,
  nextRef: any,
  earlyWork: Fiber | null,
  firstIndex: number,
  firstChild: Fiber | null,
  childBefore: Fiber | null,
  before: ListedUpdate | null,
  workOfParent: Fiber | null,
): DirectUpdateStatus {
  const matches = matchChildren(
    parent,
    nextChildren,
    isList,
    firstIndex,
    firstChild,
    childBefore,
    before,
  );
  if (matches === null) {
    return compareWithFiber(parent, nextProps, nextRef, earlyWork, before);
  }
  let parentWork = workOfParent;
  let hasPushedParents = false;
  let nodes: DelayedNodes | null = null;
  let lastIndex = -1;
  for (let i = firstIndex; i < nextChildren.length; i++) {
    const nextChild = nextChildren[i];
    if (hasNoNode(nextChild)) {
      continue;
    }
    const child = matches[i - firstIndex];
    if (child === null) {
      // Several in a row only need the context of the parent once.
      hasPushedParents = hasPushedParents || pushParents(parent);
      if (nodes === null) {
        nodes = {
          parent,
          container: getRootHostContainer(),
          queue: [],
          hasUpdate: false,
        };
      }
      if (!hasPushedParents || !addChild(parent, nextChild, i, nodes)) {
        popParents(parent);
        return compareWithFiber(parent, nextProps, nextRef, earlyWork, before);
      }
      continue;
    }
    if (hasPushedParents) {
      popParents(parent);
      hasPushedParents = false;
    }
    const childStatus = updateChild(parent, child, nextChild);
    const hasMoved = child.index < lastIndex;
    if (!hasMoved) {
      lastIndex = child.index;
    } else if (childStatus === HasFiber) {
      return compareWithFiber(parent, nextProps, nextRef, earlyWork, before);
    }
    if (childStatus === HasFiber) {
      newWork.index = i;
      parentWork = addWork(parent, nextProps, nextRef, earlyWork, newWork);
    } else if (hasMoved) {
      pushChange(child, null, HostUpdate | Move);
    }
  }
  if (hasPushedParents) {
    popParents(parent);
  }
  if (nodes !== null && !createAddedNodes(nodes, before)) {
    return compareWithFiber(parent, nextProps, nextRef, earlyWork, before);
  }
  if (parentWork === null) {
    return UpdatedDirectly;
  }
  newWork = parentWork;
  return HasFiber;
}

// If a render was abandoned, what it had would stay in memory. If a node doesn't need a
// fiber, what an earlier attempt of this render did isn't needed either. But a component
// that only rendered may still be.
function releaseUnusedWork(fiber: Fiber, isFinished: boolean): void {
  const work = fiber.alternate;
  if (work === null) {
    return;
  }
  if (work.renderId === currentRenderId && !isFinished) {
    if ((work.mode & BegunMode) !== NoMode && !hasChildToReuse(fiber)) {
      beginChildrenAgain(work, fiber);
    }
  } else if (!isPausedRenderId(work.renderId)) {
    releaseWork(fiber);
  }
}

// Called when a commit is done. These are only for comparing, but what they point to would
// stay in memory until the next update, even if its root is gone.
export function releaseComparedFibers(): void {
  releasePlainNodes();
  newWork = owner = permanentOwner = childOfOwner = null as any;
}

function addFlags(workInProgress: Fiber, flags: Flags): void {
  workInProgress.flags |=
    DirectUpdate |
    (flags &
      (HostUpdate | Callback | Passive | StoreConsistency | ChildDeletion));
  workInProgress.subtreeFlags |= flags & (StaticMask | Snapshot);
}

// Works on the children that changed or that have an update, and leaves out the others.
// Returns false if they aren't the same nodes as before.
export function updateChildrenDirectly(
  current: Fiber,
  workInProgress: Fiber,
  // Or undefined, if they're the same elements.
  children: any,
  lanes: Lanes,
): boolean {
  owner = workInProgress;
  permanentOwner = current;
  renderLanes = lanes;
  // Something in the children may read a context that changed.
  didContextChange = hasChangedProvider();
  canRenderNow = true;
  hasOtherOwners = false;
  // What's in these begins on its own, so that the render can pause after them.
  comparedDepth =
    current.tag === HostRoot || current.tag === ClassComponent
      ? MAX_COMPARED_DEPTH
      : 0;
  firstUpdate = null;
  listEnd = {update: null};
  flagsOfList = NoFlags;
  areFlagsExact = true;
  const {sibling} = workInProgress;
  const status =
    children === undefined
      ? updateInside(current, null, null, null)
      : updateChildren(current, children, null, null, null);
  workInProgress.sibling = sibling;
  if (
    children !== undefined &&
    status === HasFiber &&
    (workInProgress.mode & PartialChildrenMode) === NoMode
  ) {
    return false;
  }
  if (hasOtherOwners) {
    giveUpdatesToOwners();
  } else if (firstUpdate !== null) {
    workInProgress.deletions = firstUpdate as any;
    if (areFlagsExact) {
      addFlags(workInProgress, flagsOfList);
    } else {
      for (let update = firstUpdate; update !== null; update = update.next) {
        addFlags(workInProgress, update.flags);
      }
    }
  }
  firstUpdate = listEnd.update = null;
  return true;
}

// The nearest parent that has a fiber commits an update.
function giveUpdatesToOwners(): void {
  const lastOfOwners: Map<Fiber, ListedUpdate> = new Map();
  let update = firstUpdate;
  while (update !== null) {
    const {next} = update;
    let child = update.fiber;
    let work = getBegunWork(child.return as any);
    while (work === null) {
      child = child.return as any;
      work = getBegunWork(child.return as any);
    }
    update.child =
      child === update.fiber
        ? getChildWithChange(child, child.return as any, update.flags)
        : child;
    update.next = null;
    const last = lastOfOwners.get(work);
    if (last === undefined) {
      work.deletions = update as any;
    } else {
      last.next = update;
    }
    lastOfOwners.set(work, update);
    addFlags(work, update.flags);
    update = next;
  }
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
    const {fiber, child, next, work} = update;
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
      if (isThere && work !== null) {
        connectWork(fiber, work);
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
    workInProgress.deletions = first as any;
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
    // The one of what was removed isn't in the tree, see getChildWithChange.
    children.add(update.child).add(update.fiber);
  }
  return children;
}

// Called before a node with a list begins again. The components in the list are compared
// again, but they don't have to render again.
export function discardDirectUpdates(workInProgress: Fiber): void {
  connectUpdates(getFirstUpdate(workInProgress));
  clearDirectUpdates(workInProgress);
}

function connectUpdates(first: ListedUpdate | null): void {
  for (let update = first; update !== null; update = update.next) {
    if (update.work !== null) {
      connectWork(update.fiber, update.work);
    }
  }
}

function clearDirectUpdates(workInProgress: Fiber): void {
  if ((workInProgress.flags & DirectUpdate) !== NoFlags) {
    workInProgress.deletions = null;
    // It can have callbacks and effects of its own, like componentDidCatch. The flags for
    // those stay, because it doesn't always render again after this.
    workInProgress.flags &= ~(DirectUpdate | HostUpdate | ChildDeletion);
  }
}

// While a component is in the list, updates inside of it only reach its permanent fiber.
function connectWork(fiber: Fiber, work: Fiber): void {
  work.childLanes = fiber.childLanes;
  connectEarlyWork(fiber, work);
}

// Once this has committed, it's the previous props instead of the next ones, and the
// second fiber has the previous state. DevTools calls this too.
export function forEachDirectUpdate(
  finishedWork: Fiber,
  callback: (
    fiber: Fiber,
    nextProps: any,
    work: Fiber | null,
    // Whether it was added (1) or removed (2), or if it's one of several children that have
    // another order now (3). Then the props are its parent instead.
    change: 1 | 2 | 3 | null,
  ) => void,
): void {
  let update = getFirstUpdate(finishedWork);
  for (; update !== null; update = update.next) {
    const {fiber, flags} = update;
    if ((flags & (IndexChange | Move)) !== NoFlags) {
      if ((flags & IndexChange) !== NoFlags && (flags & Move) !== NoFlags) {
        callback(fiber, fiber.return, null, 3);
      }
      continue;
    }
    const change =
      (flags & Placement) !== NoFlags
        ? 1
        : (flags & ChildDeletion) !== NoFlags
          ? 2
          : null;
    callback(fiber, update.props, update.work, change);
  }
}

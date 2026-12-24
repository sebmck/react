/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Dependencies, Fiber, FiberRef} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {TypeOfMode} from './ReactTypeOfMode';
import type {WorkTag} from './ReactWorkTags';

import {
  HasDeletionsMode,
  HasDependenciesMode,
  HasExternalRefMode,
  HasInlineRefMode,
  HasResolvedTypeMode,
  HasUpdateQueueMode,
  NoMode,
  PartialChildrenMode,
  RenderIdMask,
  SettledModeMask,
  TrackedChildrenMode,
} from './ReactTypeOfMode';
import {
  ClassComponent,
  ContextConsumer,
  ForwardRef,
  Fragment,
  FunctionComponent,
  HostComponent,
  HostSingleton,
  SimpleMemoComponent,
} from './ReactWorkTags';

// This doesn't import the rest of the reconciler, because some of what uses it
// is loaded before that.

// The render slot bits of a permanent fiber that a render has worked on. The fibers of a
// render have its shifted slot bits in `mode`.
export const PermanentFiberId = 0;

export function getFiberRenderId(fiber: Fiber): number {
  return fiber.mode & RenderIdMask;
}

export function setFiberRenderId(fiber: Fiber, renderIdBits: number): void {
  fiber.mode = (fiber.mode & ~RenderIdMask) | renderIdBits;
}

function setMapField<T>(
  map: WeakMap<Fiber, T>,
  fiber: Fiber,
  bit: TypeOfMode,
  value: T | null,
): void {
  if (value === null) {
    if ((fiber.mode & bit) !== NoMode) {
      fiber.mode &= ~bit;
      map.delete(fiber);
    }
  } else {
    fiber.mode |= bit;
    map.set(fiber, value);
  }
}

function syncMapField<T>(
  map: WeakMap<Fiber, T>,
  work: Fiber,
  permanent: Fiber,
  workMode: TypeOfMode,
  combined: TypeOfMode,
  bit: TypeOfMode,
): void {
  if ((combined & bit) !== NoMode) {
    if ((workMode & bit) !== NoMode) {
      const value = map.get(work);
      if (value !== undefined) {
        map.set(permanent, value);
      }
    } else {
      map.delete(permanent);
    }
  }
}

// Only work fibers that delete children have an entry here.
const fiberDeletions: WeakMap<Fiber, Array<Fiber>> = new WeakMap();

/** @noinline */
export function getFiberDeletions(fiber: Fiber): Array<Fiber> | null {
  return (fiber.mode & HasDeletionsMode) !== NoMode
    ? fiberDeletions.get(fiber) || null
    : null;
}

/** @noinline */
export function setFiberDeletions(
  fiber: Fiber,
  deletions: Array<Fiber> | null,
): void {
  setMapField(fiberDeletions, fiber, HasDeletionsMode, deletions);
}

/** @noinline */
export function addFiberDeletion(fiber: Fiber, childToDelete: Fiber): void {
  const deletions = getFiberDeletions(fiber);
  if (deletions === null) {
    fiber.mode |= HasDeletionsMode;
    fiberDeletions.set(fiber, [childToDelete]);
  } else {
    deletions.push(childToDelete);
  }
}

// Only fibers whose resolved `type` differs from `elementType` (LazyComponent
// before/after resolution, and DEV Fast Refresh) have an entry here.
// SimpleMemoComponent stores the memo wrapper in `elementType` and unwraps `.type`.
const fiberResolvedTypes: WeakMap<Fiber, any> = new WeakMap();

/** @noinline */
function getResolvedFiberType(fiber: Fiber): any {
  return fiberResolvedTypes.get(fiber);
}

/** @noinline */
export function getFiberType(fiber: Fiber): any {
  if ((fiber.mode & HasResolvedTypeMode) !== NoMode) {
    return getResolvedFiberType(fiber);
  }
  return fiber.tag === SimpleMemoComponent
    ? fiber.elementType.type
    : fiber.elementType;
}

/** @noinline */
export function setFiberType(fiber: Fiber, type: any): void {
  const defaultType =
    fiber.tag === SimpleMemoComponent && fiber.elementType !== null
      ? fiber.elementType.type
      : fiber.elementType;
  if (type === defaultType) {
    if ((fiber.mode & HasResolvedTypeMode) !== NoMode) {
      fiber.mode &= ~HasResolvedTypeMode;
      fiberResolvedTypes.delete(fiber);
    }
  } else {
    fiber.mode |= HasResolvedTypeMode;
    fiberResolvedTypes.set(fiber, type);
  }
}

// Only non-inline refs (forms, classes, forwardRefs, etc.) use this map.
const HasAnyRefMode: TypeOfMode = HasInlineRefMode | HasExternalRefMode;
const fiberRefs: WeakMap<Fiber, FiberRef> = new WeakMap();

/** @noinline */
function getExternalFiberRef(fiber: Fiber): FiberRef {
  return fiberRefs.get(fiber) || null;
}

export function canStoreRefInline(fiber: Fiber): boolean {
  const tag = fiber.tag;
  return (
    (tag === HostComponent && fiber.elementType !== 'form') ||
    tag === Fragment ||
    tag === HostSingleton
  );
}

/** @noinline */
export function getFiberRef(fiber: Fiber): FiberRef {
  const mode = fiber.mode;
  if ((mode & HasInlineRefMode) !== NoMode) {
    return fiber.memoizedState;
  }
  return (mode & HasExternalRefMode) !== NoMode
    ? getExternalFiberRef(fiber)
    : null;
}

/** @noinline */
export function hasSameFiberRef(fiber: Fiber, nextRef: FiberRef): boolean {
  const mode = fiber.mode;
  if (nextRef === null) {
    return (mode & HasAnyRefMode) === NoMode;
  }
  if ((mode & HasInlineRefMode) !== NoMode) {
    return fiber.memoizedState === nextRef;
  }
  return (
    (mode & HasExternalRefMode) !== NoMode &&
    getExternalFiberRef(fiber) === nextRef
  );
}

/** @noinline */
export function setFiberRef(fiber: Fiber, ref: FiberRef): void {
  const mode = fiber.mode;
  if (ref === null) {
    if ((mode & HasInlineRefMode) !== NoMode) {
      fiber.mode = mode & ~HasInlineRefMode;
      fiber.memoizedState = null;
    } else if ((mode & HasExternalRefMode) !== NoMode) {
      fiber.mode = mode & ~HasExternalRefMode;
      fiberRefs.delete(fiber);
    }
    return;
  }
  if (canStoreRefInline(fiber)) {
    fiber.mode = (mode & ~HasExternalRefMode) | HasInlineRefMode;
    fiber.memoizedState = ref;
  } else {
    fiber.mode = (mode & ~HasInlineRefMode) | HasExternalRefMode;
    fiberRefs.set(fiber, ref);
  }
}

// FunctionComponent, SimpleMemoComponent, ForwardRef and ContextConsumer store
// updateQueue and/or dependencies inline on `stateNode` (never using WeakMaps).
// Other tags (HostRoot, ClassComponent, Suspense, Offscreen, Activity, etc.)
// store them here only when present.
const fiberUpdateQueues: WeakMap<Fiber, any> = new WeakMap();
const fiberDependencies: WeakMap<Fiber, Dependencies> = new WeakMap();

const FunctionQueueTagsMask =
  (1 << FunctionComponent) | (1 << SimpleMemoComponent) | (1 << ForwardRef);
const FunctionDepTagsMask = FunctionQueueTagsMask | (1 << ContextConsumer);

export function usesStateNodeForUpdateQueue(tag: WorkTag): boolean {
  return ((1 << tag) & FunctionQueueTagsMask) !== 0;
}

export function usesStateNodeForDependencies(tag: WorkTag): boolean {
  return ((1 << tag) & FunctionDepTagsMask) !== 0;
}

/** @noinline */
function getExternalUpdateQueue(fiber: Fiber): any {
  return fiberUpdateQueues.get(fiber) || null;
}

/** @noinline */
function getExternalDependencies(fiber: Fiber): Dependencies | null {
  return fiberDependencies.get(fiber) || null;
}

/** @noinline */
function cloneFunctionQueueWithDeps(prev: any, deps: Dependencies): any {
  return {
    lastEffect: prev.lastEffect,
    events: prev.events,
    stores: prev.stores,
    memoCache: prev.memoCache,
    propsWithoutRef: prev.propsWithoutRef,
    dependencies: deps,
  };
}

/** @noinline */
export function getFiberUpdateQueue(fiber: Fiber): any {
  if ((fiber.mode & HasUpdateQueueMode) === NoMode) {
    return null;
  }
  return usesStateNodeForUpdateQueue(fiber.tag)
    ? fiber.stateNode
    : getExternalUpdateQueue(fiber);
}

/** @noinline */
function setComplexUpdateQueue(fiber: Fiber, queue: any): void {
  const mode = fiber.mode;
  if (usesStateNodeForUpdateQueue(fiber.tag)) {
    if (queue === null) {
      fiber.mode = mode & ~HasUpdateQueueMode;
      fiber.stateNode =
        fiber.stateNode !== null ? fiber.stateNode.dependencies : null;
      return;
    }
    const deps =
      (mode & HasUpdateQueueMode) !== NoMode
        ? fiber.stateNode.dependencies
        : fiber.stateNode;
    if (
      fiber.alternate !== null &&
      queue === fiber.alternate.stateNode &&
      queue.dependencies !== deps
    ) {
      queue = cloneFunctionQueueWithDeps(queue, deps);
    } else {
      queue.dependencies = deps;
    }
    fiber.mode = mode | HasUpdateQueueMode;
    fiber.stateNode = queue;
    return;
  }
  setMapField(fiberUpdateQueues, fiber, HasUpdateQueueMode, queue);
}

/** @noinline */
export function setFiberUpdateQueue(fiber: Fiber, queue: any): void {
  const mode = fiber.mode;
  if (queue === null && (mode & HasUpdateQueueMode) === NoMode) {
    return;
  }
  if (
    (mode & HasDependenciesMode) === NoMode &&
    usesStateNodeForUpdateQueue(fiber.tag)
  ) {
    fiber.mode =
      queue === null ? mode & ~HasUpdateQueueMode : mode | HasUpdateQueueMode;
    fiber.stateNode = queue;
    return;
  }
  setComplexUpdateQueue(fiber, queue);
}

/** @noinline */
export function getFiberDependencies(fiber: Fiber): Dependencies | null {
  const mode = fiber.mode;
  if ((mode & HasDependenciesMode) === NoMode) {
    return null;
  }
  if (usesStateNodeForDependencies(fiber.tag)) {
    return (mode & HasUpdateQueueMode) !== NoMode
      ? fiber.stateNode.dependencies
      : fiber.stateNode;
  }
  return getExternalDependencies(fiber);
}

/** @noinline */
function setComplexDependencies(fiber: Fiber, deps: Dependencies | null): void {
  const mode = fiber.mode;
  if (usesStateNodeForDependencies(fiber.tag)) {
    if (deps === null) {
      fiber.mode = mode & ~HasDependenciesMode;
      if (
        fiber.stateNode !== null &&
        (fiber.alternate === null ||
          fiber.stateNode !== fiber.alternate.stateNode)
      ) {
        fiber.stateNode.dependencies = null;
      }
      return;
    }
    fiber.mode = mode | HasDependenciesMode;
    if (
      fiber.alternate !== null &&
      fiber.stateNode === fiber.alternate.stateNode &&
      fiber.stateNode.dependencies !== deps
    ) {
      fiber.stateNode = cloneFunctionQueueWithDeps(fiber.stateNode, deps);
    } else {
      fiber.stateNode.dependencies = deps;
    }
    return;
  }
  setMapField(fiberDependencies, fiber, HasDependenciesMode, deps);
}

/** @noinline */
export function setFiberDependencies(
  fiber: Fiber,
  deps: Dependencies | null,
): void {
  const mode = fiber.mode;
  if (deps === null && (mode & HasDependenciesMode) === NoMode) {
    return;
  }
  if (
    (mode & HasUpdateQueueMode) === NoMode &&
    usesStateNodeForDependencies(fiber.tag)
  ) {
    fiber.mode =
      deps === null ? mode & ~HasDependenciesMode : mode | HasDependenciesMode;
    fiber.stateNode = deps;
    return;
  }
  setComplexDependencies(fiber, deps);
}

/** @noinline */
export function copyExternalSideStorage(from: Fiber, to: Fiber): void {
  const mode = from.mode;
  if ((mode & HasResolvedTypeMode) !== NoMode) {
    fiberResolvedTypes.set(to, fiberResolvedTypes.get(from));
  }
  if (!usesStateNodeForUpdateQueue(from.tag)) {
    syncMapField(fiberUpdateQueues, from, to, mode, mode, HasUpdateQueueMode);
  }
  if (!usesStateNodeForDependencies(from.tag)) {
    syncMapField(fiberDependencies, from, to, mode, mode, HasDependenciesMode);
  }
}

/** @noinline */
export function settleExternalSideStorage(work: Fiber, permanent: Fiber): void {
  const combined = (work.mode | permanent.mode) & SettledModeMask;
  if (combined === NoMode) {
    return;
  }
  const workMode = work.mode;
  permanent.mode =
    (permanent.mode & ~SettledModeMask) | (workMode & SettledModeMask);
  if ((combined & HasResolvedTypeMode) !== NoMode) {
    if ((workMode & HasResolvedTypeMode) !== NoMode) {
      fiberResolvedTypes.set(permanent, fiberResolvedTypes.get(work));
    } else {
      fiberResolvedTypes.delete(permanent);
    }
  }
  syncMapField(
    fiberRefs,
    work,
    permanent,
    workMode,
    combined,
    HasExternalRefMode,
  );
  if (!usesStateNodeForUpdateQueue(permanent.tag)) {
    syncMapField(
      fiberUpdateQueues,
      work,
      permanent,
      workMode,
      combined,
      HasUpdateQueueMode,
    );
  }
  if (!usesStateNodeForDependencies(permanent.tag)) {
    syncMapField(
      fiberDependencies,
      work,
      permanent,
      workMode,
      combined,
      HasDependenciesMode,
    );
  }
}

// DEV-only pending props overrides from DevTools (overrideProps).
const overriddenPropsInDEV: WeakMap<Fiber, any> = new WeakMap();

export function setOverriddenPropsInDEV(fiber: Fiber, props: any): void {
  if (__DEV__) {
    overriddenPropsInDEV.set(fiber, props);
  }
}

export function getPendingPropsInDEV(fiber: Fiber): any {
  if (__DEV__) {
    const props = overriddenPropsInDEV.get(fiber);
    if (props !== undefined) {
      overriddenPropsInDEV.delete(fiber);
      return props;
    }
  }
  return fiber.memoizedProps;
}

// Something may still have a fiber that was only used for one render. Returns
// the one that stays.
export function getPermanentFiber(fiber: Fiber): Fiber {
  const alternate = fiber.alternate;
  if (alternate !== null && (fiber.mode & RenderIdMask) !== PermanentFiberId) {
    return alternate;
  }
  return fiber;
}

export function isSameNode(a: Fiber, b: Fiber): boolean {
  return a === b || a.alternate === b || b.alternate === a;
}

// Whether the children of this work-in-progress fiber are only those that have
// work. All the others are in the permanent fiber.
export function hasPartialChildren(workInProgress: Fiber): boolean {
  return (workInProgress.mode & PartialChildrenMode) !== NoMode;
}

// Children that a fiber shares with the permanent one point to that one. To walk
// through them, use what this returns as their parent.
export function getParentOfChildren(fiber: Fiber): Fiber {
  const permanent = fiber.alternate;
  return (fiber.mode & RenderIdMask) !== PermanentFiberId &&
    permanent !== null &&
    permanent.child === fiber.child
    ? permanent
    : fiber;
}

// If a fiber was worked on in the render that's committing, returns the fiber
// that has the result.
function getFinishedFiber(fiber: Fiber | null, renderId: number): Fiber | null {
  if (fiber !== null && (fiber.mode & RenderIdMask) !== renderId) {
    const work = fiber.alternate;
    if (work !== null && (work.mode & RenderIdMask) === renderId) {
      return work;
    }
  }
  return fiber;
}

// An earlier attempt of the same render can have worked on a child that the parent
// left out in the end. That one has another parent.
function getFinishedChild(child: Fiber | null, parent: Fiber): Fiber | null {
  const finished = getFinishedFiber(child, parent.mode & RenderIdMask);
  return finished !== null && finished !== child && finished.return !== parent
    ? child
    : finished;
}

// To go through all the children of a node in a tree that's committing. If only
// some of them were worked on, the others are found through the permanent fibers.
export function getFirstChildInFinishedTree(parent: Fiber): Fiber | null {
  if (hasPartialChildren(parent)) {
    const permanentParent: Fiber = parent.alternate as any;
    return getFinishedChild(permanentParent.child, parent);
  }
  return parent.child;
}

export function getSiblingInFinishedTree(
  fiber: Fiber,
  parent: Fiber,
): Fiber | null {
  if (hasPartialChildren(parent)) {
    const renderId = parent.mode & RenderIdMask;
    const permanent: Fiber =
      fiber.alternate !== null && (fiber.mode & RenderIdMask) === renderId
        ? fiber.alternate
        : fiber;
    return getFinishedChild(permanent.sibling, parent);
  }
  return fiber.sibling;
}

// The render that committed last, until its result has moved into the permanent
// tree. Layout and passive effects run in between.
let unsettledRenderId: number = PermanentFiberId;
export let unsettledRootFiber: Fiber | null = null;
// While effects run the finished tree stays the same. A state update or
// fragment read can share the part of the path already checked for another.
let committedParents: Set<Fiber> | null = null;

export function markTreeUnsettled(finishedWork: Fiber): void {
  unsettledRenderId = finishedWork.mode & RenderIdMask;
  unsettledRootFiber = finishedWork;
}

// While something commits, the permanent fibers have to point to the ones in its tree.
// Otherwise, what reads the tree from outside of the commit, like refs of fragments and
// DevTools, gets the version from before.
export function warnIfPermanentFibersPointElsewhereInDEV(
  finishedWork: Fiber,
): void {
  if (__DEV__) {
    const finishedRenderId = finishedWork.mode & RenderIdMask;
    const nodes = [finishedWork];
    while (nodes.length > 0) {
      const node: Fiber = nodes.pop() as any;
      const permanent = node.alternate;
      if (permanent !== null && permanent.alternate !== node) {
        console.error(
          'Internal React error: Expected the alternate of a permanent fiber to be ' +
            'the finished work. This is a bug in React. Please file an issue.',
        );
        return;
      }
      let child = node.child;
      while (
        child !== null &&
        (child.mode & RenderIdMask) === finishedRenderId
      ) {
        nodes.push(child);
        child = child.sibling;
      }
    }
  }
}

export function markTreeSettled(): void {
  unsettledRenderId = PermanentFiberId;
  unsettledRootFiber = null;
  committedParents = null;
}

// Before something suspends, some of what's next to it may have rendered. That's
// abandoned when the fallback shows, but the permanent fibers still point to it.
// What's in the tree has parents that didn't go back to their previous children.
/** @noinline */
function isInCommittedTree(work: Fiber): boolean {
  let parent = work.return;
  let depth = 0;
  while (parent !== null) {
    const permanent = parent.alternate;
    if (
      permanent !== null &&
      (permanent.child === parent.child ||
        // The render continued after a pause without this one.
        permanent.alternate !== parent)
    ) {
      return false;
    }
    if (
      parent === unsettledRootFiber ||
      (committedParents !== null && committedParents.has(parent))
    ) {
      break;
    }
    parent = parent.return;
    depth++;
  }
  // Don't allocate a set for short paths or remember a detached subtree.
  if (depth > 8 && parent !== null) {
    let parents = committedParents;
    if (parents === null) {
      committedParents = parents = new Set();
    }
    let node = work.return;
    while (node !== null && node !== parent) {
      parents.add(node);
      node = node.return;
    }
  }
  return true;
}

// Returns the fiber with what's on the screen, for any fiber of a node.
export function getCurrentFiber(fiber: Fiber): Fiber {
  const permanent = getPermanentFiber(fiber);
  if (unsettledRenderId === PermanentFiberId) {
    return permanent;
  }
  const finished: Fiber = getFinishedFiber(permanent, unsettledRenderId) as any;
  return finished === permanent || isInCommittedTree(finished)
    ? finished
    : permanent;
}

// To go through what's on the screen from outside of a render or commit. These
// work with any fiber of a node, and also while effects run.
export function getCurrentFirstChild(fiber: Fiber): Fiber | null {
  return getFirstChildInFinishedTree(getCurrentFiber(fiber));
}

export function getCurrentSibling(fiber: Fiber): Fiber | null {
  const current = getCurrentFiber(fiber);
  const parent = current.return;
  return parent === null
    ? current.sibling
    : getSiblingInFinishedTree(current, getCurrentFiber(parent));
}

// A wide list often has work in only a few rows. Remember them until the
// next commit so a render can skip the rest. Never build a second list of
// every child when the whole list updates.
const childrenWithWork: WeakMap<Fiber, Array<Fiber>> = new WeakMap();
const MANY_CHILDREN = 32;
const MAX_TRACKED_CHILDREN = 32;
// The same as in ReactFiberLane, which has to be loaded later.
const NoLanes: Lanes = 0;

// Called before an update is added to the lanes of a parent.
export function markChildWithWork(parent: Fiber, child: Fiber): void {
  if (parent.childLanes === NoLanes) {
    // The first update can be near the start of a long list. Look ahead
    // only as far as needed to tell it apart from a short one.
    let row = child;
    while (row.index < MANY_CHILDREN) {
      if (row.sibling === null) {
        return;
      }
      row = row.sibling;
    }
    forgetChildrenWithWork(parent);
    childrenWithWork.set(parent, [child]);
    parent.mode |= TrackedChildrenMode;
  } else if ((parent.mode & TrackedChildrenMode) !== NoMode) {
    const rows = childrenWithWork.get(parent);
    if (rows !== undefined && !rows.includes(child)) {
      if (rows.length === MAX_TRACKED_CHILDREN) {
        forgetChildrenWithWork(parent);
      } else {
        rows.push(child);
      }
    }
  }
}

export function forgetChildrenWithWork(parent: Fiber): void {
  if ((parent.mode & TrackedChildrenMode) !== NoMode) {
    parent.mode &= ~TrackedChildrenMode;
    childrenWithWork.delete(parent);
  }
}

export function getChildrenWithWork(parent: Fiber): Array<Fiber> | null {
  if ((parent.mode & TrackedChildrenMode) === NoMode) {
    return null;
  }
  const rows = childrenWithWork.get(parent);
  if (rows === undefined) {
    return null;
  }
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].return !== parent) {
      return null;
    }
  }
  // Effects follow tree order, not the order of the updates.
  if (rows.length > 1) {
    rows.sort((a, b) => a.index - b.index);
  }
  return rows;
}

// Whether it calls code of the app when it renders.
export function isComponentFiber(fiber: Fiber): boolean {
  switch (fiber.tag) {
    case FunctionComponent:
    case SimpleMemoComponent:
    case ForwardRef:
    case ClassComponent:
    case ContextConsumer:
      return true;
    default:
      return false;
  }
}

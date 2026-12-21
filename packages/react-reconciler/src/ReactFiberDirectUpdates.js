/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Thenable} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';

import {
  disableLegacyContext,
  disableLegacyContextForFunctionComponents,
  enablePermanentTree,
  enableProfilerTimer,
} from 'shared/ReactFeatureFlags';
import hasOwnProperty from 'shared/hasOwnProperty';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import shallowEqual from 'shared/shallowEqual';
import {REACT_ELEMENT_TYPE, REACT_FRAGMENT_TYPE} from 'shared/ReactSymbols';

import {
  canSkipUpdate,
  maySuspendCommit,
  shouldSetTextContent,
} from './ReactFiberConfig';
import {isDevToolsPresent} from './ReactFiberDevToolsHook';
import {HostUpdate, NoFlags} from './ReactFiberFlags';
import {NeedsFiberMode, NeedsFiberOnceMode, NoMode} from './ReactTypeOfMode';
import {renderWithoutFiber} from './ReactFiberHooks';
import {currentRenderId} from './ReactFiberPausedRender';
import {shouldPauseRender} from './ReactFiberWorkLoop';
import {
  ForwardRef,
  FunctionComponent,
  HostComponent,
  HostText,
  SimpleMemoComponent,
} from './ReactWorkTags';

// Most of what components return are elements like `<div><b /><i /></div>`. They
// have no state and no effects. If only their props and text change, there's
// nothing to work on. All that a render has to remember is the next props of the
// ones that changed. So instead of creating fibers for them, it compares them
// with the permanent ones, and keeps a list on the nearest fiber that it does
// work on. That one updates them when it commits.
//
// A component without hooks has no state or effects either. It's called while
// comparing, and what it returns is compared as if it was written in its place.
// If it does use a hook, throws, suspends, or returns something that needs a fiber,
// it gets one after all. Its result is kept for that, so that it's called only once,
// and in the same order as if all of them had fibers.

// The permanent fiber, its next props, and its result if it's a component.
type DirectUpdates = Array<any>;
export const DirectUpdateLength = 3;

// Host components have no update queue, and function components no instance.
export function getDirectUpdates(workInProgress: Fiber): DirectUpdates {
  return workInProgress.tag === HostComponent
    ? (workInProgress.updateQueue as any)
    : workInProgress.stateNode;
}

function setDirectUpdates(
  workInProgress: Fiber,
  updates: DirectUpdates | null,
): void {
  if (workInProgress.tag === HostComponent) {
    workInProgress.updateQueue = updates;
  } else {
    workInProgress.stateNode = updates;
  }
}

export function hasDirectUpdates(workInProgress: Fiber): boolean {
  return (
    enablePermanentTree &&
    (workInProgress.flags & HostUpdate) !== NoFlags &&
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
      // DevTools wants to know about every element that changes.
      return !isDevToolsPresent;
    default:
      return false;
  }
}

// Whether all props are the same, except for the children.
export function hasSameAttributes(prevProps: any, nextProps: any): boolean {
  let count = 0;
  for (const name in nextProps) {
    if (name !== 'children' && hasOwnProperty.call(nextProps, name)) {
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
    if (name !== 'children' && hasOwnProperty.call(prevProps, name)) {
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

// Compares an element with its permanent fiber, and adds what changed to the list.
// It's one of an element or a component. The caller has made sure that it has the
// same type, key and ref.
function updateElement(
  fiber: Fiber,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const prevProps: any = fiber.memoizedProps;
  if (prevProps === nextProps) {
    return Unchanged;
  }
  if ((fiber.mode & NeedsFiberMode) !== NoMode) {
    return AlwaysNeedsFiber;
  }
  if ((fiber.mode & NeedsFiberOnceMode) !== NoMode) {
    fiber.mode &= ~NeedsFiberOnceMode;
    return NeedsFiber;
  }
  const status =
    fiber.tag === HostComponent
      ? updateChangedElement(fiber, prevProps, nextProps, updates)
      : updateChangedComponent(fiber, prevProps, nextProps, updates);
  if (status === AlwaysNeedsFiber) {
    fiber.mode |= NeedsFiberMode;
  } else if (
    status === NeedsFiber &&
    // Otherwise it wasn't called yet, because it's time to pause.
    (fiber.tag === HostComponent || fiber.stateNode !== null)
  ) {
    // Every element around the one that needs it gets a fiber now, and then
    // compares its children. Without this, that would start over at each level.
    fiber.mode |= NeedsFiberOnceMode;
  }
  return status;
}

function updateChangedElement(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (
    !canSkipUpdate(fiber.type) ||
    fiber.memoizedState !== null ||
    prevProps.dangerouslySetInnerHTML != null ||
    nextProps.dangerouslySetInnerHTML != null
  ) {
    return AlwaysNeedsFiber;
  }

  const prevChildren = prevProps.children;
  const nextChildren = nextProps.children;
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
  }
  // If something below it changed, it needs the next props as well. Otherwise, it
  // would look unchanged if the previous ones are rendered again.
  if (didChildrenChange || !hasSameAttributes(prevProps, nextProps)) {
    if (maySuspendCommit(fiber.type, nextProps)) {
      return AlwaysNeedsFiber;
    }
    updates.push(fiber, nextProps, null);
    return UpdatedDirectly;
  }
  return Unchanged;
}

function canRenderWithoutFiber(fiber: Fiber): boolean {
  return (
    // In development, warnings, stacks and Strict Mode depend on the fiber. When
    // profiling, the time it takes is stored on it.
    !__DEV__ &&
    !enableProfilerTimer &&
    fiber.memoizedState === null &&
    fiber.updateQueue === null &&
    fiber.dependencies === null &&
    (disableLegacyContext ||
      disableLegacyContextForFunctionComponents ||
      fiber.type.contextTypes == null)
  );
}

function updateChangedComponent(
  fiber: Fiber,
  prevProps: any,
  nextProps: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  if (!canRenderWithoutFiber(fiber)) {
    return AlwaysNeedsFiber;
  }
  if (fiber.tag === SimpleMemoComponent && shallowEqual(prevProps, nextProps)) {
    return Unchanged;
  }
  let result = takeRenderResult(fiber, nextProps);
  if (result === null) {
    if (!canRenderNow || shouldPauseRender()) {
      return NeedsFiber;
    }
    result = {
      renderId: currentRenderId,
      props: nextProps,
      children: null,
      error: null,
      didThrow: false,
      thenables: null,
    };
    if (!renderWithoutFiber(fiber.type, nextProps, result)) {
      return AlwaysNeedsFiber;
    }
  }
  if (result.didThrow || result.thenables !== null) {
    // The fiber is what fails or suspends.
    fiber.stateNode = result;
    return NeedsFiber;
  }
  const children = result.children;
  const isTopLevelFragment =
    typeof children === 'object' &&
    children !== null &&
    children.type === REACT_FRAGMENT_TYPE &&
    children.key === null &&
    children.props.ref === undefined;
  const status = updateChildren(
    fiber,
    isTopLevelFragment ? children.props.children : children,
    updates,
  );
  if (status > UpdatedDirectly) {
    fiber.stateNode = result;
    return status;
  }
  updates.push(fiber, nextProps, result);
  return UpdatedDirectly;
}

// Components are called in the order that they are in. If one needs a fiber, the
// ones after it have to wait until it's done.
let canRenderNow = true;

// What a component returned or threw before it turned out that it needs a fiber, or
// that something next to it does. It's on the permanent fiber until it's compared or
// begins, so that it isn't called again.
export type RenderResult = {
  renderId: number,
  props: any,
  children: any,
  error: mixed,
  didThrow: boolean,
  // If it suspends, what it used until then.
  thenables: Array<Thenable<any>> | null,
};

function keepRenderResults(updates: DirectUpdates, start: number): void {
  for (let i = start; i < updates.length; i += DirectUpdateLength) {
    const fiber: Fiber = updates[i];
    if (fiber.tag === FunctionComponent || fiber.tag === SimpleMemoComponent) {
      fiber.stateNode = updates[i + 2];
    }
  }
}

export function takeRenderResult(
  current: Fiber,
  nextProps: any,
): RenderResult | null {
  const result: RenderResult | null = current.stateNode;
  if (result === null) {
    return null;
  }
  current.stateNode = null;
  const work = current.alternate;
  if (work !== null && work.stateNode === result) {
    // It was copied when this was created.
    work.stateNode = null;
  }
  return result.renderId === currentRenderId && result.props === nextProps
    ? result
    : null;
}

function updateChildren(
  parent: Fiber,
  nextChildren: any,
  updates: DirectUpdates,
): DirectUpdateStatus {
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  let status: DirectUpdateStatus = Unchanged;
  let child = parent.child;
  for (let i = 0; i < count; i++) {
    const nextChild = isList ? nextChildren[i] : nextChildren;
    if (rendersNothing(nextChild)) {
      continue;
    }
    if (child === null || child.index !== i) {
      return NeedsFiber;
    }
    let childStatus: DirectUpdateStatus = Unchanged;
    if (child.tag === HostText) {
      if (!isText(nextChild) || nextChild === '') {
        return NeedsFiber;
      }
      // It's a string or a number.
      // eslint-disable-next-line react-internal/safe-string-coercion
      const nextText = '' + nextChild;
      if (child.memoizedProps !== nextText) {
        updates.push(child, nextText, null);
        childStatus = UpdatedDirectly;
      }
    } else if (
      child.tag === HostComponent ||
      child.tag === FunctionComponent ||
      child.tag === SimpleMemoComponent
    ) {
      if (
        typeof nextChild !== 'object' ||
        nextChild.$$typeof !== REACT_ELEMENT_TYPE ||
        child.key !== nextChild.key ||
        child.elementType !== nextChild.type
      ) {
        return NeedsFiber;
      }
      if (__DEV__ && nextChild._debugInfo != null) {
        // The fiber has a copy of this.
        return NeedsFiber;
      }
      const nextRef = nextChild.props.ref;
      if (child.ref !== (nextRef !== undefined ? nextRef : null)) {
        return AlwaysNeedsFiber;
      }
      childStatus = updateElement(child, nextChild.props, updates);
      if (childStatus > UpdatedDirectly) {
        return childStatus;
      }
    } else {
      return AlwaysNeedsFiber;
    }
    if (childStatus === UpdatedDirectly) {
      status = UpdatedDirectly;
    }
    child = child.sibling;
  }
  return child === null ? status : NeedsFiber;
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

// A list that isn't used is only cleared, so that this doesn't allocate for what
// turns out to need a fiber.
let unusedList: DirectUpdates = [];

// If a child is an element or text that can be updated without a fiber, adds that
// to the list of the parent. Returns false if it needs one. The caller has made
// sure that it has the same type, key and ref, and knows if none of the children
// before it need one.
export function updateDirectly(
  workInProgress: Fiber,
  child: Fiber,
  nextProps: any,
  isBeforeFibers: boolean,
): boolean {
  canRenderNow = isBeforeFibers;
  const isFirst = !hasDirectUpdates(workInProgress);
  const updates = isFirst ? unusedList : getDirectUpdates(workInProgress);
  if (isFirst && updates.length !== 0) {
    // Something threw.
    updates.length = 0;
  }
  const length = updates.length;
  let status: DirectUpdateStatus = NeedsFiber;
  if (child.tag === HostText) {
    status = UpdatedDirectly;
    updates.push(child, nextProps, null);
  } else if (
    child.tag === HostComponent ||
    child.tag === FunctionComponent ||
    child.tag === SimpleMemoComponent
  ) {
    status = updateElement(child, nextProps, updates);
    // This one gets its fiber right away.
    child.mode &= ~NeedsFiberOnceMode;
  }
  if (status > UpdatedDirectly) {
    keepRenderResults(updates, length);
    updates.length = length;
    return false;
  }
  if (isFirst && status === UpdatedDirectly) {
    setDirectUpdates(workInProgress, updates);
    workInProgress.flags |= HostUpdate;
    unusedList = [];
  }
  return true;
}

// If the children are compared again, the components in the list don't have to be
// called again.
export function discardDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    keepRenderResults(getDirectUpdates(workInProgress), 0);
    clearDirectUpdates(workInProgress);
  }
}

export function clearDirectUpdates(workInProgress: Fiber): void {
  if (hasDirectUpdates(workInProgress)) {
    setDirectUpdates(workInProgress, null);
    workInProgress.flags &= ~HostUpdate;
  }
}

export function forEachDirectUpdate(
  finishedWork: Fiber,
  callback: (fiber: Fiber, nextProps: any) => void,
): void {
  if (hasDirectUpdates(finishedWork)) {
    const list = getDirectUpdates(finishedWork);
    for (let i = 0; i < list.length; i += DirectUpdateLength) {
      callback(list[i], list[i + 1]);
    }
  }
}

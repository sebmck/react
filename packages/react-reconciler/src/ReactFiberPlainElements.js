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
  HostContext,
  Instance,
  TextInstance,
} from './ReactFiberConfig';

import isArray from 'shared/isArray';
import {REACT_ELEMENT_TYPE, REACT_OPTIMISTIC_KEY} from 'shared/ReactSymbols';
import {enableOptimisticKey} from 'shared/ReactFeatureFlags';

import {mountChildFibers} from './ReactChildFiber';
import {runWithFiberInDEV} from './ReactCurrentFiber';
import {createFiberFromPlainElement, createFiberFromText} from './ReactFiber';
import {
  appendInitialChild,
  canCreateWithoutFiber,
  commitTextUpdate,
  commitUpdate,
  connectInstance,
  createInstance,
  createTextInstance,
  finalizeInitialChildren,
  getChildHostContext,
  shouldSetTextContent,
} from './ReactFiberConfig';
import {
  hasSameAttributes,
  isText,
  rendersNothing,
} from './ReactFiberDirectUpdates';
import {DirectUpdate, NoFlags} from './ReactFiberFlags';
import {NoLanes} from './ReactFiberLane';
import {trackHostMutation} from './ReactFiberMutationTracking';
import {markClassInstanceUsed} from './ReactFiberPausedRender';
import {PermanentFiberId} from './ReactFiberPermanentFiber';
import {HostComponent} from './ReactWorkTags';

// Most elements only have other elements and text in them. They have no state and no
// effects, and nothing asks for them. So they don't get fibers. All that's needed to
// update them later are the previous elements, which are in the props of the element around
// them, and their nodes. That one keeps the nodes in its updateQueue, in the order in
// which they're in the page.
//
// Once something in there needs a fiber, all of it gets one. That can be a ref, a
// component, or something that's added, removed or moved.
export type PlainNodes = Array<Instance | TextInstance>;

// They're created and compared in one go, so this limits for how long that takes.
const MAX_PLAIN_NODES = 200;

function hasNoNode(child: any): boolean {
  return child === '' || rendersNothing(child);
}

// How many nodes the last call of arePlain found.
export let plainNodeCount: number = 0;

function isPlain(child: any): boolean {
  if (hasNoNode(child)) {
    return true;
  }
  if (++plainNodeCount > MAX_PLAIN_NODES) {
    return false;
  }
  return (
    isText(child) ||
    (isPlainElement(child) &&
      canCreateWithoutFiber(child.type, child.props) &&
      (shouldSetTextContent(child.type, child.props) ||
        areAllPlain(child.props.children)))
  );
}

function isPlainElement(child: any): boolean {
  return (
    child.$$typeof === REACT_ELEMENT_TYPE &&
    typeof child.type === 'string' &&
    child.props.ref == null &&
    !(enableOptimisticKey && child.key === REACT_OPTIMISTIC_KEY) &&
    // The fiber has a copy of this.
    (!__DEV__ || child._debugInfo == null)
  );
}

function areAllPlain(children: any): boolean {
  if (isArray(children)) {
    if (__DEV__ && (children as any)._debugInfo != null) {
      return false;
    }
    for (let i = 0; i < children.length; i++) {
      if (!isPlain(children[i])) {
        return false;
      }
    }
    return true;
  }
  return isPlain(children);
}

// Whether the children of a new element don't need fibers.
export function arePlain(children: any): boolean {
  plainNodeCount = 0;
  return typeof children === 'object' && children !== null
    ? areAllPlain(children)
    : false;
}

export function getPlainNodes(fiber: Fiber): PlainNodes | null {
  return fiber.tag === HostComponent && (fiber.flags & DirectUpdate) === NoFlags
    ? (fiber.updateQueue as any)
    : null;
}

export function createPlainChildren(
  parent: Instance,
  children: any,
  nodes: PlainNodes,
  container: Container,
  hostContext: HostContext,
  fiber: Fiber,
  parentInDEV: Fiber,
): void {
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  // Warnings show where in the tree they're from.
  let fiberInDEV: any = __DEV__
    ? mountChildFibers(parentInDEV, null, children, NoLanes)
    : null;
  if (__DEV__) {
    parentInDEV.child = fiberInDEV;
  }
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (hasNoNode(child)) {
      continue;
    }
    if (__DEV__) {
      const childInDEV = fiberInDEV;
      runWithFiberInDEV(childInDEV, () =>
        createPlainNode(
          parent,
          child,
          nodes,
          container,
          hostContext,
          fiber,
          childInDEV,
        ),
      );
      fiberInDEV = fiberInDEV.sibling;
    } else {
      createPlainNode(
        parent,
        child,
        nodes,
        container,
        hostContext,
        fiber,
        fiber,
      );
    }
  }
  if (__DEV__) {
    parentInDEV.child = null;
  }
}

function createPlainNode(
  parent: Instance,
  child: any,
  nodes: PlainNodes,
  container: Container,
  hostContext: HostContext,
  fiber: Fiber,
  fiberInDEV: Fiber,
): void {
  if (typeof child !== 'object') {
    const text = createTextInstance(
      // eslint-disable-next-line react-internal/safe-string-coercion
      '' + child,
      container,
      hostContext,
      fiber,
    );
    nodes.push(text);
    appendInitialChild(parent, text);
    return;
  }
  const {type, props} = child;
  const instance = createInstance(type, props, container, hostContext, fiber);
  nodes.push(instance);
  if (!shouldSetTextContent(type, props)) {
    createPlainChildren(
      instance,
      props.children,
      nodes,
      container,
      getChildHostContext(hostContext, type),
      fiber,
      fiberInDEV,
    );
  }
  finalizeInitialChildren(instance, type, props, hostContext);
  appendInitialChild(parent, instance);
}

export const PlainUnchanged = 0;
export const PlainUpdated = 1;
export const PlainNeedsFibers = 2;

type PlainStatus = 0 | 1 | 2;

// The position in the list of nodes while going through the elements.
let nextNode: number = 0;

function skipNodes(children: any): void {
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (!hasNoNode(child)) {
      nextNode++;
      if (
        typeof child === 'object' &&
        !shouldSetTextContent(child.type, child.props)
      ) {
        skipNodes(child.props.children);
      }
    }
  }
}

// Compares children without fibers with the next ones. While rendering, there are no
// nodes, and this only finds out what's different. With them, it also updates the page.
function updateChildren(
  prevChildren: any,
  nextChildren: any,
  nodes: PlainNodes | null,
  fiber: Fiber,
): PlainStatus {
  if (prevChildren === nextChildren) {
    if (nodes !== null) {
      skipNodes(prevChildren);
    }
    return PlainUnchanged;
  }
  if (!isArray(prevChildren)) {
    return isArray(nextChildren)
      ? PlainNeedsFibers
      : updateChild(prevChildren, nextChildren, nodes, fiber);
  }
  if (!isArray(nextChildren) || prevChildren.length !== nextChildren.length) {
    return PlainNeedsFibers;
  }
  let status: PlainStatus = PlainUnchanged;
  for (let i = 0; i < prevChildren.length; i++) {
    const childStatus = updateChild(
      prevChildren[i],
      nextChildren[i],
      nodes,
      fiber,
    );
    if (childStatus === PlainNeedsFibers) {
      return childStatus;
    }
    if (childStatus === PlainUpdated) {
      status = childStatus;
    }
  }
  return status;
}

function updateChild(
  prevChild: any,
  nextChild: any,
  nodes: PlainNodes | null,
  fiber: Fiber,
): PlainStatus {
  if (hasNoNode(prevChild)) {
    return hasNoNode(nextChild) ? PlainUnchanged : PlainNeedsFibers;
  }
  const node: any = nodes !== null ? nodes[nextNode++] : null;
  if (isText(prevChild)) {
    if (!isText(nextChild) || nextChild === '') {
      return PlainNeedsFibers;
    }
    // eslint-disable-next-line react-internal/safe-string-coercion
    const prevText = '' + prevChild;
    // eslint-disable-next-line react-internal/safe-string-coercion
    const nextText = '' + nextChild;
    if (prevText === nextText) {
      return PlainUnchanged;
    }
    if (nodes !== null) {
      commitTextUpdate(node, prevText, nextText);
      trackHostMutation();
    }
    return PlainUpdated;
  }
  const {type, props: prevProps} = prevChild;
  if (
    typeof nextChild !== 'object' ||
    nextChild === null ||
    nextChild.type !== type ||
    nextChild.key !== prevChild.key ||
    !isPlainElement(nextChild)
  ) {
    return PlainNeedsFibers;
  }
  const nextProps = nextChild.props;
  const hasTextContent = shouldSetTextContent(type, nextProps);
  if (shouldSetTextContent(type, prevProps) !== hasTextContent) {
    return PlainNeedsFibers;
  }
  const status = hasTextContent
    ? prevProps.children === nextProps.children
      ? PlainUnchanged
      : PlainUpdated
    : updateChildren(prevProps.children, nextProps.children, nodes, fiber);
  if (
    status === PlainNeedsFibers ||
    (!(hasTextContent && status === PlainUpdated) &&
      hasSameAttributes(prevProps, nextProps))
  ) {
    return status;
  }
  if (nodes !== null) {
    commitUpdate(node, type, prevProps, nextProps, fiber);
  }
  return PlainUpdated;
}

export function comparePlainChildren(
  fiber: Fiber,
  nextChildren: any,
): PlainStatus {
  return updateChildren(
    fiber.memoizedProps.children,
    nextChildren,
    null,
    fiber,
  );
}

export function commitPlainChildren(
  fiber: Fiber,
  prevChildren: any,
  nextChildren: any,
): void {
  const nodes = getPlainNodes(fiber);
  if (nodes !== null) {
    nextNode = 0;
    updateChildren(prevChildren, nextChildren, nodes, fiber);
  }
}

// Those of an element that already had some are used again, with the latest props. They're
// in the order of the nodes.
function createFibers(
  parent: Fiber,
  children: any,
  nodes: PlainNodes,
  fibers: Array<Fiber>,
): Fiber | null {
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  let first: Fiber | null = null;
  let previous: Fiber | null = null;
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (hasNoNode(child)) {
      continue;
    }
    const isElement = typeof child === 'object';
    let fiber: Fiber;
    if (nextNode < fibers.length) {
      fiber = fibers[nextNode];
      // eslint-disable-next-line react-internal/safe-string-coercion
      fiber.pendingProps = isElement ? child.props : '' + child;
    } else {
      fiber = isElement
        ? createFiberFromPlainElement(child, parent.mode)
        : // eslint-disable-next-line react-internal/safe-string-coercion
          createFiberFromText('' + child, parent.mode, NoLanes);
      fibers.push(fiber);
      fiber.renderId = PermanentFiberId;
      fiber.stateNode = nodes[nextNode];
      fiber.index = i;
      fiber.return = parent;
      if (previous === null) {
        first = fiber;
      } else {
        previous.sibling = fiber;
      }
    }
    nextNode++;
    fiber.memoizedProps = fiber.pendingProps;
    if (isElement && !shouldSetTextContent(child.type, child.props)) {
      const firstChild = createFibers(
        fiber,
        child.props.children,
        nodes,
        fibers,
      );
      fiber.child = firstChild || fiber.child;
    }
    previous = fiber;
  }
  return first;
}

// Events and tools can ask for the fiber of any node. They don't change it, so they get
// one that points to the tree, but that isn't in it. As long as nothing else needs them,
// these are always the same, and have the latest props once someone asks again.
type StandIns = {props: any, fibers: Array<Fiber>};
const standInsOfNodes: WeakMap<PlainNodes, StandIns> = new WeakMap();

function getStandIns(fiber: Fiber, nodes: PlainNodes): Array<Fiber> {
  let standIns = standInsOfNodes.get(nodes);
  if (standIns === undefined) {
    standIns = {props: null, fibers: []} as StandIns;
    standInsOfNodes.set(nodes, standIns);
  }
  const {fibers} = standIns;
  const props = fiber.memoizedProps;
  if (standIns.props !== props) {
    standIns.props = props;
    nextNode = 0;
    createFibers(fiber, props.children, nodes, fibers);
  }
  return fibers;
}

// Called while rendering, before the children of a permanent fiber render as fibers.
export function createPermanentChildren(permanent: Fiber): void {
  const nodes = getPlainNodes(permanent);
  if (nodes !== null) {
    const fibers = getStandIns(permanent, nodes);
    for (let i = 0; i < nodes.length; i++) {
      connectInstance(fibers[i], nodes[i]);
    }
    permanent.child = nodes.length > 0 ? fibers[0] : null;
    permanent.updateQueue = null;
    // A paused render may have compared the elements.
    markClassInstanceUsed(permanent);
  }
}

export function getFiberOfNode(fiber: Fiber, node: any): Fiber {
  const nodes = fiber.stateNode === node ? null : getPlainNodes(fiber);
  const index = nodes === null ? -1 : nodes.indexOf(node);
  return nodes === null || index === -1
    ? fiber
    : getStandIns(fiber, nodes)[index];
}

export function getFirstStandIn(fiber: Fiber): Fiber | null {
  const nodes = getPlainNodes(fiber);
  return nodes === null || nodes.length === 0
    ? null
    : getStandIns(fiber, nodes)[0];
}

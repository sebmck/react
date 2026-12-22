/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';
import type {HostContext, Instance} from './ReactFiberConfig';

import isArray from 'shared/isArray';
import {REACT_ELEMENT_TYPE, REACT_OPTIMISTIC_KEY} from 'shared/ReactSymbols';
import {enableOptimisticKey} from 'shared/ReactFeatureFlags';

import {mountChildFibers} from './ReactChildFiber';
import {runWithFiberInDEV} from './ReactCurrentFiber';
import {createFiberFromPlainElement, createFiberFromText} from './ReactFiber';
import {
  appendInitialChild,
  canCreateWithoutFiber,
  canSkipUpdate,
  commitTextUpdate,
  commitUpdate,
  connectInstance,
  createInstance,
  createTextInstance,
  finalizeInitialChildren,
  getChildHostContext,
  setInstanceProps,
  shouldSetTextContent,
  supportsElementsWithoutFibers,
} from './ReactFiberConfig';
import {
  hasSameAttributes,
  isText,
  rendersNothing,
} from './ReactFiberDirectUpdates';
import {DirectUpdate, NoFlags} from './ReactFiberFlags';
import {getRootHostContainer} from './ReactFiberHostContext';
import {NoLanes} from './ReactFiberLane';
import {trackHostMutation} from './ReactFiberMutationTracking';
import {markClassInstanceUsed} from './ReactFiberPausedRender';
import {
  PermanentFiberId,
  getPermanentFiber,
  setStandIns,
} from './ReactFiberPermanentFiber';
import {HostComponent} from './ReactWorkTags';

// Most elements only have other elements and text in them. They have no state and no
// effects, and nothing asks for them. So they don't get fibers. All that's needed to
// update them later are the previous elements, which are in the props of the element around
// them, and their nodes. That one keeps the nodes in its updateQueue, in the order in
// which they're in the page.
//
// The nodes aren't looked up in the page, because something else may have moved them.
//
// Once something in there needs a fiber, all of it gets one. That can be a ref, a
// component, or something that's added, removed or moved.
export type PlainNodes = Array<any>;

// They're created and compared in one go, so this limits for how long that takes.
const MAX_PLAIN_NODES = 200;

// For a new element until its nodes are created.
export const NoPlainNodes: PlainNodes = [];

// How many nodes the last call of hasPlainChildren found.
export let plainNodeCount: number = 0;

function hasNoNode(child: any): boolean {
  return child === '' || rendersNothing(child);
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

function hasSameKeyTwice(children: Array<any>): boolean {
  if (__DEV__) {
    const keys = new Set<mixed>();
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (typeof child === 'object' && child !== null && child.key != null) {
        if (keys.has(child.key)) {
          return true;
        }
        keys.add(child.key);
      }
    }
  }
  return false;
}

function areAllPlain(children: any): boolean {
  if (__DEV__ && children != null && children._debugInfo != null) {
    return false;
  }
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  if (__DEV__ && isList && hasSameKeyTwice(children)) {
    // With fibers, every update warns about that.
    return false;
  }
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (
      !hasNoNode(child) &&
      (++plainNodeCount > MAX_PLAIN_NODES ||
        !(
          isText(child) ||
          (isPlainElement(child) &&
            canCreateWithoutFiber(child.type, child.props) &&
            (shouldSetTextContent(child.type, child.props) ||
              areAllPlain(child.props.children)))
        ))
    ) {
      return false;
    }
  }
  return true;
}

// Whether the children of a new element don't need fibers.
export function hasPlainChildren(type: any, props: any): boolean {
  plainNodeCount = 0;
  return (
    supportsElementsWithoutFibers &&
    // A form uses its updateQueue for something else once it has an action.
    canSkipUpdate(type) &&
    !shouldSetTextContent(type, props) &&
    areAllPlain(props.children) &&
    plainNodeCount > 0
  );
}

export function getPlainNodes(fiber: Fiber): PlainNodes | null {
  return supportsElementsWithoutFibers &&
    fiber.tag === HostComponent &&
    (fiber.flags & DirectUpdate) === NoFlags
    ? (fiber.updateQueue as any)
    : null;
}

// What hydrating needs of an element that has nodes from the server. It's not used directly, so
// that an app that never hydrates doesn't need it.
export type ServerNodes = {
  getNext: (parent: any, previous: any) => any,
  // Returns null if it isn't what the child would render.
  claim: (
    next: any,
    child: any,
    parentProps: any,
    hostContext: HostContext,
    fiber: Fiber,
  ) => any,
};

// What's the same for everything that's created or hydrated in one go.
let mountingFiber: Fiber = null as any;
let mountingNodes: PlainNodes = null as any;
let serverNodes: ServerNodes | null = null;

// Creates the nodes in an element, or takes those from the server. Returns null if they
// aren't what these would render.
export function mountPlainChildren(
  fiber: Fiber,
  instance: Instance,
  hostContext: HostContext,
  nodesFromServer: ServerNodes | null,
): PlainNodes | null {
  mountingFiber = fiber;
  mountingNodes = [];
  serverNodes = nodesFromServer;
  try {
    return mountChildren(instance, fiber.pendingProps, hostContext, fiber)
      ? // An array that grew has space for more.
        mountingNodes.slice()
      : null;
  } finally {
    // They lead to the whole tree, and would keep it in memory after it's gone.
    mountingFiber = mountingNodes = null as any;
  }
}

function mountChildren(
  parent: Instance,
  parentProps: any,
  hostContext: HostContext,
  parentInDEV: Fiber,
): boolean {
  const {children} = parentProps;
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  let next: any =
    serverNodes !== null ? serverNodes.getNext(parent, null) : null;
  // Warnings show where in the tree they're from.
  let nextInDEV: any = null;
  if (__DEV__) {
    nextInDEV = parentInDEV.child = mountChildFibers(
      parentInDEV,
      null,
      children,
      NoLanes,
    );
  }
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (hasNoNode(child)) {
      continue;
    }
    let node: any;
    if (__DEV__) {
      node = runWithFiberInDEV(
        nextInDEV,
        mountChild,
        next,
        child,
        parentProps,
        hostContext,
        nextInDEV,
      );
      nextInDEV = nextInDEV.sibling;
    } else {
      node = mountChild(next, child, parentProps, hostContext, mountingFiber);
    }
    if (serverNodes === null) {
      appendInitialChild(parent, node);
    } else if (node === null) {
      return false;
    } else {
      next = serverNodes.getNext(parent, node);
    }
  }
  if (__DEV__) {
    parentInDEV.child = null;
  }
  return !next;
}

function mountChild(
  next: any,
  child: any,
  parentProps: any,
  hostContext: HostContext,
  fiberInDEV: Fiber,
): any {
  const isElement = typeof child === 'object';
  const {type, props} = child;
  let node: any = null;
  if (serverNodes === null) {
    const container = getRootHostContainer();
    node = isElement
      ? createInstance(type, props, container, hostContext, mountingFiber)
      : createTextInstance(
          // eslint-disable-next-line react-internal/safe-string-coercion
          '' + child,
          container,
          hostContext,
          mountingFiber,
        );
  } else if (next) {
    node = serverNodes.claim(
      next,
      child,
      parentProps,
      hostContext,
      mountingFiber,
    );
  }
  if (node === null) {
    return null;
  }
  mountingNodes.push(node);
  if (isElement) {
    if (
      !shouldSetTextContent(type, props) &&
      !mountChildren(
        node,
        props,
        getChildHostContext(hostContext, type),
        fiberInDEV,
      )
    ) {
      return null;
    }
    if (serverNodes === null) {
      finalizeInitialChildren(node, type, props, hostContext);
    }
  }
  return node;
}

export const PlainUnchanged = 0;
export const PlainUpdated = 1;
export const PlainNeedsFibers = 2;

type PlainStatus = 0 | 1 | 2;

// The position in the list of nodes while going through the elements.
let nextNode: number = 0;

// Compares children without fibers with the next ones. While rendering, there are no
// nodes, and this only finds out what's different. With them, it also updates the page.
function updateChildren(
  prevChildren: any,
  nextChildren: any,
  nodes: PlainNodes | null,
  fiber: Fiber,
): PlainStatus {
  if (nodes === null && prevChildren === nextChildren) {
    return PlainUnchanged;
  }
  const isList = isArray(prevChildren);
  const count = isList ? prevChildren.length : 1;
  if (
    isArray(nextChildren) !== isList ||
    (isList && nextChildren.length !== count)
  ) {
    return PlainNeedsFibers;
  }
  let status: PlainStatus = PlainUnchanged;
  for (let i = 0; i < count && status !== PlainNeedsFibers; i++) {
    const childStatus = isList
      ? updateChild(prevChildren[i], nextChildren[i], nodes, fiber)
      : updateChild(prevChildren, nextChildren, nodes, fiber);
    if (childStatus > status) {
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
  if (hasNoNode(prevChild) || hasNoNode(nextChild)) {
    return hasNoNode(prevChild) && hasNoNode(nextChild)
      ? PlainUnchanged
      : PlainNeedsFibers;
  }
  const node: any = nodes !== null ? nodes[nextNode++] : null;
  if (typeof prevChild !== 'object') {
    if (!isText(nextChild)) {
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
  const nextProps = nextChild.props;
  let hasTextContent;
  if (
    nextChild.type !== type ||
    nextChild.key !== prevChild.key ||
    !isPlainElement(nextChild) ||
    shouldSetTextContent(type, prevProps) !==
      (hasTextContent = shouldSetTextContent(type, nextProps))
  ) {
    return PlainNeedsFibers;
  }
  let status: PlainStatus = PlainUnchanged;
  if (!hasTextContent) {
    status = updateChildren(
      prevProps.children,
      nextProps.children,
      nodes,
      fiber,
    );
  }
  if (status !== PlainNeedsFibers && prevProps !== nextProps) {
    if (
      (hasTextContent && prevProps.children !== nextProps.children) ||
      !hasSameAttributes(prevProps, nextProps)
    ) {
      status = PlainUpdated;
      if (nodes !== null) {
        commitUpdate(node, type, prevProps, nextProps, fiber);
      }
    } else if (nodes !== null) {
      setInstanceProps(node, nextProps);
    }
  }
  return status;
}

// Called while rendering. If the next children need fibers, the permanent ones have some
// after this.
export function comparePlainChildren(
  fiber: Fiber,
  nextChildren: any,
  canUpdate: boolean,
): PlainStatus {
  const nodes = getPlainNodes(fiber);
  if (nodes === null) {
    return PlainNeedsFibers;
  }
  const status = updateChildren(
    fiber.memoizedProps.children,
    nextChildren,
    null,
    fiber,
  );
  if (status === PlainUnchanged || (canUpdate && status !== PlainNeedsFibers)) {
    return status;
  }
  const fibers = standInsOfNodes.get(nodes) || [];
  nextNode = 0;
  fiber.child = createFibers(
    fiber,
    fiber.memoizedProps.children,
    nodes,
    fibers,
  );
  for (let i = 0; i < fibers.length; i++) {
    connectInstance(fibers[i], nodes[i]);
  }
  fiber.updateQueue = null;
  // A paused render may have compared the elements.
  markClassInstanceUsed(fiber);
  return PlainNeedsFibers;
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

// Events and tools can ask for the fiber of any node. They don't change it, so they get
// one that points to the tree, but that isn't in it. As long as nothing else needs them,
// these are always the same, and have the latest props once someone asks again.
const standInsOfNodes: WeakMap<PlainNodes, Array<Fiber>> = new WeakMap();

function getStandIns(fiber: Fiber, nodes: PlainNodes): Array<Fiber> {
  let fibers = standInsOfNodes.get(nodes);
  if (fibers === undefined) {
    fibers = [] as Array<Fiber>;
    standInsOfNodes.set(nodes, fibers);
  }
  nextNode = 0;
  createFibers(fiber, fiber.memoizedProps.children, nodes, fibers);
  return fibers;
}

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
    let fiber: Fiber = fibers[nextNode];
    if (fiber === undefined) {
      fiber = fibers[nextNode] = isElement
        ? createFiberFromPlainElement(child, parent.mode)
        : createFiberFromText('', parent.mode, NoLanes);
      fiber.renderId = PermanentFiberId;
      fiber.stateNode = nodes[nextNode];
      fiber.index = i;
      // While effects run, the parent can be one that's only used for this commit.
      fiber.return = getPermanentFiber(parent);
    }
    nextNode++;
    // eslint-disable-next-line react-internal/safe-string-coercion
    const props = isElement ? child.props : '' + child;
    fiber.pendingProps = fiber.memoizedProps = props;
    if (isElement && !shouldSetTextContent(child.type, child.props)) {
      fiber.child = createFibers(fiber, child.props.children, nodes, fibers);
    }
    if (previous === null) {
      first = fiber;
    } else {
      previous.sibling = fiber;
    }
    previous = fiber;
  }
  return first;
}

function getFiberOfNode(fiber: Fiber, node: any): Fiber {
  const nodes = fiber.stateNode === node ? null : getPlainNodes(fiber);
  const index = nodes === null ? -1 : nodes.indexOf(node);
  return nodes === null || index === -1
    ? fiber
    : getStandIns(fiber, nodes)[index];
}

export function getFirstStandIn(fiber: Fiber): Fiber | null {
  const nodes = getPlainNodes(fiber);
  return nodes === null ? null : getStandIns(fiber, nodes)[0];
}

setStandIns({getFiberOfNode, getFirstStandIn});

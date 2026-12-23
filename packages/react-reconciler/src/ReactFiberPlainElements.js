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
  appendChild,
  appendInitialChild,
  canCreateWithoutFiber,
  canSkipUpdate,
  commitTextUpdate,
  commitUpdate,
  connectInstance,
  createInstance,
  createTextInstance,
  detachDeletedInstance,
  finalizeInitialChildren,
  getChildHostContext,
  insertBefore,
  removeChild,
  setInstanceProps,
  shouldSetTextContent,
  supportsElementsWithoutFibers,
} from './ReactFiberConfig';
import {
  hasDuplicateKeys,
  hasSameAttributes,
  isText,
  needsKeyWarning,
  rendersNothing,
} from './ReactFiberDirectUpdates';
import {DirectUpdate, NoFlags} from './ReactFiberFlags';
import {getRootHostContainer} from './ReactFiberHostContext';
import {NoLanes} from './ReactFiberLane';
import {trackHostMutation} from './ReactFiberMutationTracking';
import {markClassInstanceUsed} from './ReactFiberPausedRender';
import {
  PermanentFiberId,
  getCurrentFiber,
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

function areAllPlain(children: any): boolean {
  if (__DEV__ && children != null && children._debugInfo != null) {
    return false;
  }
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  if (__DEV__ && hasDuplicateKeys(children)) {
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
    const node: any = __DEV__
      ? runWithFiberInDEV(
          nextInDEV,
          mountChild,
          next,
          child,
          parentProps,
          hostContext,
          nextInDEV,
        )
      : mountChild(next, child, parentProps, hostContext, mountingFiber);
    if (__DEV__) {
      nextInDEV = nextInDEV.sibling;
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
// Something was added or removed. That's only used in here.
const PlainRestructured = 2;
export const PlainNeedsFibers = 3;
// The element around them can do it, once it has a fiber.
export const PlainNeedsOwnFiber = 4;

type PlainStatus = 0 | 1 | 2 | 3 | 4;

// Children are gone through up to three times. First, a render compares them. If something was
// added or removed, it goes through them again to create that, and to list all of the nodes
// that there will be. The commit does the same with the page.
const Comparing = 0;
const Creating = 1;
const Committing = 2;
let step: 0 | 1 | 2 = Comparing;
// The nodes before and after, and the position in both lists.
let prevNodes: PlainNodes = NoPlainNodes;
let nextNodes: PlainNodes = NoPlainNodes;
let prevPosition: number = 0;
let nextPosition: number = 0;
// How many nodes there would be with those that are added, or -1 if this can't add any.
let addedNodes: number = -1;

function countNodes(child: any): number {
  let count = 0;
  if (!hasNoNode(child)) {
    count = 1;
    if (
      typeof child === 'object' &&
      !shouldSetTextContent(child.type, child.props)
    ) {
      const children = child.props.children;
      if (isArray(children)) {
        for (let i = 0; i < children.length; i++) {
          count += countNodes(children[i]);
        }
      } else {
        count += countNodes(children);
      }
    }
  }
  return count;
}

function hasKey(child: any): boolean {
  return typeof child === 'object' && child !== null && child.key !== null;
}

function updateChildren(
  // The node while committing. In development, it's a fiber while creating, for warnings.
  parent: any,
  prevChildren: any,
  nextChildren: any,
  // Only while creating.
  hostContext: HostContext,
  fiber: Fiber,
): PlainStatus {
  if (step === Comparing && prevChildren === nextChildren) {
    return PlainUnchanged;
  }
  const isList = isArray(prevChildren);
  if (isArray(nextChildren) !== isList) {
    return PlainNeedsFibers;
  }
  const prevCount = isList ? prevChildren.length : 1;
  const nextCount = isList ? nextChildren.length : 1;
  let status: PlainStatus = PlainUnchanged;
  // What was added before the next node that stays.
  let added: null | Array<any> = null;
  for (let i = 0; i < prevCount || i < nextCount; i++) {
    const prevChild = isList ? prevChildren[i] : prevChildren;
    const nextChild = isList ? nextChildren[i] : nextChildren;
    const hadNode = !hasNoNode(prevChild);
    const hasNode = !hasNoNode(nextChild);
    let childStatus: PlainStatus = PlainUnchanged;
    if (hadNode && hasNode && isSameChild(prevChild, nextChild)) {
      const node: any = step === Comparing ? null : prevNodes[prevPosition++];
      if (step === Creating) {
        mountingNodes.push(node);
      } else if (step === Committing) {
        nextPosition++;
        while (added !== null && added.length > 0) {
          insertBefore(parent, added.shift() as any, node);
        }
      }
      childStatus = updateChild(
        node,
        prevChild,
        nextChild,
        hostContext,
        fiber,
        parent,
      );
    } else if (hadNode || hasNode) {
      if (step === Comparing) {
        // Something with a key can also have moved. Only at the end it's new or gone for
        // sure, because everything before that has the same key as before.
        const isAtEnd = i >= prevCount || i >= nextCount;
        if (
          (!isAtEnd && (hasKey(prevChild) || hasKey(nextChild))) ||
          (hasNode &&
            (addedNodes === -1 ||
              isArray(nextChild) ||
              (__DEV__ && isList && needsWarning(nextChildren, nextChild)) ||
              !canAdd(nextChild)))
        ) {
          return PlainNeedsFibers;
        }
      } else {
        if (hadNode) {
          const count = countNodes(prevChild);
          if (step === Committing) {
            removeChild(parent, prevNodes[prevPosition]);
            for (let j = 0; j < count; j++) {
              detachDeletedInstance(prevNodes[prevPosition + j]);
            }
            trackHostMutation();
          }
          prevPosition += count;
        }
        if (hasNode) {
          if (step === Creating) {
            createChild(nextChild, hostContext, fiber, parent);
          } else {
            added = added || [];
            added.push(nextNodes[nextPosition]);
            nextPosition += countNodes(nextChild);
            trackHostMutation();
          }
        }
      }
      childStatus = PlainRestructured;
    }
    if (childStatus > status) {
      status = childStatus;
      if (status === PlainNeedsFibers) {
        return status;
      }
    }
  }
  while (added !== null && added.length > 0) {
    appendChild(parent, added.shift() as any);
  }
  return status;
}

function isSameChild(prevChild: any, nextChild: any): boolean {
  return typeof prevChild === 'object'
    ? typeof nextChild === 'object' &&
        nextChild.type === prevChild.type &&
        nextChild.key === prevChild.key
    : typeof nextChild !== 'object';
}

// Adding something here wouldn't warn about its key.
function needsWarning(children: Array<any>, child: any): boolean {
  return (
    needsKeyWarning(child) || (hasKey(child) && hasDuplicateKeys(children))
  );
}

function canAdd(child: any): boolean {
  plainNodeCount = addedNodes;
  const isPlain = areAllPlain(child);
  addedNodes = plainNodeCount;
  return isPlain;
}

function createChild(
  child: any,
  hostContext: HostContext,
  fiber: Fiber,
  parentInDEV: Fiber,
): void {
  if (__DEV__) {
    const childInDEV =
      typeof child === 'object'
        ? createFiberFromPlainElement(child, fiber.mode)
        : // eslint-disable-next-line react-internal/safe-string-coercion
          createFiberFromText('' + child, fiber.mode, NoLanes);
    childInDEV.return = parentInDEV;
    runWithFiberInDEV(
      childInDEV,
      mountChild,
      null,
      child,
      null,
      hostContext,
      childInDEV,
    );
  } else {
    mountChild(null, child, null, hostContext, fiber);
  }
}

function updateChild(
  node: any,
  prevChild: any,
  nextChild: any,
  hostContext: HostContext,
  fiber: Fiber,
  parentInDEV: Fiber,
): PlainStatus {
  const isCommitting = step === Committing;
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
    if (isCommitting) {
      commitTextUpdate(node, prevText, nextText);
      trackHostMutation();
    }
    return PlainUpdated;
  }
  const {type, props: prevProps} = prevChild;
  const nextProps = nextChild.props;
  let hasTextContent;
  if (
    !isPlainElement(nextChild) ||
    shouldSetTextContent(type, prevProps) !==
      (hasTextContent = shouldSetTextContent(type, nextProps))
  ) {
    return PlainNeedsFibers;
  }
  let status: PlainStatus = PlainUnchanged;
  if (!hasTextContent) {
    let parent = node;
    let childContext = hostContext;
    if (step === Creating) {
      childContext = getChildHostContext(hostContext, type);
      if (__DEV__) {
        parent = createFiberFromPlainElement(nextChild, fiber.mode);
        parent.return = parentInDEV;
      }
    }
    status = updateChildren(
      parent,
      prevProps.children,
      nextProps.children,
      childContext,
      fiber,
    );
  }
  if (status !== PlainNeedsFibers && prevProps !== nextProps) {
    if (
      (hasTextContent && prevProps.children !== nextProps.children) ||
      !hasSameAttributes(prevProps, nextProps)
    ) {
      status = status === PlainUnchanged ? PlainUpdated : status;
      if (isCommitting) {
        commitUpdate(node, type, prevProps, nextProps, fiber);
      }
    } else if (isCommitting) {
      setInstanceProps(node, nextProps);
    }
  }
  return status;
}

// The nodes that there will be after what was compared last commits.
export let nextPlainNodes: PlainNodes | null = null;

export function releasePlainNodes(): void {
  prevNodes = nextNodes = NoPlainNodes;
  nextPlainNodes = null;
}

// Called while rendering. If the next children need fibers, the permanent ones have some
// after this.
export function comparePlainChildren(
  fiber: Fiber,
  nextChildren: any,
  canUpdate: boolean,
  canAddChildren: boolean,
  // Returns null if this render already added a lot. Then it can go on with a fiber.
  getHostContextIfPossible: (fiber: Fiber, count: number) => HostContext | null,
): PlainStatus {
  const nodes = getPlainNodes(fiber);
  if (nodes === null) {
    return PlainNeedsFibers;
  }
  const prevChildren = fiber.memoizedProps.children;
  // Without siblings, a text is a property of the element around it, and not a node.
  const canCompare = !isText(prevChildren) && !isText(nextChildren);
  nextPlainNodes = nodes;
  addedNodes = canAddChildren ? nodes.length : -1;
  step = Comparing;
  const status = canCompare
    ? updateChildren(null, prevChildren, nextChildren, null as any, fiber)
    : PlainNeedsFibers;
  if (status === PlainUnchanged || (canUpdate && status === PlainUpdated)) {
    return status;
  }
  if (canUpdate && status === PlainRestructured) {
    const hostContext = getHostContextIfPossible(
      fiber,
      addedNodes - nodes.length,
    );
    if (hostContext === null) {
      return PlainNeedsOwnFiber;
    }
    prevNodes = nodes;
    prevPosition = 0;
    mountingFiber = fiber;
    mountingNodes = [];
    serverNodes = null;
    step = Creating;
    try {
      updateChildren(fiber, prevChildren, nextChildren, hostContext, fiber);
      nextPlainNodes = mountingNodes.slice();
      return PlainUpdated;
    } finally {
      mountingFiber = mountingNodes = null as any;
    }
  }
  const standInList = getKnownStandIns(nodes);
  const fibers = standInList !== undefined ? standInList.fibers : [];
  prevPosition = 0;
  fiber.child = createFibers(fiber, prevChildren, nodes, fibers);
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
  before: PlainNodes | null,
  after: PlainNodes | null,
): void {
  if (before === null || after === null) {
    return;
  }
  prevNodes = before;
  nextNodes = after;
  prevPosition = nextPosition = 0;
  step = Committing;
  updateChildren(
    fiber.stateNode,
    prevChildren,
    nextChildren,
    null as any,
    fiber,
  );
  if (before !== after) {
    const standIns = getKnownStandIns(before);
    if (standIns !== undefined) {
      // What stays keeps its own.
      const kept = createStandInList(
        after.map(node => standIns.fibers[before.indexOf(node)]),
      );
      if ((before as any).standIns !== undefined) {
        (after as any).standIns = kept;
      } else {
        // It's as old as the list before. Otherwise those of elements that commit often would
        // never go away.
        (recentStandIns.has(before) ? recentStandIns : olderStandIns).set(
          after,
          kept,
        );
      }
    }
  }
}

// Events and tools can ask for the fiber of any node. They don't change it, so they get
// one that points to the tree, but that isn't in it. A list has the ones of all nodes in an
// element, in the same order as the nodes. They stay the same as long as the list does,
// because events compare them, and have the latest props once something asks again.
//
// Tools go through all of them. So once something asks for the first child of an element,
// the list is complete. Then the array of the nodes has it, so that they go away together.
//
// An event only needs those of its target and of what's around that, so the others are
// missing. If all of these stayed, the memory would grow with each element that the mouse
// was over. So only the lists of the last few elements do. An event needs two at most.
const MAX_RECENT_LISTS = 8;
type StandInList = {
  fibers: Array<Fiber>,
  // The fibers have the props from these.
  children: any,
  // Only for events: what each node was rendered from, and the position of what's around it.
  elements: Array<any>,
  parents: Array<number>,
};
let recentStandIns: WeakMap<PlainNodes, StandInList> = new WeakMap();
let olderStandIns: WeakMap<PlainNodes, StandInList> = new WeakMap();
let recentCount = 0;

function createStandInList(fibers: Array<Fiber>): StandInList {
  return {fibers, children: null, elements: [], parents: []};
}

function getKnownStandIns(nodes: PlainNodes): StandInList | void {
  return (
    (nodes as any).standIns ||
    recentStandIns.get(nodes) ||
    olderStandIns.get(nodes)
  );
}

function getAllStandIns(fiber: Fiber, nodes: PlainNodes): Array<Fiber> {
  const {children} = fiber.memoizedProps;
  const list = getKnownStandIns(nodes) || createStandInList([]);
  if ((nodes as any).standIns === undefined || list.children !== children) {
    (nodes as any).standIns = list;
    list.children = children;
    // A commit asks for them while it goes through the nodes of an element.
    const position = prevPosition;
    prevPosition = 0;
    createFibers(fiber, children, nodes, list.fibers);
    prevPosition = position;
  }
  return list.fibers;
}

function getStandInForEvent(
  owner: Fiber,
  nodes: PlainNodes,
  index: number,
): Fiber {
  // The first event has to compile every function that nothing called before, so this
  // doesn't use the small ones.
  let list = recentStandIns.get(nodes);
  if (list === undefined) {
    list = olderStandIns.get(nodes) || {
      fibers: [],
      children: null,
      elements: [],
      parents: [],
    };
    if (recentCount++ === MAX_RECENT_LISTS) {
      olderStandIns = recentStandIns;
      recentStandIns = new WeakMap();
      recentCount = 1;
    }
    recentStandIns.set(nodes, list);
  }
  const {children} = owner.memoizedProps;
  const fibers = list.fibers;
  if (list.children !== children) {
    list.children = children;
    const elements: Array<any> = (list.elements = []);
    listElements(children, -1, elements, (list.parents = []));
    for (let i = 0; i < fibers.length && i < elements.length; i++) {
      if (fibers[i] !== undefined) {
        setPropsOfStandIn(fibers[i], elements[i]);
      }
    }
  }
  return (
    fibers[index] ||
    // An app can have changed the array after it rendered.
    (index < list.elements.length
      ? addStandIn(owner, nodes, list, index)
      : owner)
  );
}

// Lists what the nodes were rendered from, and the position of what's around each, so that
// the next event in here doesn't have to go through all of them.
function listElements(
  children: any,
  parent: number,
  elements: Array<any>,
  parents: Array<number>,
): void {
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  for (let i = 0; i < count; i++) {
    const child: any = isList ? children[i] : children;
    // Asking for this first makes the first event in a long list faster.
    const hasText =
      typeof child === 'object' &&
      child !== null &&
      typeof child.props.children === 'string';
    if (hasText || !hasNoNode(child)) {
      parents.push(parent);
      const position = elements.push(child) - 1;
      if (
        !hasText &&
        typeof child === 'object' &&
        !shouldSetTextContent(child.type, child.props)
      ) {
        listElements(child.props.children, position, elements, parents);
      }
    }
  }
}

// Adds the one of a node, and those of the elements around it.
function addStandIn(
  owner: Fiber,
  nodes: PlainNodes,
  list: StandInList,
  position: number,
): Fiber {
  if (position === -1) {
    return owner;
  }
  let fiber: Fiber | void = list.fibers[position];
  if (fiber === undefined) {
    const child = list.elements[position];
    fiber = createStandIn(
      addStandIn(owner, nodes, list, list.parents[position]),
      child,
      nodes,
      list.fibers,
      position,
    );
    // It has no children until something asks for them, see getFirstStandIn.
    fiber.updateQueue = NoPlainNodes;
  }
  return fiber;
}

function hasChildNodes(child: any): boolean {
  return (
    typeof child === 'object' && !shouldSetTextContent(child.type, child.props)
  );
}

function setPropsOfStandIn(fiber: Fiber, child: any): void {
  fiber.pendingProps = fiber.memoizedProps =
    // eslint-disable-next-line react-internal/safe-string-coercion
    typeof child === 'object' ? child.props : '' + child;
}

function createStandIn(
  parent: Fiber,
  child: any,
  nodes: PlainNodes,
  fibers: Array<Fiber>,
  position: number,
): Fiber {
  const fiber = (fibers[position] =
    typeof child === 'object'
      ? createFiberFromPlainElement(child, parent.mode)
      : // eslint-disable-next-line react-internal/safe-string-coercion
        createFiberFromText('' + child, parent.mode, NoLanes));
  fiber.memoizedProps = fiber.pendingProps;
  fiber.renderId = PermanentFiberId;
  fiber.stateNode = nodes[position];
  // While effects run, the parent can be one that's only used for this commit.
  fiber.return = getPermanentFiber(parent);
  return fiber;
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
    const position = prevPosition++;
    const fiber: Fiber =
      fibers[position] || createStandIn(parent, child, nodes, fibers, position);
    fiber.index = i;
    fiber.sibling = null;
    fiber.updateQueue = null;
    setPropsOfStandIn(fiber, child);
    if (hasChildNodes(child)) {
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
  if (fiber.stateNode === node) {
    return fiber;
  }
  // While effects run, only that one has what the commit added.
  const current = getCurrentFiber(fiber);
  const nodes = getPlainNodes(current);
  const index = nodes === null ? -1 : nodes.indexOf(node);
  if (nodes === null || index === -1) {
    return fiber;
  }
  return (nodes as any).standIns !== undefined
    ? getAllStandIns(current, nodes)[index] || current
    : getStandInForEvent(current, nodes, index);
}

export function getFirstStandIn(fiber: Fiber): Fiber | null {
  const nodes = getPlainNodes(fiber);
  if (nodes !== NoPlainNodes) {
    return (nodes !== null && getAllStandIns(fiber, nodes)[0]) || null;
  }
  // An event asked for this one, so it doesn't have its children yet.
  let owner = fiber;
  while (getPlainNodes(owner) === NoPlainNodes) {
    owner = getCurrentFiber(owner.return as any);
  }
  const allNodes: PlainNodes = getPlainNodes(owner) as any;
  const index = allNodes.indexOf(fiber.stateNode);
  return getAllStandIns(owner, allNodes)[index].child;
}

setStandIns({getFiberOfNode, getFirstStandIn});

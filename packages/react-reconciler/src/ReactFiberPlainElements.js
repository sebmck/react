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
import {REACT_ELEMENT_TYPE, isOptimisticKey} from 'shared/ReactSymbols';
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
// update them later are the previous elements and their nodes. The element around them
// keeps both in its updateQueue, in the order in which they're in the page.
//
// The nodes aren't looked up in the page, because something else may have moved them. And
// the elements aren't read from the previous props, because an app can change an array after
// it rendered it, or even the props. With fibers, that makes no difference either.
//
// Once something in there needs a fiber, all of it gets one. That can be a ref, a
// component, or something that's added, removed or moved.
export type PlainContent = {
  nodes: Array<any>,
  // Every child, also those without a node. In front of the children of an element, there's a
  // number: how many entries an array of children has in here with this one, or one of the
  // two below. An element inside comes right before its own number.
  items: Array<any>,
  // The fibers that tools asked for, see getAllStandIns.
  standIns: StandInList | null,
};

// They're created and compared in one go, so this limits for how long that takes.
const MAX_PLAIN_NODES = 200;

const NONE: Array<any> = [];

// The element has a text or HTML as a property, or can't have children.
const NO_ITEMS = 0;
const ONE_ITEM = -1;

// For a fiber that an event asked for, until something asks for its children.
const UnknownContent: PlainContent = {nodes: NONE, items: NONE, standIns: null};

// How many nodes the last call of listPlainChildren found.
export let plainNodeCount: number = 0;

function hasNoNode(child: any): boolean {
  return child === '' || rendersNothing(child);
}

function isPlainElement(child: any): boolean {
  return (
    child.$$typeof === REACT_ELEMENT_TYPE &&
    typeof child.type === 'string' &&
    child.props.ref == null &&
    !(enableOptimisticKey && isOptimisticKey(child.key)) &&
    // The fiber has a copy of this.
    (!__DEV__ || child._debugInfo == null)
  );
}

// What was found in the children so far.
let listedItems: Array<any> = NONE;

// Returns false if something in there needs a fiber.
function listChildren(children: any): boolean {
  if (__DEV__) {
    if (
      (children != null && children._debugInfo != null) ||
      // With fibers, every update warns about that.
      hasDuplicateKeys(children)
    ) {
      return false;
    }
  }
  const start = listedItems.push(ONE_ITEM) - 1;
  if (!isArray(children)) {
    return listChild(children);
  }
  for (let i = 0; i < children.length; i++) {
    if (!listChild(children[i])) {
      return false;
    }
  }
  listedItems[start] = listedItems.length - start;
  return true;
}

function listChild(child: any): boolean {
  listedItems.push(child);
  return (
    hasNoNode(child) ||
    (++plainNodeCount <= MAX_PLAIN_NODES &&
      (isText(child) ||
        (isPlainElement(child) &&
          canCreateWithoutFiber(child.type, child.props) &&
          (hasNoItems(child)
            ? listedItems.push(NO_ITEMS) > 0
            : listChildren(child.props.children)))))
  );
}

function hasNoItems(child: any): boolean {
  return shouldSetTextContent(child.type, child.props);
}

// Returns null if the children of a new element need fibers. Otherwise, their nodes are
// created later, from what's in here.
export function listPlainChildren(
  type: any,
  children: any,
): PlainContent | null {
  plainNodeCount = 0;
  // A form uses its updateQueue for something else once it has an action.
  if (!supportsElementsWithoutFibers || !canSkipUpdate(type)) {
    return null;
  }
  listedItems = [];
  const isPlain = listChildren(children) && plainNodeCount > 0;
  // An array that grew has space for more.
  const items = isPlain ? listedItems.slice() : NONE;
  listedItems = NONE;
  return isPlain ? {nodes: NONE, items, standIns: null} : null;
}

export function getPlainContent(fiber: Fiber): PlainContent | null {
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
let mountingNodes: Array<any> = null as any;
let serverNodes: ServerNodes | null = null;

// Creates the nodes in an element, or takes those from the server. Returns false if they
// aren't what these would render.
export function mountPlainChildren(
  fiber: Fiber,
  instance: Instance,
  hostContext: HostContext,
  nodesFromServer: ServerNodes | null,
): boolean {
  const content: PlainContent = fiber.updateQueue as any;
  mountingFiber = fiber;
  mountingNodes = [];
  serverNodes = nodesFromServer;
  nextItems = content.items;
  nextItem = 0;
  try {
    if (!mountChildren(instance, fiber.pendingProps, hostContext, fiber)) {
      return false;
    }
    content.nodes = mountingNodes.slice();
    return true;
  } finally {
    // They lead to the whole tree, and would keep it in memory after it's gone.
    mountingFiber = mountingNodes = null as any;
    nextItems = NONE;
  }
}

function mountChildren(
  parent: Instance,
  parentProps: any,
  hostContext: HostContext,
  parentInDEV: Fiber,
): boolean {
  const start = nextItem++;
  const end = getEnd(nextItems, start);
  let next: any =
    serverNodes !== null ? serverNodes.getNext(parent, null) : null;
  // Warnings show where in the tree they're from.
  let nextInDEV: any = null;
  if (__DEV__) {
    nextInDEV = parentInDEV.child = mountChildFibers(
      parentInDEV,
      null,
      getChildrenInDEV(nextItems, start),
      NoLanes,
    );
  }
  while (nextItem < end) {
    const child = nextItems[nextItem++];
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
    if (nextItems[nextItem] === NO_ITEMS) {
      nextItem++;
    } else if (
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

// Children are gone through up to three times. First, a render compares what the app returned
// with what was there, and lists it. If something was added or removed, it goes through both
// lists to create that. The commit does the same with the page.
let isCommitting = false;
// The lists before and after, and the position in each.
let prevItems: Array<any> = NONE;
let nextItems: Array<any> = NONE;
let prevItem: number = 0;
let nextItem: number = 0;
let prevNodes: Array<any> = NONE;
let nextNodes: Array<any> = NONE;
let prevPosition: number = 0;
let nextPosition: number = 0;
let canAdd: boolean = false;

// Returns the position after the children that start here.
function getEnd(items: Array<any>, start: number): number {
  const count = items[start];
  return count === ONE_ITEM ? start + 2 : start + count;
}

// Returns the position after a child and everything in it. Counts its nodes, too.
function skipChild(items: Array<any>, start: number): number {
  const child = items[start];
  let position = start + 1;
  if (!hasNoNode(child)) {
    skippedNodes++;
    if (typeof child === 'object') {
      const end = getEnd(items, position);
      position++;
      while (position < end) {
        position = skipChild(items, position);
      }
    }
  }
  return position;
}
let skippedNodes: number = 0;

function getChildrenInDEV(items: Array<any>, start: number): any {
  if (items[start] === ONE_ITEM) {
    return items[start + 1];
  }
  const list = [];
  const end = getEnd(items, start);
  let position = start + 1;
  while (position < end) {
    list.push(items[position]);
    position = skipChild(items, position);
  }
  return list;
}

function hasKey(child: any): boolean {
  return typeof child === 'object' && child !== null && child.key !== null;
}

function compareChildren(nextChildren: any): PlainStatus {
  const isList = isArray(nextChildren);
  const end = getEnd(prevItems, prevItem);
  if ((prevItems[prevItem++] !== ONE_ITEM) !== isList) {
    return PlainNeedsFibers;
  }
  const count = isList ? nextChildren.length : 1;
  const start = listedItems.push(ONE_ITEM) - 1;
  let status: PlainStatus = PlainUnchanged;
  for (let i = 0; i < count || prevItem < end; i++) {
    const isGone = i >= count;
    const isNew = prevItem >= end;
    const prevChild: any = isNew ? null : prevItems[prevItem];
    const nextChild: any = isGone
      ? null
      : isList
        ? nextChildren[i]
        : nextChildren;
    const hadNode = !hasNoNode(prevChild);
    const hasNode = !hasNoNode(nextChild);
    let childStatus: PlainStatus = PlainUnchanged;
    if (hadNode && hasNode && isSameChild(prevChild, nextChild)) {
      if (
        prevChild === nextChild ||
        (typeof prevChild === 'object' && prevChild.props === nextChild.props)
      ) {
        // The same element doesn't render again. So if the app changed an array in there,
        // it still shows what was in it before.
        const next = skipChild(prevItems, prevItem);
        while (prevItem < next) {
          listedItems.push(prevItems[prevItem++]);
        }
      } else {
        prevItem++;
        listedItems.push(nextChild);
        childStatus = compareChild(prevChild, nextChild);
      }
    } else {
      if (hadNode || hasNode) {
        if (
          // Something with a key can also have moved. Only at the end it's new or gone for
          // sure, because everything before that has the same key as before.
          (!isNew && !isGone && (hasKey(prevChild) || hasKey(nextChild))) ||
          (hasNode &&
            (!canAdd ||
              isArray(nextChild) ||
              (__DEV__ && isList && needsWarning(nextChildren, nextChild))))
        ) {
          return PlainNeedsFibers;
        }
        childStatus = PlainRestructured;
      }
      if (!isNew) {
        prevItem = skipChild(prevItems, prevItem);
      }
      if (!isGone && !listChild(nextChild)) {
        return PlainNeedsFibers;
      }
    }
    if (childStatus > status) {
      status = childStatus;
      if (status === PlainNeedsFibers) {
        return status;
      }
    }
  }
  if (isList) {
    listedItems[start] = listedItems.length - start;
  }
  return status;
}

function compareChild(prevChild: any, nextChild: any): PlainStatus {
  if (typeof prevChild !== 'object') {
    return !isText(nextChild)
      ? PlainNeedsFibers
      : // eslint-disable-next-line react-internal/safe-string-coercion
        '' + prevChild === '' + nextChild
        ? PlainUnchanged
        : PlainUpdated;
  }
  const prevProps = prevChild.props;
  const nextProps = nextChild.props;
  const hadNoItems = prevItems[prevItem] === NO_ITEMS;
  if (!isPlainElement(nextChild) || hasNoItems(nextChild) !== hadNoItems) {
    return PlainNeedsFibers;
  }
  let status: PlainStatus = PlainUnchanged;
  if (!hadNoItems) {
    status = compareChildren(nextProps.children);
  } else {
    prevItem++;
    listedItems.push(NO_ITEMS);
    if (prevProps.children !== nextProps.children) {
      status = PlainUpdated;
    }
  }
  return status === PlainUnchanged && !hasSameAttributes(prevProps, nextProps)
    ? PlainUpdated
    : status;
}

// Goes through what was compared. Both lists have the same shape, except for what's added or
// removed.
function updateChildren(
  // The node while committing. In development, it's a fiber while creating, for warnings.
  parent: any,
  // Only while creating.
  hostContext: HostContext,
  fiber: Fiber,
): void {
  const prevEnd = getEnd(prevItems, prevItem++);
  const nextEnd = getEnd(nextItems, nextItem++);
  // What was added before the next node that stays.
  let added: null | Array<any> = null;
  while (prevItem < prevEnd || nextItem < nextEnd) {
    const prevChild = prevItem < prevEnd ? prevItems[prevItem] : null;
    const nextChild = nextItem < nextEnd ? nextItems[nextItem] : null;
    const hadNode = !hasNoNode(prevChild);
    const hasNode = !hasNoNode(nextChild);
    if (hadNode && hasNode && isSameChild(prevChild, nextChild)) {
      prevItem++;
      nextItem++;
      const node: any = prevNodes[prevPosition++];
      if (isCommitting) {
        nextPosition++;
        while (added !== null && added.length > 0) {
          insertBefore(parent, added.shift() as any, node);
        }
      } else {
        mountingNodes.push(node);
      }
      updateChild(node, prevChild, nextChild, hostContext, fiber, parent);
      continue;
    }
    if (prevItem < prevEnd) {
      skippedNodes = 0;
      prevItem = skipChild(prevItems, prevItem);
      if (hadNode && isCommitting) {
        removeChild(parent, prevNodes[prevPosition]);
        for (let i = 0; i < skippedNodes; i++) {
          detachDeletedInstance(prevNodes[prevPosition + i]);
        }
        trackHostMutation();
      }
      prevPosition += skippedNodes;
    }
    if (nextItem < nextEnd) {
      if (hasNode && !isCommitting) {
        nextItem++;
        createChild(nextChild, hostContext, fiber, parent);
      } else {
        skippedNodes = 0;
        nextItem = skipChild(nextItems, nextItem);
        if (hasNode) {
          added = added || [];
          added.push(nextNodes[nextPosition]);
          nextPosition += skippedNodes;
          trackHostMutation();
        }
      }
    }
  }
  while (added !== null && added.length > 0) {
    appendChild(parent, added.shift() as any);
  }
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
): void {
  if (typeof prevChild !== 'object') {
    // eslint-disable-next-line react-internal/safe-string-coercion
    const prevText = '' + prevChild;
    // eslint-disable-next-line react-internal/safe-string-coercion
    const nextText = '' + nextChild;
    if (isCommitting && prevText !== nextText) {
      commitTextUpdate(node, prevText, nextText);
      trackHostMutation();
    }
    return;
  }
  const {type, props: prevProps} = prevChild;
  const nextProps = nextChild.props;
  const hasItems = nextItems[nextItem] !== NO_ITEMS;
  if (!hasItems) {
    prevItem++;
    nextItem++;
  } else {
    let parent = node;
    let childContext = hostContext;
    if (!isCommitting) {
      childContext = getChildHostContext(hostContext, type);
      if (__DEV__) {
        parent = createFiberFromPlainElement(nextChild, fiber.mode);
        parent.return = parentInDEV;
      }
    }
    updateChildren(parent, childContext, fiber);
  }
  if (isCommitting && prevProps !== nextProps) {
    if (
      (!hasItems && prevProps.children !== nextProps.children) ||
      !hasSameAttributes(prevProps, nextProps)
    ) {
      commitUpdate(node, type, prevProps, nextProps, fiber);
    } else {
      setInstanceProps(node, nextProps);
    }
  }
}

// What there will be after what was compared last commits.
export let nextPlainContent: PlainContent | null = null;

export function releasePlainContent(): void {
  prevNodes = nextNodes = prevItems = nextItems = listedItems = NONE;
  nextPlainContent = null;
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
  const content = getPlainContent(fiber);
  if (content === null) {
    return PlainNeedsFibers;
  }
  const {nodes} = content;
  nextPlainContent = content;
  prevItems = content.items;
  prevItem = 0;
  listedItems = [];
  plainNodeCount = nodes.length;
  canAdd = canAddChildren;
  // Without siblings, a text is a property of the element around it, and not a node.
  const status = isText(nextChildren)
    ? PlainNeedsFibers
    : compareChildren(nextChildren);
  const listed = listedItems;
  listedItems = NONE;
  if (status === PlainUnchanged) {
    // They're other elements, though. If one of them renders again, it's the same one then.
    const {items} = content;
    for (let i = 0; i < listed.length; i++) {
      items[i] = listed[i];
    }
    items.length = listed.length;
    return status;
  }
  if (canUpdate && status !== PlainNeedsFibers) {
    let nextContentNodes = nodes;
    nextItems = listed.slice();
    if (status === PlainRestructured) {
      const hostContext = getHostContextIfPossible(
        fiber,
        plainNodeCount - nodes.length,
      );
      if (hostContext === null) {
        return PlainNeedsOwnFiber;
      }
      prevNodes = nodes;
      prevPosition = prevItem = nextItem = 0;
      mountingFiber = fiber;
      mountingNodes = [];
      serverNodes = null;
      isCommitting = false;
      try {
        updateChildren(fiber, hostContext, fiber);
        nextContentNodes = mountingNodes.slice();
      } finally {
        mountingFiber = mountingNodes = null as any;
      }
    }
    nextPlainContent = {
      nodes: nextContentNodes,
      items: nextItems,
      standIns: null,
    };
    return PlainUpdated;
  }
  const standInList = getKnownStandIns(content);
  const fibers = standInList !== undefined ? standInList.fibers : [];
  fiber.child = createFibersOfContent(fiber, content, fibers);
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
  before: PlainContent | null,
  after: PlainContent | null,
): void {
  if (before === null || after === null || before === after) {
    return;
  }
  prevItems = before.items;
  nextItems = after.items;
  prevNodes = before.nodes;
  nextNodes = after.nodes;
  prevItem = nextItem = prevPosition = nextPosition = 0;
  isCommitting = true;
  updateChildren(fiber.stateNode, null as any, fiber);
  if (before.nodes === after.nodes) {
    after.standIns = before.standIns;
  } else {
    keepStandIns(before, after);
  }
}

// In a function of its own, because it has a closure. That costs memory each time.
function keepStandIns(before: PlainContent, after: PlainContent): void {
  const standIns = getKnownStandIns(before);
  if (standIns !== undefined) {
    // What stays keeps its own.
    const kept = createStandInList(
      after.nodes.map(node => standIns.fibers[before.nodes.indexOf(node)]),
    );
    if (before.standIns !== null) {
      after.standIns = kept;
    } else {
      // It's as old as the list before. Otherwise those of elements that commit often would
      // never go away.
      (recentStandIns.has(before.nodes) ? recentStandIns : olderStandIns).set(
        after.nodes,
        kept,
      );
    }
  }
}

// Events and tools can ask for the fiber of any node. They don't change it, so they get
// one that points to the tree, but that isn't in it. A list has the ones of all nodes in an
// element, in the same order as the nodes. They stay the same as long as the list does,
// because events compare them, and have the latest props once something asks again.
//
// Tools go through all of them. So once something asks for the first child of an element,
// the list is complete. Then it's kept with the nodes, so that they go away together.
//
// An event only needs those of its target and of what's around that, so the others are
// missing. If all of these stayed, the memory would grow with each element that the mouse
// was over. So only the lists of the last few elements do. An event needs two at most.
const MAX_RECENT_LISTS = 8;
type StandInList = {
  fibers: Array<Fiber>,
  // The fibers have the props from these.
  items: Array<any> | null,
  // Only for events: what each node was rendered from, and the position of what's around it.
  elements: Array<any>,
  parents: Array<number>,
};
let recentStandIns: WeakMap<Array<any>, StandInList> = new WeakMap();
let olderStandIns: WeakMap<Array<any>, StandInList> = new WeakMap();
let recentCount = 0;

function createStandInList(fibers: Array<Fiber>): StandInList {
  return {fibers, items: null, elements: [], parents: []};
}

function getKnownStandIns(content: PlainContent): StandInList | void {
  return (
    content.standIns ||
    recentStandIns.get(content.nodes) ||
    olderStandIns.get(content.nodes)
  );
}

/** @noinline */
function getAllStandIns(fiber: Fiber, content: PlainContent): Array<Fiber> {
  const list = getKnownStandIns(content) || createStandInList([]);
  if (content.standIns === null || list.items !== content.items) {
    content.standIns = list;
    list.items = content.items;
    createFibersOfContent(fiber, content, list.fibers);
  }
  return list.fibers;
}

/** @noinline */
function getStandInForEvent(
  owner: Fiber,
  {nodes, items}: PlainContent,
  index: number,
): Fiber {
  // The first event has to compile every function that nothing called before, so this
  // doesn't use the small ones.
  let list = recentStandIns.get(nodes);
  if (list === undefined) {
    list = olderStandIns.get(nodes) || {
      fibers: [],
      items: null as Array<any> | null,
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
  const fibers = list.fibers;
  if (list.items !== items) {
    list.items = items;
    const elements: Array<any> = (list.elements = []);
    listElements(items, 0, -1, elements, (list.parents = []));
    for (let i = 0; i < fibers.length && i < elements.length; i++) {
      if (fibers[i] !== undefined) {
        setPropsOfStandIn(fibers[i], elements[i]);
      }
    }
  }
  return fibers[index] || addStandIn(owner, nodes, list, index);
}

// Lists what the nodes were rendered from, and the position of what's around each, so that
// the next event in here doesn't have to go through all of them.
function listElements(
  items: Array<any>,
  start: number,
  parent: number,
  elements: Array<any>,
  parents: Array<number>,
): number {
  let next = start + 1;
  const end = getEnd(items, start);
  while (next < end) {
    const child: any = items[next++];
    if (!hasNoNode(child)) {
      parents.push(parent);
      const position = elements.push(child) - 1;
      if (typeof child === 'object') {
        next = listElements(items, next, position, elements, parents);
      }
    }
  }
  return next;
}

// Adds the one of a node, and those of the elements around it.
function addStandIn(
  owner: Fiber,
  nodes: Array<any>,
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
    fiber.updateQueue = UnknownContent;
  }
  return fiber;
}

function setPropsOfStandIn(fiber: Fiber, child: any): void {
  fiber.pendingProps = fiber.memoizedProps =
    // eslint-disable-next-line react-internal/safe-string-coercion
    typeof child === 'object' ? child.props : '' + child;
}

function createStandIn(
  parent: Fiber,
  child: any,
  nodes: Array<any>,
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

function createFibersOfContent(
  fiber: Fiber,
  content: PlainContent,
  fibers: Array<Fiber>,
): Fiber | null {
  // A commit asks for them while it goes through the nodes of an element.
  const item = prevItem;
  const position = prevPosition;
  const items = prevItems;
  prevItem = prevPosition = 0;
  prevItems = content.items;
  const first = createFibers(fiber, content.nodes, fibers);
  prevItem = item;
  prevPosition = position;
  prevItems = items;
  return first;
}

function createFibers(
  parent: Fiber,
  nodes: Array<any>,
  fibers: Array<Fiber>,
): Fiber | null {
  const end = getEnd(prevItems, prevItem++);
  let first: Fiber | null = null;
  let previous: Fiber | null = null;
  for (let i = 0; prevItem < end; i++) {
    const child = prevItems[prevItem++];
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
    if (typeof child === 'object') {
      fiber.child = createFibers(fiber, nodes, fibers);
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
  const content = getPlainContent(current);
  const index = content === null ? -1 : content.nodes.indexOf(node);
  if (content === null || index === -1) {
    return fiber;
  }
  return content.standIns !== null
    ? getAllStandIns(current, content)[index] || current
    : getStandInForEvent(current, content, index);
}

export function getFirstStandIn(fiber: Fiber): Fiber | null {
  const content = getPlainContent(fiber);
  if (content !== UnknownContent) {
    return (content !== null && getAllStandIns(fiber, content)[0]) || null;
  }
  // An event asked for this one, so it doesn't have its children yet.
  let owner = fiber;
  while (getPlainContent(owner) === UnknownContent) {
    owner = getCurrentFiber(owner.return as any);
  }
  const all: PlainContent = getPlainContent(owner) as any;
  const index = all.nodes.indexOf(fiber.stateNode);
  return getAllStandIns(owner, all)[index].child;
}

setStandIns({getFiberOfNode, getFirstStandIn});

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
//
// It's one array, because there's one for each row of a list. First comes a number that says
// what's in the element: how many entries its children have in here if they're an array,
// with this one, or one of the two below. Then, for each child:
// - the child, also if it has no node, like null
// - its node, if it has one
// - if it's an element, its own number, and what's in it
export type PlainContent = Array<any>;

// The element has a text or HTML as a property, or can't have children.
const NO_ITEMS = 0;
const ONE_ITEM = -1;

// They're created and compared in one go, so this limits for how long that takes.
const MAX_PLAIN_NODES = 200;

const NONE: PlainContent = [];

// For a fiber that an event asked for, until something asks for its children.
const UnknownContent: PlainContent = [];

// How many nodes the last call of listPlainChildren found, or how many a comparison adds.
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

// What was found in the children so far. It's used again and again, so that it doesn't have to
// grow each time.
let listed: PlainContent = [];
let listedCount: number = 0;

function copyListed(): PlainContent {
  return listed.slice(0, listedCount);
}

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
  const start = listedCount++;
  listed[start] = ONE_ITEM;
  if (!isArray(children)) {
    return listChild(children);
  }
  for (let i = 0; i < children.length; i++) {
    if (!listChild(children[i])) {
      return false;
    }
  }
  listed[start] = listedCount - start;
  return true;
}

function listChild(child: any): boolean {
  listed[listedCount++] = child;
  if (hasNoNode(child)) {
    return true;
  }
  // The node is created later.
  listed[listedCount++] = null;
  return (
    ++plainNodeCount <= MAX_PLAIN_NODES &&
    (isText(child) ||
      (isPlainElement(child) &&
        canCreateWithoutFiber(child.type, child.props) &&
        (hasNoItems(child)
          ? (listed[listedCount++] = NO_ITEMS) === NO_ITEMS
          : listChildren(child.props.children))))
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
  listedCount = 0;
  return listChildren(children) && plainNodeCount > 0 ? copyListed() : null;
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
let serverNodes: ServerNodes | null = null;

// Creates the nodes in an element, or takes those from the server. Returns false if they
// aren't what these would render.
export function mountPlainChildren(
  fiber: Fiber,
  instance: Instance,
  hostContext: HostContext,
  nodesFromServer: ServerNodes | null,
): boolean {
  mountingFiber = fiber;
  serverNodes = nodesFromServer;
  nextContent = fiber.updateQueue as any;
  nextItem = 0;
  try {
    return mountChildren(instance, fiber.pendingProps, hostContext, fiber);
  } finally {
    // They lead to the whole tree, and would keep it in memory after it's gone.
    mountingFiber = null as any;
    nextContent = NONE;
  }
}

function mountChildren(
  parent: Instance,
  parentProps: any,
  hostContext: HostContext,
  parentInDEV: Fiber,
): boolean {
  const start = nextItem++;
  const end = getEnd(nextContent, start);
  let next: any =
    serverNodes !== null ? serverNodes.getNext(parent, null) : null;
  // Warnings show where in the tree they're from.
  let nextInDEV: any = null;
  if (__DEV__) {
    nextInDEV = parentInDEV.child = mountChildFibers(
      parentInDEV,
      null,
      getChildrenInDEV(nextContent, start),
      NoLanes,
    );
  }
  while (nextItem < end) {
    const child = nextContent[nextItem++];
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
  nextContent[nextItem++] = node;
  if (isElement) {
    if (nextContent[nextItem] === NO_ITEMS) {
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

// Nearly every update keeps the shape. So a render first copies the content, and puts the next
// elements into it while it compares them. Only if something was added or removed, it lists
// what the app returned, and creates what's new. The commit goes through the content before
// and after to do the same with the page.
let prevContent: PlainContent = NONE;
let nextContent: PlainContent = NONE;
let prevItem: number = 0;
let nextItem: number = 0;

// Returns the position after the children that start here.
function getEnd(items: Array<any>, start: number): number {
  const count = items[start];
  return count === ONE_ITEM ? start + 2 : start + count;
}

// Returns the position after a child and everything in it. Counts its nodes, too.
function skipChild(
  items: PlainContent,
  start: number,
  isDeleted: boolean,
): number {
  const child = items[start];
  if (hasNoNode(child)) {
    return start + 1;
  }
  skippedNodes++;
  if (isDeleted) {
    detachDeletedInstance(items[start + 1]);
  }
  return typeof child === 'object'
    ? skipChildren(items, start + 2, isDeleted)
    : start + 2;
}

function skipChildren(
  items: PlainContent,
  start: number,
  isDeleted: boolean,
): number {
  const end = getEnd(items, start);
  let position = start + 1;
  while (position < end) {
    position = skipChild(items, position, isDeleted);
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
    position = skipChild(items, position, false);
  }
  return list;
}

function hasKey(child: any): boolean {
  return typeof child === 'object' && child !== null && child.key !== null;
}

// Something with a key can also have moved. Only at the end it's new or gone for sure, because
// everything before that has the same key as before.
function getStatusOfOther(
  prevChild: any,
  nextChild: any,
  isAtEnd: boolean,
): PlainStatus {
  return !isAtEnd && (hasKey(prevChild) || hasKey(nextChild))
    ? PlainNeedsFibers
    : PlainRestructured;
}

// Whether these have the same shape as what's there, and what's different then.
function compareSameShape(nextChildren: any): PlainStatus {
  const isList = isArray(nextChildren);
  const end = getEnd(prevContent, prevItem);
  if ((prevContent[prevItem++] !== ONE_ITEM) !== isList) {
    return PlainNeedsFibers;
  }
  const count = isList ? nextChildren.length : 1;
  let status: PlainStatus = PlainUnchanged;
  let i = 0;
  while (prevItem < end) {
    const prevChild = prevContent[prevItem];
    const nextChild =
      i >= count ? null : isList ? nextChildren[i] : nextChildren;
    i++;
    if (
      typeof prevChild !== 'object' ||
      typeof nextChild !== 'object' ||
      prevChild === null ||
      nextChild === null
    ) {
      // At least one isn't an element.
      const hasNode = !hasNoNode(nextChild);
      if (
        hasNoNode(prevChild) === hasNode ||
        (hasNode && !(isText(prevChild) && isText(nextChild)))
      ) {
        return getStatusOfOther(prevChild, nextChild, i > count);
      }
      if (hasNode && prevChild !== nextChild) {
        nextContent[prevItem] = nextChild;
        status = PlainUpdated;
      }
      prevItem += hasNode ? 2 : 1;
    } else if (isSameElement(prevChild, nextChild)) {
      prevItem = skipChild(prevContent, prevItem, false);
    } else if (
      prevChild.type === nextChild.type &&
      prevChild.key === nextChild.key
    ) {
      nextContent[prevItem] = nextChild;
      prevItem += 2;
      const childStatus = compareChild(prevChild, nextChild);
      if (childStatus > PlainUpdated) {
        return childStatus;
      }
      if (childStatus === PlainUpdated) {
        status = childStatus;
      }
    } else {
      return getStatusOfOther(prevChild, nextChild, i > count);
    }
  }
  return i < count ? PlainRestructured : status;
}

// The same element doesn't render again. So if the app changed an array in there, it still shows
// what was in it before.
function isSameElement(prevChild: any, nextChild: any): boolean {
  return (
    prevChild === nextChild ||
    (typeof prevChild === 'object' && prevChild.props === nextChild.props)
  );
}

// Takes over the nodes of what stays, once the next children are listed. Returns false if it
// needs fibers.
function keepNodes(nextChildren: any): boolean {
  const isList = isArray(nextChildren);
  const prevEnd = getEnd(prevContent, prevItem);
  const nextEnd = getEnd(nextContent, nextItem);
  if ((prevContent[prevItem++] !== ONE_ITEM) !== isList) {
    return false;
  }
  nextItem++;
  while (prevItem < prevEnd || nextItem < nextEnd) {
    const isNew = prevItem >= prevEnd;
    const isGone = nextItem >= nextEnd;
    const prevChild: any = isNew ? null : prevContent[prevItem];
    const nextChild: any = isGone ? null : nextContent[nextItem];
    const hadNode = !hasNoNode(prevChild);
    const hasNode = !hasNoNode(nextChild);
    if (hadNode && hasNode && isSameChild(prevChild, nextChild)) {
      if (isSameElement(prevChild, nextChild)) {
        const end = skipChild(prevContent, prevItem, false);
        if (
          skipChild(nextContent, nextItem, false) - nextItem !==
          end - prevItem
        ) {
          // The app changed an array in there.
          return false;
        }
        while (prevItem < end) {
          nextContent[nextItem++] = prevContent[prevItem++];
        }
        continue;
      }
      nextContent[nextItem + 1] = prevContent[prevItem + 1];
      prevItem += 2;
      nextItem += 2;
      if (typeof nextChild === 'object') {
        const hasNothing = nextContent[nextItem] === NO_ITEMS;
        if ((prevContent[prevItem] === NO_ITEMS) !== hasNothing) {
          return false;
        }
        if (hasNothing) {
          prevItem++;
          nextItem++;
        } else if (!keepNodes(nextChild.props.children)) {
          return false;
        }
      }
      continue;
    }
    if (
      ((hadNode || hasNode) &&
        getStatusOfOther(prevChild, nextChild, isNew || isGone) ===
          PlainNeedsFibers) ||
      (__DEV__ && hasNode && isList && needsWarning(nextChildren, nextChild))
    ) {
      return false;
    }
    if (!isNew) {
      prevItem = skipChild(prevContent, prevItem, false);
    }
    if (!isGone) {
      const before = skippedNodes;
      nextItem = skipChild(nextContent, nextItem, false);
      addedNodes += skippedNodes - before;
    }
  }
  return true;
}
let addedNodes: number = 0;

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
  const hadNoItems = prevContent[prevItem] === NO_ITEMS;
  if (!isPlainElement(nextChild) || hasNoItems(nextChild) !== hadNoItems) {
    return PlainNeedsFibers;
  }
  let status: PlainStatus = PlainUnchanged;
  if (!hadNoItems) {
    status = compareSameShape(nextProps.children);
  } else {
    prevItem++;
    if (prevProps.children !== nextProps.children) {
      status = PlainUpdated;
    }
  }
  return status === PlainUnchanged && !hasSameAttributes(prevProps, nextProps)
    ? PlainUpdated
    : status;
}

// Creates what was added, in the elements that stay.
function createAdded(
  hostContext: HostContext,
  fiber: Fiber,
  parentInDEV: Fiber,
): void {
  const end = getEnd(nextContent, nextItem++);
  while (nextItem < end) {
    const child = nextContent[nextItem++];
    if (hasNoNode(child)) {
      continue;
    }
    if (nextContent[nextItem] === null) {
      createChild(child, hostContext, fiber, parentInDEV);
      continue;
    }
    nextItem++;
    if (typeof child === 'object') {
      if (nextContent[nextItem] === NO_ITEMS) {
        nextItem++;
        continue;
      }
      let childInDEV: Fiber = null as any;
      if (__DEV__) {
        // For warnings.
        childInDEV = createFiberFromPlainElement(child, fiber.mode);
        childInDEV.return = parentInDEV;
      }
      createAdded(
        getChildHostContext(hostContext, child.type),
        fiber,
        childInDEV,
      );
    }
  }
}

// Goes through both to find what was added or removed.
function commitChildren(parent: any, fiber: Fiber): void {
  const prevEnd = getEnd(prevContent, prevItem++);
  const nextEnd = getEnd(nextContent, nextItem++);
  // What was added before the next node that stays.
  let added: null | Array<any> = null;
  while (prevItem < prevEnd || nextItem < nextEnd) {
    const prevChild = prevItem < prevEnd ? prevContent[prevItem] : null;
    const nextChild = nextItem < nextEnd ? nextContent[nextItem] : null;
    const prevNode: any = hasNoNode(prevChild)
      ? null
      : prevContent[prevItem + 1];
    const nextNode: any = hasNoNode(nextChild)
      ? null
      : nextContent[nextItem + 1];
    if (prevNode !== null && prevNode === nextNode) {
      prevItem += 2;
      nextItem += 2;
      while (added !== null && added.length > 0) {
        insertBefore(parent, added.shift() as any, nextNode);
      }
      let hasItems = false;
      if (typeof nextChild === 'object') {
        hasItems = nextContent[nextItem] !== NO_ITEMS;
        if (hasItems) {
          commitChildren(nextNode, fiber);
        } else {
          prevItem++;
          nextItem++;
        }
      }
      commitChild(nextNode, prevChild, nextChild, hasItems, fiber);
      continue;
    }
    if (prevNode !== null) {
      removeChild(parent, prevNode);
      trackHostMutation();
    }
    if (prevItem < prevEnd) {
      prevItem = skipChild(prevContent, prevItem, true);
    }
    if (nextNode !== null) {
      added = added || [];
      added.push(nextNode);
      trackHostMutation();
    }
    if (nextItem < nextEnd) {
      nextItem = skipChild(nextContent, nextItem, false);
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

function commitChild(
  node: any,
  prevChild: any,
  nextChild: any,
  hasItems: boolean,
  fiber: Fiber,
): void {
  if (typeof prevChild !== 'object') {
    // eslint-disable-next-line react-internal/safe-string-coercion
    const prevText = '' + prevChild;
    // eslint-disable-next-line react-internal/safe-string-coercion
    const nextText = '' + nextChild;
    if (prevText !== nextText) {
      commitTextUpdate(node, prevText, nextText);
      trackHostMutation();
    }
    return;
  }
  const {type, props: prevProps} = prevChild;
  const nextProps = nextChild.props;
  if (prevProps !== nextProps) {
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
  prevContent = nextContent = NONE;
  listed = [];
  nextPlainContent = null;
}

// Called while rendering. If the next children need fibers, the permanent ones have some
// after this.
export function comparePlainChildren(
  fiber: Fiber,
  nextChildren: any,
  canUpdate: boolean,
  // Returns null if this render already added a lot. Then it can go on with a fiber.
  getHostContextIfPossible: (fiber: Fiber, count: number) => HostContext | null,
): PlainStatus {
  const content = getPlainContent(fiber);
  if (content === null) {
    return PlainNeedsFibers;
  }
  prevContent = content;
  prevItem = addedNodes = 0;
  nextContent = content.slice();
  // Without siblings, a text is a property of the element around it, and not a node.
  let status = isText(nextChildren)
    ? PlainNeedsFibers
    : compareSameShape(nextChildren);
  if (status === PlainUnchanged) {
    // They're other elements, though. If one of them renders again, it's the same one then.
    for (let i = 0; i < content.length; i++) {
      content[i] = nextContent[i];
    }
    return status;
  }
  if (status === PlainRestructured) {
    prevItem = nextItem = listedCount = plainNodeCount = addedNodes = 0;
    if (!listChildren(nextChildren)) {
      status = PlainNeedsFibers;
    } else {
      nextContent = copyListed();
      if (!keepNodes(nextChildren)) {
        status = PlainNeedsFibers;
      }
    }
  }
  if (canUpdate && status !== PlainNeedsFibers) {
    if (addedNodes > 0) {
      const hostContext = getHostContextIfPossible(fiber, addedNodes);
      if (hostContext === null) {
        return PlainNeedsOwnFiber;
      }
      nextItem = 0;
      mountingFiber = fiber;
      serverNodes = null;
      try {
        createAdded(hostContext, fiber, fiber);
      } finally {
        mountingFiber = null as any;
      }
    }
    nextPlainContent = nextContent;
    return PlainUpdated;
  }
  const standIns = getKnownStandIns(fiber, content);
  let fibers: Array<Fiber> = [];
  if (standIns !== undefined) {
    moveStandIns(standIns, content);
    fibers = standIns.fibers;
  }
  fiber.child = createFibersOfContent(fiber, content, fibers);
  for (let i = 0; i < fibers.length; i++) {
    if (fibers[i] !== undefined) {
      connectInstance(fibers[i], content[i]);
    }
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
  prevContent = before;
  nextContent = after;
  prevItem = nextItem = 0;
  try {
    commitChildren(fiber.stateNode, fiber);
  } finally {
    // Also if something else changed the page, and that failed. The element has the next
    // content then as well.
    const standIns = getKnownStandIns(fiber, before);
    if (standIns !== undefined) {
      moveStandIns(standIns, after);
      if ((before as any).standIns !== undefined) {
        (after as any).standIns = standIns;
      }
    }
  }
}

// Changes the positions to those of another content. What's in both keeps its fiber. An event can
// ask for one while a commit is between them.
function moveStandIns(standIns: StandInList, content: PlainContent): void {
  const {fibers, content: previous} = standIns;
  if (previous === content) {
    return;
  }
  if (previous !== null) {
    standIns.fibers = content.map(entry =>
      typeof entry === 'object' && entry !== null
        ? fibers[previous.indexOf(entry)]
        : (undefined as any),
    );
  }
  standIns.content = content;
  standIns.isOutdated = true;
}

// Events and tools can ask for the fiber of any node. They don't change it, so they get
// one that points to the tree, but that isn't in it. A list has the ones of all nodes in an
// element, each at the position that its node has in the content. They stay the same as long as the list does,
// because events compare them, and have the latest props once something asks again.
//
// Tools go through all of them. So once something asks for the first child of an element,
// the list is complete. Then the content has it, so that they go away together.
//
// An event only needs those of its target and of what's around that, so the others are
// missing. If all of these stayed, the memory would grow with each element that the mouse
// was over. So only the lists of the last few elements do. An event needs two at most.
const MAX_RECENT_LISTS = 8;
type StandInList = {
  fibers: Array<Fiber>,
  // The first child of the element. Only if the list is complete.
  first: Fiber | null,
  // What the positions are from.
  content: PlainContent | null,
  // Whether the fibers have previous props.
  isOutdated: boolean,
  // Only for events: what each node was rendered from, and the position of what's around it.
  elements: Array<any>,
  parents: Array<number>,
};
// By the element around them.
let recentStandIns: WeakMap<Fiber, StandInList> = new WeakMap();
let olderStandIns: WeakMap<Fiber, StandInList> = new WeakMap();
let recentCount = 0;

function getKnownStandIns(
  owner: Fiber,
  content: PlainContent,
): StandInList | void {
  const all = (content as any).standIns;
  if (all !== undefined || recentCount === 0) {
    return all;
  }
  const permanent = getPermanentFiber(owner);
  return recentStandIns.get(permanent) || olderStandIns.get(permanent);
}

/** @noinline */
function getAllStandIns(fiber: Fiber, content: PlainContent): StandInList {
  const list: StandInList = getKnownStandIns(fiber, content) || {
    fibers: [],
    first: null,
    content: null,
    isOutdated: true,
    elements: [],
    parents: [],
  };
  moveStandIns(list, content);
  if ((content as any).standIns === undefined || list.isOutdated) {
    (content as any).standIns = list;
    list.isOutdated = false;
    list.first = createFibersOfContent(fiber, content, list.fibers);
  }
  return list;
}

/** @noinline */
function getStandInForEvent(
  owner: Fiber,
  content: PlainContent,
  index: number,
): Fiber {
  // The first event has to compile every function that nothing called before, so this
  // doesn't use the small ones.
  const permanent = getPermanentFiber(owner);
  let list: StandInList | void = recentStandIns.get(permanent);
  if (list === undefined) {
    list = olderStandIns.get(permanent) || {
      fibers: [],
      first: null as Fiber | null,
      content: null as PlainContent | null,
      isOutdated: true as boolean,
      elements: [],
      parents: [],
    };
    if (recentCount++ === MAX_RECENT_LISTS) {
      olderStandIns = recentStandIns;
      recentStandIns = new WeakMap();
      recentCount = 1;
    }
    recentStandIns.set(permanent, list);
  }
  moveStandIns(list, content);
  const fibers = list.fibers;
  if (list.isOutdated) {
    list.isOutdated = false;
    const elements: Array<any> = (list.elements = []);
    listElements(content, 0, -1, elements, (list.parents = []));
    for (let i = 0; i < fibers.length; i++) {
      if (fibers[i] !== undefined) {
        setPropsOfStandIn(fibers[i], elements[i]);
      }
    }
  }
  return fibers[index] || addStandIn(owner, content, list, index);
}

// Lists what the nodes were rendered from, and the position of what's around each, so that
// the next event in here doesn't have to go through all of them. They're at the positions of
// the nodes.
function listElements(
  items: PlainContent,
  start: number,
  parent: number,
  elements: Array<any>,
  parents: Array<number>,
): number {
  let next = start + 1;
  const end = getEnd(items, start);
  while (next < end) {
    const child: any = items[next++];
    const isElement = typeof child === 'object' && child !== null;
    if (isElement || !hasNoNode(child)) {
      const position = next++;
      parents[position] = parent;
      elements[position] = child;
      if (isElement) {
        // Most only have a text. Asking for that first makes the first event in a long list
        // faster.
        next =
          items[next] === NO_ITEMS
            ? next + 1
            : listElements(items, next, position, elements, parents);
      }
    }
  }
  return next;
}

// Adds the one of a node, and those of the elements around it.
function addStandIn(
  owner: Fiber,
  content: PlainContent,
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
      addStandIn(owner, content, list, list.parents[position]),
      child,
      content,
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
  content: PlainContent,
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
  fiber.stateNode = content[position];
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
  const previousContent = prevContent;
  const item = prevItem;
  prevContent = content;
  prevItem = 0;
  const first = createFibers(fiber, fibers);
  prevContent = previousContent;
  prevItem = item;
  return first;
}

function createFibers(parent: Fiber, fibers: Array<Fiber>): Fiber | null {
  const end = getEnd(prevContent, prevItem++);
  let first: Fiber | null = null;
  let previous: Fiber | null = null;
  for (let i = 0; prevItem < end; i++) {
    const child = prevContent[prevItem++];
    if (hasNoNode(child)) {
      continue;
    }
    const position = prevItem++;
    const fiber: Fiber =
      fibers[position] ||
      createStandIn(parent, child, prevContent, fibers, position);
    fiber.index = i;
    fiber.sibling = null;
    fiber.updateQueue = null;
    setPropsOfStandIn(fiber, child);
    if (typeof child === 'object') {
      fiber.child = createFibers(fiber, fibers);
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
  const index = content === null ? -1 : content.indexOf(node);
  if (content === null || index === -1) {
    return fiber;
  }
  return (content as any).standIns !== undefined
    ? getAllStandIns(current, content).fibers[index] || current
    : getStandInForEvent(current, content, index);
}

export function getFirstStandIn(fiber: Fiber): Fiber | null {
  const content = getPlainContent(fiber);
  if (content !== UnknownContent) {
    return content === null ? null : getAllStandIns(fiber, content).first;
  }
  // An event asked for this one, so it doesn't have its children yet.
  let owner = fiber;
  while (getPlainContent(owner) === UnknownContent) {
    owner = getCurrentFiber(owner.return as any);
  }
  const all: PlainContent = getPlainContent(owner) as any;
  const index = all.indexOf(fiber.stateNode);
  return getAllStandIns(owner, all).fibers[index].child;
}

setStandIns({getFiberOfNode, getFirstStandIn});

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';
import type {
  Container,
  HostContext,
  Instance,
  Props,
  TextInstance,
} from './ReactFiberConfigDOM';

import hasOwnProperty from 'shared/hasOwnProperty';
import isArray from 'shared/isArray';
import is from 'shared/objectIs';
import {REACT_ELEMENT_TYPE} from 'shared/ReactSymbols';
import {runWithFiberInDEV} from 'react-reconciler/src/ReactCurrentFiber';

import {precacheFiberNode, updateFiberProps} from './ReactDOMComponentTree';
import {
  trapClickOnNonInteractiveElement,
  updateProperties,
} from './ReactDOMComponent';
import {findNextNode, isNothing} from './ReactDOMPlainNodes';
import setTextContent from './setTextContent';
import {
  createPlainInstance,
  createPlainTextInstance,
  finalizeInitialChildren,
  getChildHostContext,
  shouldSetTextContent,
} from './ReactFiberConfigDOM';

export const supportsPlainChildren = true;

// If elements are deeper than this, the outer ones get fibers. Every one of them
// looks at what's in it, so this limits how often that's done.
const MAX_DEPTH = 10;

const Same = 0;
const Updated = 1;
const NeedsFibers = 2;

type PlainChildrenStatus = 0 | 1 | 2;

// Elements that have more to do than to update their attributes, or that get
// events that don't bubble.
function isPlainType(type: string): boolean {
  switch (type) {
    case 'audio':
    case 'base':
    case 'body':
    case 'details':
    case 'dialog':
    case 'embed':
    case 'form':
    case 'head':
    case 'html':
    case 'iframe':
    case 'img':
    case 'image':
    case 'input':
    case 'link':
    case 'meta':
    case 'noscript':
    case 'object':
    case 'option':
    case 'script':
    case 'select':
    case 'source':
    case 'style':
    case 'svg':
    case 'math':
    case 'template':
    case 'textarea':
    case 'title':
    case 'track':
    case 'video':
      return false;
    default:
      // Custom elements have a dash.
      return type.indexOf('-') === -1;
  }
}

function arePlainProps(props: any): boolean {
  for (const name in props) {
    switch (name) {
      case 'autoFocus':
      case 'contentEditable':
      case 'dangerouslySetInnerHTML':
      case 'formAction':
      case 'is':
      case 'onBeforeInput':
      case 'onBeforeInputCapture':
      case 'onBeforeToggle':
      case 'onChange':
      case 'onChangeCapture':
      case 'onLoad':
      case 'onError':
      case 'onMouseEnter':
      case 'onMouseLeave':
      case 'onPointerEnter':
      case 'onPointerLeave':
      case 'onScroll':
      case 'onScrollCapture':
      case 'onScrollEnd':
      case 'onScrollEndCapture':
      case 'onSelect':
      case 'onSelectCapture':
      case 'onToggle':
      case 'popover':
      case 'ref':
        if (props[name] != null) {
          return false;
        }
    }
  }
  return true;
}

function isText(child: any): boolean {
  return (
    (typeof child === 'string' && child !== '') ||
    typeof child === 'number' ||
    typeof child === 'bigint'
  );
}

function isPlainChild(child: any, isInList: boolean, depth: number): boolean {
  if (isText(child) || isNothing(child)) {
    return true;
  }
  if (
    typeof child !== 'object' ||
    child.$$typeof !== REACT_ELEMENT_TYPE ||
    typeof child.type !== 'string' ||
    !isPlainType(child.type) ||
    !arePlainProps(child.props)
  ) {
    return false;
  }
  if (__DEV__) {
    if (
      child._debugInfo != null ||
      // The reconciler warns about these.
      (isInList && child.key === null && child._store.validated !== 1) ||
      child._store.validated === 2
    ) {
      return false;
    }
  }
  return (
    shouldSetTextContent(child.type, child.props) ||
    arePlainChildrenAtDepth(child.props.children, depth + 1)
  );
}

function arePlainChildrenAtDepth(children: any, depth: number): boolean {
  if (depth > MAX_DEPTH) {
    return false;
  }
  if (!isArray(children)) {
    return isPlainChild(children, false, depth);
  }
  if (__DEV__) {
    if ((children as any)._debugInfo != null) {
      return false;
    }
    const keys = new Set<mixed>();
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (typeof child === 'object' && child !== null && child.key != null) {
        if (keys.has(child.key)) {
          // The reconciler warns about these.
          return false;
        }
        keys.add(child.key);
      }
    }
  }
  for (let i = 0; i < children.length; i++) {
    if (!isPlainChild(children[i], true, depth)) {
      return false;
    }
  }
  return true;
}

// Whether these can be created and updated without fibers.
export function arePlainChildren(type: string, children: any): boolean {
  // Custom elements handle some events differently, depending on the target.
  return type.indexOf('-') === -1 && arePlainChildrenAtDepth(children, 0);
}

export function appendPlainChildren(
  parent: Instance,
  children: any,
  rootContainer: Container,
  hostContext: HostContext,
  parentFiber: Fiber,
  createFiber: (element: any, mode: number) => Fiber,
): void {
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (isNothing(child)) {
      continue;
    }
    if (__DEV__) {
      appendPlainChildInDEV(
        parent,
        child,
        isList ? children[i + 1] : null,
        rootContainer,
        hostContext,
        parentFiber,
        createFiber,
      );
    } else {
      appendPlainChild(
        parent,
        child,
        rootContainer,
        hostContext,
        parentFiber,
        createFiber,
      );
    }
  }
}

// Warnings describe the current fiber and its parents, so this creates some that
// are only used for that.
function appendPlainChildInDEV(
  parent: Instance,
  child: any,
  nextChild: any,
  rootContainer: Container,
  hostContext: HostContext,
  parentFiber: Fiber,
  createFiber: (element: any, mode: number) => Fiber,
): void {
  let fiber = parentFiber;
  if (typeof child === 'object') {
    fiber = createFiber(child, parentFiber.mode);
    fiber.return = parentFiber;
    parentFiber.child = fiber;
    // They show that there's more next to it.
    if (typeof nextChild === 'object' && nextChild !== null) {
      fiber.sibling = createFiber(nextChild, parentFiber.mode);
    }
  }
  try {
    runWithFiberInDEV(fiber, () =>
      appendPlainChild(
        parent,
        child,
        rootContainer,
        hostContext,
        fiber,
        createFiber,
      ),
    );
  } finally {
    parentFiber.child = null;
  }
}

function appendPlainChild(
  parent: Instance,
  child: any,
  rootContainer: Container,
  hostContext: HostContext,
  fiber: Fiber,
  createFiber: (element: any, mode: number) => Fiber,
): void {
  if (typeof child !== 'object') {
    // It's a string or a number.
    // eslint-disable-next-line react-internal/safe-string-coercion
    const text = '' + child;
    parent.appendChild(
      createPlainTextInstance(text, rootContainer, hostContext),
    );
    return;
  }
  const {type, props} = child;
  const instance = createPlainInstance(type, props, rootContainer, hostContext);
  if (!shouldSetTextContent(type, props)) {
    appendPlainChildren(
      instance,
      props.children,
      rootContainer,
      getChildHostContext(hostContext, type),
      fiber,
      createFiber,
    );
  }
  finalizeInitialChildren(instance, type, props, hostContext);
  parent.appendChild(instance);
}

const SameProps = 0;
// Events look for handlers in the props, so the element stays as it is.
const OnlyHandlersChanged = 1;
const AttributesChanged = 2;

function isHandler(name: string, value: mixed): boolean {
  return (
    typeof value === 'function' &&
    name.charCodeAt(0) === 111 /* o */ &&
    name.charCodeAt(1) === 110 /* n */
  );
}

// Compares all props except for the children.
function compareAttributes(prevProps: any, nextProps: any): 0 | 1 | 2 {
  let result: 0 | 1 | 2 = SameProps;
  let count = 0;
  for (const name in nextProps) {
    if (name !== 'children' && hasOwnProperty.call(nextProps, name)) {
      count++;
      const prevProp = prevProps[name];
      const nextProp = nextProps[name];
      if (!is(prevProp, nextProp)) {
        if (!isHandler(name, nextProp) || !isHandler(name, prevProp)) {
          return AttributesChanged;
        }
        result = OnlyHandlersChanged;
      }
    }
  }
  for (const name in prevProps) {
    if (name !== 'children' && hasOwnProperty.call(prevProps, name)) {
      count--;
      if (!hasOwnProperty.call(nextProps, name)) {
        return AttributesChanged;
      }
    }
  }
  return count === 0 ? result : AttributesChanged;
}

// Where the only change was, so that the commit can go straight to it. Each level
// takes five bits, so that it's a small integer.
const NoChange = 0;
const ManyChanges = -1;
let changedPath: number = NoChange;

export function startComparison(): void {
  changedPath = NoChange;
}

export function getChangedPath(): number {
  return changedPath;
}

function addChange(path: number): void {
  changedPath = changedPath === NoChange && path > 0 ? path : ManyChanges;
}

function getPathOfChild(path: number, index: number): number {
  return path < 0 || path >= 1 << 25 || index > 30
    ? ManyChanges
    : (path << 5) | (index + 1);
}

function comparePlainChild(
  prevChild: any,
  nextChild: any,
  path: number,
): PlainChildrenStatus {
  if (prevChild === nextChild) {
    return Same;
  }
  if (isNothing(prevChild)) {
    return isNothing(nextChild) ? Same : NeedsFibers;
  }
  if (typeof prevChild !== 'object') {
    // They're strings or numbers.
    if (!isText(nextChild)) {
      return NeedsFibers;
    }
    // eslint-disable-next-line react-internal/safe-string-coercion
    if ('' + prevChild === '' + nextChild) {
      return Same;
    }
    addChange(path);
    return Updated;
  }
  if (
    typeof nextChild !== 'object' ||
    nextChild === null ||
    nextChild.$$typeof !== REACT_ELEMENT_TYPE ||
    prevChild.type !== nextChild.type ||
    prevChild.key !== nextChild.key
  ) {
    return NeedsFibers;
  }
  if (__DEV__ && nextChild._debugInfo != null) {
    return NeedsFibers;
  }
  const prevProps = prevChild.props;
  const nextProps = nextChild.props;
  if (prevProps === nextProps) {
    return Same;
  }
  const attributes = compareAttributes(prevProps, nextProps);
  if (attributes === AttributesChanged && !arePlainProps(nextProps)) {
    return NeedsFibers;
  }
  const hasText = shouldSetTextContent(nextChild.type, nextProps);
  if (shouldSetTextContent(prevChild.type, prevProps) !== hasText) {
    return NeedsFibers;
  }
  const didTextChange = hasText && prevProps.children !== nextProps.children;
  if (didTextChange || attributes === AttributesChanged) {
    addChange(path);
  }
  const status = hasText
    ? didTextChange
      ? Updated
      : Same
    : comparePlainChildren(prevProps.children, nextProps.children, path);
  return status === Same && attributes !== SameProps ? Updated : status;
}

// Compares children that have no fibers with the next ones.
export function comparePlainChildren(
  prevChildren: any,
  nextChildren: any,
  path: number,
): PlainChildrenStatus {
  if (prevChildren === nextChildren) {
    return Same;
  }
  if (!isArray(prevChildren)) {
    return isArray(nextChildren)
      ? NeedsFibers
      : comparePlainChild(prevChildren, nextChildren, getPathOfChild(path, 0));
  }
  if (!isArray(nextChildren) || prevChildren.length !== nextChildren.length) {
    return NeedsFibers;
  }
  let status: PlainChildrenStatus = Same;
  for (let i = 0; i < nextChildren.length; i++) {
    const childStatus = comparePlainChild(
      prevChildren[i],
      nextChildren[i],
      getPathOfChild(path, i),
    );
    if (childStatus === NeedsFibers) {
      return NeedsFibers;
    }
    if (childStatus === Updated) {
      status = Updated;
    }
  }
  return status;
}

// Whether an element, or something in it, has to be updated in the DOM.
function needsDOMUpdate(prevChild: any, nextChild: any): boolean {
  if (prevChild === nextChild || isNothing(nextChild)) {
    return false;
  }
  if (typeof nextChild !== 'object') {
    // They're strings or numbers.
    // eslint-disable-next-line react-internal/safe-string-coercion
    return '' + prevChild !== '' + nextChild;
  }
  const prevProps = prevChild.props;
  const nextProps = nextChild.props;
  return (
    prevProps !== nextProps &&
    (compareAttributes(prevProps, nextProps) === AttributesChanged ||
      (shouldSetTextContent(nextChild.type, nextProps)
        ? prevProps.children !== nextProps.children
        : comparePlainChildren(prevProps.children, nextProps.children, 0) !==
          Same))
  );
}

// Updates the only child that changed, with its path from the comparison.
export function updatePlainChildAt(
  root: Instance,
  prevChildren: any,
  nextChildren: any,
  path: number,
): void {
  let shift = 0;
  while (path >> (shift + 5) !== 0) {
    shift += 5;
  }
  let parent: any = root;
  let prevSiblings = prevChildren;
  let nextSiblings = nextChildren;
  while (true) {
    const index = ((path >> shift) & 31) - 1;
    const isList = isArray(nextSiblings);
    const prevChild = isList ? prevSiblings[index] : prevSiblings;
    const nextChild = isList ? nextSiblings[index] : nextSiblings;
    let node;
    if (isList) {
      let position = 0;
      for (let i = 0; i < index; i++) {
        if (!isNothing(nextSiblings[i])) {
          position++;
        }
      }
      node = getPlainNodes(parent, nextSiblings)[position];
    } else {
      node = findNextNode(parent.firstChild, nextChild);
    }
    if (shift === 0 || node === null) {
      updatePlainNode(node, prevChild, nextChild);
      return;
    }
    shift -= 5;
    parent = node;
    prevSiblings = prevChild.props.children;
    nextSiblings = nextChild.props.children;
  }
}

// The children are the same nodes as before, only their attributes and text can be
// different.
export function updatePlainChildren(
  parent: Instance,
  prevChildren: any,
  nextChildren: any,
): void {
  if (!isArray(nextChildren)) {
    if (needsDOMUpdate(prevChildren, nextChildren)) {
      updatePlainNode(
        findNextNode(parent.firstChild, nextChildren),
        prevChildren,
        nextChildren,
      );
    }
    return;
  }
  // Only look for the nodes if there's something to update.
  let nodes: null | $ReadOnly<{[number]: Node | null, ...}> = null;
  let position = 0;
  for (let i = 0; i < nextChildren.length; i++) {
    const nextChild = nextChildren[i];
    if (isNothing(nextChild)) {
      continue;
    }
    const prevChild = prevChildren[i];
    if (needsDOMUpdate(prevChild, nextChild)) {
      if (nodes === null) {
        nodes = getPlainNodes(parent, nextChildren);
      }
      updatePlainNode(nodes[position], prevChild, nextChild);
    }
    position++;
  }
}

function updatePlainNode(
  node: any | null,
  prevChild: any,
  nextChild: any,
): void {
  if (node === null) {
    // Something else removed it.
    return;
  }
  if (typeof nextChild !== 'object') {
    // eslint-disable-next-line react-internal/safe-string-coercion
    node.nodeValue = '' + nextChild;
    return;
  }
  const {type, props} = nextChild;
  const prevProps = prevChild.props;
  if (!shouldSetTextContent(type, props)) {
    if (compareAttributes(prevProps, props) === AttributesChanged) {
      updateProperties(node, type, prevProps, props);
    }
    updatePlainChildren(node, prevProps.children, props.children);
  } else if (compareAttributes(prevProps, props) === AttributesChanged) {
    // This includes the text.
    updateProperties(node, type, prevProps, props);
  } else {
    // eslint-disable-next-line react-internal/safe-string-coercion
    setTextContent(node, '' + props.children);
  }
}

function hydratePlainChild(node: any, child: any): boolean {
  if (typeof child !== 'object') {
    // eslint-disable-next-line react-internal/safe-string-coercion
    return node.nodeType === 3 && node.nodeValue === '' + child;
  }
  const {type, props} = child;
  if (node.nodeType !== 1 || node.localName !== type) {
    return false;
  }
  if (typeof props.onClick === 'function') {
    trapClickOnNonInteractiveElement(node);
  }
  return shouldSetTextContent(type, props)
    ? // eslint-disable-next-line react-internal/safe-string-coercion
      node.textContent === '' + props.children
    : hydratePlainChildren(node, props.children);
}

// Whether the nodes from the server are what these would render. If not, they
// hydrate with fibers, which find out what's different.
export function hydratePlainChildren(parent: Instance, children: any): boolean {
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  let node: any = parent.firstChild;
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (isNothing(child)) {
      continue;
    }
    // The server separates text with comments.
    while (node !== null && node.nodeType === 8 && node.data === ' ') {
      node = node.nextSibling;
    }
    if (node === null || !hydratePlainChild(node, child)) {
      return false;
    }
    node = node.nextSibling;
  }
  return node === null;
}

// Returns the nodes of all children that render something.
function getPlainNodes(
  parent: Instance,
  children: Array<any>,
): $ReadOnly<{[number]: Node | null, ...}> {
  let count = 0;
  for (let i = 0; i < children.length; i++) {
    if (!isNothing(children[i])) {
      count++;
    }
  }
  const childNodes: any = parent.childNodes;
  if (childNodes.length === count) {
    return childNodes;
  }
  // Something else added or removed nodes.
  const nodes: Array<Node | null> = [];
  let next: Node | null = parent.firstChild;
  for (let i = 0; i < children.length; i++) {
    if (!isNothing(children[i])) {
      const node = findNextNode(next, children[i]);
      if (node !== null) {
        next = node.nextSibling;
      }
      nodes.push(node);
    }
  }
  return nodes;
}

// Returns the node of a child that has no fiber.
export function findPlainNode(
  parent: Instance,
  previous: Node | null,
  child: any,
): Instance | TextInstance {
  const node = findNextNode(
    previous !== null && previous.parentNode === parent
      ? previous.nextSibling
      : parent.firstChild,
    child,
  );
  if (node !== null) {
    return node as any;
  }
  // It was removed by something else.
  const ownerDocument = parent.ownerDocument;
  return typeof child === 'object'
    ? (ownerDocument.createElement(child.type) as any)
    : // eslint-disable-next-line react-internal/safe-string-coercion
      (ownerDocument.createTextNode('' + child) as any);
}

// Called when a node that had no fiber gets one.
export function connectPlainNode(
  node: Instance | TextInstance,
  fiber: Fiber,
  props: Props,
): void {
  precacheFiberNode(fiber, node);
  if (node.nodeType === 1) {
    updateFiberProps(node as any, props);
  }
}

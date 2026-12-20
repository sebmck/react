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

import isArray from 'shared/isArray';
import {REACT_ELEMENT_TYPE} from 'shared/ReactSymbols';
import {runWithFiberInDEV} from 'react-reconciler/src/ReactCurrentFiber';
import {createFiberFromHostElement} from 'react-reconciler/src/ReactFiber';
import {hasSameAttributes} from 'react-reconciler/src/ReactFiberDirectUpdates';

import {precacheFiberNode, updateFiberProps} from './ReactDOMComponentTree';
import {updateProperties} from './ReactDOMComponent';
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

function isNothing(child: any): boolean {
  return (
    child === null ||
    child === undefined ||
    child === '' ||
    typeof child === 'boolean'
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
      (isInList && child.key === null && child._store.validated !== 1)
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
export function arePlainChildren(children: any): boolean {
  return arePlainChildrenAtDepth(children, 0);
}

export function appendPlainChildren(
  parent: Instance,
  children: any,
  rootContainer: Container,
  hostContext: HostContext,
  parentFiber: Fiber,
): void {
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  for (let i = 0; i < count; i++) {
    const child = isList ? children[i] : children;
    if (isNothing(child)) {
      continue;
    }
    if (__DEV__) {
      // Warnings describe the current fiber and its parents.
      const isElement = typeof child === 'object';
      const fiber = isElement
        ? createFiberFromHostElement(child, parentFiber.mode)
        : parentFiber;
      if (isElement) {
        fiber.return = parentFiber;
        parentFiber.child = fiber;
      }
      try {
        runWithFiberInDEV(
          fiber,
          appendPlainChild,
          parent,
          child,
          rootContainer,
          hostContext,
          fiber,
        );
      } finally {
        parentFiber.child = null;
      }
    } else {
      appendPlainChild(parent, child, rootContainer, hostContext, parentFiber);
    }
  }
}

function appendPlainChild(
  parent: Instance,
  child: any,
  rootContainer: Container,
  hostContext: HostContext,
  fiber: Fiber,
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
    );
  }
  finalizeInitialChildren(instance, type, props, hostContext);
  parent.appendChild(instance);
}

function comparePlainChild(
  prevChild: any,
  nextChild: any,
): PlainChildrenStatus {
  if (prevChild === nextChild) {
    return Same;
  }
  if (isNothing(prevChild)) {
    return isNothing(nextChild) ? Same : NeedsFibers;
  }
  if (typeof prevChild !== 'object') {
    // They're strings or numbers.
    return !isText(nextChild)
      ? NeedsFibers
      : // eslint-disable-next-line react-internal/safe-string-coercion
        '' + prevChild === '' + nextChild
        ? Same
        : Updated;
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
  const hasText = shouldSetTextContent(nextChild.type, nextProps);
  if (
    shouldSetTextContent(prevChild.type, prevProps) !== hasText ||
    !arePlainProps(nextProps)
  ) {
    return NeedsFibers;
  }
  const status = hasText
    ? prevProps.children === nextProps.children
      ? Same
      : Updated
    : comparePlainChildren(prevProps.children, nextProps.children);
  return status === Same && !hasSameAttributes(prevProps, nextProps)
    ? Updated
    : status;
}

// Compares children that have no fibers with the next ones.
export function comparePlainChildren(
  prevChildren: any,
  nextChildren: any,
): PlainChildrenStatus {
  if (prevChildren === nextChildren) {
    return Same;
  }
  if (!isArray(prevChildren)) {
    return isArray(nextChildren)
      ? NeedsFibers
      : comparePlainChild(prevChildren, nextChildren);
  }
  if (!isArray(nextChildren) || prevChildren.length !== nextChildren.length) {
    return NeedsFibers;
  }
  let status: PlainChildrenStatus = Same;
  for (let i = 0; i < nextChildren.length; i++) {
    const childStatus = comparePlainChild(prevChildren[i], nextChildren[i]);
    if (childStatus === NeedsFibers) {
      return NeedsFibers;
    }
    if (childStatus === Updated) {
      status = Updated;
    }
  }
  return status;
}

// Something else may have added nodes in between, or replaced one. So this looks
// for the next one that fits.
function findNextNode(start: Node | null, child: any): Node | null {
  let node = start;
  while (node !== null) {
    if (
      typeof child === 'object'
        ? node.nodeType === 1 && (node as any).localName === child.type
        : node.nodeType === 3
    ) {
      return node;
    }
    node = node.nextSibling;
  }
  return null;
}

export function updatePlainChildren(
  parent: Instance,
  prevChildren: any,
  nextChildren: any,
): void {
  if (prevChildren === nextChildren) {
    return;
  }
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  let next: Node | null = parent.firstChild;
  for (let i = 0; i < count; i++) {
    const nextChild = isList ? nextChildren[i] : nextChildren;
    if (isNothing(nextChild)) {
      continue;
    }
    const node: any = findNextNode(next, nextChild);
    if (node === null) {
      // It was removed by something else. It won't be on the screen again, as if
      // React updated a node that isn't in the document.
      continue;
    }
    next = node.nextSibling;
    const prevChild = isList ? prevChildren[i] : prevChildren;
    if (prevChild === nextChild) {
      continue;
    }
    if (typeof nextChild !== 'object') {
      // eslint-disable-next-line react-internal/safe-string-coercion
      const text = '' + nextChild;
      // eslint-disable-next-line react-internal/safe-string-coercion
      if ('' + prevChild !== text) {
        node.nodeValue = text;
      }
      continue;
    }
    const {type, props} = nextChild;
    updateProperties(node, type, prevChild.props, props);
    if (!shouldSetTextContent(type, props)) {
      updatePlainChildren(node, prevChild.props.children, props.children);
    }
  }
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

// Calls back for every element without a fiber from the target of an event up to
// the one that has a fiber, starting at the target.
export function forEachPlainParent(
  target: Node,
  root: Instance,
  children: any,
  callback: (node: Instance, type: string, props: Props) => void,
): boolean {
  const path: Array<Node> = [];
  let node: Node | null = target;
  while (node !== null && node !== root) {
    path.push(node);
    node = node.parentNode;
  }
  const found: Array<any> = [];
  let parent: Node = root;
  let siblings = children;
  search: for (let i = path.length - 1; i >= 0; i--) {
    const isList = isArray(siblings);
    const count = isList ? siblings.length : 1;
    let next: Node | null = parent.firstChild;
    for (let j = 0; j < count; j++) {
      const child = isList ? siblings[j] : siblings;
      if (isNothing(child)) {
        continue;
      }
      const childNode = findNextNode(next, child);
      if (childNode === null) {
        break search;
      }
      if (childNode === path[i]) {
        if (typeof child !== 'object') {
          break search;
        }
        found.push(childNode, child);
        parent = childNode;
        siblings = child.props.children;
        continue search;
      }
      next = childNode.nextSibling;
    }
    // It's not from React.
    break;
  }
  for (let i = found.length - 2; i >= 0; i -= 2) {
    callback(found[i], found[i + 1].type, found[i + 1].props);
  }
  return found.length > 0;
}

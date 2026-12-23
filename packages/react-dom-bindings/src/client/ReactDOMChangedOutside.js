/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {CapturedValue} from 'react-reconciler/src/ReactCapturedValue';
import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';

import {createCapturedValueAtFiber} from 'react-reconciler/src/ReactCapturedValue';
import {
  getHostParent,
  isHostContainer,
  isHostParent,
} from 'react-reconciler/src/ReactFiberCommitHostEffects';
import {
  setCheckMovedText,
  setRepairPage,
} from 'react-reconciler/src/ReactFiberMutationTracking';
import {
  getCurrentFiber,
  getCurrentFirstChild,
  getCurrentSibling,
  getPermanentFiber,
} from 'react-reconciler/src/ReactFiberPermanentFiber';
import {
  DehydratedFragment,
  HostComponent,
  HostRoot,
  HostText,
  OffscreenComponent,
} from 'react-reconciler/src/ReactWorkTags';

import {canUseDOM} from 'shared/ExecutionEnvironment';

import {NoFlags, PortalStatic} from 'react-reconciler/src/ReactFiberFlags';

import {forEachContainer} from '../events/DOMPluginEventSystem';
import {isEnabled, setEnabled} from '../events/ReactDOMEventListener';
import {TEXT_NODE} from './HTMLNodeType';
import {getInstanceFromNode, isOwnedInstance} from './ReactDOMComponentTree';
import {
  getNodesOfHydrationBoundary,
  getParentNodeInContainer,
  shouldSetTextContent,
} from './ReactFiberConfigDOM';
import {getSelectionInformation, restoreSelection} from './ReactInputSelection';

// Translators and extensions change the page too. They replace a text by a <font> with
// the translation, merge several texts into one, or wrap and move elements. We still have
// the nodes that we created, but they're not where we left them.
//
// We only notice when we need one of them. While the commit goes on, not all of the
// children are in the page yet, so this only remembers their parent. Once everything else
// is done, the parent gets exactly the children that it should have, and what stood in for
// them goes. A translator then sees a new text, and translates that.
//
// The key is the parent in the page, because several portals can be in the same one. The value
// is the fiber of any of them, and the error if inserting or removing a node failed.
const changedParents: Map<Element, [Fiber, mixed]> = new Map();

function getElement(hostParent: Fiber): Element {
  return isHostContainer(hostParent)
    ? (getParentNodeInContainer(hostParent.stateNode.containerInfo) as any)
    : hostParent.stateNode;
}

// Remembers the parent of a node that isn't where it has to be.
export function markChangedOutside(
  parent: Element | null,
  node: any,
  error?: mixed,
): void {
  const instance = getInstanceFromNode(node);
  const fiber = getHostParent(instance && instance.return);
  if (fiber !== null && (parent === null || node.parentNode !== parent)) {
    const element = getElement(fiber);
    const changed = changedParents.get(element);
    changedParents.set(element, [fiber, error || (changed && changed[1])]);
    setRepairPage(repairChangedParents);
  } else if (error) {
    // It's something else.
    throw error;
  }
}

const initialLanguage = canUseDOM ? (document.documentElement as any).lang : '';
// Edge doesn't change the root element. So this is whether a text was missing before.
let didFindTranslation = false;
// These are only about the current commit. It's null until something needs to know.
let isMarked: boolean | null = null;
let checkedTexts = 0;
// Texts can also be in a portal in an iframe, but what matters is the page of the root.
let containerOfRoot: any = null;

export function startCheckingTexts(container: any): void {
  containerOfRoot = container;
  isMarked = null;
  checkedTexts = 0;
}

// Chrome and Firefox change the root element before they translate anything.
function isMarkedAsTranslated(node: Node): boolean {
  if (isMarked === null) {
    const container = containerOfRoot || node;
    // A document has no ownerDocument.
    const root = (container.ownerDocument || container).documentElement;
    isMarked =
      // It's null while an app that renders the whole document replaces it.
      root !== null &&
      (root.lang !== initialLanguage || root.matches('[class*=translated-]'));
  }
  return isMarked;
}

// Called before a text changes, hides or shows. That doesn't fail if it isn't in the page.
// In a large update of a page that doesn't look translated, checking a few is enough.
export function checkText(
  node: Text,
  text: string,
  isShownOrHidden?: boolean,
): void {
  if (
    isMarkedAsTranslated(node) ||
    didFindTranslation ||
    // It can have been empty until now, so nothing translated it. Then it says nothing about
    // the others.
    isShownOrHidden ||
    checkedTexts++ < 10
  ) {
    const isMissing = node.parentNode === null;
    if (isMissing) {
      didFindTranslation = true;
    }
    // Firefox puts the translation into the texts that are there, but in others than before.
    if (isMissing || (isMarked && node.nodeValue !== text)) {
      markChangedOutside(null, node);
    }
  }
}

// Called with what's removed, what something is inserted before, and a text before it hides.
export function checkTextInPage(node: any, isHiding?: boolean): void {
  if (node.nodeType === TEXT_NODE && (isHiding || isMarkedAsTranslated(node))) {
    const fiber = getInstanceFromNode(node);
    if (fiber !== null && fiber.tag === HostText) {
      // An update can already have set the new text.
      checkText(node, getPermanentFiber(fiber).memoizedProps, isHiding);
    }
  }
}

// The nodes of ours in one parent, in their order. For texts, this has what they have to be.
type Nodes = Map<Node, null | string>;

function isHiddenBoundary(fiber: Fiber): boolean {
  return fiber.tag === OffscreenComponent && fiber.memoizedState !== null;
}

function collectNodes(parent: Fiber, isHidden: boolean, nodes: Nodes): void {
  let child = getCurrentFirstChild(parent);
  while (child !== null) {
    if (child.tag === HostText) {
      nodes.set(child.stateNode, isHidden ? '' : child.memoizedProps);
    } else if (child.tag === HostComponent) {
      nodes.set(child.stateNode, null);
    } else if (child.tag === DehydratedFragment) {
      getNodesOfHydrationBoundary(child.stateNode).forEach(node =>
        nodes.set(node, null),
      );
    } else if (!isHostParent(child)) {
      collectNodes(child, isHidden || isHiddenBoundary(child), nodes);
    }
    child = getCurrentSibling(child);
  }
}

// Most pages have no portals, so there's nothing to look for.
let hasPortals = false;

export function markPortalMounted(): void {
  hasPortals = true;
}

// The roots and portals in each element, and whether they're hidden, once a commit has to repair
// one of those. A translator doesn't know who a text belongs to, and translates them together.
let hostContainers: null | Map<Element, Map<Fiber, boolean>> = null;

function addHostContainer(
  fiber: Fiber,
  isHidden: boolean,
  found: Map<Element, Map<Fiber, boolean>>,
): void {
  const element = getElement(fiber);
  const fibers = found.get(element) || new Map();
  found.set(element, fibers.set(getPermanentFiber(fiber), isHidden));
}

function collectHostContainers(
  fiber: Fiber,
  isHidden: boolean,
  found: Map<Element, Map<Fiber, boolean>>,
): void {
  if (isHostContainer(fiber)) {
    addHostContainer(fiber, isHidden, found);
  }
  if ((fiber.subtreeFlags & PortalStatic) !== NoFlags) {
    let child = getCurrentFirstChild(fiber);
    while (child !== null) {
      collectHostContainers(child, isHidden || isHiddenBoundary(child), found);
      child = getCurrentSibling(child);
    }
  }
}

function getHostContainers(): Map<Element, Map<Fiber, boolean>> {
  if (hostContainers !== null) {
    return hostContainers;
  }
  const found: Map<Element, Map<Fiber, boolean>> = new Map();
  hostContainers = found;
  if (hasPortals) {
    forEachContainer(target => {
      const root = getInstanceFromNode(target as any);
      if (root !== null && root.tag === HostRoot) {
        collectHostContainers(getCurrentFiber(root), false, found);
      }
    });
  }
  return found;
}

// Whether this is what Chrome or Edge put in the place of a text from the server, before
// it was hydrated.
export function isTranslation(node: any): boolean {
  return (
    node !== null &&
    node.nodeName === 'FONT' &&
    (node.style.verticalAlign === 'inherit' ||
      node.hasAttribute('_msttexthash') ||
      node.hasAttribute('_mstmutation'))
  );
}

// Returns whether a translator changed it.
function repairParent(
  parent: Element,
  hostParent: Fiber,
  hasFailed: boolean,
): boolean {
  // An element that has no fiber only gets the current props if we ask for it again.
  const fiber = getCurrentFiber(
    getInstanceFromNode(hostParent.stateNode) || hostParent,
  );
  const isContainer = isHostContainer(fiber);
  // Only the topmost fiber of what's removed has lost its parent, and that can be far above.
  let top: Fiber = fiber;
  let isHidden = false;
  while (top.return !== null) {
    top = getCurrentFiber(top.return);
    isHidden = isHidden || isHiddenBoundary(top);
  }
  const isRemoved = top.tag !== HostRoot;
  const all: Array<Nodes> = [];
  const collect = (from: Fiber, isFromHidden: boolean) => {
    const nodes: Nodes = new Map();
    collectNodes(from, isFromHidden, nodes);
    all.push(nodes);
  };
  if (isContainer) {
    const found = getHostContainers();
    if (!isRemoved) {
      // It isn't found in something hidden, or if the browser has no WeakRef.
      addHostContainer(fiber, isHidden, found);
    }
    const fibers = found.get(parent);
    if (fibers) {
      fibers.forEach((isFoundHidden, permanent) =>
        collect(getCurrentFiber(permanent), isFoundHidden),
      );
    }
  } else if (shouldSetTextContent(fiber.type, fiber.memoizedProps)) {
    // Its only text isn't a node of ours, and is already right.
    return false;
  } else if (!isRemoved) {
    collect(fiber, false);
  }
  const ours: Nodes = new Map();
  all.forEach(nodes => nodes.forEach((text, node) => ours.set(node, text)));
  const children: Array<any> = Array.from(parent.childNodes);
  const others = children.filter(
    node => !ours.has(node) && !isOwnedInstance(node),
  );
  const hasFont = others.some(node => node.nodeName === 'FONT');
  startCheckingTexts(parent);
  const isMarkedPage = isMarkedAsTranslated(parent);
  if (
    !hasFailed &&
    !isMarkedPage &&
    others.length > 0 &&
    others.length === children.length &&
    others.every(
      node => node.nodeType !== TEXT_NODE && node.nodeName !== 'FONT',
    )
  ) {
    // This isn't a translation, because that leaves a text. Something else has replaced all
    // of our children by its own, for example a chart. Like the app, we leave that alone.
    return false;
  }
  // Where the nodes of a portal go if none of them is there anymore. That's after those of the
  // portal before it, or else where the first translation was.
  let place: any = null;
  children.forEach(node => {
    const text = ours.get(node);
    if (
      text === undefined
        ? !isOwnedInstance(node) &&
          (node.nodeName === 'FONT' ||
            (!isContainer && node.nodeType === TEXT_NODE))
        : // Firefox puts translations into texts of ours, but into others than before. So
          // where this one is says nothing either.
          (hasFont || isMarkedPage) && text !== null && node.nodeValue !== text
    ) {
      if (place === null || place === node) {
        place = node.nextSibling;
      }
      node.remove();
    }
  });
  all.forEach(nodes => {
    let next: any =
      Array.from(nodes.keys()).find(node => node.parentNode === parent) ||
      place;
    nodes.forEach((text, node) => {
      const before = next;
      if (node.parentNode === parent) {
        while (next !== null && !nodes.has(next)) {
          next = next.nextSibling;
        }
      }
      if (next !== node || node.parentNode !== parent) {
        if (text !== null) {
          node.nodeValue = text;
        }
        parent.insertBefore(node, before);
      }
      next = place = node.nextSibling;
    });
  });
  // Edge doesn't mark the page, and a parent can get here without a text that was missing.
  didFindTranslation = didFindTranslation || hasFont;
  return hasFont;
}

function repairChangedParents(
  previousErrors: null | Array<CapturedValue<mixed>>,
): null | Array<CapturedValue<mixed>> {
  let errors = previousErrors;
  // If something moves, it must not lose the focus.
  const wasEnabled = isEnabled();
  const selection = getSelectionInformation(null);
  setEnabled(false);
  changedParents.forEach(([fiber, error], parent) => {
    try {
      if (repairParent(parent, fiber, !!error)) {
        error = null;
      }
    } catch (repairError) {
      // An element can also move others when it's inserted.
      error = error || repairError;
    }
    // We can't tell apart a bug in the app from an extension, or from a translator that
    // leaves no trace. So this is still reported, but it doesn't take down the app.
    if (error) {
      errors = errors || [];
      errors.push(createCapturedValueAtFiber(error, fiber));
    }
  });
  changedParents.clear();
  hostContainers = null;
  setRepairPage(null);
  startCheckingTexts(null);
  restoreSelection(selection, null);
  setEnabled(wasEnabled);
  return errors;
}

setCheckMovedText(checkText);

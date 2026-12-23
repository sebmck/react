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
  HostPortal,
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
// The key is the parent in the page, because several portals can be in the same one. The fiber
// is that of any of them.
type ChangedParent = {
  fiber: Fiber,
  // If inserting or removing a node failed.
  error: mixed,
};
const changedParents: Map<Element, ChangedParent> = new Map();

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
    changedParents.set(element, {
      fiber,
      error: error || (changed && changed.error),
    });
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
// These weren't in the page, but some of them move in the same commit. Their values can be
// wrong too, because Chrome joins texts before it replaces them.
const missingTexts: Set<Node> = new Set();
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
    if (node.parentNode === null) {
      didFindTranslation = true;
      missingTexts.add(node);
      markChangedOutside(null, node);
    } else if (isMarked && node.nodeValue !== text) {
      // Firefox puts the translation into the texts that are there, but in others than before.
      markChangedOutside(null, node);
    }
  }
}

function getTextOfFiber(node: Text): string {
  const fiber = getInstanceFromNode(node);
  return fiber !== null && fiber.tag === HostText
    ? getPermanentFiber(fiber).memoizedProps
    : (node.nodeValue as any);
}

// Called before a text hides. An update can already have set the new one.
export function checkTextToHide(node: Text): void {
  checkText(node, getTextOfFiber(node), true);
}

// Called with what's removed, and with what something is inserted before.
export function checkTextInPage(node: any): void {
  if (node.nodeType === TEXT_NODE && isMarkedAsTranslated(node)) {
    checkText(node, getTextOfFiber(node));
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

// What's in a portal is hidden together with what's around the portal.
function isPortalHidden(portal: Fiber): boolean {
  let parent = portal.return;
  while (parent !== null) {
    const fiber = getCurrentFiber(parent);
    if (isHiddenBoundary(fiber)) {
      return true;
    }
    parent = fiber.return;
  }
  return false;
}

// Many pages have none, so there's no need to look for them.
let hasPortals = false;
// Those in each container, once the current commit has to repair one.
let portalsByContainer: null | Map<Element, Array<Fiber>> = null;

export function markPortalMounted(): void {
  hasPortals = true;
}

function findPortals(parent: Fiber, found: Map<Element, Array<Fiber>>): void {
  if (parent.tag === HostPortal) {
    const container = getElement(parent);
    const portals = found.get(container);
    if (portals) {
      portals.push(getPermanentFiber(parent));
    } else {
      found.set(container, [getPermanentFiber(parent)]);
    }
  }
  if ((parent.subtreeFlags & PortalStatic) !== NoFlags) {
    let child = getCurrentFirstChild(parent);
    while (child !== null) {
      findPortals(child, found);
      child = getCurrentSibling(child);
    }
  }
}

// A root and portals can share a container. A translator doesn't know that, and translates
// texts of several of them together.
function collectNodesOfContainer(
  container: Element,
  // One of them, or null if that's gone.
  known: Fiber | null,
): Array<Nodes> {
  const parents: Set<Fiber> = new Set();
  const root = getInstanceFromNode(container);
  if (root !== null && root.tag === HostRoot) {
    parents.add(getPermanentFiber(root));
  }
  if (hasPortals) {
    let portals = portalsByContainer;
    if (portals === null) {
      const found: Map<Element, Array<Fiber>> = new Map();
      forEachContainer(target => {
        const fiber = getInstanceFromNode(target as any);
        if (fiber !== null && fiber.tag === HostRoot) {
          findPortals(getCurrentFiber(fiber), found);
        }
      });
      portals = portalsByContainer = found;
    }
    (portals.get(container) || []).forEach(portal => parents.add(portal));
  }
  if (known !== null) {
    // This doesn't find it in something hidden, or if the browser has no WeakRef.
    parents.add(getPermanentFiber(known));
  }
  return Array.from(parents, permanent => {
    const parent = getCurrentFiber(permanent);
    const nodes: Nodes = new Map();
    collectNodes(parent, isPortalHidden(parent), nodes);
    return nodes;
  });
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
  while (top.return !== null) {
    top = top.return;
  }
  const isRemoved = top.tag !== HostRoot;
  let all: Array<Nodes> = [];
  if (isContainer) {
    all = collectNodesOfContainer(parent, isRemoved ? null : fiber);
  } else if (shouldSetTextContent(fiber.type, fiber.memoizedProps)) {
    // Its only text isn't a node of ours, and is already right.
    return false;
  } else if (!isRemoved) {
    all = [new Map()];
    collectNodes(fiber, false, all[0]);
  }
  const owners: Map<Node, Nodes> = new Map();
  all.forEach(nodes => nodes.forEach((_, node) => owners.set(node, nodes)));
  const children: Array<any> = Array.from(parent.childNodes);
  const others = children.filter(
    node => !owners.has(node) && !isOwnedInstance(node),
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
  // Firefox puts translations into texts of ours, but not into the same ones as before. Chrome
  // and Edge replace them, so another value in one that's still there is from the page itself.
  const hasOtherTexts = isMarkedPage && !hasFont;
  // Where to put the nodes of a portal if none of them is there anymore. That's after those of
  // the portal before it, or else where the first translation was.
  let place: Node | null = null;
  let didRemove = false;
  // Those of each portal that are still there, in the order of the page.
  const remaining: Map<Nodes, Array<Node>> = new Map();
  all.forEach(nodes => remaining.set(nodes, []));
  children.forEach(node => {
    const nodes = owners.get(node);
    const text = nodes && nodes.get(node);
    if (
      nodes
        ? // Next to the texts of another portal, its place says nothing either.
          hasOtherTexts &&
          all.length > 1 &&
          text != null &&
          node.nodeValue !== text
        : !isOwnedInstance(node) &&
          (node.nodeName === 'FONT' ||
            (!isContainer && node.nodeType === TEXT_NODE))
    ) {
      node.remove();
      didRemove = true;
    } else {
      if (didRemove && place === null) {
        place = node;
      }
      if (nodes) {
        (remaining.get(nodes) as any).push(node);
      }
    }
  });
  all.forEach(nodes => {
    const inPage: Array<any> = remaining.get(nodes) as any;
    let last = inPage.pop();
    // Those that are missing at the end go after the last one that's still there.
    let next: Node | null = last ? last.nextSibling : place;
    const ours = Array.from(nodes);
    for (let i = ours.length - 1; i >= 0; i--) {
      const [node, text] = ours[i];
      const isInPlace = node === last;
      if (isInPlace) {
        last = inPage.pop();
      } else {
        parent.insertBefore(node, next);
      }
      if (
        text !== null &&
        node.nodeValue !== text &&
        (!isInPlace || hasOtherTexts || missingTexts.has(node))
      ) {
        node.nodeValue = text;
      }
      next = node;
    }
    if (ours.length > 0) {
      place = ours[ours.length - 1][0].nextSibling as any;
    }
  });
  if (hasFont) {
    didFindTranslation = true;
  }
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
  changedParents.forEach(({fiber, error}, parent) => {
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
  missingTexts.clear();
  portalsByContainer = null;
  setRepairPage(null);
  startCheckingTexts(null);
  restoreSelection(selection, null);
  setEnabled(wasEnabled);
  return errors;
}

setCheckMovedText(checkText);

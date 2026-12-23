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
} from 'react-reconciler/src/ReactWorkTags';

import {canUseDOM} from 'shared/ExecutionEnvironment';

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
// The value is the error if inserting or removing a node failed.
const changedParents: Map<Fiber, mixed> = new Map();

// Remembers the parent of a node that isn't where it has to be.
export function markChangedOutside(
  parent: Element | null,
  node: any,
  error?: mixed,
): void {
  const instance = getInstanceFromNode(node);
  const fiber = getHostParent(instance && instance.return);
  if (fiber !== null && (parent === null || node.parentNode !== parent)) {
    changedParents.set(fiber, error || changedParents.get(fiber));
    setRepairPage(repairChangedParents);
  } else if (error) {
    // It's something else.
    throw error;
  }
}

const initialLanguage = canUseDOM ? (document.documentElement as any).lang : '';
// These are only about the current commit. It's null until something needs to know.
let isTranslated: boolean | null = null;
let checkedTexts = 0;
// Texts can also be in a portal in an iframe, but what matters is the page of the root.
let containerOfRoot: any = null;

export function startCheckingTexts(container: any): void {
  containerOfRoot = container;
  isTranslated = null;
  checkedTexts = 0;
}

// Chrome and Firefox change the root element before they translate anything.
function isPageTranslated(node: Node): boolean {
  if (isTranslated === null) {
    const container = containerOfRoot || node;
    // A document has no ownerDocument.
    const root = (container.ownerDocument || container).documentElement;
    isTranslated =
      // It's null while an app that renders the whole document replaces it.
      root !== null &&
      (root.lang !== initialLanguage || root.matches('[class*=translated-]'));
  }
  return isTranslated;
}

// Called before a text changes, hides or shows. That doesn't fail if it isn't in the page.
// In a large update of a page that doesn't look translated, checking a few is enough.
export function checkText(node: Text, text: string): void {
  if (isPageTranslated(node) || checkedTexts++ < 10) {
    const isMissing = node.parentNode === null;
    // Firefox puts the translation into the texts that are there, but in others than before.
    if (isMissing || (isTranslated && node.nodeValue !== text)) {
      isTranslated = true;
      markChangedOutside(null, node);
    }
  }
}

// Called with what's removed, and with what something is inserted before.
export function checkTextInPage(node: any): void {
  if (node.nodeType === TEXT_NODE && isPageTranslated(node)) {
    const fiber = getInstanceFromNode(node);
    if (fiber !== null && fiber.tag === HostText) {
      checkText(node, getPermanentFiber(fiber).memoizedProps);
    }
  }
}

function collectChildren(parent: Fiber, children: Array<Fiber>): void {
  let child = getCurrentFirstChild(parent);
  while (child !== null) {
    if (
      child.tag === HostText ||
      child.tag === HostComponent ||
      child.tag === DehydratedFragment
    ) {
      children.push(child);
    } else if (!isHostParent(child)) {
      collectChildren(child, children);
    }
    child = getCurrentSibling(child);
  }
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

function repairParent(key: Fiber, hasFailed: boolean): boolean {
  // An element that has no fiber only gets the current props if we ask for it again.
  const fiber = getCurrentFiber(getInstanceFromNode(key.stateNode) || key);
  const isContainer = isHostContainer(fiber);
  const parent: Element = isContainer
    ? (getParentNodeInContainer(fiber.stateNode.containerInfo) as any)
    : fiber.stateNode;
  if (!isContainer && shouldSetTextContent(fiber.type, fiber.memoizedProps)) {
    // Its only text isn't a node of ours, and is already right.
    return false;
  }
  const children: Array<Fiber> = [];
  // Only the topmost fiber of what's removed has lost its parent, and that can be far above.
  let top: Fiber = fiber;
  while (top.return !== null) {
    top = top.return;
  }
  // Otherwise, a portal is gone.
  if (top.tag === HostRoot) {
    collectChildren(fiber, children);
  }
  // Something else can also have children in here, for example another portal.
  const nodes: Map<Node, Fiber> = new Map();
  children.forEach(child => {
    if (child.tag === DehydratedFragment) {
      getNodesOfHydrationBoundary(child.stateNode).forEach(node =>
        nodes.set(node, child),
      );
    } else {
      nodes.set(child.stateNode, child);
    }
  });
  const others: Array<any> = Array.from(parent.childNodes).filter(
    node => !nodes.has(node) && !isOwnedInstance(node),
  );
  const fonts = others.filter(node => node.nodeName === 'FONT');
  // This forgets that a text was missing.
  startCheckingTexts(parent);
  if (
    !hasFailed &&
    !isPageTranslated(parent) &&
    others.length > 0 &&
    others.length === parent.childNodes.length &&
    others.every(
      node => node.nodeType !== TEXT_NODE && node.nodeName !== 'FONT',
    )
  ) {
    // This isn't a translation, because that leaves a text. Something else has replaced all of our children by its
    // own, for example a chart. Like the app, we leave that alone.
    return false;
  }
  others.forEach(node => {
    if (
      node.nodeName === 'FONT' ||
      (!isContainer && node.nodeType === TEXT_NODE)
    ) {
      node.remove();
    }
  });
  let next: Node | null = null;
  Array.from(nodes)
    .reverse()
    .forEach(([node, child]) => {
      let sibling: Node | null = node.nextSibling as any;
      while (sibling !== null && !nodes.has(sibling)) {
        sibling = sibling.nextSibling as any;
      }
      if (node.parentNode !== parent || sibling !== next) {
        parent.insertBefore(node, next);
      }
      // It's empty while it's hidden.
      if (child.tag === HostText && node.nodeValue) {
        node.nodeValue = child.memoizedProps;
      }
      next = node;
    });
  return fonts.length > 0;
}

function repairChangedParents(
  previousErrors: null | Array<CapturedValue<mixed>>,
): null | Array<CapturedValue<mixed>> {
  let errors = previousErrors;
  // If something moves, it must not lose the focus.
  const wasEnabled = isEnabled();
  const selection = getSelectionInformation(null);
  setEnabled(false);
  changedParents.forEach((error, key) => {
    try {
      if (repairParent(key, !!error)) {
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
      errors.push(createCapturedValueAtFiber(error, key));
    }
  });
  changedParents.clear();
  setRepairPage(null);
  startCheckingTexts(null);
  restoreSelection(selection, null);
  setEnabled(wasEnabled);
  return errors;
}

setCheckMovedText(checkText);

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import getActiveElement from './getActiveElement';
import getNodeName from './getNodeName';

import {ELEMENT_NODE, TEXT_NODE} from './HTMLNodeType';

function isSameOriginFrame(iframe) {
  try {
    // Accessing the contentDocument of a HTMLIframeElement can cause the browser
    // to throw, e.g. if it has a cross-origin src attribute.
    // Safari will show an error in the console when the access results in "Blocked a frame with origin". e.g:
    // iframe.contentDocument.defaultView;
    // A safety way is to access one of the cross origin properties: Window or Location
    // Which might result in "SecurityError" DOM Exception and it is compatible to Safari.
    // https://html.spec.whatwg.org/multipage/browsers.html#integration-with-idl

    return typeof iframe.contentWindow.location.href === 'string';
  } catch (err) {
    return false;
  }
}

function getActiveElementDeep(containerInfo) {
  const ownerDocument = containerInfo != null && containerInfo.ownerDocument;
  const currentDocument =
    ownerDocument && ownerDocument.defaultView != null
      ? ownerDocument
      : document;
  let element = getActiveElement(currentDocument);
  const {body} = currentDocument;
  // There's no body while an app that renders the whole document replaces it.
  if (element === body && (body === null || body.shadowRoot === null)) {
    return body;
  }
  // If something in a shadow root has the focus, everything outside only sees the element
  // that has the shadow root. A closed one can only be found from the inside.
  const root = ownerDocument ? containerInfo.getRootNode() : currentDocument;
  if (root !== currentDocument && root.host && root.activeElement) {
    element = root.activeElement;
  }
  while (element) {
    if (getNodeName(element) === 'iframe') {
      if (!isSameOriginFrame(element)) {
        break;
      }
      element = getActiveElement(element.contentWindow.document);
    } else if (element.shadowRoot && element.shadowRoot.activeElement) {
      element = element.shadowRoot.activeElement;
    } else {
      break;
    }
  }
  return element;
}

/**
 * @ReactInputSelection: React input selection module. Based on Selection.js,
 * but modified to be suitable for react and has a couple of bug fixes (doesn't
 * assume buttons have range selections allowed).
 * Input selection module for React.
 */

// Whether the element itself is editable, and not only because a parent is.
export function isEditingHost(elem) {
  const contentEditable = elem.contentEditable;
  return contentEditable === 'true' || contentEditable === 'plaintext-only';
}

/**
 * @hasSelectionCapabilities: we get the element types that support selection
 * from https://html.spec.whatwg.org/#do-not-apply, looking at `selectionStart`
 * and `selectionEnd` rows.
 */
export function hasSelectionCapabilities(elem) {
  const nodeName = elem && getNodeName(elem);
  return (
    nodeName &&
    ((nodeName === 'input' &&
      /^(text|search|tel|url|password)$/.test(elem.type)) ||
      nodeName === 'textarea' ||
      isEditingHost(elem))
  );
}

// Returns null if nothing has the focus. Usually that's so, and then nothing can lose it.
export function getSelectionInformation(containerInfo) {
  const focusedElem = getActiveElementDeep(containerInfo);
  const selectionRange = hasSelectionCapabilities(focusedElem)
    ? getSelection(focusedElem)
    : null;
  return selectionRange === null &&
    (focusedElem === null ||
      (focusedElem.nodeName === 'BODY' && focusedElem.tabIndex < 0))
    ? null
    : {focusedElem, selectionRange};
}

/**
 * @restoreSelection: If any selection information was potentially lost,
 * restore it. This is useful when performing operations that could remove dom
 * nodes and place them back in, resulting in focus being lost.
 */
export function restoreSelection(priorSelectionInformation, containerInfo) {
  if (priorSelectionInformation === null) {
    return;
  }
  const curFocusedElem = getActiveElementDeep(containerInfo);
  const priorFocusedElem = priorSelectionInformation.focusedElem;
  const priorSelectionRange = priorSelectionInformation.selectionRange;
  if (
    curFocusedElem !== priorFocusedElem &&
    priorFocusedElem &&
    priorFocusedElem.isConnected &&
    // If its iframe was removed, it's still in a document, but that has no window.
    priorFocusedElem.ownerDocument.defaultView != null
  ) {
    if (
      priorSelectionRange !== null &&
      hasSelectionCapabilities(priorFocusedElem)
    ) {
      setSelection(priorFocusedElem, priorSelectionRange);
    }

    // Focusing a node can change the scroll position, which is undesirable
    const scrollPositions = [];
    let ancestor = priorFocusedElem;
    // The parent of a shadow root is the element that has it.
    while ((ancestor = ancestor.parentNode || ancestor.host)) {
      if (ancestor.nodeType === ELEMENT_NODE) {
        scrollPositions.push([
          ancestor,
          ancestor.scrollLeft,
          ancestor.scrollTop,
        ]);
      }
    }

    if (typeof priorFocusedElem.focus === 'function') {
      priorFocusedElem.focus();
    }

    scrollPositions.forEach(position => {
      position[0].scrollLeft = position[1];
      position[0].scrollTop = position[2];
    });
  }
}

/**
 * Gets the selection of a field, or of an element that can be edited.
 */
export function getSelection(elem) {
  if ('selectionStart' in elem && hasSelectionCapabilities(elem)) {
    return {start: elem.selectionStart, end: elem.selectionEnd};
  }
  const root = elem.getRootNode();
  // An update keeps the nodes that are still needed, so the selection can go back to the
  // same ones. In Chromium, the document doesn't know what's selected in a shadow root.
  const selection = (
    typeof root.getSelection === 'function' ? root : elem.ownerDocument
  ).getSelection();
  if (!selection) {
    // Firefox has none in an iframe that isn't displayed.
    return null;
  }
  const {anchorNode, anchorOffset, focusNode, focusOffset} = selection;
  return {anchorNode, anchorOffset, focusNode, focusOffset};
}

/** @noinline */
export function setSelection(input, selection) {
  if ('selectionStart' in input) {
    // Without the direction, Shift and an arrow key would move the wrong end after this.
    input.setSelectionRange(
      selection.start,
      selection.end,
      input.selectionDirection,
    );
  } else {
    const {anchorNode, anchorOffset, focusNode, focusOffset} = selection;
    if (input.contains(anchorNode) && input.contains(focusNode)) {
      input.ownerDocument
        .getSelection()
        .setBaseAndExtent(
          anchorNode,
          limitOffset(anchorNode, anchorOffset),
          focusNode,
          limitOffset(focusNode, focusOffset),
        );
    }
  }
}

function limitOffset(node, offset) {
  return Math.min(
    offset,
    node.nodeType === TEXT_NODE ? node.length : node.childNodes.length,
  );
}

// The container of the current commit, until something in it could have moved the focus.
let containerOfFocus = null;
// Undefined until a commit asks for it. That's slow, and there can be many fields.
let focusedElement = undefined;
let didCheckField = false;
let focusDocument = null;
let selectionInformation = null;

function invalidateFocusedElement() {
  focusedElement = undefined;
}

export function waitForFocusChange(containerInfo) {
  containerOfFocus = containerInfo;
  focusedElement = undefined;
  didCheckField = false;
}

export function rememberFocus() {
  if (containerOfFocus !== null) {
    const containerInfo = containerOfFocus;
    // If reading the selection throws, the next change doesn't try it again.
    containerOfFocus = null;
    selectionInformation = getSelectionInformation(containerInfo);
  }
}

// Returns whether the commit removed, moved or added something. If it only changed attributes
// and texts, nobody asked for the focus.
export function restoreFocus(containerInfo) {
  const mayHaveRemovedElements = containerOfFocus === null;
  containerOfFocus = null;
  focusedElement = null;
  if (focusDocument !== null) {
    focusDocument.removeEventListener('focus', invalidateFocusedElement, true);
    focusDocument = null;
  }
  if (selectionInformation !== null) {
    const information = selectionInformation;
    selectionInformation = null;
    restoreSelection(information, containerInfo);
  }
  return mayHaveRemovedElements;
}

// Setting the value of a field moves its caret, and an editor loses the selection in a text
// that changes. If one of them moves after that, it's too late to remember it. Without a
// field, this is for a text.
export function rememberFocusOfEditor(field) {
  if (
    containerOfFocus === null ||
    (focusedElement !== undefined &&
      focusedElement !== field &&
      (field === undefined || focusDocument !== null))
  ) {
    return;
  }
  const ownerDocument = containerOfFocus.ownerDocument || containerOfFocus;
  const element = (focusedElement = ownerDocument.activeElement);
  if (focusDocument === null && element !== field) {
    if (didCheckField) {
      // A setter can move focus while React's events are disabled. Listen
      // before reusing the lookup for subsequent field or text changes.
      focusDocument = ownerDocument;
      ownerDocument.addEventListener('focus', invalidateFocusedElement, true);
    } else if (field !== undefined) {
      // Most edits change just one field. Look again on the next edit
      // instead of subscribing for the rest of every single-field commit.
      didCheckField = true;
      focusedElement = undefined;
    }
  }
  if (
    element === null ||
    (element === ownerDocument.body && element.contentEditable !== 'true')
  ) {
    return;
  }
  if (element === field) {
    rememberFocus();
    return;
  }
  // The selection of these isn't in a text, and only lost when they change. Everything else can
  // also have a shadow root or be an iframe, with the editor in it.
  if (!/^(input|textarea|select|button|a)$/.test(getNodeName(element))) {
    rememberFocus();
  }
}

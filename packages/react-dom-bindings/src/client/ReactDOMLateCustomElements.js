/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import noop from 'shared/noop';
import reportGlobalError from 'shared/reportGlobalError';

import {registrationNames} from '../events/EventRegistry';
import {getFiberCurrentPropsFromNode} from './ReactDOMComponentTree';

type WaitingElements = {
  // These don't keep an element in memory that was removed.
  refs: Array<WeakRef<Element>>,
  // How many there can be before looking for ones that are gone.
  limit: number,
};

// The elements of each window that wait for the definition of their tag.
const waitingElements: WeakMap<
  any,
  Map<string, WaitingElements>,
> = new WeakMap();

function getElement(ref: WeakRef<Element>): null | Element {
  const element = ref.deref();
  // An element loses its props once it's removed.
  return element !== undefined && getFiberCurrentPropsFromNode(element) !== null
    ? element
    : null;
}

// React sets the properties of a custom element, but it can only know them once the
// element is defined. If that happens later, this sets them then.
export function waitForDefinition(element: Element): void {
  const win = element.ownerDocument.defaultView;
  const registry: any = win ? (win as any).customElements : null;
  const tag = element.localName;
  if (!registry || typeof WeakRef !== 'function' || registry.get(tag)) {
    return;
  }
  let waitingByTag = waitingElements.get(registry);
  if (waitingByTag === undefined) {
    waitingElements.set(registry, (waitingByTag = new Map()));
  }
  let waiting = waitingByTag.get(tag);
  if (waiting === undefined) {
    const newWaiting: WaitingElements = {refs: [], limit: 100};
    waiting = newWaiting;
    const newWaitingByTag = waitingByTag;
    newWaitingByTag.set(tag, newWaiting);
    registry.whenDefined(tag).then(() => {
      newWaitingByTag.delete(tag);
      newWaiting.refs.forEach(ref => {
        const lateElement = getElement(ref);
        if (lateElement !== null) {
          try {
            // It's only defined already if it's on the page.
            registry.upgrade(lateElement);
            setLateProperties(lateElement);
          } catch (error) {
            reportGlobalError(error);
          }
        }
      });
    }, noop);
  }
  const {refs} = waiting;
  refs.push(new WeakRef(element));
  if (refs.length > waiting.limit) {
    // Many apps have tags like this that are never defined.
    waiting.refs = refs.filter(ref => getElement(ref) !== null);
    waiting.limit = Math.max(100, waiting.refs.length * 2);
  }
}

function setLateProperties(element: any): void {
  const win = element.ownerDocument.defaultView;
  if (win === null) {
    // The iframe around it was removed.
    return;
  }
  const {HTMLElement} = win;
  for (const propKey in getFiberCurrentPropsFromNode(element)) {
    // A setter can update the element or remove it, so these can be newer.
    const props: any = getFiberCurrentPropsFromNode(element);
    const value = props !== null ? props[propKey] : undefined;
    if (
      value === undefined ||
      propKey === 'ref' ||
      !props.hasOwnProperty(propKey) ||
      !(propKey in element) ||
      // Every element has these, so they're set already.
      propKey in HTMLElement.prototype ||
      registrationNames.hasOwnProperty(propKey) ||
      // This is a listener.
      (typeof value === 'function' && propKey.startsWith('on'))
    ) {
      continue;
    }
    if (typeof value === 'object' && value !== null) {
      // Until now, it was only a text like "[object Object]".
      element.removeAttribute(propKey);
    }
    // It can have read the value from its attribute.
    if (!Object.is(element[propKey], value)) {
      element[propKey] = value;
    }
  }
}

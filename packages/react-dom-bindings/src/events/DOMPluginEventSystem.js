/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {DOMEventName} from './DOMEventNames';
import type {EventSystemFlags} from './EventSystemFlags';
import type {AnyNativeEvent} from './PluginModuleType';
import type {ReactSyntheticEvent} from './ReactSyntheticEventType';
import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';
import {allNativeEvents, registrationNames} from './EventRegistry';
import {
  SHOULD_NOT_PROCESS_POLYFILL_EVENT_PLUGINS,
  IS_NON_DELEGATED,
} from './EventSystemFlags';
import {
  HostRoot,
  HostPortal,
  HostComponent,
  HostHoistable,
  HostSingleton,
  HostText,
} from 'react-reconciler/src/ReactWorkTags';

import {getClosestInstanceFromNode} from '../client/ReactDOMComponentTree';
import {DOCUMENT_NODE} from '../client/HTMLNodeType';
import {batchedUpdates} from './ReactDOMUpdateBatching';
import {listenToRestoredFields} from './ReactDOMMissedChanges';
import getListener from './getListener';

import {enableScrollEndPolyfill} from 'shared/ReactFeatureFlags';
import {
  onBubbledEvent,
  onCapturedEvent,
  onNonDelegatedEvent,
} from './ReactDOMEventListener';
import * as BeforeInputEventPlugin from './plugins/BeforeInputEventPlugin';
import * as ChangeEventPlugin from './plugins/ChangeEventPlugin';
import * as EnterLeaveEventPlugin from './plugins/EnterLeaveEventPlugin';
import * as SelectEventPlugin from './plugins/SelectEventPlugin';
import * as SimpleEventPlugin from './plugins/SimpleEventPlugin';
import * as FormActionEventPlugin from './plugins/FormActionEventPlugin';
import * as ScrollEndEventPlugin from './plugins/ScrollEndEventPlugin';

import reportGlobalError from 'shared/reportGlobalError';

import {runWithFiberInDEV} from 'react-reconciler/src/ReactCurrentFiber';

type DispatchListener = {
  instance: null | Fiber,
  listener: Function,
  currentTarget: EventTarget,
};

type DispatchEntry = {
  event: ReactSyntheticEvent,
  listeners: Array<DispatchListener>,
};

export type DispatchQueue = Array<DispatchEntry>;

// TODO: remove top-level side effect.
SimpleEventPlugin.registerEvents();
EnterLeaveEventPlugin.registerEvents();
ChangeEventPlugin.registerEvents();
SelectEventPlugin.registerEvents();
BeforeInputEventPlugin.registerEvents();
if (enableScrollEndPolyfill) {
  ScrollEndEventPlugin.registerEvents();
}

function extractEvents(
  dispatchQueue: DispatchQueue,
  domEventName: DOMEventName,
  targetInst: null | Fiber,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
) {
  // TODO: we should remove the concept of a "SimpleEventPlugin".
  // This is the basic functionality of the event system. All
  // the other plugins are essentially polyfills. So the plugin
  // should probably be inlined somewhere and have its logic
  // be core the to event system. This would potentially allow
  // us to ship builds of React without the polyfilled plugins below.
  SimpleEventPlugin.extractEvents(
    dispatchQueue,
    domEventName,
    targetInst,
    nativeEvent,
    nativeEventTarget,
    eventSystemFlags,
    targetContainer,
  );
  const shouldProcessPolyfillPlugins =
    (eventSystemFlags & SHOULD_NOT_PROCESS_POLYFILL_EVENT_PLUGINS) === 0;
  // We don't process these events unless we are in the
  // event's native "bubble" phase, which means that we're
  // not in the capture phase. That's because we emulate
  // the capture phase here still. This is a trade-off,
  // because in an ideal world we would not emulate and use
  // the phases properly, like we do with the SimpleEvent
  // plugin. However, the plugins below either expect
  // emulation (EnterLeave) or use state localized to that
  // plugin (BeforeInput, Change, Select). The state in
  // these modules complicates things, as you'll essentially
  // get the case where the capture phase event might change
  // state, only for the following bubble event to come in
  // later and not trigger anything as the state now
  // invalidates the heuristics of the event plugin. We
  // could alter all these plugins to work in such ways, but
  // that might cause other unknown side-effects that we
  // can't foresee right now.
  if (shouldProcessPolyfillPlugins) {
    switch (domEventName) {
      case 'mouseover':
      case 'mouseout':
      case 'pointerover':
      case 'pointerout':
        EnterLeaveEventPlugin.extractEvents(
          dispatchQueue,
          domEventName,
          targetInst,
          nativeEvent,
          nativeEventTarget,
          eventSystemFlags,
          targetContainer,
        );
    }
    ChangeEventPlugin.extractEvents(
      dispatchQueue,
      domEventName,
      targetInst,
      nativeEvent,
      nativeEventTarget,
      eventSystemFlags,
      targetContainer,
    );
    SelectEventPlugin.extractEvents(
      dispatchQueue,
      domEventName,
      targetInst,
      nativeEvent,
      nativeEventTarget,
      eventSystemFlags,
      targetContainer,
    );
    BeforeInputEventPlugin.extractEvents(
      dispatchQueue,
      domEventName,
      targetInst,
      nativeEvent,
      nativeEventTarget,
      eventSystemFlags,
      targetContainer,
    );
  }
  // This one also has to know what was prevented in the capture phase.
  if (domEventName === 'submit') {
    FormActionEventPlugin.extractEvents(
      dispatchQueue,
      domEventName,
      targetInst,
      nativeEvent,
      nativeEventTarget,
      eventSystemFlags,
      targetContainer,
    );
  }
  if (
    enableScrollEndPolyfill &&
    // The other events are only for the polyfill.
    (domEventName === 'scrollend' ||
      !ScrollEndEventPlugin.isScrollEndEventSupported)
  ) {
    ScrollEndEventPlugin.extractEvents(
      dispatchQueue,
      domEventName,
      targetInst,
      nativeEvent,
      nativeEventTarget,
      eventSystemFlags,
      targetContainer,
    );
  }
}

// List of events that need to be individually attached to media elements.
export const mediaEventTypes: Array<DOMEventName> = [
  'abort',
  'canplay',
  'canplaythrough',
  'durationchange',
  'emptied',
  'encrypted',
  'ended',
  'error',
  'loadeddata',
  'loadedmetadata',
  'loadstart',
  'pause',
  'play',
  'playing',
  'progress',
  'ratechange',
  'resize',
  'seeked',
  'seeking',
  'stalled',
  'suspend',
  'timeupdate',
  'volumechange',
  'waiting',
];

// We should not delegate these events to the container, but rather
// set them on the actual target element itself. This is primarily
// because these events do not consistently bubble in the DOM.
export const nonDelegatedEvents: Set<DOMEventName> = new Set([
  'beforetoggle',
  'close',
  'invalid',
  'load',
  'scroll',
  'scrollend',
  'toggle',
  // In order to reduce bytes, we insert the above array of media events
  // into this Set. Note: the "error" event isn't an exclusive media event,
  // and can occur on other elements too. Rather than duplicate that event,
  // we just take it from the media events array.
  ...mediaEventTypes,
]);

const nonDelegatedEventsByTag: {[tag: string]: Array<DOMEventName>} = {
  __proto__: null as any,
  audio: mediaEventTypes,
  details: ['toggle'],
  dialog: ['beforetoggle', 'toggle', 'cancel', 'close'],
  embed: ['error', 'load'],
  iframe: ['load'],
  image: ['error', 'load'],
  img: ['error', 'load'],
  input: ['invalid'],
  link: ['error', 'load'],
  object: ['load'],
  select: ['invalid'],
  source: ['error', 'load'],
  textarea: ['invalid'],
  video: mediaEventTypes,
};

// Makes sure that emulated bubble listeners still fire for the events that only
// some kinds of elements have.
export function listenToNonDelegatedEventsOfTag(
  tag: string,
  targetElement: Element,
): void {
  const events = nonDelegatedEventsByTag[tag];
  if (events !== undefined) {
    for (let i = 0; i < events.length; i++) {
      listenToNonDelegatedEvent(events[i], targetElement);
    }
  }
}

function executeDispatch(
  event: ReactSyntheticEvent,
  listener: Function,
  currentTarget: EventTarget,
): void {
  event.currentTarget = currentTarget;
  try {
    listener(event);
  } catch (error) {
    reportGlobalError(error);
  }
  event.currentTarget = null;
}

function processDispatchQueueItemsInOrder(
  event: ReactSyntheticEvent,
  dispatchListeners: Array<DispatchListener>,
): void {
  let previousInstance;
  for (let i = 0; i < dispatchListeners.length; i++) {
    const {instance, currentTarget, listener} = dispatchListeners[i];
    if (instance !== previousInstance && event.isPropagationStopped()) {
      return;
    }
    if (__DEV__ && instance !== null) {
      runWithFiberInDEV(
        instance,
        executeDispatch,
        event,
        listener,
        currentTarget,
      );
    } else {
      executeDispatch(event, listener, currentTarget);
    }
    previousInstance = instance;
  }
}

export function processDispatchQueue(dispatchQueue: DispatchQueue): void {
  for (let i = 0; i < dispatchQueue.length; i++) {
    const {event, listeners} = dispatchQueue[i];
    processDispatchQueueItemsInOrder(event, listeners);
    //  event system doesn't use pooling.
  }
}

function dispatchEventsForPlugins(
  domEventName: DOMEventName,
  eventSystemFlags: EventSystemFlags,
  nativeEvent: AnyNativeEvent,
  targetInst: null | Fiber,
  targetContainer: EventTarget,
  nativeEventTarget: EventTarget,
): void {
  const dispatchQueue: DispatchQueue = [];
  extractEvents(
    dispatchQueue,
    domEventName,
    targetInst,
    nativeEvent,
    nativeEventTarget,
    eventSystemFlags,
    targetContainer,
  );
  processDispatchQueue(dispatchQueue);
}

export function listenToNonDelegatedEvent(
  domEventName: DOMEventName,
  targetElement: Element,
): void {
  if (__DEV__) {
    // It bubbles from a file input, but not from a dialog.
    if (!nonDelegatedEvents.has(domEventName) && domEventName !== 'cancel') {
      console.error(
        'Did not expect a listenToNonDelegatedEvent() call for "%s". ' +
          'This is a bug in React. Please file an issue.',
        domEventName,
      );
    }
  }
  // The browser ignores it if the element listens to the event already.
  targetElement.addEventListener(domEventName, onNonDelegatedEvent, false);
}

export function listenToNativeEvent(
  domEventName: DOMEventName,
  isCapturePhaseListener: boolean,
  target: EventTarget,
): void {
  if (__DEV__) {
    if (nonDelegatedEvents.has(domEventName) && !isCapturePhaseListener) {
      console.error(
        'Did not expect a listenToNativeEvent() call for "%s" in the bubble phase. ' +
          'This is a bug in React. Please file an issue.',
        domEventName,
      );
    }
  }

  target.addEventListener(
    domEventName,
    isCapturePhaseListener ? onCapturedEvent : onBubbledEvent,
    // Browsers introduced an intervention, making these events
    // passive by default on document. React doesn't bind them
    // to document anymore, but changing this now would undo
    // the performance wins from the change. So we emulate
    // the existing behavior manually on the roots now.
    // https://github.com/react/react/issues/19651
    domEventName === 'touchstart' ||
      domEventName === 'touchmove' ||
      domEventName === 'wheel'
      ? {capture: isCapturePhaseListener, passive: true}
      : isCapturePhaseListener,
  );
}

const randomKey = Math.random().toString(36).slice(2);
const listeningMarker = '_reactListening' + randomKey;
// A document can also be a root, and then it needs both kinds of listeners.
const selectionListeningMarker = '_reactListeningToSelection' + randomKey;
const mouseListeningMarker = '_reactListeningToMouse' + randomKey;

// All containers of roots and portals, to add listeners to them later. These don't keep a
// container in memory that was removed.
let containers: Array<WeakRef<EventTarget>> = [];
// How many there can be before looking for ones that are gone.
let containerLimit = 100;
// Whether any element has a prop like onMouseEnter.
let needsMouseOutsideOfRoots = false;

export function listenToAllSupportedEvents(rootContainerElement: EventTarget) {
  if (!(rootContainerElement as any)[listeningMarker]) {
    (rootContainerElement as any)[listeningMarker] = true;
    allNativeEvents.forEach(domEventName =>
      listenAtRoot(domEventName, rootContainerElement),
    );
    listenToSelection(rootContainerElement);
    listenToMouseOutsideOfRoots(rootContainerElement);
    if (typeof WeakRef === 'function') {
      containers.push(new WeakRef(rootContainerElement));
      if (containers.length > containerLimit) {
        containers = containers.filter(ref => ref.deref() !== undefined);
        containerLimit = Math.max(100, containers.length * 2);
      }
    }
  }
}

// Some events are only listened to once an element has a prop for them. Then all roots
// need the listeners, because the event can also be in a portal inside of the element.
export function listenToLateEvent(
  registrationName: string,
  domElement: Element,
): void {
  const domEventName = registrationNames[registrationName];
  if (domEventName === 'mouseoutside') {
    // A container can have moved to another document in the meantime, such as a popup.
    if (!needsMouseOutsideOfRoots) {
      needsMouseOutsideOfRoots = true;
      forEachContainer(listenToMouseOutsideOfRoots);
    }
    listenToMouseOutsideOfRoots(domElement);
  } else if (typeof domEventName === 'string') {
    // Other elements with this prop don't have to look for anything.
    registrationNames[registrationName] = true;
    if (!allNativeEvents.has(domEventName)) {
      allNativeEvents.add(domEventName);
      forEachContainer(container => listenAtRoot(domEventName, container));
    }
  }
}

export function forEachContainer(
  callback: (container: EventTarget) => void,
): void {
  containers.forEach(ref => {
    const container = ref.deref();
    if (container !== undefined) {
      callback(container);
    }
  });
}

function listenAtRoot(domEventName: DOMEventName, container: EventTarget) {
  if (!nonDelegatedEvents.has(domEventName)) {
    listenToNativeEvent(domEventName, false, container);
  }
  listenToNativeEvent(domEventName, true, container);
}

function getDocument(container: any): null | Document {
  return container.nodeType === DOCUMENT_NODE
    ? container
    : container.ownerDocument;
}

// This event doesn't bubble and needs to be on the document.
function listenToSelection(container: EventTarget): void {
  const ownerDocument: any = getDocument(container);
  if (ownerDocument !== null && !ownerDocument[selectionListeningMarker]) {
    ownerDocument[selectionListeningMarker] = true;
    ownerDocument.addEventListener('selectionchange', onSelectionChange, false);
    listenToRestoredFields(ownerDocument);
  }
}

// Chromium also dispatches this for each new field that gets a value. While nothing has the
// focus, no handler can be for it. This way, a page with fields doesn't need all of the
// event system to open.
function onSelectionChange(nativeEvent: AnyNativeEvent): void {
  if (SelectEventPlugin.isTracking()) {
    onBubbledEvent(nativeEvent);
  }
}

// If an element under the mouse was removed, the mouse can go out of all roots without an
// event in one of them. Elements that can be entered or left need to know. WebKit paints the
// whole page again when it gets a listener for pointers, so this one comes with those of the
// root, and not once such an element is there.
function listenToMouseOutsideOfRoots(container: EventTarget): void {
  const ownerDocument: any = getDocument(container);
  if (ownerDocument !== null && !ownerDocument[mouseListeningMarker]) {
    ownerDocument[mouseListeningMarker] = true;
    ownerDocument.addEventListener('mouseover', onMouseOverDocument);
    ownerDocument.addEventListener('pointerover', onMouseOverDocument);
  }
}

function onMouseOverDocument(nativeEvent: AnyNativeEvent): void {
  if (
    needsMouseOutsideOfRoots &&
    // Usually, a root got the event already.
    !EnterLeaveEventPlugin.isKnownOverEvent(nativeEvent) &&
    !(nativeEvent.currentTarget as any)[listeningMarker]
  ) {
    onBubbledEvent(nativeEvent);
  }
}

// Finds the element that a root or portal is in, if React rendered that too.
function getHostParentOfContainer(
  container: Node,
  rootOrPortal: Fiber,
): null | Fiber {
  let node: null | Node = container;
  while (node !== null) {
    const inst = getClosestInstanceFromNode(node);
    if (inst === null) {
      return null;
    }
    const tag = inst.tag;
    if (
      tag === HostComponent ||
      tag === HostText ||
      tag === HostHoistable ||
      tag === HostSingleton
    ) {
      let root = inst;
      while (root.return !== null) {
        root = root.return;
      }
      // React always uses the <html>, <head> and <body> of the document, also if the
      // container of the root is somewhere else in it. Then the container is inside of
      // what it renders, and going on from there would never end.
      return root.stateNode === rootOrPortal.stateNode ? null : inst;
    }
    node = node.parentNode as any as null | Node;
  }
  return null;
}

// Outside of a shadow root, the target of an event from inside is the element that has
// the shadow root. This finds where it really comes from, because if that's in a portal,
// the event already went through all of the portal's parents.
function getInstanceInShadowRoot(
  domEventName: DOMEventName,
  nativeEvent: AnyNativeEvent,
  target: any,
): null | Fiber {
  if (
    // EnterLeaveEventPlugin compares these with their relatedTarget, which is also an
    // element outside of the shadow root.
    domEventName === 'mouseout' ||
    domEventName === 'mouseover' ||
    domEventName === 'pointerout' ||
    domEventName === 'pointerover'
  ) {
    return null;
  }
  const innerTarget: any = nativeEvent.composedPath()[0];
  return innerTarget && innerTarget !== target
    ? getClosestInstanceFromNode(innerTarget)
    : null;
}

export function dispatchEventForPluginEventSystem(
  domEventName: DOMEventName,
  eventSystemFlags: EventSystemFlags,
  nativeEvent: AnyNativeEvent,
  targetInst: null | Fiber,
  targetContainer: EventTarget,
  nativeEventTarget: EventTarget,
): void {
  let ancestorInst = targetInst;
  if (
    (eventSystemFlags & IS_NON_DELEGATED) === 0 &&
    // All of the roots in a document share this listener. SelectEventPlugin knows
    // which element has the focus.
    domEventName !== 'selectionchange'
  ) {
    const targetContainerNode = targetContainer as any as Node;

    if (targetInst !== null) {
      // The below logic attempts to work out if we need to change
      // the target fiber to a different ancestor. We had similar logic
      // in the legacy event system, except the big difference between
      // systems is that the modern event system now has an event listener
      // attached to each React Root and React Portal Root. Together,
      // the DOM nodes representing these roots are the "rootContainer".
      // To figure out which ancestor instance we should use, we traverse
      // up the fiber tree from the target instance and attempt to find
      // root boundaries that match that of our current "rootContainer".
      // If we find that "rootContainer", we find the parent fiber
      // sub-tree for that root and make that our ancestor instance.
      let node: null | Fiber =
        ((nativeEventTarget as any).shadowRoot &&
          getInstanceInShadowRoot(
            domEventName,
            nativeEvent,
            nativeEventTarget,
          )) ||
        targetInst;

      mainLoop: while (true) {
        if (node === null) {
          return;
        }
        const nodeTag = node.tag;
        if (nodeTag === HostRoot || nodeTag === HostPortal) {
          const container = node.stateNode.containerInfo;
          if (container === targetContainerNode) {
            break;
          }
          if (nodeTag === HostPortal) {
            // The target is a portal, but it's not the rootContainer we're looking for.
            // Normally portals handle their own events all the way down to the root.
            // So we should be able to stop now. However, we don't know if this portal
            // was part of *our* root.
            let grandNode = node.return;
            while (grandNode !== null) {
              const grandTag = grandNode.tag;
              if (grandTag === HostRoot || grandTag === HostPortal) {
                const grandContainer = grandNode.stateNode.containerInfo;
                if (grandContainer === targetContainerNode) {
                  // This is the rootContainer we're looking for and we found it as
                  // a parent of the Portal. That means we can ignore it because the
                  // Portal will bubble through to us.
                  return;
                }
              }
              grandNode = grandNode.return;
            }
          }
          // Now we need to find it's corresponding host fiber in the other
          // tree. To do this we can use getClosestInstanceFromNode, but we
          // need to validate that the fiber is a host instance, otherwise
          // we need to traverse up through the DOM till we find the correct
          // node that is from the other tree.
          let parentNode = getHostParentOfContainer(container, node);
          let outerNode = container;
          while (parentNode === null) {
            // It can be in a shadow root, and that one in another.
            outerNode = outerNode.getRootNode().host;
            if (!outerNode) {
              return;
            }
            parentNode = getHostParentOfContainer(outerNode, node);
          }
          node = ancestorInst = parentNode;
          continue mainLoop;
        }
        node = node.return;
      }
    }
  }

  batchedUpdates(() =>
    dispatchEventsForPlugins(
      domEventName,
      eventSystemFlags,
      nativeEvent,
      ancestorInst,
      targetContainer,
      nativeEventTarget,
    ),
  );
}

// Creates the event only if something listens to it.
export function queueEvent(
  dispatchQueue: DispatchQueue,
  listeners: Array<DispatchListener>,
  EventCtor: $FlowFixMe,
  reactName: string | null,
  reactEventType: string,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  targetInst?: null | Fiber,
): null | $FlowFixMe {
  if (listeners.length === 0) {
    return null;
  }
  const event: ReactSyntheticEvent = new EventCtor(
    reactName,
    reactEventType,
    targetInst || null,
    nativeEvent,
    nativeEventTarget,
  );
  dispatchQueue.push({event, listeners});
  return event;
}

function addDispatchListener(
  listeners: Array<DispatchListener>,
  instance: null | Fiber,
  listener: Function,
  currentTarget: EventTarget,
  inCapturePhase: boolean,
): void {
  const dispatchListener = {instance, listener, currentTarget};
  if (inCapturePhase) {
    listeners.unshift(dispatchListener);
  } else {
    listeners.push(dispatchListener);
  }
}

// Finds the listeners between a target and its root, in the order in which they're
// called. A plugin that emulates both phases passes the names for both.
export function accumulateListeners(
  targetFiber: Fiber | null,
  captureName: string | null,
  bubbleName: string | null,
  accumulateTargetOnly: boolean,
): Array<DispatchListener> {
  const listeners: Array<DispatchListener> = [];
  let instance = targetFiber;

  while (instance !== null) {
    const {stateNode, tag} = instance;
    // Handle listeners that are on HostComponents (i.e. <div>)
    const isHost =
      tag === HostComponent || tag === HostHoistable || tag === HostSingleton;

    // Standard React on* listeners, i.e. onClick or onClickCapture
    if (isHost && stateNode !== null) {
      if (captureName !== null) {
        const listener = getListener(instance, captureName);
        if (listener != null) {
          addDispatchListener(listeners, instance, listener, stateNode, true);
        }
      }
      if (
        bubbleName !== null &&
        // This one doesn't bubble. It's still captured by every parent.
        (bubbleName !== 'onScrollEnd' || instance === targetFiber)
      ) {
        const listener = getListener(instance, bubbleName);
        if (listener != null) {
          addDispatchListener(listeners, instance, listener, stateNode, false);
        }
      }
    }
    // If we are only accumulating events for the target, then we don't
    // continue to propagate through the React fiber tree to find other
    // listeners.
    if (accumulateTargetOnly || tag === HostRoot) {
      return listeners;
    }
    instance = instance.return;
  }
  // If we didn't reach the root it means we're unmounted and shouldn't
  // dispatch any events on the target.
  return [];
}

// We should only use this function for:
// - BeforeInputEventPlugin
// - ChangeEventPlugin
// - SelectEventPlugin
// - ScrollEndEventPlugin
// This is because we only process these plugins
// in the bubble phase, so we need to accumulate two
// phase event listeners (via emulation).
export function queueTwoPhaseEvent(
  dispatchQueue: DispatchQueue,
  targetInst: Fiber | null,
  EventCtor: $FlowFixMe,
  reactName: string,
  reactEventType: string,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
): null | $FlowFixMe {
  return queueEvent(
    dispatchQueue,
    accumulateListeners(targetInst, reactName + 'Capture', reactName, false),
    EventCtor,
    reactName,
    reactEventType,
    nativeEvent,
    nativeEventTarget,
  );
}

// Finds the closest element around another one. If it's the outermost one of its root,
// that's the element that the root is in.
export function getParent(inst: Fiber | null): Fiber | null {
  let parent = inst;
  while (parent !== null) {
    parent =
      parent.tag === HostRoot
        ? getHostParentOfContainer(parent.stateNode.containerInfo, parent)
        : parent.return;
    if (
      parent !== null &&
      (parent.tag === HostComponent || parent.tag === HostSingleton)
    ) {
      return parent;
    }
  }
  return null;
}

// Finds the listeners of all elements around a target, up to one that is around both
// targets. They can be in several roots.
export function accumulateEnterLeaveListeners(
  targetInst: Fiber | null,
  common: Fiber | null,
  reactName: string,
): Array<DispatchListener> {
  const listeners: Array<DispatchListener> = [];
  let instance = targetInst;
  while (
    instance !== null &&
    (common === null || (instance !== common && instance.alternate !== common))
  ) {
    const listener = getListener(instance, reactName);
    if (listener != null) {
      addDispatchListener(
        listeners,
        instance,
        listener,
        instance.stateNode,
        false,
      );
    }
    instance = getParent(instance);
  }
  return listeners;
}

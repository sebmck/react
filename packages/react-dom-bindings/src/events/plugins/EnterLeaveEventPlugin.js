/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {AnyNativeEvent} from '../PluginModuleType';
import type {DOMEventName} from '../DOMEventNames';
import type {DispatchQueue} from '../DOMPluginEventSystem';
import type {EventSystemFlags} from '../EventSystemFlags';
import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';

import {registerDirectEvent} from '../EventRegistry';
import {isReplayingEvent} from '../CurrentReplayingEvent';
import {SyntheticMouseEvent, SyntheticPointerEvent} from '../SyntheticEvent';
import {
  getClosestInstanceFromNode,
  getNodeFromInstance,
  isContainerMarkedAsRoot,
} from '../../client/ReactDOMComponentTree';
import {
  accumulateEnterLeaveListeners,
  getParent,
  queueEvent,
} from '../DOMPluginEventSystem';

import {
  HostComponent,
  HostSingleton,
  HostText,
} from 'react-reconciler/src/ReactWorkTags';
import {
  getLowestCommonAncestor,
  getNearestMountedFiber,
} from 'react-reconciler/src/ReactFiberTreeReflection';

function registerEvents() {
  registerDirectEvent('onMouseEnter');
  registerDirectEvent('onMouseLeave');
  registerDirectEvent('onPointerEnter');
  registerDirectEvent('onPointerLeave');
}

// Where the last out event said that the mouse or pointer goes next.
const nextTargets: {[outEventName: string]: null | EventTarget} = {
  mouseout: null,
  pointerout: null,
};
// Where the out event right before an over event said that it goes. Each root around
// the element gets the over event, so this is the same for all of them.
const announcedTargets: WeakMap<AnyNativeEvent, null | EventTarget> =
  new WeakMap();

// Whether a root already got this event.
export function isKnownOverEvent(nativeEvent: AnyNativeEvent): boolean {
  return announcedTargets.has(nativeEvent);
}

// Usually, an over event comes right after an out event for the same movement, and
// then the out event already did everything. Firefox doesn't send one if the element
// under the mouse was removed.
function didHandleOutEvent(
  outEventName: string,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
): boolean {
  if (!announcedTargets.has(nativeEvent)) {
    announcedTargets.set(nativeEvent, nextTargets[outEventName]);
    nextTargets[outEventName] = null;
  }
  const announcedTarget = announcedTargets.get(nativeEvent);
  let target: any = nativeEventTarget;
  while (target) {
    if (target === announcedTarget) {
      return true;
    }
    // Outside of a shadow root, the mouse went to the element that has it.
    target = target.getRootNode ? target.getRootNode().host : null;
  }
  return false;
}

// What the mouse was over last, with all parents.
const lastPaths: {[overEventName: string]: Array<any>} = {};
const previousPaths: WeakMap<AnyNativeEvent, Array<any>> = new WeakMap();

function getPath(target: any): Array<any> {
  const path = [];
  let node = target;
  while (node) {
    path.push(node);
    node = node.parentNode || node.host;
  }
  return path;
}

// Several fingers can be at different places at once.
function isMouse(nativeEvent: any): boolean {
  return (
    nativeEvent.pointerType === undefined || nativeEvent.pointerType === 'mouse'
  );
}

// If the element under the mouse was removed, browsers don't say that the mouse left it.
// Then it comes from the removed element, from what it was over before, or from nowhere,
// like from outside of the window. But it was still inside of the parents.
function getParentOfRemoved(
  overEventName: string,
  nativeEvent: any,
): null | Fiber {
  if (!previousPaths.has(nativeEvent)) {
    previousPaths.set(nativeEvent, lastPaths[overEventName] || []);
    lastPaths[overEventName] = isMouse(nativeEvent)
      ? nativeEvent.composedPath()
      : [];
  }
  const path = previousPaths.get(nativeEvent) as any;
  if (path.length === 0 || path[0].isConnected) {
    return null;
  }
  const parent = path.find(node => node.isConnected);
  return parent ? getClosestInstanceFromNode(parent) : null;
}

// What isn't hydrated yet has no element that could be entered or left. Its closest
// instance is a boundary or the root.
function getMountedElement(inst: null | Fiber): null | Fiber {
  return inst !== null &&
    inst === getNearestMountedFiber(inst) &&
    (inst.tag === HostComponent ||
      inst.tag === HostSingleton ||
      inst.tag === HostText)
    ? inst
    : null;
}

/**
 * For almost every interaction we care about, there will be both a top-level
 * `mouseover` and `mouseout` event that occurs. Only use `mouseout` so that
 * we do not extract duplicate events. However, moving the mouse into the
 * browser from outside will not fire a `mouseout` event. In this case, we use
 * the `mouseover` top-level event.
 */
function extractEvents(
  dispatchQueue: DispatchQueue,
  domEventName: DOMEventName,
  targetInst: null | Fiber,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
) {
  const isOverEvent =
    domEventName === 'mouseover' || domEventName === 'pointerover';
  const isOutEvent =
    domEventName === 'mouseout' || domEventName === 'pointerout';

  // Where an over event without an out event came from.
  let overFrom: null | Fiber = null;

  if (isOverEvent && !isReplayingEvent(nativeEvent)) {
    // If this is an over event with a target, we might have already dispatched
    // the event in the out event of the other target. If this is replayed,
    // then it's because we couldn't dispatch against this target previously
    // so we have to do it now instead.
    const related = (nativeEvent as any).relatedTarget;
    if (targetInst === null && isKnownOverEvent(nativeEvent)) {
      // This is the document, and a root that is inside of a shadow root got it already.
      return;
    }
    const didHandle = didHandleOutEvent(
      domEventName === 'mouseover' ? 'mouseout' : 'pointerout',
      nativeEvent,
      nativeEventTarget,
    );
    const parentOfRemoved = getParentOfRemoved(domEventName, nativeEvent);
    if (related) {
      overFrom = getClosestInstanceFromNode(related);
      // If the related node isn't managed by React, we didn't get its mouseout.
      if (
        didHandle &&
        (overFrom !== null ||
          !related.isConnected ||
          isContainerMarkedAsRoot(related))
      ) {
        return;
      }
    }
    overFrom = parentOfRemoved || overFrom;
  }

  if (!isOutEvent && !isOverEvent) {
    // Must not be a mouse or pointer in or out - ignoring.
    return;
  }

  // The first root that gets the event calls the listeners in all of them.
  if (getClosestInstanceFromNode(nativeEventTarget as any) !== targetInst) {
    return;
  }

  let win;
  // TODO: why is this nullable in the types but we read from it?
  if ((nativeEventTarget as any).window === nativeEventTarget) {
    // `nativeEventTarget` is probably a window object.
    win = nativeEventTarget;
  } else {
    const doc = (nativeEventTarget as any).ownerDocument;
    win = doc ? doc.defaultView : window;
  }

  let from;
  let to;
  if (isOutEvent) {
    const related = (nativeEvent as any).relatedTarget;
    nextTargets[domEventName] = related;
    // It left the element. React may not hear about what the mouse is over next.
    lastPaths[domEventName === 'mouseout' ? 'mouseover' : 'pointerover'] = [];
    from = targetInst;
    to = related
      ? getMountedElement(getClosestInstanceFromNode(related as any))
      : null;
  } else {
    // Moving to a node from outside the window, or from what's below something that
    // was removed.
    from = getMountedElement(overFrom);
    to = targetInst;
  }

  if (from === to) {
    // Nothing pertains to our managed components.
    return;
  }

  let SyntheticEventCtor = SyntheticMouseEvent;
  let leaveEventType = 'onMouseLeave';
  let enterEventType = 'onMouseEnter';
  let eventTypePrefix = 'mouse';
  if (domEventName === 'pointerout' || domEventName === 'pointerover') {
    SyntheticEventCtor = SyntheticPointerEvent;
    leaveEventType = 'onPointerLeave';
    enterEventType = 'onPointerEnter';
    eventTypePrefix = 'pointer';
  }

  const fromNode = from == null ? win : getNodeFromInstance(from);
  const toNode = to == null ? win : getNodeFromInstance(to);

  const common =
    from && to ? getLowestCommonAncestor(from, to, getParent) : null;

  const leave = queueEvent(
    dispatchQueue,
    accumulateEnterLeaveListeners(from, common, leaveEventType),
    SyntheticEventCtor,
    leaveEventType,
    eventTypePrefix + 'leave',
    nativeEvent,
    nativeEventTarget,
    from,
  );
  if (leave !== null) {
    leave.target = fromNode;
    leave.relatedTarget = toNode;
  }

  const enter = queueEvent(
    dispatchQueue,
    // These are called from the outermost to the innermost element.
    accumulateEnterLeaveListeners(to, common, enterEventType).reverse(),
    SyntheticEventCtor,
    enterEventType,
    eventTypePrefix + 'enter',
    nativeEvent,
    nativeEventTarget,
    to,
  );
  if (enter !== null) {
    enter.target = toNode;
    enter.relatedTarget = fromNode;
  }

  if (
    isOutEvent &&
    (leave !== null || enter !== null) &&
    isMouse(nativeEvent)
  ) {
    // A handler can remove what the mouse is over next, before its own event.
    lastPaths[domEventName === 'mouseout' ? 'mouseover' : 'pointerover'] =
      getPath((nativeEvent as any).relatedTarget);
  }
}

export {registerEvents, extractEvents};

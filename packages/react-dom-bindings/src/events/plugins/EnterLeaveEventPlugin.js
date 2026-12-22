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
  accumulateListeners,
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
  registerDirectEvent('onMouseEnter', ['mouseout', 'mouseover']);
  registerDirectEvent('onMouseLeave', ['mouseout', 'mouseover']);
  registerDirectEvent('onPointerEnter', ['pointerout', 'pointerover']);
  registerDirectEvent('onPointerLeave', ['pointerout', 'pointerover']);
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
  return announcedTargets.get(nativeEvent) === nativeEventTarget;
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
    const related =
      (nativeEvent as any).relatedTarget || (nativeEvent as any).fromElement;
    const didHandle = didHandleOutEvent(
      domEventName === 'mouseover' ? 'mouseout' : 'pointerout',
      nativeEvent,
      nativeEventTarget,
    );
    if (related) {
      overFrom = getClosestInstanceFromNode(related);
      // If the related node isn't managed by React, we didn't get its mouseout.
      if (
        didHandle &&
        (overFrom !== null || isContainerMarkedAsRoot(related))
      ) {
        return;
      }
    }
  }

  if (!isOutEvent && !isOverEvent) {
    // Must not be a mouse or pointer in or out - ignoring.
    return;
  }

  let win;
  // TODO: why is this nullable in the types but we read from it?
  if ((nativeEventTarget as any).window === nativeEventTarget) {
    // `nativeEventTarget` is probably a window object.
    win = nativeEventTarget;
  } else {
    // TODO: Figure out why `ownerDocument` is sometimes undefined in IE8.
    const doc = (nativeEventTarget as any).ownerDocument;
    if (doc) {
      win = doc.defaultView || doc.parentWindow;
    } else {
      win = window;
    }
  }

  let from;
  let to;
  if (isOutEvent) {
    const related = nativeEvent.relatedTarget || (nativeEvent as any).toElement;
    nextTargets[domEventName] = related;
    from = targetInst;
    to = related ? getClosestInstanceFromNode(related as any) : null;
    if (to !== null) {
      const nearestMounted = getNearestMountedFiber(to);
      const tag = to.tag;
      if (
        to !== nearestMounted ||
        (tag !== HostComponent && tag !== HostSingleton && tag !== HostText)
      ) {
        to = null;
      }
    }
  } else {
    // Moving to a node from outside the window, or from what's below something that
    // was removed.
    from = overFrom;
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
    accumulateListeners(from, null, leaveEventType, common, false, null),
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

  // We should only process this nativeEvent if we are processing
  // the first ancestor. Next time, we will ignore the event.
  const nativeTargetInst = getClosestInstanceFromNode(nativeEventTarget as any);
  if (nativeTargetInst === targetInst) {
    const enter = queueEvent(
      dispatchQueue,
      // These are called from the outermost to the innermost element.
      accumulateListeners(to, enterEventType, null, common, false, null),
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
  }
}

export {registerEvents, extractEvents};

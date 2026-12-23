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

import {ELEMENT_NODE} from '../../client/HTMLNodeType';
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
  registerDirectEvent('onMouseEnter', 'mouseoutside');
  registerDirectEvent('onMouseLeave', 'mouseoutside');
  registerDirectEvent('onPointerEnter', 'mouseoutside');
  registerDirectEvent('onPointerLeave', 'mouseoutside');
}

type LastMove = {
  // Where the last out event said that the mouse goes next. Null after an over event.
  next: null | EventTarget,
  // What the mouse was over last, with all parents. Empty after an out event, because
  // React may not hear about what the mouse is over next.
  path: Array<any>,
  // The innermost element that React has entered and not left, also if it had nothing to call.
  // Only what is hydrated can be entered. So if the mouse was over something else since then,
  // it comes from here.
  entered: any,
  // Whether these are only WeakRefs, see releaseRemovedElements.
  isWeak?: boolean,
};
const lastMoves: {[eventTypePrefix: string]: LastMove} = {
  mouse: {next: null, path: [], entered: null},
  pointer: {next: null, path: [], entered: null},
};
let didMouseMove: boolean = false;
// What was the last move before an over event. Each root around the element gets the
// event, so this is the same for all of them.
const movesBefore: WeakMap<AnyNativeEvent, LastMove> = new WeakMap();

// Several fingers can be at different places at once.
function isMouse(nativeEvent: any): boolean {
  return (
    nativeEvent.pointerType === undefined || nativeEvent.pointerType === 'mouse'
  );
}

function getMoveBefore(eventTypePrefix: string, nativeEvent: any): LastMove {
  let move = movesBefore.get(nativeEvent);
  if (move === undefined) {
    move = holdElements(lastMoves[eventTypePrefix]);
    movesBefore.set(nativeEvent, move);
    lastMoves[eventTypePrefix] = {
      next: null,
      path: isMouse(nativeEvent) ? nativeEvent.composedPath() : [],
      entered: move.entered,
    };
  }
  return move;
}

// Whether a root already got this event.
export function isKnownOverEvent(nativeEvent: AnyNativeEvent): boolean {
  return movesBefore.has(nativeEvent);
}

// Usually, an over event comes right after an out event for the same movement, and
// then the out event already did everything. Firefox doesn't send one if the element
// under the mouse was removed.
/** @noinline */
function didHandleOutEvent({next}: LastMove, target: any): boolean {
  while (target && target !== next) {
    // Outside of a shadow root, the mouse went to the element that has it.
    target = target.getRootNode ? target.getRootNode().host : null;
  }
  return !!target;
}

// Whether what the mouse was over, or was about to be over, isn't there anymore.
function wasSomethingRemoved({next, path}: LastMove): boolean {
  const target: any = path.length > 0 ? path[0] : next;
  return target !== null && target.isConnected === false;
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

// The closest element that is hydrated. The mouse is in there too.
function getHydratedElement(inst: null | Fiber): null | Fiber {
  let element = inst;
  while (element !== null && getMountedElement(element) === null) {
    element = element.return;
  }
  return element;
}

// Where the mouse still is for React. If that was removed, it's still inside of the parents.
function getEntered({entered, path}: LastMove): null | Fiber {
  if (entered === null) {
    return null;
  }
  const node = entered.isConnected
    ? entered
    : path.find(parent => parent.isConnected);
  return node ? getHydratedElement(getClosestInstanceFromNode(node)) : null;
}

const DISABLED =
  'button:disabled,input:disabled,select:disabled,textarea:disabled';

function setEntered(
  eventTypePrefix: string,
  inst: null | Fiber,
  nativeEvent: AnyNativeEvent,
): void {
  const element = isMouse(nativeEvent) ? getHydratedElement(inst) : null;
  let node: any = element && getNodeFromInstance(element);
  // React doesn't call onMouseEnter of these, see getListener. So they can't be left either.
  while (
    eventTypePrefix === 'mouse' &&
    node &&
    node.nodeType === ELEMENT_NODE &&
    node.matches(DISABLED)
  ) {
    node = node.parentNode;
  }
  lastMoves[eventTypePrefix].entered = node;
}

/**
 * For almost every interaction we care about, there will be both a top-level
 * `mouseover` and `mouseout` event that occurs. Only use `mouseout` so that
 * we do not extract duplicate events. However, moving the mouse into the
 * browser from outside will not fire a `mouseout` event. In this case, we use
 * the `mouseover` top-level event. Nothing else gets here.
 * @noinline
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
  const isOutEvent = !isOverEvent;
  const isPointerEvent = domEventName[0] === 'p';
  const eventTypePrefix = isPointerEvent ? 'pointer' : 'mouse';
  const related = (nativeEvent as any).relatedTarget;

  // Where an over event without an out event came from.
  let overFrom: null | Fiber = null;

  didMouseMove = true;

  if (isOverEvent && isReplayingEvent(nativeEvent)) {
    // The element wasn't hydrated when the mouse got there. From now on, it's what the
    // mouse was over last.
    overFrom = getEntered(getMoveBefore(eventTypePrefix, nativeEvent));
  } else if (isOverEvent) {
    // If this is an over event with a target, we might have already dispatched
    // the event in the out event of the other target. If this is replayed,
    // then it's because we couldn't dispatch against this target previously
    // so we have to do it now instead.
    if (targetInst === null && isKnownOverEvent(nativeEvent)) {
      // This is the document, and a root that is inside of a shadow root got it already.
      return;
    }
    const moveBefore = getMoveBefore(eventTypePrefix, nativeEvent);
    if (related) {
      overFrom = getClosestInstanceFromNode(related);
      // If the related node isn't managed by React, we didn't get its mouseout. If it
      // is, there was one, unless something was removed. An element without a mouseout
      // that is still there never had the mouse, such as one that's disabled.
      if (
        (overFrom !== null ||
          !related.isConnected ||
          isContainerMarkedAsRoot(related)) &&
        (didHandleOutEvent(moveBefore, nativeEventTarget) ||
          (getMountedElement(overFrom) !== null &&
            related.isConnected &&
            // Chromium sometimes sends none for an element that had the mouse.
            related !== moveBefore.entered &&
            !wasSomethingRemoved(moveBefore)))
      ) {
        return;
      }
    }
    // Browsers don't say that the mouse left something that was removed. Then it comes from
    // there, from what it was over before, or from nowhere, like from outside of the window.
    if (
      wasSomethingRemoved(moveBefore) ||
      (related && getMountedElement(overFrom) === null)
    ) {
      overFrom = getEntered(moveBefore) || overFrom;
    }
  }

  let from = targetInst;
  // The first root that gets the event calls the listeners in all of them.
  if (getClosestInstanceFromNode(nativeEventTarget as any) !== targetInst) {
    if (isOverEvent || targetInst !== null) {
      return;
    }
    // It isn't hydrated. If the mouse leaves the page from here, it also leaves the parents.
    // Otherwise the next over event says where it is.
    from = getEntered(holdElements(lastMoves[eventTypePrefix]));
    // An earlier event said where the mouse was going, but it isn't on its way there anymore.
    lastMoves[eventTypePrefix].next = null;
    if (
      from === null ||
      (related &&
        getHydratedElement(getClosestInstanceFromNode(related)) !== null)
    ) {
      return;
    }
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

  let to;
  if (isOutEvent) {
    // An event that a script made may not have it.
    lastMoves[eventTypePrefix] = {
      next: related || null,
      path: [],
      entered: null,
    };
    to = related
      ? getHydratedElement(getClosestInstanceFromNode(related as any))
      : null;
  } else {
    // Moving to a node from outside the window, or from what's below something that
    // was removed.
    from = getMountedElement(overFrom);
    to = targetInst;
  }
  setEntered(eventTypePrefix, to, nativeEvent);

  if (from === to) {
    // Nothing pertains to our managed components.
    return;
  }

  const SyntheticEventCtor = isPointerEvent
    ? SyntheticPointerEvent
    : SyntheticMouseEvent;
  const leaveEventType = isPointerEvent ? 'onPointerLeave' : 'onMouseLeave';
  const enterEventType = isPointerEvent ? 'onPointerEnter' : 'onMouseEnter';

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
    const {path} = lastMoves[eventTypePrefix];
    let node = related;
    while (node) {
      path.push(node);
      node = node.parentNode || node.host;
    }
  }
}

// If what the mouse was over is removed, nothing says so until the mouse moves or someone taps
// again. Until then, this would keep it in memory, with the whole page that it was in. It can
// also come back, for example if an app moves it to another place. So this still knows it, but
// doesn't keep it.
function releaseRemovedElements(): void {
  for (const eventTypePrefix in lastMoves) {
    const move = lastMoves[eventTypePrefix];
    if (
      !move.isWeak &&
      (wasSomethingRemoved(move) ||
        (move.entered !== null && !move.entered.isConnected)) &&
      typeof WeakRef === 'function'
    ) {
      lastMoves[eventTypePrefix] = {
        next: move.next && (new WeakRef(move.next) as any),
        path: move.path.map(node => new WeakRef(node)),
        entered: move.entered && (new WeakRef(move.entered) as any),
        isWeak: true,
      };
    }
  }
}

// Stands for what isn't even in memory anymore.
const goneElement: any = {isConnected: false};

function holdElements(move: LastMove): LastMove {
  return move.isWeak
    ? {
        next: move.next && ((move.next as any).deref() || goneElement),
        path: move.path.map(ref => ref.deref() || goneElement),
        entered: move.entered && (move.entered.deref() || goneElement),
      }
    : move;
}

export {didMouseMove, registerEvents, extractEvents, releaseRemovedElements};

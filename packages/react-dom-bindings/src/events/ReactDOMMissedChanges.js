/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {getFiberCurrentPropsFromNode} from '../client/ReactDOMComponentTree';
import {
  hasSameField,
  isCheckable,
  isSameField,
  wasChanged,
} from '../client/inputValueTracking';
import {enqueueStateRestore} from './ReactDOMControlledComponent';
import {batchedUpdates} from './ReactDOMUpdateBatching';
import {enableHydrationChangeEvent} from 'shared/ReactFeatureFlags';

// Fields that changed without an event that React could hear: someone changed them
// before they hydrated, or the browser restored them. The app hears about each of
// them once.
const missedChanges: Set<any> = new Set();
// The fields that weren't written, because a person or the browser changed them and React
// doesn't know about it yet. See isChanging.
const unwrittenFields: Set<any> = new Set();

export function restoreLater(field: any): true {
  unwrittenFields.add(field);
  return true;
}

// Those that still can't be written are added again.
export function restoreUnwrittenFields(): void {
  if (unwrittenFields.size > 0) {
    batchedUpdates(() => {
      unwrittenFields.forEach(enqueueStateRestore);
      unwrittenFields.clear();
    });
  }
}

// The event that something hydrates for right now. React handles it right after that.
let hydratingEvent: any = null;

// Returns the previous one, because an event can cause another one.
export function setHydratingEvent(event: any): any {
  const previousEvent = hydratingEvent;
  hydratingEvent = event;
  if (event === null && unwrittenFields.size > 0) {
    // The browser event can stop before the field's handlers run.
    setTimeout(restoreUnwrittenFields);
  }
  return previousEvent;
}

// Whether the field is hydrating for the event that changes it. Then this isn't a change
// from before that.
function isChangingNow(field: any): boolean {
  if (hydratingEvent === null || !isSameField(hydratingEvent.target, field)) {
    return false;
  }
  switch (hydratingEvent.type) {
    case 'click':
      return isCheckable(field);
    case 'input':
      return !isCheckable(field);
    case 'change':
      // For text, this only says that the field loses focus, long after the change.
      return field.nodeName === 'SELECT' || field.type === 'file';
    default:
      return false;
  }
}

// A select's input event can hydrate it before the native change arrives.
// Keep the selection until that event or replay it if the change never arrives.
const waitingForChange: Set<any> = new Set();

export function finishSelectChange(field: any): boolean {
  return waitingForChange.delete(field);
}

function replaySelectChange(field: any): void {
  if (finishSelectChange(field)) {
    dispatchChangeEvent(field);
  }
  restoreUnwrittenFields();
}

export function queueChangeEvent(field: any): void {
  if (
    enableHydrationChangeEvent &&
    // For radio buttons, the change event only fires on the selected one.
    (field.type !== 'radio' || field.checked)
  ) {
    if (!isChangingNow(field)) {
      missedChanges.add(field);
    } else if (
      field.nodeName === 'SELECT' &&
      hydratingEvent.type === 'input' &&
      !waitingForChange.has(field)
    ) {
      waitingForChange.add(field);
      setTimeout(replaySelectChange, 0, field);
    }
  }
}

// Whether the app still has to hear about a change of this field.
export function hasMissedChange(node: any): boolean {
  return (
    isChangingNow(node) ||
    (waitingForChange.size > 0 && waitingForChange.has(node)) ||
    hasSameField(missedChanges, node)
  );
}

function dispatchChangeEvent(field: any): void {
  // An element only takes events of its own window.
  const view: any = field.ownerDocument.defaultView || window;
  const dispatch = (type: string, Constructor: any, cancelable: boolean) => {
    field.dispatchEvent(new Constructor(type, {bubbles: true, cancelable}));
  };
  if (isCheckable(field)) {
    // Checkboxes always fire a click event regardless of how the change was made.
    // The browser also changes the checkbox then, and fires the other events. So
    // first go back to how it was, or that would undo what the user did.
    field.checked = !field.checked;
    dispatch('click', view.PointerEvent || view.MouseEvent, true);
    return;
  }
  if (field.nodeName !== 'SELECT') {
    dispatch('input', view.InputEvent, false);
  }
  dispatch('change', view.Event, false);
}

let isReplaying = false;

export function replayChangeEvents(): void {
  if (isReplaying) {
    // An event can hydrate more. Those fields come after the ones that are queued.
    return;
  }
  isReplaying = true;
  try {
    missedChanges.forEach(field => {
      missedChanges.delete(field);
      dispatchChangeEvent(field);
      // The event may not have got to React, for example if the field was removed or
      // disabled by an event before it. And it only restores its own radio group.
      restoreUnwrittenFields();
    });
  } finally {
    isReplaying = false;
  }
}

/**
 * After going back to a page, reloading it or duplicating a tab, the browser fills in
 * what was in the fields. Chromium only does that once the page has loaded, right
 * before this event, and doesn't fire events for the fields. Another copy of React on
 * the page does this for its own fields.
 */
export function listenToRestoredFields(ownerDocument: Document): void {
  const ownerWindow = ownerDocument.defaultView;
  if (enableHydrationChangeEvent && ownerWindow) {
    ownerWindow.addEventListener('pageshow', () => {
      ownerDocument.querySelectorAll('input,textarea,select').forEach(field => {
        if (getFiberCurrentPropsFromNode(field as any) && wasChanged(field)) {
          queueChangeEvent(field);
        }
      });
      replayChangeEvents();
    });
  }
}

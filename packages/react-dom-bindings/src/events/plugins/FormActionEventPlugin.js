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
import type {FormStatus} from 'react-dom-bindings/src/shared/ReactDOMFormActions';

import {getFiberCurrentPropsFromNode} from '../../client/ReactDOMComponentTree';
import {startHostTransition} from 'react-reconciler/src/ReactFiberReconciler';
import {didCurrentEventScheduleTransition} from 'react-reconciler/src/ReactFiberRootScheduler';
import sanitizeURL from 'react-dom-bindings/src/shared/sanitizeURL';
import {checkAttributeStringCoercion} from 'shared/CheckStringCoercion';

import {HostPortal} from 'react-reconciler/src/ReactWorkTags';
import {IS_CAPTURE_PHASE} from '../EventSystemFlags';
import {SyntheticEvent} from '../SyntheticEvent';

function coerceFormActionProp(
  actionProp: mixed,
): string | (FormData => void | Promise<void>) | null {
  // This should match the logic in ReactDOMComponent
  if (
    actionProp == null ||
    typeof actionProp === 'symbol' ||
    typeof actionProp === 'boolean'
  ) {
    return null;
  } else if (typeof actionProp === 'function') {
    return actionProp as any;
  } else {
    if (__DEV__) {
      checkAttributeStringCoercion(actionProp, 'action');
    }
    return sanitizeURL(actionProp) as any;
  }
}

function createFormData(
  form: HTMLFormElement,
  submitter: null | void | HTMLInputElement | HTMLButtonElement,
): FormData {
  return new FormData(
    form,
    // If a submit handler removed the button, it's no longer part of the form.
    // Browsers submit the other fields then, but the constructor would throw.
    submitter && submitter.form === form ? submitter : null,
  );
}

function getMethod(
  form: HTMLFormElement,
  submitter: null | void | HTMLInputElement | HTMLButtonElement,
): string {
  if (submitter) {
    // The server adds the attribute to buttons with a Server Action.
    const props: any = getFiberCurrentPropsFromNode(submitter);
    const formMethod = submitter.getAttribute('formmethod');
    if (formMethod != null && (!props || props.formMethod != null)) {
      const method = formMethod.toLowerCase();
      return method === 'post' || method === 'dialog' ? method : 'get';
    }
  }
  // A field can have the name "method", and form.method would be that field.
  return Reflect.get(HTMLFormElement.prototype, 'method', form);
}

function createPendingStatus(
  form: HTMLFormElement,
  submitter: null | void | HTMLInputElement | HTMLButtonElement,
  formData: FormData,
  action: FormStatus['action'],
): FormStatus {
  const pendingStatus: FormStatus = {
    pending: true,
    data: formData,
    method: getMethod(form, submitter),
    action,
  };
  if (__DEV__) {
    Object.freeze(pendingStatus);
  }
  return pendingStatus;
}

// Whether something prevented the event that counts for the action. Without a portal,
// that's what the browser says.
function isActionPrevented(nativeEvent: any): boolean {
  const isPrevented = nativeEvent._reactIsActionPrevented;
  return isPrevented === undefined ? nativeEvent.defaultPrevented : isPrevented;
}

// In React, a form in a portal is inside of the elements around the portal, but not in the
// page. An outer form that calls preventDefault() only means its own submissions. So
// the action ignores that, unless something in the portal prevents the event too.
function ignorePreventedOutsideOfPortal(
  dispatchQueue: DispatchQueue,
  formInst: Fiber,
  nativeEvent: any,
): void {
  if (
    // Usually, only the form itself has a listener.
    dispatchQueue.every(({listeners}) =>
      listeners.every(({instance}) => instance === formInst),
    )
  ) {
    return;
  }
  let parent: null | Fiber = formInst;
  while (parent !== null && parent.tag !== HostPortal) {
    parent = parent.return;
  }
  if (parent === null) {
    return;
  }
  const outside: Set<null | Fiber> = new Set();
  while (parent !== null) {
    outside.add(parent);
    parent = parent.return;
  }
  dispatchQueue.forEach(({listeners}) =>
    listeners.forEach(dispatchListener => {
      const listener = dispatchListener.listener;
      if (outside.has(dispatchListener.instance)) {
        dispatchListener.listener = event => {
          const wasPrevented = isActionPrevented(nativeEvent);
          try {
            listener(event);
          } finally {
            if (!wasPrevented && nativeEvent.defaultPrevented) {
              nativeEvent._reactIsActionPrevented = false;
              // The browser doesn't tell if it's called again.
              nativeEvent.preventDefault = () => {
                nativeEvent._reactIsActionPrevented = true;
              };
            }
          }
        };
      }
    }),
  );
}

/**
 * This plugin invokes action functions on forms, inputs and buttons if
 * the form doesn't prevent default.
 */
function extractEvents(
  dispatchQueue: DispatchQueue,
  domEventName: DOMEventName,
  maybeTargetInst: null | Fiber,
  nativeEvent: AnyNativeEvent,
  nativeEventTarget: null | EventTarget,
  eventSystemFlags: EventSystemFlags,
  targetContainer: EventTarget,
) {
  if (domEventName !== 'submit') {
    return;
  }
  if (!maybeTargetInst || maybeTargetInst.stateNode !== nativeEventTarget) {
    // If we're inside a parent root that itself is a parent of this root, then
    // its deepest target won't be the actual form that's being submitted.
    return;
  }
  const isCapturePhase = (eventSystemFlags & IS_CAPTURE_PHASE) !== 0;
  if (isCapturePhase && dispatchQueue.length === 0) {
    return;
  }
  const formInst = maybeTargetInst;
  const form: HTMLFormElement = nativeEventTarget as any;
  let action = coerceFormActionProp(
    (getFiberCurrentPropsFromNode(form) as any).action,
  );
  let submitter: null | void | HTMLInputElement | HTMLButtonElement = (
    nativeEvent as any
  ).submitter;
  const clickedButton = submitter;
  let submitterAction;
  if (submitter) {
    const submitterProps = getFiberCurrentPropsFromNode(submitter);
    submitterAction = submitterProps
      ? coerceFormActionProp((submitterProps as any).formAction)
      : // The built-in Flow type is ?string, wider than the spec
        (submitter.getAttribute('formAction') as any as string | null);
    if (submitterAction !== null) {
      // The submitter overrides the form action.
      action = submitterAction;
      // If the action is a function, we don't want to pass its name
      // value to the FormData since it's controlled by the server.
      submitter = null;
    }
  }

  if (typeof action === 'function') {
    ignorePreventedOutsideOfPortal(dispatchQueue, formInst, nativeEvent);
  }
  if (isCapturePhase) {
    return;
  }

  const event = new SyntheticEvent(
    'action',
    'action',
    null,
    nativeEvent,
    nativeEventTarget,
  );

  function submitForm() {
    if (isActionPrevented(nativeEvent)) {
      // An earlier event prevented form submission. If a transition update was
      // also scheduled, we should trigger a pending form status — even if
      // no action function was provided.
      if (didCurrentEventScheduleTransition()) {
        // We're going to set the pending form status, but because the submission
        // was prevented, we should not fire the action function.
        const formData = createFormData(form, submitter);
        startHostTransition(
          formInst,
          createPendingStatus(form, clickedButton, formData, action),
          // Pass `null` as the action
          // TODO: Consider splitting up startHostTransition into two separate
          // functions, one that sets the form status and one that invokes
          // the action.
          null,
          formData,
        );
      } else {
        // No earlier event scheduled a transition. Exit without setting a
        // pending form status.
      }
    } else if (typeof action === 'function') {
      // A form action was provided. Prevent native navigation.
      event.preventDefault();

      // Dispatch the action and set a pending form status.
      const formData = createFormData(form, submitter);
      startHostTransition(
        formInst,
        createPendingStatus(form, clickedButton, formData, action),
        action,
        formData,
      );
    } else {
      // No earlier event prevented the default submission, and no action was
      // provided. Exit without setting a pending form status.
    }
  }

  dispatchQueue.push({
    event,
    listeners: [
      {
        instance: null,
        listener: submitForm,
        currentTarget: form,
      },
    ],
  });
}

export {extractEvents};

export function dispatchReplayedFormAction(
  form: HTMLFormElement,
  clickedButton: null | void | HTMLInputElement | HTMLButtonElement,
  action: FormData => void | Promise<void>,
  formData: FormData,
  formInst: Fiber,
): void {
  startHostTransition(
    formInst,
    createPendingStatus(form, clickedButton, formData, action),
    action,
    formData,
  );
}

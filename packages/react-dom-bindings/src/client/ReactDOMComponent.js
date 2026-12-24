/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {HostContext, HostContextDev} from './ReactFiberConfigDOM';

import {HostContextNamespaceNone} from './ReactFiberConfigDOM';

import {
  registrationNames,
  possibleRegistrationNames,
} from '../events/EventRegistry';

import {checkHtmlStringCoercion} from 'shared/CheckStringCoercion';
import {checkAttributeStringCoercion} from 'shared/CheckStringCoercion';
import {checkControlledValueProps} from '../shared/ReactControlledValuePropTypes';

import {
  getValueForAttribute,
  isAttributeValue,
  getValueForAttributeOnCustomComponent,
  setValueForPropertyOnCustomComponent,
  setValueForKnownAttribute,
  setValueForAttribute,
  setValueForNamespacedAttribute,
} from './DOMPropertyOperations';
import {
  validateInputProps,
  initInput,
  updateInput,
  restoreControlledInputState,
  toChecked,
} from './ReactDOMInput';
import {isCheckable, resetTrackedValue} from './inputValueTracking';
import {getFiberCurrentPropsFromNode} from './ReactDOMComponentTree';
import {validateOptionProps} from './ReactDOMOption';
import {validateSelectProps, initSelect, updateSelect} from './ReactDOMSelect';
import {
  validateTextareaProps,
  initTextarea,
  updateTextarea,
} from './ReactDOMTextarea';
import {clearSrcObject, setSrcObject} from './ReactDOMSrcObject';
import {validateTextNesting} from './validateDOMNesting';
import {isTranslation} from './ReactDOMChangedOutside';
import {waitForDefinition} from './ReactDOMLateCustomElements';
import {rememberFocusOfEditor} from './ReactInputSelection';
import setTextContent, {setScriptText} from './setTextContent';
import {
  createDangerousStringForStyles,
  setValueForStyles,
} from './CSSPropertyOperations';
import {SVG_NAMESPACE, MATH_NAMESPACE} from './DOMNamespaces';
import isAttributeNameSafe from '../shared/isAttributeNameSafe';
import isCustomElement from '../shared/isCustomElement';
import getAttributeAlias from '../shared/getAttributeAlias';
import possibleStandardNames from '../shared/possibleStandardNames';
import {validateProperties as validateARIAProperties} from '../shared/ReactDOMInvalidARIAHook';
import {validateProperties as validateInputProperties} from '../shared/ReactDOMNullInputValuePropHook';
import {validateProperties as validateUnknownProperties} from '../shared/ReactDOMUnknownPropertyHook';
import sanitizeURL from '../shared/sanitizeURL';

import hasOwnProperty from 'shared/hasOwnProperty';
import noop from 'shared/noop';

import {trackHostMutation} from 'react-reconciler/src/ReactFiberMutationTracking';

import {
  enableHydrationChangeEvent,
  enableScrollEndPolyfill,
  enableSrcObject,
  enableViewTransitionParentEnterExit,
} from 'shared/ReactFeatureFlags';
import {
  listenToLateEvent,
  listenToNonDelegatedEvent,
  listenToNonDelegatedEventsOfTag,
} from '../events/DOMPluginEventSystem';

let didWarnControlledToUncontrolled = false;
let didWarnUncontrolledToControlled = false;
let didWarnFormActionType = false;
let didWarnFormActionName = false;
let didWarnFormActionTarget = false;
let didWarnFormActionMethod = false;
let didWarnForNewBooleanPropsWithEmptyValue: {[string]: boolean};
let didWarnPopoverTargetObject = false;
if (__DEV__) {
  didWarnForNewBooleanPropsWithEmptyValue = {};
}

function validatePropertiesInDevelopment(type: string, props: any) {
  if (__DEV__) {
    validateARIAProperties(type, props);
    validateInputProperties(type, props);
    validateUnknownProperties(type, props, {
      registrationNames,
      possibleRegistrationNames,
    });
    if (
      props.contentEditable &&
      !props.suppressContentEditableWarning &&
      props.children != null
    ) {
      console.error(
        'A component is `contentEditable` and contains `children` managed by ' +
          'React. It is now your responsibility to guarantee that none of ' +
          'those nodes are unexpectedly modified or duplicated. This is ' +
          'probably not intentional.',
      );
    }
  }
}

function validateFormActionInDevelopment(
  tag: string,
  key: string,
  value: mixed,
  props: any,
) {
  if (__DEV__) {
    if (value == null) {
      return;
    }
    if (tag === 'form') {
      if (key === 'formAction') {
        console.error(
          'You can only pass the formAction prop to <input> or <button>. Use the action prop on <form>.',
        );
      } else if (typeof value === 'function') {
        if (
          (props.encType != null || props.method != null) &&
          !didWarnFormActionMethod
        ) {
          didWarnFormActionMethod = true;
          console.error(
            'Cannot specify a encType or method for a form that specifies a ' +
              'function as the action. React provides those automatically. ' +
              'They will get overridden.',
          );
        }
        if (props.target != null && !didWarnFormActionTarget) {
          didWarnFormActionTarget = true;
          console.error(
            'Cannot specify a target for a form that specifies a function as the action. ' +
              'The function will always be executed in the same window.',
          );
        }
      }
    } else if (tag === 'input' || tag === 'button') {
      if (key === 'action') {
        console.error(
          'You can only pass the action prop to <form>. Use the formAction prop on <input> or <button>.',
        );
      } else if (
        tag === 'input' &&
        props.type !== 'submit' &&
        props.type !== 'image' &&
        !didWarnFormActionType
      ) {
        didWarnFormActionType = true;
        console.error(
          'An input can only specify a formAction along with type="submit" or type="image".',
        );
      } else if (
        tag === 'button' &&
        props.type != null &&
        props.type !== 'submit' &&
        !didWarnFormActionType
      ) {
        didWarnFormActionType = true;
        console.error(
          'A button can only specify a formAction along with type="submit" or no type.',
        );
      } else if (typeof value === 'function') {
        // Function form actions cannot control the form properties
        if (props.name != null && !didWarnFormActionName) {
          didWarnFormActionName = true;
          console.error(
            'Cannot specify a "name" prop for a button that specifies a function as a formAction. ' +
              'React needs it to encode which action should be invoked. It will get overridden.',
          );
        }
        if (
          (props.formEncType != null || props.formMethod != null) &&
          !didWarnFormActionMethod
        ) {
          didWarnFormActionMethod = true;
          console.error(
            'Cannot specify a formEncType or formMethod for a button that specifies a ' +
              'function as a formAction. React provides those automatically. They will get overridden.',
          );
        }
        if (props.formTarget != null && !didWarnFormActionTarget) {
          didWarnFormActionTarget = true;
          console.error(
            'Cannot specify a formTarget for a button that specifies a function as a formAction. ' +
              'The function will always be executed in the same window.',
          );
        }
      }
    } else {
      if (key === 'action') {
        console.error('You can only pass the action prop to <form>.');
      } else {
        console.error(
          'You can only pass the formAction prop to <input> or <button>.',
        );
      }
    }
  }
}

function warnForPropDifference(
  propName: string,
  serverValue: mixed,
  clientValue: mixed,
  serverDifferences: {[propName: string]: mixed},
): void {
  if (__DEV__) {
    if (serverValue === clientValue) {
      return;
    }
    const normalizedClientValue =
      normalizeMarkupForTextOrAttribute(clientValue);
    const normalizedServerValue =
      normalizeMarkupForTextOrAttribute(serverValue);
    if (normalizedServerValue === normalizedClientValue) {
      return;
    }

    serverDifferences[propName] = serverValue;
  }
}

function hasViewTransition(htmlElement: HTMLElement): boolean {
  return !!(
    htmlElement.getAttribute('vt-share') ||
    htmlElement.getAttribute('vt-exit') ||
    htmlElement.getAttribute('vt-enter') ||
    htmlElement.getAttribute('vt-update') ||
    (enableViewTransitionParentEnterExit &&
      (htmlElement.getAttribute('vt-parent-enter') ||
        htmlElement.getAttribute('vt-parent-exit')))
  );
}

function isExpectedViewTransitionName(htmlElement: HTMLElement): boolean {
  if (!hasViewTransition(htmlElement)) {
    // We didn't expect to see a view transition name applied.
    return false;
  }
  const expectedVtName = htmlElement.getAttribute('vt-name');
  const actualVtName: string = (htmlElement.style as any)[
    'view-transition-name'
  ];
  if (expectedVtName) {
    return expectedVtName === actualVtName;
  } else {
    // Auto-generated name.
    // TODO: If Fizz starts applying a prefix to this name, we need to consider that.
    return actualVtName.startsWith('_T_');
  }
}

// We hid the HTML of a boundary while one around it showed its fallback. That changed how
// the style attribute is written, so it can't be compared anymore, also if it's shown again.
function wasHiddenBeforeHydration(domElement: any): boolean {
  return domElement._stashedDisplay !== undefined;
}

function warnForExtraAttributes(
  domElement: Element,
  attributeNames: Set<string>,
  serverDifferences: {[propName: string]: mixed},
) {
  if (__DEV__) {
    attributeNames.forEach(function (attributeName) {
      if (attributeName === 'style') {
        if (
          domElement.getAttribute(attributeName) === '' ||
          wasHiddenBeforeHydration(domElement)
        ) {
          // Skip empty style. It's fine.
          return;
        }
        const htmlElement = domElement as any as HTMLElement;
        const style = htmlElement.style;
        const isOnlyVTStyles =
          (style.length === 1 && style[0] === 'view-transition-name') ||
          (style.length === 2 &&
            style[0] === 'view-transition-class' &&
            style[1] === 'view-transition-name');
        if (isOnlyVTStyles && isExpectedViewTransitionName(htmlElement)) {
          // If the only extra style was the view-transition-name that we applied from the Fizz
          // runtime, then we should ignore it.
        } else {
          serverDifferences.style = getStylesObjectFromElement(domElement);
        }
      } else {
        serverDifferences[getPropNameFromAttributeName(attributeName)] =
          domElement.getAttribute(attributeName);
      }
    });
  }
}

function warnForInvalidEventListener(registrationName: string, listener: any) {
  if (__DEV__) {
    if (listener === false) {
      console.error(
        'Expected `%s` listener to be a function, instead got `false`.\n\n' +
          'If you used to conditionally omit it with %s={condition && value}, ' +
          'pass %s={condition ? value : undefined} instead.',
        registrationName,
        registrationName,
        registrationName,
      );
    } else {
      console.error(
        'Expected `%s` listener to be a function, instead got a value of `%s` type.',
        registrationName,
        typeof listener,
      );
    }
  }
}

// Parse the HTML and read it back to normalize the HTML string so that it
// can be used for comparison.
function normalizeHTML(parent: Element, html: string) {
  if (__DEV__) {
    // We could have created a separate document here to avoid
    // re-initializing custom elements if they exist. But this breaks
    // how <noscript> is being handled. So we use the same document.
    // See the discussion in https://github.com/react/react/pull/11157.
    const testElement =
      parent.namespaceURI === MATH_NAMESPACE ||
      parent.namespaceURI === SVG_NAMESPACE
        ? parent.ownerDocument.createElementNS(
            parent.namespaceURI as any,
            parent.tagName,
          )
        : parent.ownerDocument.createElement(parent.tagName);
    testElement.innerHTML = html;
    return testElement.innerHTML;
  }
}

// HTML parsing normalizes CR and CRLF to LF.
// It also can turn \u0000 into \uFFFD inside attributes.
// https://www.w3.org/TR/html5/single-page.html#preprocessing-the-input-stream
// If we have a mismatch, it might be caused by that.
// We will still patch up in this case but not fire the warning.
const NORMALIZE_NEWLINES_REGEX = /\r\n?/g;
const NORMALIZE_NULL_AND_REPLACEMENT_REGEX = /\u0000|\uFFFD/g;

function normalizeMarkupForTextOrAttribute(markup: mixed): string {
  if (__DEV__) {
    checkHtmlStringCoercion(markup);
  }
  const markupString =
    typeof markup === 'string' ? markup : '' + (markup as any);
  return markupString
    .replace(NORMALIZE_NEWLINES_REGEX, '\n')
    .replace(NORMALIZE_NULL_AND_REPLACEMENT_REGEX, '');
}

function checkForUnmatchedText(
  serverText: string,
  clientText: string | number | bigint,
) {
  const normalizedClientText = normalizeMarkupForTextOrAttribute(clientText);
  const normalizedServerText = normalizeMarkupForTextOrAttribute(serverText);
  if (normalizedServerText === normalizedClientText) {
    return true;
  }
  return false;
}

export function trapClickOnNonInteractiveElement(node: HTMLElement) {
  // Mobile Safari does not fire properly bubble click events on
  // non-interactive elements, which means delegated click listeners do not
  // fire. The workaround for this bug involves attaching an empty click
  // listener on the target node.
  // https://www.quirksmode.org/blog/archives/2010/09/click_event_del.html
  // Just set it using the onclick property so that we don't have to manage any
  // bookkeeping for it. HostSingleton release clears the property only if it
  // still points to this noop.
  // TODO: Only do this for the relevant Safaris maybe?
  node.onclick = noop;
}

export function clearClickListener(node: HTMLElement) {
  if (node.onclick === noop) {
    node.onclick = null;
  }
}

const xlinkNamespace = 'http://www.w3.org/1999/xlink';
const xmlNamespace = 'http://www.w3.org/XML/1998/namespace';

// Props that accept `true` and `false` as values, but not functions or symbols.
function isTruthyValue(value: any): any {
  return value && typeof value !== 'function' && typeof value !== 'symbol';
}

// Built-in props that do anything else than to set the attribute with their name, or the one
// that getAttributeAlias knows. A switch with all of these names would compare each other
// prop with every one of them.
const IgnoredProp = 0;
const TabIndexProp = 1;
const ControlProp = 2;
const InputProp = 3;
const SelectedProp = 4;
const BooleanPropertyProp = 5;
const AutoFocusProp = 6;
const DataProp = 7;
const SrcProp = 8;
const HrefProp = 9;
const ActionProp = 10;
const EnumeratedProp = 11;
const BooleanProp = 12;
const OverloadedBooleanProp = 13;
const NumberProp = 14;
const XlinkHrefProp = 15;
const XlinkProp = 16;
const XmlProp = 17;

const propKinds: Map<string, number> = new Map();
// In the order of the numbers above.
[
  'suppressContentEditableWarning suppressHydrationWarning innerHTML innerText textContent ref',
  'tabIndex',
  'value defaultValue checked defaultChecked',
  'name type',
  'selected',
  'multiple muted',
  'autoFocus',
  'data',
  'src',
  'href',
  'action formAction',
  'contentEditable spellCheck draggable autoReverse externalResourcesRequired focusable ' +
    'preserveAlpha',
  'credentialless inert allowFullScreen async autoPlay controls default defer disabled ' +
    'disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule ' +
    'noValidate open playsInline readOnly required reversed scoped seamless itemScope',
  'capture download',
  'cols rows size span rowSpan start',
  'xlinkHref',
  'xlinkActuate xlinkArcrole xlinkRole xlinkShow xlinkTitle xlinkType',
  'xmlBase xmlLang xmlSpace',
].forEach((names, kind) =>
  names.split(' ').forEach(name => propKinds.set(name, kind)),
);

// Text updates don't need the attribute and event handling in setProp.
function setChildren(
  domElement: Element,
  tag: string,
  value: mixed,
  isCustom: boolean,
): void {
  if (value != null) {
    validateNoContent(tag);
  }
  if (tag === 'textarea') {
    // Only the initial children are used, by initTextarea.
    return;
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint'
  ) {
    // $FlowFixMe[unsafe-addition] Flow doesn't want us to use `+` operator with string and bigint
    const text = '' + value;
    if (__DEV__) {
      if (!isCustom) {
        validateTextNesting(text, tag, false);
      }
    }
    if (tag === 'script') {
      setScriptText(domElement, text);
    } else if (tag !== 'body') {
      rememberFocusOfEditor();
      setTextContent(domElement, text);
    }
    trackHostMutation();
  }
}

// Sets a prop that has the same meaning on built-in and on custom elements.
function setProp(
  domElement: Element,
  tag: string,
  key: string,
  value: mixed,
  props: any,
  prevValue: mixed,
  isCustom: boolean,
): void {
  switch (key) {
    case 'children':
      setChildren(domElement, tag, value, isCustom);
      return;
    case 'className':
    case 'id':
    case 'title':
    case 'role':
    case 'alt':
    case 'lang':
    case 'dir':
    case 'placeholder':
    case 'width':
    case 'height':
    case 'viewBox':
    case 'd':
      if (isCustom) {
        setValueForPropertyOnCustomComponent(domElement, key, value);
        return;
      }
      setValueForKnownAttribute(
        domElement,
        key === 'className' ? 'class' : key,
        value,
      );
      break;
    case 'dangerouslySetInnerHTML': {
      if (value != null) {
        validateNoContent(tag);
        if (tag === 'textarea') {
          // TODO: Do we really need a special error message for this. It's also pretty blunt.
          throw new Error(
            '`dangerouslySetInnerHTML` does not make sense on <textarea>.',
          );
        }
        if (typeof value !== 'object' || !('__html' in value)) {
          throw new Error(
            '`props.dangerouslySetInnerHTML` must be in the form `{__html: ...}`. ' +
              'Please visit https://react.dev/link/dangerously-set-inner-html ' +
              'for more information.',
          );
        }
        const nextHtml: any = value.__html;
        if (nextHtml != null) {
          if (props.children != null) {
            throw new Error(
              'Can only set one of `children` or `props.dangerouslySetInnerHTML`.',
            );
          }
          const lastHtml: any =
            prevValue != null ? (prevValue as any).__html : undefined;
          if (lastHtml !== nextHtml) {
            domElement.innerHTML = nextHtml;
          }
        }
      }
      break;
    }
    case 'style': {
      setValueForStyles(domElement, value, prevValue);
      return;
    }
    case 'popover':
      listenToNonDelegatedEvent('beforetoggle', domElement);
      listenToNonDelegatedEvent('toggle', domElement);
    // Fallthrough
    default: {
      if (key[0] === 'o') {
        switch (key) {
          case 'onClick':
          case 'onMouseEnter':
          case 'onMouseLeave':
          case 'onPointerEnter':
          case 'onPointerLeave':
          case 'onScroll':
          case 'onScrollEnd': {
            if (value != null) {
              if (__DEV__ && typeof value !== 'function') {
                warnForInvalidEventListener(key, value);
              }
              // It listens already if there was a handler before. Most handlers are new
              // in every render.
              if (prevValue == null) {
                listenForEventProp(domElement, tag, key);
              }
            }
            return;
          }
        }
        if (registrationNames[key] === true) {
          // React listens to it already.
          if (__DEV__ && value != null && typeof value !== 'function') {
            warnForInvalidEventListener(key, value);
          }
          return;
        }
      }
      if (isCustom && !registrationNames.hasOwnProperty(key)) {
        if (propKinds.get(key) === IgnoredProp) {
          return;
        }
        setValueForPropertyOnCustomComponent(domElement, key, value);
        // We track mutations inside this call.
        return;
      }
      if (
        isCustom ||
        (key.length > 2 &&
          (key[0] === 'o' || key[0] === 'O') &&
          (key[1] === 'n' || key[1] === 'N'))
      ) {
        if (value != null) {
          if (
            __DEV__ &&
            registrationNames.hasOwnProperty(key) &&
            typeof value !== 'function'
          ) {
            warnForInvalidEventListener(key, value);
          }
          if (prevValue == null) {
            listenToLateEvent(key, domElement);
          }
        }
        // Updating events doesn't affect the visuals.
        return;
      }
      setBuiltInProp(domElement, tag, key, value, props, prevValue);
      // We track mutations inside this call.
      return;
    }
  }
  // To avoid marking things as host mutations we do early returns above.
  trackHostMutation();
}

// Sets a prop that only exists on built-in elements.
function setBuiltInProp(
  domElement: Element,
  tag: string,
  key: string,
  value: any,
  props: any,
  prevValue: mixed,
): void {
  let attributeName = key;
  switch (propKinds.get(key)) {
    case IgnoredProp:
      return;
    case TabIndexProp:
      // This has to be case sensitive in SVG.
      setValueForKnownAttribute(domElement, 'tabindex', value);
      trackHostMutation();
      return;
    // The functions for each kind of form control set these together, after all
    // other props.
    case ControlProp:
      if (isControlValue(tag, key)) {
        // setChangedProps skips removed control values.
        trackHostMutation();
        return;
      }
      if (key === 'defaultValue' || key === 'defaultChecked') {
        // Reserved
        return;
      }
      if (key === 'value' && typeof value === 'boolean') {
        value = '' + (value as any);
      }
      break;
    case InputProp:
      if (tag === 'input') {
        trackHostMutation();
        return;
      }
      break;
    case SelectedProp:
      if (tag !== 'option') {
        break;
      }
      // TODO: Remove support for selected on option.
      (domElement as any).selected = isTruthyValue(value);
      if (props.hasOwnProperty(key)) {
        trackHostMutation();
      }
      return;
    // Note: `option.selected` is not updated if `select.multiple` is
    // disabled with `removeAttribute`. We have special logic for handling this.
    case BooleanPropertyProp:
      (domElement as any)[key] = isTruthyValue(value);
      trackHostMutation();
      return;
    case AutoFocusProp: {
      // We polyfill it separately on the client during commit.
      // We could have excluded it in the property list instead of
      // adding a special case here, but then it wouldn't be emitted
      // on server rendering (but we *do* want to emit it in SSR).
      updateAutoFocusAttribute(domElement, value);
      trackHostMutation();
      return;
    }
    // These attributes accept URLs. These must not allow javascript: URLS.
    case DataProp:
      if (tag !== 'object') {
        break;
      }
    // fallthrough
    case SrcProp: {
      if (enableSrcObject && typeof value === 'object' && value !== null) {
        // Some tags support object sources like Blob, File, MediaSource and MediaStream.
        if (tag === 'img' || tag === 'video' || tag === 'audio') {
          try {
            setSrcObject(domElement, tag, value);
            trackHostMutation();
            return;
          } catch (x) {
            // If URL.createObjectURL() errors, it was probably some other object type
            // that should be toString:ed instead, so we just fall-through to the normal
            // path.
          }
        } else {
          if (__DEV__) {
            try {
              // This should always error.
              URL.revokeObjectURL(URL.createObjectURL(value as any));
              if (tag === 'source') {
                console.error(
                  'Passing Blob, MediaSource or MediaStream to <source src> is not supported. ' +
                    'Pass it directly to <img src>, <video src> or <audio src> instead.',
                );
              } else {
                console.error(
                  'Passing Blob, MediaSource or MediaStream to <%s src> is not supported.',
                  tag,
                );
              }
            } catch (x) {}
          }
        }
      }
      if (enableSrcObject) {
        clearSrcObject(domElement);
      }
      // Fallthrough
    }
    case HrefProp: {
      if (
        value === '' &&
        // <a href=""> is fine for "reload" links.
        !(tag === 'a' && key === 'href')
      ) {
        if (__DEV__) {
          if (key === 'src') {
            console.error(
              'An empty string ("") was passed to the %s attribute. ' +
                'This may cause the browser to download the whole page again over the network. ' +
                'To fix this, either do not render the element at all ' +
                'or pass null to %s instead of an empty string.',
              key,
              key,
            );
          } else {
            console.error(
              'An empty string ("") was passed to the %s attribute. ' +
                'To fix this, either do not render the element at all ' +
                'or pass null to %s instead of an empty string.',
              key,
              key,
            );
          }
        }
        value = null;
      }
      setURLAttribute(domElement, key, value);
      return;
    }
    case ActionProp: {
      // TODO: Consider moving these special cases to the form, input and button tags.
      if (__DEV__) {
        validateFormActionInDevelopment(tag, key, value, props);
      }
      if (typeof value === 'function') {
        // Set a javascript URL that doesn't do anything. We don't expect this to be invoked
        // because we'll preventDefault, but it can happen if a form is manually submitted or
        // if someone calls stopPropagation before React gets the event.
        // If CSP is used to block javascript: URLs that's fine too. It just won't show this
        // error message but the URL will be logged.
        value =
          // eslint-disable-next-line no-script-url
          "javascript:throw new Error('" +
          'A React form was unexpectedly submitted. If you called form.submit() manually, ' +
          "consider using form.requestSubmit() instead. If you\\'re trying to use " +
          'event.stopPropagation() in a submit event handler, consider also calling ' +
          'event.preventDefault().' +
          "')";
        break;
      } else if (typeof prevValue === 'function') {
        // When we're switching off a Server Action that was originally hydrated.
        // The server control these fields during SSR that are now trailing.
        // The regular diffing doesn't apply since we compare against the previous props.
        // Instead, we need to force them to be set to whatever they should be now.
        // This would be a lot cleaner if we did this whole fork in the per-tag approach.
        // An input sets its name itself, because it could be a radio button now.
        (key === 'action'
          ? ['encType', 'method', 'target']
          : ['name', 'formEncType', 'formMethod', 'formTarget']
        ).forEach(name =>
          setBuiltInProp(domElement, tag, name, props[name], props, null),
        );
      }
      setURLAttribute(domElement, key, value);
      return;
    }
    case EnumeratedProp: {
      // Booleanish String
      // These are "enumerated" attributes that accept "true" and "false".
      // In React, we let users pass `true` and `false` even though technically
      // these aren't boolean attributes (they are coerced to strings).
      // The SVG attributes are case-sensitive. Since the HTML attributes are
      // insensitive they also work even though we canonically use lower case.
      if (typeof value === 'boolean') {
        value = '' + (value as any);
      }
      break;
    }
    case BooleanProp: {
      if (__DEV__) {
        if (
          value === '' &&
          (key === 'inert' || key === 'credentialless') &&
          !didWarnForNewBooleanPropsWithEmptyValue[key]
        ) {
          didWarnForNewBooleanPropsWithEmptyValue[key] = true;
          console.error(
            'Received an empty string for a boolean attribute `%s`. ' +
              'This will treat the attribute as if it were false. ' +
              'Either pass `false` to silence this warning, or ' +
              'pass `true` if you used an empty string in earlier versions of React to indicate this attribute is true.',
            key,
          );
        }
      }
      value = isTruthyValue(value) ? '' : null;
      break;
    }
    case OverloadedBooleanProp: {
      // An attribute that can be used as a flag as well as with a value.
      // When true, it should be present (set either to an empty string or its name).
      // When false, it should be omitted.
      // For any other value, should be present with that value.
      if (value === true) {
        value = '';
      }
      break;
    }
    case NumberProp: {
      // These are HTML attributes that must be numbers, and positive ones except
      // for the last two.
      if (
        typeof value !== 'symbol' &&
        (isNaN(value) || (key !== 'rowSpan' && key !== 'start' && value < 1))
      ) {
        value = null;
      } else if (typeof value === 'boolean') {
        value = '' + (value as any);
      }
      break;
    }
    case XlinkHrefProp:
      setURLAttribute(domElement, key, value);
      return;
    case XlinkProp:
      setValueForNamespacedAttribute(
        domElement,
        xlinkNamespace,
        'xlink:' + key.slice(5).toLowerCase(),
        value,
      );
      trackHostMutation();
      return;
    case XmlProp:
      setValueForNamespacedAttribute(
        domElement,
        xmlNamespace,
        'xml:' + key.slice(3).toLowerCase(),
        value,
      );
      trackHostMutation();
      return;
    default:
      if (__DEV__) {
        if (key === 'is' && prevValue != null) {
          console.error(
            'Cannot update the "is" prop after it has been initialized.',
          );
        }
        if (
          key === 'popoverTarget' &&
          !didWarnPopoverTargetObject &&
          value != null &&
          typeof value === 'object'
        ) {
          didWarnPopoverTargetObject = true;
          console.error(
            'The `popoverTarget` prop expects the ID of an Element as a string. Received %s instead.',
            value,
          );
        }
      }
      attributeName = getAttributeAlias(key);
  }
  setValueForAttribute(domElement, attributeName, value);
  trackHostMutation();
}

// Opening a dialog or a popover focuses the element in it that has this attribute. By
// then, it's too late for the focus() that React calls when the element mounts.
export function updateAutoFocusAttribute(
  domElement: Element,
  value: mixed,
): void {
  if (!isTruthyValue(value)) {
    domElement.removeAttribute('autofocus');
  } else if (domElement.closest('dialog,[popover]') !== null) {
    domElement.setAttribute('autofocus', '');
  }
}

// These must not allow javascript: URLS.
function setURLAttribute(domElement: Element, key: string, value: mixed): void {
  const name = key === 'xlinkHref' ? 'xlink:href' : key;
  if (!isAttributeValue(value)) {
    domElement.removeAttribute(name);
  } else {
    if (__DEV__) {
      checkAttributeStringCoercion(value, key);
    }
    const sanitizedValue = sanitizeURL(value) as any;
    if (key === 'xlinkHref') {
      domElement.setAttributeNS(xlinkNamespace, name, sanitizedValue);
    } else {
      domElement.setAttribute(name, sanitizedValue);
    }
  }
  trackHostMutation();
}

function listenForEventProp(
  domElement: Element,
  tag: string,
  key: string,
): void {
  switch (key) {
    case 'onClick':
      // Safari on iOS always sends the clicks of a button, and never those of a disabled one,
      // whether it has a listener or not. Setting this takes longer than the rest of what
      // hydrating a button does. Something else with role="button" still needs it.
      if (tag !== 'button') {
        // TODO: This cast may not be sound for SVG, MathML or custom elements.
        trapClickOnNonInteractiveElement(domElement as any as HTMLElement);
      }
      return;
    case 'onScrollEnd':
      listenToNonDelegatedEvent('scrollend', domElement);
      if (!enableScrollEndPolyfill) {
        return;
      }
    // Fallthrough, for use by the polyfill.
    case 'onScroll':
      listenToNonDelegatedEvent('scroll', domElement);
      return;
    default:
      listenToLateEvent(key, domElement);
  }
}

const voidElements: Set<string> = new Set(
  (
    'area base br col embed hr img input keygen link menuitem meta param source track ' +
    'wbr'
  ).split(' '),
);

function validateNoContent(tag: string): void {
  if (voidElements.has(tag)) {
    // TODO: Can we make this a DEV warning to avoid this deny list?
    throw new Error(
      `${tag} is a void element tag and must neither have \`children\` nor ` +
        'use `dangerouslySetInnerHTML`.',
    );
  }
}

// The functions for each kind of form control set these together, after all
// other props.
function isControlValue(tag: string, key: string): boolean {
  return key === 'value' || key === 'defaultValue'
    ? tag === 'input' || tag === 'textarea' || tag === 'select'
    : tag === 'input' && (key === 'checked' || key === 'defaultChecked');
}

// Sets everything that's different from the last props.
function setChangedProps(
  domElement: Element,
  tag: string,
  lastProps: Object,
  nextProps: Object,
  isCustom: boolean,
): void {
  for (const propKey in lastProps) {
    // Most props are still there. Read their values only in the loop below.
    if (
      // Reconciliation and ContentReset handle the removal of children.
      propKey === 'children' ||
      hasOwnProperty.call(nextProps, propKey) ||
      // If a value was removed, the control keeps what it has.
      isControlValue(tag, propKey)
    ) {
      continue;
    }
    const lastProp = lastProps[propKey];
    if (
      (isCustom ? lastProp !== undefined : lastProp != null) &&
      hasOwnProperty.call(lastProps, propKey)
    ) {
      setProp(
        domElement,
        tag,
        propKey,
        // Only custom elements can tell these apart.
        isCustom ? undefined : null,
        nextProps,
        lastProp,
        isCustom,
      );
    }
  }
  for (const propKey in nextProps) {
    const nextProp = nextProps[propKey];
    const lastProp = lastProps[propKey];
    if (
      nextProp !== lastProp &&
      (isCustom || nextProp != null || lastProp != null) &&
      hasOwnProperty.call(nextProps, propKey)
    ) {
      if (propKey === 'children') {
        setChildren(domElement, tag, nextProp, isCustom);
        continue;
      }
      // Existing React listeners read the latest handler from the props.
      if (
        typeof nextProp === 'function' &&
        lastProp != null &&
        registrationNames[propKey] === true
      ) {
        continue;
      }
      setProp(
        domElement,
        tag,
        propKey,
        nextProp,
        nextProps,
        lastProp,
        isCustom,
      );
    }
  }
}

// These only look at one prop at a time, so they come before the props are set.
function validateControlTypesInDevelopment(
  domElement: Element,
  tag: string,
  props: Object,
): void {
  if (__DEV__) {
    switch (tag) {
      case 'input':
      case 'select':
      case 'textarea':
        checkControlledValueProps(tag, props);
        break;
      case 'option':
        validateOptionProps(domElement, props);
        break;
    }
  }
}

// If one of the props throws, there are no warnings about how they're combined.
function validateControlInDevelopment(
  domElement: Element,
  tag: string,
  props: Object,
): void {
  if (__DEV__) {
    switch (tag) {
      case 'input':
        validateInputProps(domElement, props);
        break;
      case 'select':
        validateSelectProps(domElement, props);
        break;
      case 'textarea':
        validateTextareaProps(domElement, props);
        break;
    }
  }
}

export function setInitialProperties(
  domElement: Element,
  tag: string,
  props: Object,
): void {
  if (__DEV__) {
    validatePropertiesInDevelopment(tag, props);
    validateControlTypesInDevelopment(domElement, tag, props);
  }

  // TODO: Make sure that we check isMounted before firing any of these events.
  listenToNonDelegatedEventsOfTag(tag, domElement);
  const isCustom = isCustomElement(tag, props);
  for (const propKey in props) {
    const prop = props[propKey];
    if (
      (isCustom ? prop !== undefined : prop != null) &&
      hasOwnProperty.call(props, propKey) &&
      // setInitialImageSource sets these last.
      (tag !== 'img' || (propKey !== 'src' && propKey !== 'srcSet'))
    ) {
      setProp(domElement, tag, propKey, prop, props, undefined, isCustom);
    }
  }
  if (isCustom) {
    waitForDefinition(domElement);
  }
  if (__DEV__) {
    validateControlInDevelopment(domElement, tag, props);
  }

  switch (tag) {
    case 'input':
      initInput(domElement, props, false);
      break;
    case 'select':
      initSelect(domElement, props);
      break;
    case 'textarea':
      initTextarea(domElement, props);
      break;
  }
}

// The caller decides when an image can start to load. Safari (and possibly Firefox) begin
// fetching it as soon as the `src` or `srcSet` property is set. If we set these before
// other properties that can modify the request (such as crossorigin) or the resource fetch
// (such as sizes) then the browser will load the wrong thing or load more than one thing.
export function setInitialImageSource(domElement: Element, props: Object) {
  if (props.srcSet != null) {
    setBuiltInProp(domElement, 'img', 'srcSet', props.srcSet, props, null);
  }
  if (props.src != null) {
    setBuiltInProp(domElement, 'img', 'src', props.src, props, null);
  }
}

export type SingletonType = 'html' | 'head' | 'body';

const emptyProps = {};

export function clearSingletonProperties(
  domElement: Element,
  tag: SingletonType,
  props: Object,
): void {
  // Host singletons are limited to html, head, and body, so none of them needs
  // what updateProperties does after this.
  setChangedProps(domElement, tag, props, emptyProps, false);
}

function isControlled(props: Object): boolean {
  return props.type === 'checkbox' || props.type === 'radio'
    ? props.checked != null
    : props.value != null;
}

function validateControlledChangeInDevelopment(
  tag: string,
  lastProps: Object,
  nextProps: Object,
): void {
  if (__DEV__) {
    if (tag !== 'input' && tag !== 'textarea') {
      return;
    }
    const wasControlled = isControlled(lastProps);
    if (wasControlled === isControlled(nextProps)) {
      return;
    }
    if (wasControlled) {
      if (!didWarnControlledToUncontrolled) {
        didWarnControlledToUncontrolled = true;
        console.error(
          'A component is changing a controlled %s to be uncontrolled. ' +
            'This is likely caused by the value changing from a defined to ' +
            'undefined, which should not happen. ' +
            'Decide between using a controlled or uncontrolled %s ' +
            'element for the lifetime of the component. More info: https://react.dev/link/controlled-components',
          tag,
          tag,
        );
      }
    } else if (!didWarnUncontrolledToControlled) {
      didWarnUncontrolledToControlled = true;
      console.error(
        'A component is changing an uncontrolled %s to be controlled. ' +
          'This is likely caused by the value changing from undefined to ' +
          'a defined value, which should not happen. ' +
          'Decide between using a controlled or uncontrolled %s ' +
          'element for the lifetime of the component. More info: https://react.dev/link/controlled-components',
        tag,
        tag,
      );
    }
  }
}

export function updateProperties(
  domElement: Element,
  tag: string,
  lastProps: Object,
  nextProps: Object,
  isCustom: boolean,
): void {
  if (__DEV__) {
    validatePropertiesInDevelopment(tag, nextProps);
  }

  setChangedProps(domElement, tag, lastProps, nextProps, isCustom);
  validateControlledChangeInDevelopment(tag, lastProps, nextProps);

  switch (tag) {
    case 'input':
      // Update the wrapper around inputs *after* updating props. This has to
      // happen after updating the rest of props. Otherwise HTML5 input validations
      // raise warnings and prevent the new value from being assigned.
      updateInput(domElement, nextProps, lastProps);
      break;
    case 'select':
      // <select> value update needs to occur after <option> children
      // reconciliation
      updateSelect(domElement, nextProps, lastProps);
      break;
    case 'textarea':
      updateTextarea(domElement, nextProps, lastProps);
      break;
  }
}

function getPossibleStandardName(propName: string): string | null {
  if (__DEV__) {
    const lowerCasedName = propName.toLowerCase();
    if (!possibleStandardNames.hasOwnProperty(lowerCasedName)) {
      return null;
    }
    return possibleStandardNames[lowerCasedName] || null;
  }
  return null;
}

function getPropNameFromAttributeName(attrName: string): string {
  switch (attrName) {
    case 'class':
      return 'className';
    case 'for':
      return 'htmlFor';
    // TODO: The rest of the aliases.
    default:
      return attrName;
  }
}

export function getPropsFromElement(domElement: Element): Object {
  const serverDifferences: {[propName: string]: mixed} = {};
  const attributes = domElement.attributes;
  for (let i = 0; i < attributes.length; i++) {
    const attr = attributes[i];
    serverDifferences[getPropNameFromAttributeName(attr.name)] =
      attr.name.toLowerCase() === 'style'
        ? getStylesObjectFromElement(domElement)
        : attr.value;
  }
  return serverDifferences;
}

function getStylesObjectFromElement(domElement: Element): {
  [styleName: string]: string,
} {
  const serverValueInObjectForm: {[prop: string]: string} = {};
  const htmlElement: HTMLElement = domElement as any;
  const style = htmlElement.style;
  for (let i = 0; i < style.length; i++) {
    const styleName: string = style[i];
    // TODO: We should use the original prop value here if it is equivalent.
    // TODO: We could use the original client capitalization if the equivalent
    // other capitalization exists in the DOM.
    if (
      styleName === 'view-transition-name' &&
      isExpectedViewTransitionName(htmlElement)
    ) {
      // This is a view transition name added by the Fizz runtime, not the user's props.
    } else {
      serverValueInObjectForm[styleName] = style.getPropertyValue(styleName);
    }
  }
  return serverValueInObjectForm;
}

function diffHydratedStyles(
  domElement: Element,
  value: mixed,
  serverDifferences: {[propName: string]: mixed},
): void {
  if (value != null && typeof value !== 'object') {
    if (__DEV__) {
      console.error(
        'The `style` prop expects a mapping from style properties to values, ' +
          "not a string. For example, style={{marginRight: spacing + 'em'}} when " +
          'using JSX.',
      );
    }
    return;
  }
  if (wasHiddenBeforeHydration(domElement)) {
    return;
  }
  // First we compare the string form and see if it's equivalent.
  // This lets us bail out on anything that used to pass in this form.
  // It also lets us compare anything that's not parsed by this browser.
  const clientValue = createDangerousStringForStyles(value);
  const serverValue = domElement.getAttribute('style');

  if (serverValue === clientValue) {
    return;
  }
  const normalizedClientValue = normalizeMarkupForTextOrAttribute(clientValue);
  const normalizedServerValue = normalizeMarkupForTextOrAttribute(serverValue);
  if (normalizedServerValue === normalizedClientValue) {
    return;
  }

  if (
    // Trailing semi-colon means this was regenerated.
    normalizedServerValue[normalizedServerValue.length - 1] === ';' &&
    // TODO: Should we just ignore any style if the style as been manipulated?
    hasViewTransition(domElement as any)
  ) {
    // If this had a view transition we might have applied a view transition
    // name/class and removed it. If that happens, the style attribute gets
    // regenerated from the style object. This means we've lost the format
    // that we sent from the server and is unable to diff it. We just treat
    // it as passing even if it should be a mismatch in this edge case.
    return;
  }

  // Otherwise, we create the object from the DOM for the diff view.
  serverDifferences.style = getStylesObjectFromElement(domElement);
}

function hydrateAttribute(
  domElement: Element,
  propKey: string,
  attributeName: string,
  value: any,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue === null) {
    switch (typeof value) {
      case 'undefined':
      case 'function':
      case 'symbol':
      case 'boolean':
        return;
    }
  } else {
    if (value == null) {
      // We had an attribute but shouldn't have had one, so read it
      // for the error message.
    } else {
      switch (typeof value) {
        case 'function':
        case 'symbol':
        case 'boolean':
          break;
        default: {
          if (__DEV__) {
            checkAttributeStringCoercion(value, propKey);
          }
          // $FlowFixMe[invalid-compare]
          if (serverValue === '' + value) {
            return;
          }
        }
      }
    }
  }
  warnForPropDifference(propKey, serverValue, value, serverDifferences);
}

function hydrateBooleanAttribute(
  domElement: Element,
  propKey: string,
  attributeName: string,
  value: any,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue === null) {
    switch (typeof value) {
      case 'function':
      case 'symbol':
        return;
    }
    if (!value) {
      return;
    }
  } else {
    switch (typeof value) {
      case 'function':
      case 'symbol':
        break;
      default: {
        if (value) {
          // If this was a boolean, it doesn't matter what the value is
          // the fact that we have it is the same as the expected.
          // As long as it's positive.
          return;
        }
      }
    }
  }
  warnForPropDifference(propKey, serverValue, value, serverDifferences);
}

function hydrateOverloadedBooleanAttribute(
  domElement: Element,
  propKey: string,
  attributeName: string,
  value: any,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue === null) {
    switch (typeof value) {
      case 'undefined':
      case 'function':
      case 'symbol':
        return;
      default:
        // $FlowFixMe[invalid-compare]
        if (value === false) {
          return;
        }
    }
  } else {
    if (value == null) {
      // We had an attribute but shouldn't have had one, so read it
      // for the error message.
    } else {
      switch (typeof value) {
        case 'function':
        case 'symbol':
          break;
        case 'boolean':
          // $FlowFixMe[invalid-compare]
          if (value === true && serverValue === '') {
            return;
          }
          break;
        default: {
          if (__DEV__) {
            checkAttributeStringCoercion(value, propKey);
          }
          // $FlowFixMe[invalid-compare]
          if (serverValue === '' + value) {
            return;
          }
        }
      }
    }
  }
  warnForPropDifference(propKey, serverValue, value, serverDifferences);
}

function hydrateBooleanishAttribute(
  domElement: Element,
  propKey: string,
  attributeName: string,
  value: any,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue === null) {
    switch (typeof value) {
      case 'undefined':
      case 'function':
      case 'symbol':
        return;
    }
  } else {
    if (value == null) {
      // We had an attribute but shouldn't have had one, so read it
      // for the error message.
    } else {
      switch (typeof value) {
        case 'function':
        case 'symbol':
          break;
        default: {
          if (__DEV__) {
            checkAttributeStringCoercion(value, attributeName);
          }
          if (serverValue === '' + (value as any)) {
            return;
          }
        }
      }
    }
  }
  warnForPropDifference(propKey, serverValue, value, serverDifferences);
}

function hydrateNumericAttribute(
  domElement: Element,
  propKey: string,
  attributeName: string,
  value: any,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue === null) {
    switch (typeof value) {
      case 'undefined':
      case 'function':
      case 'symbol':
      case 'boolean':
        return;
      default:
        if (isNaN(value)) {
          return;
        }
    }
  } else {
    if (value == null) {
      // We had an attribute but shouldn't have had one, so read it
      // for the error message.
    } else {
      switch (typeof value) {
        case 'function':
        case 'symbol':
        case 'boolean':
          break;
        default: {
          if (isNaN(value)) {
            // We had an attribute but shouldn't have had one, so read it
            // for the error message.
            break;
          }
          if (__DEV__) {
            checkAttributeStringCoercion(value, propKey);
          }
          // $FlowFixMe[invalid-compare]
          if (serverValue === '' + value) {
            return;
          }
        }
      }
    }
  }
  warnForPropDifference(propKey, serverValue, value, serverDifferences);
}

function hydratePositiveNumericAttribute(
  domElement: Element,
  propKey: string,
  attributeName: string,
  value: any,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue === null) {
    switch (typeof value) {
      case 'undefined':
      case 'function':
      case 'symbol':
      case 'boolean':
        return;
      default:
        if (isNaN(value) || value < 1) {
          return;
        }
    }
  } else {
    if (value == null) {
      // We had an attribute but shouldn't have had one, so read it
      // for the error message.
    } else {
      switch (typeof value) {
        case 'function':
        case 'symbol':
        case 'boolean':
          break;
        default: {
          if (isNaN(value) || value < 1) {
            // We had an attribute but shouldn't have had one, so read it
            // for the error message.
            break;
          }
          if (__DEV__) {
            checkAttributeStringCoercion(value, propKey);
          }
          // $FlowFixMe[invalid-compare]
          if (serverValue === '' + value) {
            return;
          }
        }
      }
    }
  }
  warnForPropDifference(propKey, serverValue, value, serverDifferences);
}

function hydrateSanitizedAttribute(
  domElement: Element,
  propKey: string,
  attributeName: string,
  value: any,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue === null) {
    switch (typeof value) {
      case 'undefined':
      case 'function':
      case 'symbol':
      case 'boolean':
        return;
    }
  } else {
    if (value == null) {
      // We had an attribute but shouldn't have had one, so read it
      // for the error message.
    } else {
      switch (typeof value) {
        case 'function':
        case 'symbol':
        case 'boolean':
          break;
        default: {
          if (__DEV__) {
            checkAttributeStringCoercion(value, propKey);
          }
          const sanitizedValue = sanitizeURL('' + value);
          if (serverValue === sanitizedValue) {
            return;
          }
        }
      }
    }
  }
  warnForPropDifference(propKey, serverValue, value, serverDifferences);
}

function hydrateSrcObjectAttribute(
  domElement: Element,
  value: Blob,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
): void {
  const attributeName = 'src';
  extraAttributes.delete(attributeName);
  const serverValue = domElement.getAttribute(attributeName);
  if (serverValue != null && value != null) {
    const size = value.size;
    const type = value.type;
    if (typeof size === 'number' && typeof type === 'string') {
      if (serverValue.indexOf('data:' + type + ';base64,') === 0) {
        // For Blobs we don't bother reading the actual data but just diff by checking if
        // the byte length size of the Blob maches the length of the data url.
        const prefixLength = 5 + type.length + 8;
        let byteLength = ((serverValue.length - prefixLength) / 4) * 3;
        if (serverValue[serverValue.length - 1] === '=') {
          byteLength--;
        }
        if (serverValue[serverValue.length - 2] === '=') {
          byteLength--;
        }
        if (byteLength === size) {
          return;
        }
      }
    }
  }
  warnForPropDifference('src', serverValue, value, serverDifferences);
}

function diffHydratedCustomComponent(
  domElement: Element,
  tag: string,
  props: Object,
  hostContext: HostContext,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
) {
  for (const propKey in props) {
    if (!props.hasOwnProperty(propKey)) {
      continue;
    }
    const value = props[propKey];
    if (value == null) {
      continue;
    }
    if (registrationNames.hasOwnProperty(propKey)) {
      if (typeof value !== 'function') {
        warnForInvalidEventListener(propKey, value);
      }
      continue;
    }
    if (props.suppressHydrationWarning === true) {
      // Don't bother comparing. We're ignoring all these warnings.
      continue;
    }
    // Validate that the properties correspond to their expected values.
    switch (propKey) {
      case 'children': {
        if (
          (typeof value === 'string' || typeof value === 'number') &&
          !isTranslation(domElement.firstChild)
        ) {
          warnForPropDifference(
            'children',
            domElement.textContent,
            value,
            serverDifferences,
          );
        }
        continue;
      }
      // Checked above already
      case 'suppressContentEditableWarning':
      case 'suppressHydrationWarning':
      case 'defaultValue':
      case 'defaultChecked':
      case 'innerHTML':
      case 'ref':
        // Noop
        continue;
      case 'dangerouslySetInnerHTML':
        const serverHTML = domElement.innerHTML;
        const nextHtml = value ? value.__html : undefined;
        if (nextHtml != null) {
          const expectedHTML = normalizeHTML(domElement, nextHtml);
          warnForPropDifference(
            propKey,
            serverHTML,
            expectedHTML,
            serverDifferences,
          );
        }
        continue;
      case 'style':
        extraAttributes.delete(propKey);
        diffHydratedStyles(domElement, value, serverDifferences);
        continue;
      case 'offsetParent':
      case 'offsetTop':
      case 'offsetLeft':
      case 'offsetWidth':
      case 'offsetHeight':
      case 'isContentEditable':
      case 'outerText':
      case 'outerHTML':
        extraAttributes.delete(propKey.toLowerCase());
        if (__DEV__) {
          console.error(
            'Assignment to read-only property will result in a no-op: `%s`',
            propKey,
          );
        }
        continue;
      // Fall through
      case 'className':
        // className is a special cased property on the server to render as an attribute.
        extraAttributes.delete('class');
        const serverValue = getValueForAttributeOnCustomComponent(
          domElement,
          'class',
          value,
        );
        warnForPropDifference(
          'className',
          serverValue,
          value,
          serverDifferences,
        );
        continue;
      default: {
        // This is a DEV-only path
        const hostContextDev: HostContextDev = hostContext as any;
        const hostContextProd = hostContextDev.context;
        if (
          hostContextProd === HostContextNamespaceNone &&
          tag !== 'svg' &&
          tag !== 'math'
        ) {
          extraAttributes.delete(propKey.toLowerCase());
        } else {
          extraAttributes.delete(propKey);
        }
        const valueOnCustomComponent = getValueForAttributeOnCustomComponent(
          domElement,
          propKey,
          value,
        );
        warnForPropDifference(
          propKey,
          valueOnCustomComponent,
          value,
          serverDifferences,
        );
      }
    }
  }
}

// This is the exact URL string we expect that Fizz renders if we provide a function action.
// We use this for hydration warnings. It needs to be in sync with Fizz. Maybe makes sense
// as a shared module for that reason.
const EXPECTED_FORM_ACTION_URL =
  // eslint-disable-next-line no-script-url
  "javascript:throw new Error('React form unexpectedly submitted.')";

function diffHydratedGenericElement(
  domElement: Element,
  tag: string,
  props: Object,
  hostContext: HostContext,
  extraAttributes: Set<string>,
  serverDifferences: {[propName: string]: mixed},
) {
  for (const propKey in props) {
    if (!props.hasOwnProperty(propKey)) {
      continue;
    }
    const value = props[propKey];
    if (value == null) {
      continue;
    }
    if (registrationNames.hasOwnProperty(propKey)) {
      if (typeof value !== 'function') {
        warnForInvalidEventListener(propKey, value);
      }
      continue;
    }
    if (props.suppressHydrationWarning === true) {
      // Don't bother comparing. We're ignoring all these warnings.
      continue;
    }
    // Validate that the properties correspond to their expected values.
    switch (propKey) {
      case 'children': {
        if (
          tag !== 'noscript' &&
          (typeof value === 'string' || typeof value === 'number') &&
          !isTranslation(domElement.firstChild)
        ) {
          warnForPropDifference(
            'children',
            domElement.textContent,
            value,
            serverDifferences,
          );
        }
        continue;
      }
      // Checked above already
      case 'suppressContentEditableWarning':
      case 'suppressHydrationWarning':
      case 'value': // Controlled attributes are not validated
      case 'checked': // TODO: Only ignore them on controlled tags.
      case 'selected':
      case 'defaultValue':
      case 'innerHTML':
      case 'ref':
        // Noop
        continue;
      case 'dangerouslySetInnerHTML':
        const serverHTML = domElement.innerHTML;
        const nextHtml = value ? value.__html : undefined;
        if (nextHtml != null) {
          const expectedHTML = normalizeHTML(domElement, nextHtml);
          if (serverHTML !== expectedHTML) {
            serverDifferences[propKey] = {
              __html: serverHTML,
            };
          }
        }
        continue;
      case 'className':
        hydrateAttribute(
          domElement,
          propKey,
          'class',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'tabIndex':
        hydrateAttribute(
          domElement,
          propKey,
          'tabindex',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'style':
        extraAttributes.delete(propKey);
        diffHydratedStyles(domElement, value, serverDifferences);
        continue;
      case 'multiple': {
        extraAttributes.delete(propKey);
        const serverValue = (domElement as any).multiple;
        warnForPropDifference(propKey, serverValue, value, serverDifferences);
        continue;
      }
      case 'muted': {
        extraAttributes.delete(propKey);
        const serverValue = (domElement as any).muted;
        warnForPropDifference(propKey, serverValue, value, serverDifferences);
        continue;
      }
      case 'defaultChecked': {
        // This is the attribute, so it's the same if someone already clicked on it.
        const serverValue = (domElement as any).defaultChecked;
        const isChecked =
          !!value && typeof value !== 'function' && typeof value !== 'symbol';
        // `checked` wins over this, and isn't validated. Other elements don't have either.
        if (tag === 'input' && props.checked == null) {
          warnForPropDifference(
            propKey,
            serverValue,
            isChecked,
            serverDifferences,
          );
        }
        continue;
      }
      case 'autoFocus': {
        extraAttributes.delete('autofocus');
        const serverValue = (domElement as any).autofocus;
        warnForPropDifference(propKey, serverValue, value, serverDifferences);
        continue;
      }
      case 'data':
        if (tag !== 'object') {
          extraAttributes.delete(propKey);
          const serverValue = (domElement as any).getAttribute('data');
          warnForPropDifference(propKey, serverValue, value, serverDifferences);
          continue;
        }
      // fallthrough
      case 'src': {
        if (enableSrcObject && typeof value === 'object' && value !== null) {
          // Some tags support object sources like Blob, File, MediaSource and MediaStream.
          if (tag === 'img' || tag === 'video' || tag === 'audio') {
            try {
              // Test if this is a compatible object
              URL.revokeObjectURL(URL.createObjectURL(value as any));
              hydrateSrcObjectAttribute(
                domElement,
                value,
                extraAttributes,
                serverDifferences,
              );
              continue;
            } catch (x) {
              // If not, just fall through to the normal toString flow.
            }
          } else {
            if (__DEV__) {
              try {
                // This should always error.
                URL.revokeObjectURL(URL.createObjectURL(value as any));
                if (tag === 'source') {
                  console.error(
                    'Passing Blob, MediaSource or MediaStream to <source src> is not supported. ' +
                      'Pass it directly to <img src>, <video src> or <audio src> instead.',
                  );
                } else {
                  console.error(
                    'Passing Blob, MediaSource or MediaStream to <%s src> is not supported.',
                    tag,
                  );
                }
              } catch (x) {}
            }
          }
        }
        // Fallthrough
      }
      case 'href':
        if (
          value === '' &&
          // <a href=""> is fine for "reload" links.
          !(tag === 'a' && propKey === 'href') &&
          !(tag === 'object' && propKey === 'data')
        ) {
          if (__DEV__) {
            if (propKey === 'src') {
              console.error(
                'An empty string ("") was passed to the %s attribute. ' +
                  'This may cause the browser to download the whole page again over the network. ' +
                  'To fix this, either do not render the element at all ' +
                  'or pass null to %s instead of an empty string.',
                propKey,
                propKey,
              );
            } else {
              console.error(
                'An empty string ("") was passed to the %s attribute. ' +
                  'To fix this, either do not render the element at all ' +
                  'or pass null to %s instead of an empty string.',
                propKey,
                propKey,
              );
            }
          }
          continue;
        }
        hydrateSanitizedAttribute(
          domElement,
          propKey,
          propKey,
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'action':
      case 'formAction': {
        const serverValue = domElement.getAttribute(propKey);
        if (typeof value === 'function') {
          extraAttributes.delete(propKey.toLowerCase());
          // The server can set these extra properties to implement actions.
          // So we remove them from the extra attributes warnings.
          if (propKey === 'formAction') {
            extraAttributes.delete('name');
            extraAttributes.delete('formenctype');
            extraAttributes.delete('formmethod');
            extraAttributes.delete('formtarget');
          } else {
            extraAttributes.delete('enctype');
            extraAttributes.delete('method');
            extraAttributes.delete('target');
          }
          // Ideally we should be able to warn if the server value was not a function
          // however since the function can return any of these attributes any way it
          // wants as a custom progressive enhancement, there's nothing to compare to.
          // We can check if the function has the $FORM_ACTION property on the client
          // and if it's not, warn, but that's an unnecessary constraint that they
          // have to have the extra extension that doesn't do anything on the client.
          continue;
        } else if (serverValue === EXPECTED_FORM_ACTION_URL) {
          extraAttributes.delete(propKey.toLowerCase());
          warnForPropDifference(propKey, 'function', value, serverDifferences);
          continue;
        }
        hydrateSanitizedAttribute(
          domElement,
          propKey,
          propKey.toLowerCase(),
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'xlinkHref':
        hydrateSanitizedAttribute(
          domElement,
          propKey,
          'xlink:href',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'contentEditable': {
        // Lower-case Booleanish String
        hydrateBooleanishAttribute(
          domElement,
          propKey,
          'contenteditable',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'spellCheck': {
        // Lower-case Booleanish String
        hydrateBooleanishAttribute(
          domElement,
          propKey,
          'spellcheck',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'draggable':
      case 'autoReverse':
      case 'externalResourcesRequired':
      case 'focusable':
      case 'preserveAlpha': {
        // Case-sensitive Booleanish String
        hydrateBooleanishAttribute(
          domElement,
          propKey,
          propKey,
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'allowFullScreen':
      case 'async':
      case 'autoPlay':
      case 'controls':
      case 'default':
      case 'defer':
      case 'disabled':
      case 'disablePictureInPicture':
      case 'disableRemotePlayback':
      case 'formNoValidate':
      case 'hidden':
      case 'loop':
      case 'noModule':
      case 'noValidate':
      case 'open':
      case 'playsInline':
      case 'readOnly':
      case 'required':
      case 'reversed':
      case 'scoped':
      case 'seamless':
      case 'itemScope': {
        // Some of these need to be lower case to remove them from the extraAttributes list.
        hydrateBooleanAttribute(
          domElement,
          propKey,
          propKey.toLowerCase(),
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'capture':
      case 'download': {
        hydrateOverloadedBooleanAttribute(
          domElement,
          propKey,
          propKey,
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'cols':
      case 'rows':
      case 'size':
      case 'span': {
        hydratePositiveNumericAttribute(
          domElement,
          propKey,
          propKey,
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'rowSpan': {
        hydrateNumericAttribute(
          domElement,
          propKey,
          'rowspan',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'start': {
        hydrateNumericAttribute(
          domElement,
          propKey,
          propKey,
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      }
      case 'xHeight':
        hydrateAttribute(
          domElement,
          propKey,
          'x-height',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xlinkActuate':
        hydrateAttribute(
          domElement,
          propKey,
          'xlink:actuate',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xlinkArcrole':
        hydrateAttribute(
          domElement,
          propKey,
          'xlink:arcrole',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xlinkRole':
        hydrateAttribute(
          domElement,
          propKey,
          'xlink:role',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xlinkShow':
        hydrateAttribute(
          domElement,
          propKey,
          'xlink:show',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xlinkTitle':
        hydrateAttribute(
          domElement,
          propKey,
          'xlink:title',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xlinkType':
        hydrateAttribute(
          domElement,
          propKey,
          'xlink:type',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xmlBase':
        hydrateAttribute(
          domElement,
          propKey,
          'xml:base',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xmlLang':
        hydrateAttribute(
          domElement,
          propKey,
          'xml:lang',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'xmlSpace':
        hydrateAttribute(
          domElement,
          propKey,
          'xml:space',
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      case 'credentialless':
      case 'inert':
        if (__DEV__) {
          if (
            value === '' &&
            !didWarnForNewBooleanPropsWithEmptyValue[propKey]
          ) {
            didWarnForNewBooleanPropsWithEmptyValue[propKey] = true;
            console.error(
              'Received an empty string for a boolean attribute `%s`. ' +
                'This will treat the attribute as if it were false. ' +
                'Either pass `false` to silence this warning, or ' +
                'pass `true` if you used an empty string in earlier versions of React to indicate this attribute is true.',
              propKey,
            );
          }
        }
        hydrateBooleanAttribute(
          domElement,
          propKey,
          propKey,
          value,
          extraAttributes,
          serverDifferences,
        );
        continue;
      default: {
        if (
          // shouldIgnoreAttribute
          // We have already filtered out null/undefined and reserved words.
          propKey.length > 2 &&
          (propKey[0] === 'o' || propKey[0] === 'O') &&
          (propKey[1] === 'n' || propKey[1] === 'N')
        ) {
          continue;
        }
        const attributeName = getAttributeAlias(propKey);
        let isMismatchDueToBadCasing = false;

        // This is a DEV-only path
        const hostContextDev: HostContextDev = hostContext as any;
        const hostContextProd = hostContextDev.context;

        if (
          hostContextProd === HostContextNamespaceNone &&
          tag !== 'svg' &&
          tag !== 'math'
        ) {
          extraAttributes.delete(attributeName.toLowerCase());
        } else {
          const standardName = getPossibleStandardName(propKey);
          if (standardName !== null && standardName !== propKey) {
            // If an SVG prop is supplied with bad casing, it will
            // be successfully parsed from HTML, but will produce a mismatch
            // (and would be incorrectly rendered on the client).
            // However, we already warn about bad casing elsewhere.
            // So we'll skip the misleading extra mismatch warning in this case.
            isMismatchDueToBadCasing = true;
            extraAttributes.delete(standardName);
          }
          extraAttributes.delete(attributeName);
        }
        const serverValue = getValueForAttribute(
          domElement,
          attributeName,
          value,
        );
        if (!isMismatchDueToBadCasing) {
          warnForPropDifference(propKey, serverValue, value, serverDifferences);
        }
      }
    }
  }
}

export function hydrateProperties(
  domElement: Element,
  tag: string,
  props: Object,
  hostContext: HostContext,
): boolean {
  if (__DEV__) {
    validatePropertiesInDevelopment(tag, props);
    validateControlTypesInDevelopment(domElement, tag, props);
    validateControlInDevelopment(domElement, tag, props);
  }

  // TODO: Make sure that we check isMounted before firing any of these events.
  listenToNonDelegatedEventsOfTag(tag, domElement);
  // For input and textarea we current always set the value property at
  // post mount to force it to diverge from attributes. However, for
  // option and select we don't quite do the same thing and select
  // is not resilient to the DOM state changing so we don't do that here.
  // TODO: Consider not doing this for input and textarea.
  if (!enableHydrationChangeEvent) {
    if (tag === 'input') {
      initInput(domElement, props, true);
    } else if (tag === 'textarea') {
      initTextarea(domElement, props);
    }
  }

  const children = props.children;
  // For text content children we compare against textContent. This
  // might match additional HTML that is hidden when we read it using
  // textContent. E.g. "foo" will match "f<span>oo</span>" but that still
  // satisfies our requirement. Our requirement is not to produce perfect
  // HTML and attributes. Ideally we should preserve structure but it's
  // ok not to if the visible content is still enough to indicate what
  // even listeners these nodes might be wired up to.
  // TODO: Warn if there is more than a single textNode as a child.
  // TODO: Should we use domElement.firstChild.nodeValue to compare?
  if (
    typeof children === 'string' ||
    typeof children === 'number' ||
    typeof children === 'bigint'
  ) {
    if (
      // $FlowFixMe[unsafe-addition] Flow doesn't want us to use `+` operator with string and bigint
      domElement.textContent !== '' + children &&
      props.suppressHydrationWarning !== true &&
      // A browser that runs scripts doesn't parse what's in here. So a character
      // that the server escaped stays escaped, and nobody sees it.
      tag !== 'noscript' &&
      !checkForUnmatchedText(domElement.textContent, children) &&
      !isTranslation(domElement.firstChild)
    ) {
      return false;
    }
  }

  if (props.popover != null) {
    // We listen to this event in case to ensure emulated bubble
    // listeners still fire for the toggle event.
    listenToNonDelegatedEvent('beforetoggle', domElement);
    listenToNonDelegatedEvent('toggle', domElement);
  }

  for (const propKey in props) {
    // Only events have a name here. Looking at the letters of each prop takes longer.
    if (registrationNames[propKey] !== undefined && props[propKey] != null) {
      listenForEventProp(domElement, tag, propKey);
    }
  }

  return true;
}

// Sets what isn't in the HTML of a custom element: the listeners for its own events, and
// the properties that can't be sent as an attribute, or that are a string there. This
// happens in the same order as when it mounts.
/** @noinline */
export function hydrateCustomElement(
  domElement: Element,
  tag: string,
  props: Object,
): void {
  const element: any = domElement;
  for (const propKey in props) {
    const value = props[propKey];
    if (
      value === undefined ||
      propKey === 'children' ||
      propKey === 'dangerouslySetInnerHTML' ||
      propKey === 'style' ||
      !props.hasOwnProperty(propKey) ||
      registrationNames.hasOwnProperty(propKey) ||
      (typeof value === 'string' && isAttributeNameSafe(propKey))
    ) {
      continue;
    }
    if (typeof value !== 'function' || !propKey.startsWith('on')) {
      if (!(propKey in element)) {
        // It would become an attribute, and the server has already sent those.
        continue;
      }
      if (
        (value === null ||
          (value === false && typeof element[propKey] !== 'boolean')) &&
        propKey in HTMLElement.prototype
      ) {
        // Every element has this property, and the missing attribute already says it.
        // Setting it could turn this into text, such as slot="null" or title="false".
        continue;
      }
      if (
        (value === true ||
          typeof value === 'number' ||
          typeof value === 'bigint') &&
        Object.is(element[propKey], value)
      ) {
        // The element has read it from the attribute.
        continue;
      }
    }
    setProp(domElement, tag, propKey, value, props, undefined, true);
  }
  waitForDefinition(domElement);
}

export function diffHydratedProperties(
  domElement: Element,
  tag: string,
  props: Object,
  hostContext: HostContext,
): null | Object {
  const serverDifferences: {[propName: string]: mixed} = {};
  if (__DEV__) {
    const extraAttributes: Set<string> = new Set();
    // Unlike `attributes`, this doesn't create an object for each one.
    const attributeNames = domElement.getAttributeNames();
    for (let i = 0; i < attributeNames.length; i++) {
      const attributeName = attributeNames[i];
      switch (attributeName.toLowerCase()) {
        // Controlled attributes are not validated
        // TODO: Only ignore them on controlled tags.
        case 'value':
          break;
        case 'checked':
          break;
        case 'selected':
          break;
        case 'vt-name':
        case 'vt-update':
        case 'vt-enter':
        case 'vt-exit':
        case 'vt-share':
        case 'vt-parent-enter':
        case 'vt-parent-exit':
          // View Transition annotations are expected from the Server Runtime.
          // However, if they're also specified on the client and don't match
          // that's an error.
          break;
        // Fallthrough
        default:
          // Intentionally use the original name.
          // See discussion in https://github.com/react/react/pull/10676.
          extraAttributes.add(attributeName);
      }
    }
    if (isCustomElement(tag, props)) {
      diffHydratedCustomComponent(
        domElement,
        tag,
        props,
        hostContext,
        extraAttributes,
        serverDifferences,
      );
    } else {
      diffHydratedGenericElement(
        domElement,
        tag,
        props,
        hostContext,
        extraAttributes,
        serverDifferences,
      );
    }
    if (extraAttributes.size > 0 && props.suppressHydrationWarning !== true) {
      warnForExtraAttributes(domElement, extraAttributes, serverDifferences);
    }
  }
  if (Object.keys(serverDifferences).length === 0) {
    return null;
  }
  return serverDifferences;
}

// The text in the HTML, also if we hid it because a boundary around it shows its fallback.
function getServerText(textNode: any): string {
  return textNode._stashedText !== undefined
    ? textNode._stashedText
    : textNode.nodeValue;
}

export function hydrateText(
  textNode: Text,
  text: string,
  parentProps: null | Object,
): boolean {
  const serverText = getServerText(textNode);
  return (
    serverText === text ||
    (parentProps !== null && parentProps.suppressHydrationWarning === true) ||
    checkForUnmatchedText(serverText, text)
  );
}

export function diffHydratedText(textNode: Text, text: string): null | string {
  const serverText = getServerText(textNode);
  if (serverText === text) {
    return null;
  }
  const normalizedClientText = normalizeMarkupForTextOrAttribute(text);
  const normalizedServerText = normalizeMarkupForTextOrAttribute(serverText);
  if (normalizedServerText === normalizedClientText) {
    return null;
  }
  return serverText;
}

// Outputs that aren't part of their form during a reset, and their form attribute.
const detachedOutputs: Map<Element, null | string> = new Map();

/**
 * A reset replaces everything in an <output> with its text, in Firefox and Safari. React
 * can't update or remove what was in there anymore, so it leaves the form until the
 * reset is done. If its only child is a text, React finds the new one.
 */
export function detachOutputs(form: HTMLFormElement): void {
  // A field can have the name "elements", and form.elements would be that field.
  const fields: any = Reflect.get(HTMLFormElement.prototype, 'elements', form);
  // From the end, because the ones that leave the form aren't in the list anymore.
  for (let i = fields.length - 1; i >= 0; i--) {
    const field = fields[i];
    if (field.localName !== 'output') {
      continue;
    }
    const props: any = getFiberCurrentPropsFromNode(field);
    if (
      props !== null &&
      (field.childNodes.length > 1 ||
        field.firstElementChild !== null ||
        // A component can also return a text, and has to keep that node.
        (props.children && typeof props.children === 'object'))
    ) {
      detachedOutputs.set(field, field.getAttribute('form'));
      field.setAttribute('form', '');
    }
  }
  if (detachedOutputs.size > 0) {
    // The browser resets the form after this event, and doesn't tell when it's done.
    setTimeout(finishFormReset);
  }
}

export function finishFormReset(): void {
  detachedOutputs.forEach((formId, output) => {
    if (formId === null) {
      output.removeAttribute('form');
    } else {
      output.setAttribute('form', formId);
    }
  });
  detachedOutputs.clear();
  if (changedDefaults.size > 0) {
    restoreDefaults();
  }
}

// The defaults from before a reset, of checkboxes, radio buttons and options that are
// controlled. Until the reset is done, they have their state as the default.
const changedDefaults: Map<any, boolean> = new Map();

function changeDefault(node: any, key: string, value: boolean): void {
  if (node[key] !== value) {
    if (changedDefaults.size === 0) {
      setTimeout(finishFormReset);
    }
    if (!changedDefaults.has(node)) {
      changedDefaults.set(node, !value);
    }
    node[key] = value;
  }
}

function restoreDefaults(): void {
  const selected: Array<any> = [];
  const others: Array<any> = [];
  changedDefaults.forEach((value, node) => {
    if (isCheckable(node)) {
      // Until something sets its state, the default changes that too.
      const {checked} = node;
      node.checked = checked;
      node.defaultChecked = value;
    } else {
      (node.selected ? selected : others).push(node);
    }
  });
  // The default of an option always changes its state.
  changedDefaults.forEach((value, node) => {
    if (!isCheckable(node)) {
      node.defaultSelected = value;
    }
  });
  changedDefaults.clear();
  // Those first, because that changes the others of the same select.
  selected.forEach(option => {
    option.selected = true;
  });
  others.forEach(option => {
    option.selected = false;
  });
}

/**
 * A reset sets every field to its default, and doesn't tell anyone. So before it
 * happens, the default of a controlled field becomes what it's controlled to until it's
 * done, and React remembers the defaults as the values that it knows about.
 *
 * If an event handler called form.reset(), the fields are already reset when this
 * runs. That's why it also sets the value itself.
 */
/** @noinline */
function prepareFormReset(form: HTMLFormElement): void {
  // A field can have the name "elements", and form.elements would be that field.
  const fields: any = Reflect.get(HTMLFormElement.prototype, 'elements', form);
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const props: any = getFiberCurrentPropsFromNode(field);
    if (!props) {
      continue;
    }
    if (isCheckable(field)) {
      if (props.checked != null) {
        const checked = toChecked(props.checked);
        changeDefault(field, 'defaultChecked', checked);
        field.checked = checked;
      }
    } else if (props.value != null && field.options) {
      updateSelect(field, props, null);
      for (let j = 0; j < field.options.length; j++) {
        const option = field.options[j];
        changeDefault(option, 'defaultSelected', option.selected);
      }
    }
    resetTrackedValue(field);
  }
}

export function restoreControlledState(
  domElement: Element,
  tag: string,
  props: Object,
): void {
  switch (tag) {
    case 'input':
      restoreControlledInputState(domElement, props);
      return;
    case 'textarea':
      updateTextarea(domElement, props, props);
      return;
    case 'select':
      updateSelect(domElement, props, null);
      return;
    case 'form':
      prepareFormReset(domElement as any);
      return;
  }
}

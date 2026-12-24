/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {DOMEventName} from './DOMEventNames';

// The native events that React listens to at every root. simpleEvents adds most of them. These are only
// for plugins, which also use many of the others.
export const allNativeEvents: Set<DOMEventName> = new Set([
  'change',
  'compositionend',
  'compositionstart',
  'compositionupdate',
  'textInput',
]);

/**
 * The name of every prop that is a listener. It's an object, because then checking a
 * name is a single lookup. A native event name means that no element has used
 * this prop yet. The first one sets it to `true` and adds native listeners if
 * needed. `mouseoutside` stays, because each document needs that one.
 */
export const registrationNames: {
  [registrationName: string]: true | DOMEventName,
} = {};

/**
 * Mapping from lowercase registration names to the properly cased version,
 * used to warn in the case of missing event handlers. Available
 * only in __DEV__.
 * @type {Object}
 */
export const possibleRegistrationNames: {
  [lowerCasedName: string]: string,
} = __DEV__ ? {} : (null as any);
// Trust the developer to only use possibleRegistrationNames in __DEV__

// Returns the name for the capture phase.
export function registerTwoPhaseEvent(
  registrationName: string,
  lateEvent?: DOMEventName,
): string {
  const captureName = registrationName + 'Capture';
  registerDirectEvent(registrationName, lateEvent);
  registerDirectEvent(captureName, lateEvent);
  return captureName;
}

export function registerDirectEvent(
  registrationName: string,
  lateEvent?: DOMEventName,
): void {
  if (__DEV__) {
    if (registrationNames[registrationName]) {
      console.error(
        'EventRegistry: More than one plugin attempted to publish the same ' +
          'registration name, `%s`.',
        registrationName,
      );
    }
  }

  registrationNames[registrationName] = lateEvent || true;
  if (
    lateEvent &&
    lateEvent !== 'mouseoutside' &&
    typeof WeakRef !== 'function'
  ) {
    // Then we can't find the roots later.
    allNativeEvents.add(lateEvent);
  }

  if (__DEV__) {
    const lowerCasedName = registrationName.toLowerCase();
    possibleRegistrationNames[lowerCasedName] = registrationName;

    if (registrationName === 'onDoubleClick') {
      possibleRegistrationNames.ondblclick = registrationName;
    }
  }
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 * @flow
 */

import type {Fiber} from 'react-reconciler/src/ReactInternalTypes';
import {internalPropsKey} from '../client/ReactDOMComponentTree';

function isInteractive(tag: string): boolean {
  return (
    tag === 'button' ||
    tag === 'input' ||
    tag === 'select' ||
    tag === 'textarea'
  );
}

const mouseEventPropPattern =
  /^on((Click|DoubleClick|Mouse(Down|Move|Up))(Capture)?|MouseEnter)$/;

/**
 * @param {object} inst The instance, which is the source of events.
 * @param {string} registrationName Name of listener (e.g. `onClick`).
 * @return {?function} The stored callback.
 */
export default function getListener(
  inst: Fiber,
  registrationName: string,
): Function | null {
  const stateNode = inst.stateNode;
  if (stateNode === null) {
    // Work in progress (ex: onload events in incremental mode).
    return null;
  }
  // This runs for each element around the target, so it doesn't call another function.
  const props = stateNode[internalPropsKey];
  if (!props) {
    // Work in progress.
    return null;
  }
  // $FlowFixMe[invalid-computed-prop]
  const listener = props[registrationName];
  if (
    listener != null &&
    isInteractive(inst.elementType) &&
    mouseEventPropPattern.test(registrationName) &&
    (props.disabled ||
      // A fieldset can disable it too. Without one, don't ask for :disabled. Older
      // versions of JSDOM match that for any button in a fieldset with a legend.
      (stateNode.closest('fieldset[disabled]') !== null &&
        stateNode.matches(':disabled')))
  ) {
    return null;
  }

  if (listener && typeof listener !== 'function') {
    throw new Error(
      `Expected \`${registrationName}\` listener to be a function, instead got a value of \`${typeof listener}\` type.`,
    );
  }

  return listener;
}

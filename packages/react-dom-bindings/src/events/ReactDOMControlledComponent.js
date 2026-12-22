/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {
  getInstanceFromNode,
  getFiberCurrentPropsFromNode,
} from '../client/ReactDOMComponentTree';

import {isSameField} from '../client/inputValueTracking';
import {restoreControlledState} from 'react-dom-bindings/src/client/ReactDOMComponent';

// Use to restore controlled state after a change event has fired.

let restoreQueue: null | Array<Node> = null;

export function enqueueStateRestore(target: Node): void {
  if (restoreQueue === null) {
    restoreQueue = [target];
  } else {
    restoreQueue.push(target);
  }
}

// The fields with a change that React has heard about, but hasn't called onChange for.
let fieldsBeforeChange: Array<Node> = [];

export function startChange(field: Node): void {
  enqueueStateRestore(field);
  fieldsBeforeChange.push(field);
}

export function callsOnChangeNow(field: Node): void {
  fieldsBeforeChange = fieldsBeforeChange.filter(other => other !== field);
}

export function isBeforeChange(node: any): boolean {
  return fieldsBeforeChange.some(field => isSameField(field, node));
}

export function needsStateRestore(): boolean {
  return restoreQueue !== null;
}

export function restoreStateIfNeeded() {
  const targets = restoreQueue;
  restoreQueue = null;
  // It's only not empty if finding the handlers failed.
  fieldsBeforeChange = [];
  if (targets !== null) {
    for (let i = 0; i < targets.length; i++) {
      // We perform this translation at the end of the event loop so that we
      // always receive the correct fiber here
      const instance = getInstanceFromNode(targets[i]);
      // It's null if the target was unmounted.
      if (instance !== null) {
        const node = instance.stateNode;
        restoreControlledState(
          node,
          instance.type,
          getFiberCurrentPropsFromNode(node),
        );
      }
    }
  }
}

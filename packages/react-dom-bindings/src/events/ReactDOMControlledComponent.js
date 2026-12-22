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

// If something stops the event of a field that wasn't written because of it, React never
// hears the event, and the field still has to show its state.
export function restoreAfterEvent(target: Node, event: any): void {
  setTimeout(() => {
    if (!event._reactHandled) {
      enqueueStateRestore(target);
      restoreStateIfNeeded();
    }
  });
}

export function needsStateRestore(): boolean {
  return restoreQueue !== null;
}

export function restoreStateIfNeeded() {
  const targets = restoreQueue;
  restoreQueue = null;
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

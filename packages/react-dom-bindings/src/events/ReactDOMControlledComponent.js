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

/**
 * An update can leave a field as it is, because a person is changing it and React
 * didn't hear the event yet. If something stops the event, React never does, and
 * then the field still has to show its state.
 */
export function restoreAfterEvent(target: Node): void {
  const event: any = window.event;
  if (!event) {
    // The field waits for a change event from before hydration, and is restored after it.
    return;
  }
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

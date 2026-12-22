/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Transition} from './ReactStartTransition';

import ReactSharedInternals from 'shared/ReactSharedInternals';
import {enableGestureTransition} from 'shared/ReactFeatureFlags';

export {useMemoCache as c} from './ReactHooks';

// After an `await`, React can't tell which action the code that is running
// belongs to. A compiler can, so it calls these in every async function:
//
//   async function save() {
//     const action = captureAction();
//     try {
//       resumeAction(action, await pauseAction(action, send()));
//       setSaved(true);
//     } finally {
//       pauseAction(action);
//     }
//   }

// Compiled code only passes this on.
type AsyncFunctionContext = {
  // null if we know that the function isn't part of any action.
  +action: Transition | null,
  state: 0 | 1 | 2,
};

// The part before the first `await`. The caller is on the stack, and the action
// is the caller's, so it must not be cleared.
const Started = 0;
const Paused = 1;
const Resumed = 2;

// What continues instead of an action when there is none. No lane knows it, so what
// starts then is independent, like after an action that has finished.
const NoAction = {};

export function captureAction(): AsyncFunctionContext | null {
  // There are no actions on the server: Server Components don't have the client's
  // internals, and only the renderers for the client set this.
  if (!ReactSharedInternals || !ReactSharedInternals.S) {
    return null;
  }
  let action = ReactSharedInternals.T;
  if (enableGestureTransition && action !== null && action.gesture !== null) {
    // A gesture can't be async. What it starts isn't part of it.
    action = null;
  }
  if (
    action === null &&
    // An action would be set in an event handler, and in compiled code that
    // continues.
    !ReactSharedInternals.E &&
    ReactSharedInternals.R === null
  ) {
    // The caller may be after an `await` in an action that isn't compiled.
    return null;
  }
  return {action, state: Started};
}

// Called before an `await`, and when the function ends.
export function pauseAction<T>(
  context: AsyncFunctionContext | null,
  value: T,
): T {
  if (context !== null) {
    if (context.state === Resumed) {
      ReactSharedInternals.T = ReactSharedInternals.R = null;
    }
    context.state = Paused;
  }
  return value;
}

// Called after an `await`. Also where the function may not have been paused.
export function resumeAction<T>(
  context: AsyncFunctionContext | null,
  value: T,
): T {
  if (context !== null && context.state === Paused) {
    const action = context.action;
    ReactSharedInternals.T = action;
    ReactSharedInternals.R = action !== null ? action : NoAction;
    context.state = Resumed;
  }
  return value;
}

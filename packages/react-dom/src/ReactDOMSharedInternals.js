/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {EventPriority} from 'react-reconciler/src/ReactEventPriorities';
import type {ClientFloatHost, HostDispatcher} from './shared/ReactDOMTypes';

import noop from 'shared/noop';

// These should line up with ReactEventPriorities,
// but we can't depend on the react-reconciler from this isomorphic code.
export const NoEventPriority: EventPriority = 0 as any;
export const DiscreteEventPriority: EventPriority = 2 as any;

type ReactDOMInternals = {
  d /* ReactDOMCurrentDispatcher */: HostDispatcher,
  p /* currentUpdatePriority */: EventPriority,
  f /* floatFallback */: boolean,
  v /* clientFloat */: null | ClientFloatHost,
  findDOMNode:
    | null
    | ((componentOrElement: component(...props: any)) => null | Element | Text),
};

function requestFormReset(element: HTMLFormElement) {
  throw new Error(
    'Invalid form element. requestFormReset must be passed a form that was ' +
      'rendered by React.',
  );
}

function defaultFloatFallback() {
  Internals.f = true;
}

const DefaultDispatcher: HostDispatcher = {
  f /* flushSyncWork */: noop,
  r /* requestFormReset */: requestFormReset,
  D /* prefetchDNS */: defaultFloatFallback,
  C /* preconnect */: defaultFloatFallback,
  L /* preload */: defaultFloatFallback,
  m /* preloadModule */: defaultFloatFallback,
  X /* preinitScript */: defaultFloatFallback,
  S /* preinitStyle */: defaultFloatFallback,
  M /* preinitModuleScript */: defaultFloatFallback,
};

const Internals: ReactDOMInternals = {
  d /* ReactDOMCurrentDispatcher */: DefaultDispatcher,
  p /* currentUpdatePriority */: NoEventPriority,
  f /* floatFallback */: false,
  v /* clientFloat */: null,
  findDOMNode: null,
};

export default Internals;

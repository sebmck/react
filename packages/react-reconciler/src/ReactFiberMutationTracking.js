/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {CapturedValue} from './ReactCapturedValue';

import {enableDefaultTransitionIndicator} from 'shared/ReactFeatureFlags';

type RecoverableErrors = null | Array<CapturedValue<mixed>>;

// Something other than React can change the page too. A renderer that can repair that sets
// these. They aren't part of the config, because no other renderer needs them.

// Called when all mutations are done, and the new tree is the current one. It's only set
// if there's something to repair.
export let repairPage:
  | null
  | ((errors: RecoverableErrors) => RecoverableErrors) = null;
// Called before a text moves, with what's in it.
export let checkMovedText: null | ((instance: any, text: string) => void) =
  null;

export function setRepairPage(repair: typeof repairPage): void {
  repairPage = repair;
}

export function setCheckMovedText(check: typeof checkMovedText): void {
  checkMovedText = check;
}

export let rootMutationContext: boolean = false;
export let viewTransitionMutationContext: boolean = false;

export function pushRootMutationContext(): void {
  if (enableDefaultTransitionIndicator) {
    rootMutationContext = false;
  }
  viewTransitionMutationContext = false;
}

export function pushMutationContext(): boolean {
  const prev = viewTransitionMutationContext;
  viewTransitionMutationContext = false;
  return prev;
}

export function popMutationContext(prev: boolean): void {
  if (viewTransitionMutationContext) {
    rootMutationContext = true;
  }
  viewTransitionMutationContext = prev;
}

export function trackHostMutation(): void {
  // This is extremely hot function that must be inlined. Don't add more stuff.
  viewTransitionMutationContext = true;
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {SuspenseProps} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';
import type {StackCursor} from './ReactFiberStack';
import type {OffscreenState} from './ReactFiberOffscreenComponent';
import type {HeldLaneStorage} from './ReactFiberLaneStorage';

import {enableSuspenseAvoidThisFallback} from 'shared/ReactFeatureFlags';
import {createCursor, push, pop} from './ReactFiberStack';
import {
  getHeldLaneStorage,
  getHeldLaneStorageInRender,
  pushHeldLaneStorage,
  popHeldLaneStorage,
} from './ReactFiberLaneStorage';
import {isCurrentTreeHidden} from './ReactFiberHiddenContext';
import {OffscreenComponent} from './ReactWorkTags';

// The Suspense handler is the boundary that should capture if something
// suspends, i.e. it's the nearest `catch` block on the stack.
const suspenseHandlerStackCursor: StackCursor<Fiber | null> =
  createCursor(null);

// Represents the outermost boundary that is not visible in the current tree.
// Everything above this is the "shell". When this is null, it means we're
// rendering in the shell of the app. If it's non-null, it means we're rendering
// deeper than the shell, inside a new tree that wasn't already visible.
//
// The main way we use this concept is to determine whether showing a fallback
// would result in a desirable or undesirable loading state. Activing a fallback
// in the shell is considered an undersirable loading state, because it would
// mean hiding visible (albeit stale) content in the current tree — we prefer to
// show the stale content, rather than switch to a fallback. But showing a
// fallback in a new tree is fine, because there's no stale content to
// prefer instead.
let shellBoundary: Fiber | null = null;

export function getShellBoundary(): Fiber | null {
  return shellBoundary;
}

function markShellBoundary(fiber: Fiber): void {
  if (shellBoundary === null) {
    shellBoundary = fiber;
  }
}

// Whether a SuspenseList forces the boundaries in its rows to show their fallback, if
// they do already. Only the nearest boundary looks at this.
const forcedFallbackStackCursor: StackCursor<boolean> = createCursor(false);

export function isFallbackForced(): boolean {
  return forcedFallbackStackCursor.current;
}

// All of these are pushed and popped together.
function pushHandler(
  fiber: Fiber,
  handler: Fiber | null,
  forcesFallback: boolean,
  laneStorage: HeldLaneStorage | null,
): void {
  pushHeldLaneStorage(fiber, laneStorage);
  push(forcedFallbackStackCursor, forcesFallback, fiber);
  push(suspenseHandlerStackCursor, handler, fiber);
}

export function popSuspenseHandler(fiber: Fiber): void {
  pop(suspenseHandlerStackCursor, fiber);
  pop(forcedFallbackStackCursor, fiber);
  popHeldLaneStorage(fiber);
  if (shellBoundary === fiber) {
    // Popping back into the shell.
    shellBoundary = null;
  }
}

export function pushPrimaryTreeSuspenseHandler(handler: Fiber): void {
  // TODO: Pass as argument
  const current = handler.alternate;
  const props: SuspenseProps = handler.pendingProps;
  const isVisible = current !== null && !isCurrentTreeHidden();

  // Experimental feature: Some Suspense boundaries are marked as having an
  // undesirable fallback state. These have special behavior where we only
  // activate the fallback if there's no other boundary on the stack that we can
  // use instead.
  const isAvoided =
    enableSuspenseAvoidThisFallback &&
    props.unstable_avoidThisFallback === true &&
    // If an avoided boundary is already visible, it behaves identically to
    // a regular Suspense boundary.
    !isVisible;

  // TODO: If the parent Suspense handler already suspended, there's no reason
  // to push a nested Suspense handler, because it will get replaced by the
  // outer fallback, anyway. Consider this as a future optimization.
  pushHandler(
    handler,
    isAvoided && shellBoundary !== null
      ? // There's already a parent Suspense boundary that can provide a desirable
        // fallback state. Prefer that one.
        suspenseHandlerStackCursor.current
      : handler,
    false,
    getHeldLaneStorage(handler),
  );
  if (
    // Because an avoided boundary doesn't have a desirable fallback, the children are
    // still considered part of the shell.
    !isAvoided &&
    // This boundary is not visible in the current UI.
    (!isVisible ||
      // This boundary is showing a fallback in the current UI.
      (current !== null && current.memoizedState !== null))
  ) {
    markShellBoundary(handler);
  }
}

// We're about to render the fallback, or visible content without its own fallback. If
// something in there suspends, it's akin to throwing inside of a `catch` block. This
// boundary should not capture. Reuse the existing handler on the stack.
export function pushFallbackTreeSuspenseHandler(fiber: Fiber): void {
  reuseSuspenseHandlerOnStack(fiber, getHeldLaneStorage(fiber));
}

export function pushDehydratedActivitySuspenseHandler(fiber: Fiber): void {
  // This is called when hydrating an Activity boundary. We can just leave it
  // dehydrated if it suspends.
  pushHandler(
    fiber,
    fiber,
    forcedFallbackStackCursor.current,
    getHeldLaneStorage(fiber),
  );
  // We can contain any suspense inside the Activity boundary.
  markShellBoundary(fiber);
}

export function pushOffscreenSuspenseHandler(fiber: Fiber): void {
  if (fiber.tag === OffscreenComponent) {
    pushHandler(
      fiber,
      fiber,
      forcedFallbackStackCursor.current,
      // Replaces enclosing held storage so hidden Activity writes stay isolated.
      (fiber.memoizedState as OffscreenState).laneStorage,
    );
    // We're rendering hidden content. If it suspends, we can handle it by
    // just not committing the offscreen boundary.
    markShellBoundary(fiber);
  } else {
    // This is a LegacyHidden component.
    pushVisibleLegacyHiddenSuspenseHandler(fiber);
  }
}

export function pushVisibleLegacyHiddenSuspenseHandler(fiber: Fiber): void {
  reuseSuspenseHandlerOnStack(fiber, getHeldLaneStorageInRender());
}

function reuseSuspenseHandlerOnStack(
  fiber: Fiber,
  laneStorage: HeldLaneStorage | null,
) {
  pushHandler(
    fiber,
    suspenseHandlerStackCursor.current,
    forcedFallbackStackCursor.current,
    laneStorage,
  );
}

export function getSuspenseHandler(): Fiber | null {
  return suspenseHandlerStackCursor.current;
}

export function pushSuspenseListContext(
  fiber: Fiber,
  forcesFallback: boolean,
): void {
  // Push the current handler in this case since we're not catching at the SuspenseList
  // for typical rows.
  pushHandler(
    fiber,
    suspenseHandlerStackCursor.current,
    forcesFallback,
    getHeldLaneStorage(fiber),
  );
}

export function pushSuspenseListCatch(
  fiber: Fiber,
  forcesFallback: boolean,
): void {
  // In this case we do want to handle catching suspending on the actual boundary itself.
  // This is used for rows that are allowed to be hidden anyway.
  pushHandler(fiber, fiber, forcesFallback, getHeldLaneStorage(fiber));
  // We can contain the effects to hiding the current row.
  markShellBoundary(fiber);
}

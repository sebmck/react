/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Types for what this React has and @types/react doesn't. They add to the ones of
// @types/react, so an app needs both. To use them, import them once in any file:
//
//   import type {} from 'react/types';

import type {
  ActivityProps,
  ExoticComponent,
  ReactElement,
  ReactNode,
  ViewTransitionProps,
} from 'react';

type SuspenseListInOrderProps = {
  /** More than one child, or an array. */
  children: Iterable<ReactElement>;
  /**
   * The order in which the children appear.
   * @default "forwards"
   */
  revealOrder?: 'forwards' | 'backwards' | undefined;
  /**
   * What to show for children that aren't ready yet.
   *
   * - `hidden` shows nothing.
   * - `collapsed` shows only the next fallback.
   * - `visible` shows all fallbacks.
   *
   * @default "hidden"
   */
  tail?: 'hidden' | 'collapsed' | 'visible' | undefined;
};

type SuspenseListAnyOrderProps = {
  children?: ReactNode;
  /** `together` shows all children at once, `independent` each when it's ready. */
  revealOrder: 'together' | 'independent';
  /** Only for `forwards` and `backwards`. */
  tail?: undefined;
};

declare module 'react' {
  /**
   * Decides in which order the `<Suspense>` boundaries in it appear, so that content
   * doesn't jump around while it loads.
   */
  export const SuspenseList: ExoticComponent<
    SuspenseListInOrderProps | SuspenseListAnyOrderProps
  >;

  // The names from before these were stable. They're the same components.

  /** @deprecated Use `SuspenseList`. */
  export const unstable_SuspenseList: typeof SuspenseList;
  /** @deprecated Use `Activity`. */
  export const unstable_Activity: ExoticComponent<ActivityProps>;
  /** @deprecated Use `ViewTransition`. */
  export const unstable_ViewTransition: ExoticComponent<ViewTransitionProps>;
}

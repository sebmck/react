/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

export type TypeOfMode = number;

export const NoMode = /*                         */ 0b00000000000000000;
// Inherited by children (bits 0..5):
// TODO: Remove ConcurrentMode by reading from the root tag instead
export const ConcurrentMode = /*                 */ 0b00000000000000001;
export const ProfileMode = /*                    */ 0b00000000000000010;
export const StrictLegacyMode = /*               */ 0b00000000000000100;
export const StrictEffectsMode = /*              */ 0b00000000000001000;
// Keep track of if we're in a SuspenseyImages eligible subtree.
export const SuspenseyImagesMode = /*            */ 0b00000000000010000;
// A ViewTransition names the first host elements in its subtree, including
// those in portals and singletons. An ordinary host element clears this bit.
export const InsideViewTransitionMode = /*       */ 0b00000000000100000;
export const InheritedModeMask: TypeOfMode = /*  */ 0b00000000000111111;

// Unlike the ones above, these aren't passed on to the children.
//
// This fiber only has the children that have work. The others are in the
// permanent fiber. See ReactFiberPermanentTree.
export const PartialChildrenMode = /*            */ 0b00000000001000000;
// There's a ViewTransition somewhere below. It's not reset if that unmounts.
export const HasViewTransitionMode = /*          */ 0b00000000010000000;
// Only for the fibers of a render that may continue later, see ReactFiberPausedRender.
// This one began but didn't complete.
export const IncompleteMode = /*                 */ 0b00000000100000000;
// It has to begin, because it didn't, or because it suspended.
export const NotStartedMode = /*                 */ 0b00000001000000000;
// Only a wide list with a few updates has an entry in childrenWithWork.
export const TrackedChildrenMode = /*            */ 0b00000010000000000;
// Inline/external side-storage markers so Fiber stays <= 16 inline slots.
export const HasInlineRefMode = /*               */ 0b000000100000000000;
export const HasExternalRefMode = /*             */ 0b000001000000000000;
export const HasAnyRefMode: TypeOfMode = HasInlineRefMode | HasExternalRefMode;
export const HasUpdateQueueMode = /*             */ 0b000010000000000000;
export const HasDependenciesMode = /*            */ 0b000100000000000000;
export const HasResolvedTypeMode = /*            */ 0b001000000000000000;
export const HasDeletionsMode = /*               */ 0b010000000000000000;
// Set only when this fiber has an entry in an external WeakMap (resolved type,
// external ref, or external updateQueue/dependencies).
export const HasExternalStorageMode = /*         */ 0b100000000000000000;

// Render slot packed into bits 18..29 (0 = permanent fiber, 1..4095 = work fiber).
export const RenderIdShift = 18;
export const MaxRenderSlot = 4095;
export const RenderIdMask: TypeOfMode = MaxRenderSlot << RenderIdShift;

export const ModesOfOneFiber: TypeOfMode =
  PartialChildrenMode |
  HasViewTransitionMode |
  IncompleteMode |
  NotStartedMode |
  TrackedChildrenMode |
  HasInlineRefMode |
  HasExternalRefMode |
  HasUpdateQueueMode |
  HasDependenciesMode |
  HasResolvedTypeMode |
  HasDeletionsMode |
  HasExternalStorageMode |
  RenderIdMask;

export const SettledModeMask: TypeOfMode =
  HasInlineRefMode |
  HasExternalRefMode |
  HasUpdateQueueMode |
  HasDependenciesMode |
  HasResolvedTypeMode |
  HasExternalStorageMode;

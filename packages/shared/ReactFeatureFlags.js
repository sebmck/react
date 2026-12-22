/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

// -----------------------------------------------------------------------------
// Ongoing experiments
//
// These are features that we're either actively exploring or are reasonably
// likely to include in an upcoming release.
// -----------------------------------------------------------------------------

// Yield to the browser event loop and not just the scheduler event loop before passive effects.
// Fix gated tests that fail with this flag enabled before turning it back on.
export const enableYieldingBeforePassive: boolean = false;

export const enableAsyncIterableChildren = __EXPERIMENTAL__;

// Support thenables with status 'pending_weak' in Flight. A weak-pending
// thenable doesn't keep the stream open; if it resolves before the stream
// closes for other reasons, its value is emitted, otherwise its reference is
// left unfulfilled.
export const enableFlightWeakThenables = __EXPERIMENTAL__;

// Let a Flight Client in the same process read a Flight render directly,
// through a tee created with `createTee` and passed to the server, instead of
// parsing the bytes.
export const enableFlightTee = __EXPERIMENTAL__;

// Support Server References that point to objects (including Promises), not
// just functions. On the server the reference is the real object; on the
// client it's an opaque handle that can only be passed back to the server,
// where it resolves via the manifest.
export const enableFlightObjectReferences = __EXPERIMENTAL__;

// Track metadata such as cache lifetimes and tags during a Flight render.
export const enableFlightLedgers = __EXPERIMENTAL__;

export const enableTaint = __EXPERIMENTAL__;

export const enableViewTransitionParentEnterExit = __EXPERIMENTAL__;

export const enableGestureTransition = __EXPERIMENTAL__;

export const enableScrollEndPolyfill: boolean = true;

export const enableFizzBlockingRender = __EXPERIMENTAL__; // rel="expect"

export const enableSrcObject: boolean = true;

export const enableHydrationChangeEvent: boolean = true;

export const enableDefaultTransitionIndicator = __EXPERIMENTAL__;

// Allows configuring the Suspense fallback throttle with a root option
// (`unstable_suspenseThrottle`) and per boundary with `<Suspense
// unstable_throttle={ms}>`.
export const enableSuspenseThrottleConfig = __EXPERIMENTAL__;

export const enableOptimisticKey: boolean = true;

export const enableCPUSuspense = __EXPERIMENTAL__;

// Enables DOM-server to stream its instruction set as data-attributes
// (handled with an MutationObserver) instead of inline-scripts
export const enableFizzExternalRuntime = __EXPERIMENTAL__;

export const alwaysThrottleRetries: boolean = true;

export const enableConditionalUseWarning: boolean = true;

// -----------------------------------------------------------------------------
// Ready for next major.
//
// Alias __NEXT_MAJOR__ to __EXPERIMENTAL__ for easier skimming.
// -----------------------------------------------------------------------------

// TODO: Anything that's set to `true` in this section should either be cleaned
// up (if it's on everywhere, including React Native builds) or moved to a
// different section of this file.

// const __NEXT_MAJOR__ = __EXPERIMENTAL__;

// Enable the moveBefore() alternative to insertBefore(). This preserves states of moves.
export const enableMoveBefore: boolean = false;

// Disabled caching behavior of `react/cache` in client runtimes.
export const disableClientCache: boolean = !__EXPERIMENTAL__;

// -----------------------------------------------------------------------------
// Debugging and DevTools
// -----------------------------------------------------------------------------

// Gather advanced timing metrics for Profiler subtrees.
export const enableProfilerTimer = __PROFILE__;

// Adds performance.measure() marks using Chrome extensions to allow formatted
// Component rendering tracks to show up in the Performance tab.
// This flag will be used for both Server Component and Client Component tracks.
// All calls should also be gated on enableProfilerTimer.
export const enableComponentPerformanceTrack: boolean = true;

// Enables annotating of React performance track events with `performanceIssue`
// metadata, to more prominently highlight performance issues to users
// (initially, an experimental feature in React Native).
export const enablePerformanceIssueReporting: boolean = false;

// Adds user timing marks for e.g. state updates, suspense, and work loop stuff,
// for an experimental timeline tool.
export const enableSchedulingProfiler: boolean =
  !enableComponentPerformanceTrack && __PROFILE__;

// Record durations for commit and passive effects phases.
export const enableProfilerCommitHooks = __PROFILE__;

// Phase param passed to onRender callback differentiates between an "update" and a "cascading-update".
export const enableProfilerNestedUpdatePhase = __PROFILE__;

// Track which Fiber(s) schedule render work.
export const enableUpdaterTracking = __PROFILE__;

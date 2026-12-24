/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Cache the imported values once so CommonJS interop stays off hot paths.
// Named imports also let bundlers skip the scheduler namespace wrapper
// when the only namespace reads below, for the mock, are unused.
import * as Scheduler from 'scheduler';
import {
  unstable_scheduleCallback,
  unstable_cancelCallback,
  unstable_shouldYield,
  unstable_requestPaint,
  unstable_now,
  unstable_getCurrentPriorityLevel,
  unstable_ImmediatePriority,
  unstable_UserBlockingPriority,
  unstable_NormalPriority,
  unstable_LowPriority,
  unstable_IdlePriority,
} from 'scheduler';

export const scheduleCallback = unstable_scheduleCallback;
export const cancelCallback = unstable_cancelCallback;
export const shouldYield = unstable_shouldYield;
export const requestPaint = unstable_requestPaint;
export const now = unstable_now;
export const getCurrentPriorityLevel = unstable_getCurrentPriorityLevel;
export const ImmediatePriority = unstable_ImmediatePriority;
export const UserBlockingPriority = unstable_UserBlockingPriority;
export const NormalPriority = unstable_NormalPriority;
export const LowPriority = unstable_LowPriority;
export const IdlePriority = unstable_IdlePriority;
export type SchedulerCallback = (isSync: boolean) => SchedulerCallback | null;

// this doesn't actually exist on the scheduler, but it *does*
// on scheduler/unstable_mock, which we'll need for internal testing
export const log = Scheduler.log;
export const unstable_setDisableYieldValue =
  Scheduler.unstable_setDisableYieldValue;

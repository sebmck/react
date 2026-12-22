/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {canUseDOM} from 'shared/ExecutionEnvironment';

/**
 * Checks if an event is supported in the current execution environment. This only
 * works for events that every element can have.
 */
function isEventSupported(eventNameSuffix: string): boolean {
  return canUseDOM && 'on' + eventNameSuffix in document;
}

export default isEventSupported;

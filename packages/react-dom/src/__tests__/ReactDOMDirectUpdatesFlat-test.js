/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// In development, components far below get fibers, see isDeep. These are the same tests with
// that. Only what they say about fibers is different then.
global.isFlatRun = true;
require('./ReactDOMDirectUpdates-test');

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import shortFieldNames from '../../scripts/rollup/shortFieldNames.json';

// Production builds of React DOM have short names for fields of fibers and other objects
// that only React reads. This finds out how an object calls one, for tests that look into it.
export function getFieldName(object, name) {
  return name in object ? name : shortFieldNames[name];
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import {checkFormFieldValueStringCoercion} from 'shared/CheckStringCoercion';

export opaque type ToStringValue =
  | boolean
  | number
  | bigint
  | Object
  | string
  | null
  | void;

// Flow does not allow string concatenation of most non-string types. To work
// around this limitation, we use an opaque type that can only be obtained by
// passing the value through getToStringValue first.
function toString(value: ToStringValue): string {
  // The coercion safety check is performed in getToStringValue().
  // eslint-disable-next-line react-internal/safe-string-coercion
  return '' + (value as any);
}

export function getToStringValue(value: mixed): ToStringValue {
  if (__DEV__) {
    if (typeof value === 'object') {
      checkFormFieldValueStringCoercion(value);
    }
  }
  // Functions and symbols are assigned as empty strings.
  return typeof value === 'function' || typeof value === 'symbol'
    ? ''
    : (value as any);
}

// What a field shows for the value of a prop.
export function toFieldString(value: mixed): string {
  return toString(getToStringValue(value));
}

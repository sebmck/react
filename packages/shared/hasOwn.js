/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// If something in an app requires React, some bundlers set all variables of this package in a
// function that runs later. V8 can't compile their values into the code anymore. For built-in
// functions that means a call instead of a few instructions, and `for...in` loops look up each
// name again. A function declaration is still known then, so built-in functions that we use
// often are called with their full name in one.
export default function hasOwn(object: any, name: string): boolean {
  // $FlowFixMe[method-unbinding]
  return Object.prototype.hasOwnProperty.call(object, name);
}

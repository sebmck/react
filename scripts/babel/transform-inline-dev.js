/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

// Replaces __DEV__ with true or false, like our builds do.
//
// As a global, it can be missing. Jest runs tests in a vm context, and Node 26
// can't find the globals of one when the stack is almost full. Reading __DEV__
// then throws a ReferenceError instead of the RangeError of a stack overflow,
// and React only recovers from the second.
module.exports = function inlineDev({types: t}) {
  const isDev = process.env.NODE_ENV === 'development';

  return {
    visitor: {
      ReferencedIdentifier(path) {
        if (
          path.node.name === '__DEV__' &&
          !path.scope.hasBinding('__DEV__', true)
        ) {
          path.replaceWith(t.booleanLiteral(isDev));
        }
      },
    },
  };
};

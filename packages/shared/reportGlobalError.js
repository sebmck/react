/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

const reportGlobalError: (error: mixed) => void =
  typeof reportError === 'function'
    ? // In modern browsers, reportError will dispatch an error event,
      // emulating an uncaught JavaScript error.
      reportError
    : error => {
        if (
          typeof window === 'object' &&
          typeof window.ErrorEvent === 'function'
        ) {
          // Browser Polyfill
          const message =
            typeof error === 'object' &&
            error !== null &&
            typeof error.message === 'string'
              ? // eslint-disable-next-line react-internal/safe-string-coercion
                String(error.message)
              : // eslint-disable-next-line react-internal/safe-string-coercion
                String(error);
          const event = new window.ErrorEvent('error', {
            bubbles: true,
            cancelable: true,
            message: message,
            error: error,
          });
          const shouldLog = window.dispatchEvent(event);
          if (!shouldLog) {
            return;
          }
        } else if (
          // Many apps have a plugin that adds a package to every file with the name
          // `process` in it. It doesn't look for this.
          typeof globalThis === 'object' &&
          typeof globalThis.process === 'object' &&
          // $FlowFixMe[method-unbinding]
          typeof globalThis.process.emit === 'function'
        ) {
          // Node Polyfill
          globalThis.process.emit('uncaughtException', error);
          return;
        }
        console['error'](error);
      };

export default reportGlobalError;

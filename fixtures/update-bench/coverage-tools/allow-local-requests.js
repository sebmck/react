'use strict';

// Chromium doesn't let pages without an address send anything to this machine, and most of
// our pages have none. coverage.js loads this into each script, before Playwright.

const Module = require('module');

const load = Module._load;
Module._load = function (name, ...rest) {
  const result = load.call(this, name, ...rest);
  if (name === 'playwright' && !result.chromium.allowsLocalRequests) {
    const {chromium} = result;
    const launch = chromium.launch.bind(chromium);
    chromium.allowsLocalRequests = true;
    chromium.launch = (options = {}) =>
      launch({
        ...options,
        args: [
          ...(options.args ?? []),
          '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests',
        ],
      });
  }
  return result;
};

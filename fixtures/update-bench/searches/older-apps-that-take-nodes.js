'use strict';

// The same, but other code also removes, wraps and moves what React created. React today often
// can't go on then, so a comparison with it only shows that.

const {runOlderApp} = require('./older-apps');

module.exports = {
  description: 'older apps in which other code takes away what React created',
  canAppFail: true,
  isChangedOutside: true,
  count: 1000,
  run: (page, random) => runOlderApp(page, random, true),
};

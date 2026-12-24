'use strict';

// The same pages as in `waiting`, but some commits throw before they change anything. That ends
// each time, and what those had is on the page after the next update.

const waiting = require('./waiting');

module.exports = {
  description: 'pages that get their data in parts, and commits that throw',
  count: 3000,
  run: (page, random) => waiting.run(page, random, true),
};

'use strict';

// The same portals, while something else changes what's in their containers: it adds or
// removes elements, or replaces all texts like a translator. React today often can't go on
// then, so a comparison with it only shows that.

const {runPortals} = require('./portals');

module.exports = {
  description: 'portals whose content is also changed by something else',
  canAppFail: true,
  isChangedOutside: true,
  count: 1500,
  run: (page, random) => runPortals(page, random, true),
};

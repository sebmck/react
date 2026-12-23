'use strict';

const fs = require('fs');
const path = require('path');

const SEARCHES = path.join(__dirname, '../searches');

function getSearchNames() {
  return fs
    .readdirSync(SEARCHES)
    .filter(file => file.endsWith('.js') && file !== 'page.js')
    .map(file => path.basename(file, '.js'));
}

// The bugs that `search.js --mistakes` puts into the source for a search.
function getMistakes(name) {
  const folder = path.join(SEARCHES, 'mistakes', name);
  return fs.existsSync(folder)
    ? fs.readdirSync(folder).map(file => path.basename(file, '.patch'))
    : [];
}

// How many apps of a search take about as long as a build. Each mistake needs a build of its own.
const APPS_LIKE_A_BUILD = 3000;

// All of them in lists for `search.js --mistakes` that take about equally long, because one run
// would take too long. A search without a mistake is in here too, so that it fails.
function splitMistakes(listCount) {
  const all = getSearchNames().flatMap(name => {
    const {count} = require(path.join(SEARCHES, name));
    const mistakes = getMistakes(name);
    return mistakes.length === 0
      ? [{item: name, cost: 0}]
      : mistakes.map(mistake => ({
          item: `${name}/${mistake}`,
          cost: count + APPS_LIKE_A_BUILD,
        }));
  });
  const lists = Array.from({length: listCount}, () => ({items: [], cost: 0}));
  all
    .sort((a, b) => b.cost - a.cost)
    .forEach(({item, cost}) => {
      const shortest = lists.reduce((a, b) => (b.cost < a.cost ? b : a));
      shortest.items.push(item);
      shortest.cost += cost;
    });
  // The scorecard's test looks at the first one, and needs more than one case.
  return lists.map(({items}) => items).sort((a, b) => b.length - a.length);
}

module.exports = {getMistakes, getSearchNames, splitMistakes};

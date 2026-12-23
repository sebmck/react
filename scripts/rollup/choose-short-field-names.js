'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Chooses the short names that production builds give to React's internal fields, and saves
// them in shortFieldNames.json. It's only worth it after many fields changed, because one
// that's missing there works too, it only has a long name.
//
//   cd fixtures/update-bench
//   LONG_NAMES=1 CHANNEL=stable node build.js <folder>
//   LONG_NAMES=1 CHANNEL=experimental node build.js <other folder>
//   node ../../scripts/rollup/choose-short-field-names.js <folder> <other folder>
//
// It needs both, because a name has to be right in each. The more often a field is in the
// first one, the shorter its name. Trying 6,000 other ways to give out the same names only
// saved 0.1% more with gzip and nothing with Brotli, so this doesn't try to be smart.

const fs = require('fs');
const path = require('path');
const {
  findFields,
  findInternalFields,
} = require('./plugins/internal-fields-plugin');

const RESULT = path.join(__dirname, 'shortFieldNames.json');
// Frequent letters of the rest of the code first.
const LETTERS = [...'etnoraislcudpmhgfvybwxkSTREAPICDLMOFNUHBGVWzjqXKYZQJ$_'];

function readClients(folder) {
  return ['esm', 'cjs']
    .map(format => path.join(folder, 'react-dom', format))
    .filter(location => fs.existsSync(location))
    .flatMap(location =>
      fs
        .readdirSync(location)
        .filter(file =>
          /-(client|profiling)(\.exports)?\.(production|profiling)\.js$/.test(
            file
          )
        )
        .map(file => fs.readFileSync(path.join(location, file), 'utf8'))
    );
}

const internal = new Set();
const others = new Set();
const counts = new Map();
for (const code of process.argv.slice(2).flatMap(readClients)) {
  const found = findFields(code);
  const internalHere = findInternalFields(found);
  const isFirst = counts.size === 0;
  for (const {name} of found.fields) {
    (internalHere.has(name) ? internal : others).add(name);
    if (isFirst) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
}

const getCount = name => counts.get(name) ?? 0;
const names = [...internal]
  .filter(name => !others.has(name) && name.length > 2)
  .sort((a, b) => getCount(b) - getCount(a) || (a < b ? -1 : 1));
const freeNames = LETTERS.concat(
  LETTERS.flatMap(first => LETTERS.map(second => first + second))
).filter(name => !others.has(name) && !internal.has(name));

fs.writeFileSync(
  RESULT,
  JSON.stringify(
    Object.fromEntries(names.map((name, i) => [name, freeNames[i]])),
    null,
    2
  ) + '\n'
);

'use strict';

// Makes the tables of the guide from the results of coverage.js, with the worst first.

const fs = require('fs');

const CLIENT = 'react-dom/react-dom-client';
const BROWSERS = ['chromium', 'firefox', 'webkit'];
const FILE_NAMES = {
  'react/react': '`react`',
  'react/react.react-server': '`react`, on the server with Server Components',
  'react-dom/react-dom': '`react-dom`',
  'react-dom/react-dom.react-server':
    '`react-dom`, on the server with Server Components',
  'react-dom/react-dom-client': '`react-dom/client`',
  'react-dom/react-dom-server.node': '`react-dom/server` for Node',
  'react-dom/react-dom-server.browser': '`react-dom/server` for browsers',
  'react-dom/react-dom-server.edge': '`react-dom/server` for the edge',
  'react-dom/react-dom-server-legacy.node': '`renderToString` for Node',
  'react-dom/react-dom-server-legacy.browser':
    '`renderToString` for browsers and the edge',
  'react-server-dom-webpack/react-server-dom-webpack-server.node':
    'Server Components, on the server for Node',
  'react-server-dom-webpack/react-server-dom-webpack-server.browser':
    'Server Components, on the server for browsers',
  'react-server-dom-webpack/react-server-dom-webpack-server.edge':
    'Server Components, on the server for the edge',
  'react-server-dom-webpack/react-server-dom-webpack-client.node':
    'Server Components, in the client for Node',
  'react-server-dom-webpack/react-server-dom-webpack-client.browser':
    'Server Components, in the client for browsers',
  'react-server-dom-webpack/react-server-dom-webpack-client.edge':
    'Server Components, in the client for the edge',
  'react-server-dom-webpack/react-server-dom-webpack-node-loader':
    'Server Components, the loader for Node',
  'scheduler/scheduler': '`scheduler`',
};
// Files that nobody asks about, because they're for tests or only have names in them.
const LEFT_OUT = /unstable_|native$|jsx|compiler-runtime|test-utils|profiling/;

const formatNumber = number => number.toLocaleString('en-US');
const getShare = (part, all) => (all === 0 ? 1 : part / all);
// 100% means all.
const formatShare = share =>
  `${share === 1 ? 100 : Math.min(99, Math.round(share * 100))}%`;
const addColor = share =>
  `${share < 0.75 ? '🔴' : share < 0.9 ? '🟡' : '🟢'} ${formatShare(share)}`;
const createTable = (header, rows) =>
  [header, header.map(() => '---'), ...rows]
    .map(cells => `| ${cells.join(' | ')} |`)
    .join('\n');

function createFileTable({files}) {
  const rows = Object.entries(files)
    .filter(
      ([file, {allFunctions}]) => allFunctions > 0 && !LEFT_OUT.test(file)
    )
    .map(([file, count]) => ({
      file,
      functions: getShare(count.functions, count.allFunctions),
      branches: getShare(count.branches, count.allBranches),
    }))
    .sort((a, b) => a.branches - b.branches);
  return createTable(
    ['File', 'Functions that run', 'Branches that run'],
    rows.map(({file, functions, branches}) => [
      FILE_NAMES[file] ?? `\`${file}\``,
      addColor(functions),
      addColor(branches),
    ])
  );
}

function createSourceTable({files, sources, withoutReactTests}) {
  const all = files[CLIENT];
  const createRow = (name, count, onlyHere) => [
    name,
    formatShare(getShare(count.functions, count.allFunctions)),
    formatShare(getShare(count.branches, count.allBranches)),
    onlyHere,
  ];
  return createTable(
    [
      `Of ${formatNumber(all.allFunctions)} functions and ${formatNumber(all.allBranches)} branches`,
      'Functions',
      'Branches',
      'Branches that only these reach',
    ],
    [
      ...Object.values(sources)
        .sort((a, b) => a.branches - b.branches)
        .map(source =>
          createRow(source.name, source, formatNumber(source.branchesOnlyHere))
        ),
      createRow('**All of them**', all, ''),
      createRow('All without React’s own tests', withoutReactTests, ''),
    ]
  );
}

// Those that some kind of check never uses, or that hardly any test does.
function hasGap({tests, libraries, apps, browsers, benchmarks}) {
  return (
    tests < 10 ||
    libraries === 0 ||
    apps === 0 ||
    benchmarks === 0 ||
    browsers.every(count => count === 0)
  );
}

function createFeatureTables({features, sources}) {
  // It's NaN if that didn't run.
  const getCount = (id, feature) =>
    sources[id] === undefined
      ? NaN
      : (sources[id].features.byFeature[feature] ?? 0);
  const rows = features.map(feature => {
    const count = {
      tests: getCount('tests', feature),
      libraries: getCount('libraries', feature),
      apps: getCount('apps', feature) + getCount('pages', feature),
      browsers: BROWSERS.map(browser => getCount(browser, feature)),
      benchmarks: getCount('benchmarks', feature),
    };
    const numbers = [
      count.tests,
      count.libraries,
      count.apps,
      Math.max(...count.browsers),
      count.benchmarks,
    ];
    return {
      feature,
      count,
      emptyCount: numbers.filter(number => number === 0).length,
      lowest: Math.min(...numbers),
    };
  });
  rows.sort((a, b) => b.emptyCount - a.emptyCount || a.lowest - b.lowest || 0);
  const formatCount = number =>
    number === 0
      ? '🔴 0'
      : Number.isNaN(number)
        ? 'not run'
        : formatNumber(number);
  const create = selected =>
    createTable(
      [
        '',
        'React’s tests',
        'Libraries’ tests',
        'Random apps and pages',
        'Pages in Chromium, Firefox, WebKit',
        'Benchmarks',
      ],
      selected.map(({feature, count}) => [
        feature,
        formatCount(count.tests),
        formatCount(count.libraries),
        formatCount(count.apps),
        count.browsers.every(number => number === 0)
          ? formatCount(0)
          : count.browsers.map(formatCount).join(', '),
        formatCount(count.benchmarks),
      ])
    );
  return [
    create(rows.filter(({count}) => hasGap(count))),
    create(rows.filter(({count}) => !hasGap(count))),
  ];
}

function createTables(result) {
  const {commit, files} = result;
  const client = files[CLIENT];
  const [gaps, others] = createFeatureTables(result);
  return {
    'coverage-files': createFileTable(result),
    'coverage-checks': createSourceTable(result),
    'coverage-gaps': gaps,
    'coverage-features': others,
    'coverage-version':
      `These numbers are from [${commit.slice(0, 10)}](https://github.com/sebmck/react/commit/${commit}), ` +
      'in the stable channel. Of `react-dom/client`, nothing reaches ' +
      `${formatNumber(client.allFunctions - client.functions)} functions and ` +
      `${formatNumber(client.allBranches - client.branches)} branches.`,
  };
}

// Each table is between `<!-- coverage-files -->` and `<!-- /coverage-files -->`.
function replaceTables(file, tables) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [name, table] of Object.entries(tables)) {
    const [start, end] = [`<!-- ${name} -->`, `<!-- /${name} -->`];
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    if (from === -1 || to < from) {
      throw new Error(`${file} has no place for the table ${name}.`);
    }
    text = `${text.slice(0, from + start.length)}\n\n${table}\n\n${text.slice(to)}`;
  }
  fs.writeFileSync(file, text);
}

module.exports = {createTables, replaceTables};

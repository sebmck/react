'use strict';

// Finds the functions of React that run when a page opens and in its first updates, and
// writes their names to scripts/rollup/startFunctions.json:
//
// - `updates` has which functions call which others in the small updates of src/update-app.js.
// - `joined` has those that the build puts into the ones that call them there, see
//   scripts/rollup/plugins/join-functions-plugin.js. The build stops if that isn't possible
//   anymore.
// - `start` has those that are worth compiling before they're called, see
//   scripts/rollup/plugins/start-functions-plugin.js.
//
//   node start-functions.js           Writes the list.
//   node start-functions.js --check   Exits with 1 if more than 5% of the functions that
//                                     belong in it aren't. For CI.
//
// A function that isn't there anymore saves about the same in the first updates, however long
// it is and however often it's called. So `joined` has those that make the file longer by the
// least. Closure already joins many, which saves nothing here, so this looks at what's left
// in a build with Closure and nothing joined. But joining one can keep Closure from joining
// another. So this builds again with the ones it chose, and adds those. `start` comes last,
// because a function that's joined can't be compiled early.
//
// It makes builds of the files as they are now. Those that say which functions call which are
// without Closure, because after it, many names are gone. Make the list again after large
// changes. A name that's missing only means that a function isn't joined or is compiled when
// it's called, and one that doesn't exist anymore does nothing. So this isn't worth stopping
// a build for.

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const {
  findBuilds,
  bundleWithBuild,
  launchBrowser,
  resolveInBuild,
  getFileWithCode,
} = require('./builds');
const {
  joinFunctionsIn,
  getAddedCharacters,
} = require('../../scripts/rollup/plugins/join-functions-plugin');

const LIST = path.join(__dirname, '../../scripts/rollup/startFunctions.json');
const MAX_MISSING = 0.05;
// How much longer the joined functions can make the file, before Closure makes them shorter.
// With 5,000, joining costs half as much again with gzip, and saves only a sixth more.
const MAX_ADDED_CHARACTERS = 3500;
const UPDATES = [
  'attribute',
  'text',
  'remove',
  'add',
  'parent',
  'passiveEffect',
  'effects',
  'rows',
  'context',
  'swap',
  'rotate',
  'transition',
  'click',
];

async function renderRealisticPage(build) {
  const {text} = await bundleWithBuild(build, 'src/realistic-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', text)(
    module,
    module.exports,
    require
  );
  return module.exports.renderPage('tasks');
}

function readESModule(build, entry) {
  const conditions = ['module', 'production', 'default'];
  const file = resolveInBuild(build, entry, conditions);
  return fs.readFileSync(getFileWithCode(file), 'utf8');
}

// The names of all functions at the top of the ES modules that the build changes.
function getFunctionsOfReact(build) {
  const names = new Set();
  for (const entry of ['react', 'react/jsx-runtime', 'react-dom/client']) {
    const code = readESModule(build, entry);
    const countBefore = names.size;
    for (const node of parse(code, {sourceType: 'module'}).program.body) {
      if (node.type === 'FunctionDeclaration') {
        names.add(node.id.name);
      }
    }
    if (names.size === countBefore) {
      throw new Error(`Where are the functions of ${entry}?`);
    }
  }
  return names;
}

function getNameInReact(functionName, functionsOfReact) {
  return [
    functionName,
    // esbuild adds a number if a name is there twice.
    functionName.replace(/\d+$/, ''),
  ].find(name => functionsOfReact.has(name));
}

// Runs the steps in a new page, and returns which functions ran, with the parts of each
// that did, for each step.
async function getCoverage(browser, script, html, steps) {
  const page = await browser.newPage({viewport: {width: 1400, height: 900}});
  await page.setContent(`<body><div id="root">${html}</div></body>`);
  const session = await page.context().newCDPSession(page);
  await session.send('Profiler.enable');
  await session.send('Profiler.startPreciseCoverage', {
    callCount: true,
    detailed: true,
  });
  await page.addScriptTag({content: script});
  const coverage = [];
  for (const step of steps) {
    await page.evaluate(name => window.start[name](), step);
    // This also starts counting from zero again.
    const {result} = await session.send('Profiler.takePreciseCoverage');
    coverage.push(
      result
        .flatMap(({functions}) => functions)
        .filter(({ranges}) => ranges[0].count > 0)
    );
  }
  await page.close();
  return coverage;
}

// How many functions browsers compile early. Those that save the most come first, and the
// ones after this many save little. Each one costs about a byte with gzip, and the browser
// compiles all of them before the page shows, also if that doesn't need them.
const MAX_START_FUNCTIONS = 200;

// What V8 takes to compile a function when it's first called, in microseconds. It's an
// estimate, so that each machine makes the same list.
const TIME_PER_FUNCTION = 12;
const TIME_PER_CHARACTER = 0.035;

// What people do first in an app, and how much each of it counts. Functions are only
// compiled the first time, so the steps of one page depend on the ones before.
const START_SCENARIOS = [
  {
    isFromServer: false,
    steps: {openSmall: 1, updateSmall: 1, clickSmall: 0.25, typeSmall: 0.25},
  },
  {isFromServer: false, steps: {open: 0.5, click: 0.5, navigate: 0.5}},
  {isFromServer: true, steps: {hydrate: 1, click: 0.5}},
];

// Finds the functions that are worth compiling early. The build has to have the joined
// functions, but no list for this, and react-dom/server. Closure has to have run, because
// it puts functions into each other, and those don't exist anymore then.
async function rankStartFunctions(build) {
  const functionsOfReact = getFunctionsOfReact(build);
  const {text} = await bundleWithBuild(build, 'src/start-app.js');
  const html = await renderRealisticPage(build);
  const browser = await launchBrowser();
  const savings = new Map();
  try {
    for (const {isFromServer, steps} of START_SCENARIOS) {
      const coverage = await getCoverage(
        browser,
        text,
        isFromServer ? html : '',
        Object.keys(steps)
      );
      const compiled = new Set();
      Object.values(steps).forEach((weight, i) => {
        const times = new Map();
        for (const called of coverage[i]) {
          const name = getNameInReact(called.functionName, functionsOfReact);
          const [{startOffset, endOffset}] = called.ranges;
          if (name !== undefined && !compiled.has(startOffset)) {
            compiled.add(startOffset);
            times.set(
              name,
              TIME_PER_FUNCTION + (endOffset - startOffset) * TIME_PER_CHARACTER
            );
          }
        }
        // Going to another page needs few new functions. Each step counts as a whole, or
        // those would never be worth it next to opening one.
        const total = [...times.values()].reduce((sum, time) => sum + time, 0);
        for (const [name, time] of times) {
          const saved = (time / total) * weight;
          savings.set(name, (savings.get(name) ?? 0) + saved);
        }
      });
    }
  } finally {
    await browser.close();
  }
  return [...savings]
    .sort(([nameA, a], [nameB, b]) => b - a || (nameA < nameB ? -1 : 1))
    .slice(0, MAX_START_FUNCTIONS)
    .map(([name]) => name)
    .sort();
}

// Finds which functions called which others. V8 only tells which parts of a function ran.
function findCalls(script, coverage, functionsOfReact) {
  const rangesOfSteps = coverage.map(
    functions =>
      new Map(functions.map(({ranges}) => [ranges[0].startOffset, ranges]))
  );
  const calls = new Map();
  traverse(parse(script), {
    CallExpression(call) {
      const {callee, start} = call.node;
      const caller = call.getFunctionParent()?.node;
      if (
        caller?.type !== 'FunctionDeclaration' ||
        callee.type !== 'Identifier'
      ) {
        return;
      }
      const name = getNameInReact(caller.id.name, functionsOfReact);
      const called = getNameInReact(callee.name, functionsOfReact);
      if (name === undefined || called === undefined) {
        return;
      }
      const isCalled = rangesOfSteps.some(rangesOfFunctions => {
        // The last range around it is the smallest one.
        const range = rangesOfFunctions
          .get(caller.start)
          ?.findLast(
            ({startOffset, endOffset}) =>
              startOffset <= start && start < endOffset
          );
        return range !== undefined && range.count > 0;
      });
      if (isCalled) {
        calls.set(name, (calls.get(name) ?? new Set()).add(called));
      }
    },
  });
  return Object.fromEntries(
    [...calls].sort().map(([name, called]) => [name, [...called].sort()])
  );
}

// Runs each kind of update, and returns their coverage with the script it belongs to.
async function runUpdates(build) {
  const {text} = await bundleWithBuild(build, 'src/update-app.js');
  const browser = await launchBrowser();
  try {
    const coverage = await getCoverage(browser, text, '', [
      'mount',
      ...UPDATES,
      ...UPDATES,
    ]);
    // The second time, nothing is there that's only for the first one.
    return {script: text, coverage: coverage.slice(-UPDATES.length)};
  } finally {
    await browser.close();
  }
}

// Says what changed, and returns whether that's too much.
function compareNames(label, names, before) {
  const missing = names.filter(name => !before.includes(name));
  const unused = before.filter(name => !names.includes(name));
  console.log(
    `${label}: ${names.length} functions. ` +
      `New: ${missing.join(', ') || 'none'}. ` +
      `Not needed anymore: ${unused.join(', ') || 'none'}.`
  );
  return missing.length > names.length * MAX_MISSING;
}

// Makes a build with the settings of build.js and a list, and calls `callback` with it. The
// list is in a file of its own, so stopping this never leaves the wrong one in the repository.
async function withBuild(settings, list, callback) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'start-functions-'));
  try {
    const result = path.join(folder, 'build');
    const listFile = path.join(folder, 'list.json');
    fs.writeFileSync(listFile, JSON.stringify(list));
    execFileSync(process.execPath, [path.join(__dirname, 'build.js'), result], {
      stdio: 'inherit',
      env: {...process.env, ...settings, START_FUNCTIONS: listFile},
    });
    return await callback(findBuilds([result], {allowFastBuilds: true})[0]);
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

function getCodeOfClient(build) {
  return readESModule(build, 'react-dom/client');
}

function getAddedCharactersIn(code, updates) {
  const added = getAddedCharacters(code, updates);
  // Whether a call is in a place where that's possible only turns out by doing it.
  const {obstacles} = joinFunctionsIn(code, {
    updates,
    joined: [...added.keys()].filter(
      name => added.get(name) <= MAX_ADDED_CHARACTERS
    ),
  });
  return new Map([...added].filter(([name]) => !obstacles.has(name)));
}

// Which functions at least half of the kinds of updates need, with the share that does.
async function getFunctionsInMostUpdates(build) {
  const functionsOfReact = getFunctionsOfReact(build);
  const {coverage} = await runUpdates(build);
  const shares = new Map();
  for (const functions of coverage) {
    for (const name of new Set(
      functions.map(called =>
        getNameInReact(called.functionName, functionsOfReact)
      )
    )) {
      shares.set(name, (shares.get(name) ?? 0) + 1 / UPDATES.length);
    }
  }
  return new Map([...shares].filter(([, share]) => share >= 0.5));
}

// Which functions call which in small updates, and the code that they're in.
function findUpdates(channel) {
  const nothing = {start: [], updates: {}, joined: []};
  return withBuild({CHANNEL: channel, FAST: '1'}, nothing, async build => {
    const {script, coverage} = await runUpdates(build);
    return {
      calls: findCalls(script, coverage, getFunctionsOfReact(build)),
      code: getCodeOfClient(build),
    };
  });
}

async function createList(hasStart) {
  const stable = await findUpdates('stable');
  const experimental = await findUpdates('experimental');
  // Some calls are only in one of them.
  const updates = {};
  for (const name of Object.keys({
    ...stable.calls,
    ...experimental.calls,
  }).sort()) {
    updates[name] = [
      ...new Set([
        ...(stable.calls[name] ?? []),
        ...(experimental.calls[name] ?? []),
      ]),
    ].sort();
  }
  const added = getAddedCharactersIn(stable.code, updates);
  const addedInExperimental = getAddedCharactersIn(experimental.code, updates);
  const joinable = [...added.keys()].filter(name =>
    addedInExperimental.has(name)
  );
  const before = await withBuild(
    {CHANNEL: 'stable'},
    {start: [], updates, joined: []},
    getFunctionsInMostUpdates
  );
  const getPrice = name => added.get(name) / before.get(name);
  let total = 0;
  const joined = joinable
    .filter(name => before.has(name))
    .sort((a, b) => getPrice(a) - getPrice(b) || (a < b ? -1 : 1))
    .filter(name => (total += added.get(name)) <= MAX_ADDED_CHARACTERS);
  let start = null;
  while (start === null) {
    start = await withBuild(
      // Only what starts needs react-dom/server.
      {CHANNEL: 'stable', SERVER: hasStart ? '1' : ''},
      {start: [], updates, joined},
      async build => {
        const after = await getFunctionsInMostUpdates(build);
        const separateAgain = joinable.filter(
          name => after.has(name) && !before.has(name) && !joined.includes(name)
        );
        joined.push(...separateAgain);
        return separateAgain.length > 0
          ? null
          : hasStart
            ? rankStartFunctions(build)
            : [];
      }
    );
  }
  return {start, updates, joined: joined.sort()};
}

async function main() {
  const before = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  // Whether browsers compile those early is a decision of its own.
  const list = await createList(before.start.length > 0);
  const isOutdated = [
    compareNames('start', list.start, before.start),
    compareNames('joined', list.joined, before.joined),
  ].includes(true);
  if (!process.argv.includes('--check')) {
    fs.writeFileSync(LIST, JSON.stringify(list, null, 2) + '\n');
  } else if (isOutdated) {
    console.error('The list is outdated. Run this without --check.');
    process.exit(1);
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

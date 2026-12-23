'use strict';

// Finds the functions of React that run when a page opens and in its first updates, and
// writes their names to scripts/rollup/startFunctions.json:
//
// - `start` has all of those. Browsers compile them before they're called, see
//   scripts/rollup/plugins/start-functions-plugin.js.
// - `mostUpdates` has which functions call which others in at least half of the small updates
//   in src/update-app.js, and `someUpdates` those that fewer of them need. The build puts
//   functions into each other with that, see scripts/rollup/plugins/join-functions-plugin.js.
//
//   node start-functions.js           Writes the list.
//   node start-functions.js --start   Also fills `start` if it's empty. Without this it
//                                     stays empty, and then browsers compile nothing early.
//   node start-functions.js --check   Exits with 1 if more than 5% of the functions that
//                                     run aren't in it. For CI.
//
// `joined` has those that it did that with. The build stops if that isn't possible anymore.
//
// It makes builds of the files as they are now, one for each channel. They are without Closure,
// because Closure puts functions into each other, and then their names are gone. Make the list again
// after large changes. A name that's missing only means that a function is compiled when it's
// called, and one that doesn't exist anymore does nothing. So this isn't worth stopping
// a build for.
//
// A function that's compiled but never runs costs memory, and time on another thread. So
// this only does what nearly everyone does first: open a page, also one from the server,
// click, and go to another page and back.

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
} = require('../../scripts/rollup/plugins/join-functions-plugin');

const LIST = path.join(__dirname, '../../scripts/rollup/startFunctions.json');
const MAX_MISSING = 0.05;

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
  const getName = ({functionName}) =>
    [
      functionName,
      // esbuild adds a number if a name is there twice.
      functionName.replace(/\d+$/, ''),
    ].find(name => functionsOfReact.has(name));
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
          const name = getName(called);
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

// Finds which functions called which others, and in how many of the steps. V8 only tells
// which parts of a function ran.
function countCalls(script, coverage, functionsOfReact) {
  const rangesOfSteps = coverage.map(
    functions =>
      new Map(functions.map(({ranges}) => [ranges[0].startOffset, ranges]))
  );
  const counts = new Map();
  traverse(parse(script), {
    CallExpression(call) {
      const {callee, start} = call.node;
      const caller = call.getFunctionParent()?.node;
      if (
        caller?.type !== 'FunctionDeclaration' ||
        !functionsOfReact.has(caller.id.name) ||
        !functionsOfReact.has(callee.name)
      ) {
        return;
      }
      const steps = rangesOfSteps.flatMap((rangesOfFunctions, step) => {
        // The last range around it is the smallest one.
        const range = rangesOfFunctions
          .get(caller.start)
          ?.findLast(
            ({startOffset, endOffset}) =>
              startOffset <= start && start < endOffset
          );
        return range === undefined || range.count === 0 ? [] : [step];
      });
      if (steps.length > 0) {
        const {name} = caller.id;
        const calls = counts.get(name) ?? new Map();
        counts.set(name, calls);
        calls.set(
          callee.name,
          new Set([...(calls.get(callee.name) ?? []), ...steps])
        );
      }
    },
  });
  return counts;
}

// The calls with a number of steps that `isIncluded` wants, by the name of the caller.
function selectCalls(counts, isIncluded) {
  const selected = {};
  for (const [name, calls] of [...counts].sort()) {
    const names = [...calls]
      .filter(([, steps]) => isIncluded(steps.size))
      .map(([called]) => called)
      .sort();
    if (names.length > 0) {
      selected[name] = names;
    }
  }
  return selected;
}

async function createList(build) {
  const functionsOfReact = getFunctionsOfReact(build);
  const {text} = await bundleWithBuild(build, 'src/start-app.js');
  const {text: updateScript} = await bundleWithBuild(
    build,
    'src/update-app.js'
  );
  const html = await renderRealisticPage(build);
  const browser = await launchBrowser();
  try {
    const run = (page, ...steps) => getCoverage(browser, text, page, steps);
    const called = new Set(
      [
        ...(await run('', 'openSmall', 'clickSmall')),
        ...(await run('', 'open', 'click', 'navigate', 'goBack')),
        ...(await run(html, 'hydrate', 'click')),
      ]
        .flat()
        .map(({functionName}) => functionName)
    );
    const updates = [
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
    const coverage = await getCoverage(browser, updateScript, '', [
      'mount',
      ...updates,
      ...updates,
    ]);
    const counts = countCalls(
      updateScript,
      // The second time, nothing is there that's only for the first one.
      coverage.slice(-updates.length),
      functionsOfReact
    );
    return {
      start: [...functionsOfReact].filter(name => called.has(name)).sort(),
      mostUpdates: selectCalls(counts, count => count >= updates.length / 2),
      someUpdates: selectCalls(counts, count => count < updates.length / 2),
    };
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

// Makes a build without Closure, and calls `callback` with it.
async function withFastBuild(channel, callback) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'start-functions-'));
  try {
    const result = path.join(folder, 'build');
    execFileSync(process.execPath, [path.join(__dirname, 'build.js'), result], {
      stdio: 'inherit',
      env: {...process.env, FAST: '1', CHANNEL: channel, SERVER: '1'},
    });
    return await callback(findBuilds([result], {allowFastBuilds: true})[0]);
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

// Which functions the build puts into others with a list.
function getJoined(build, list) {
  const code = readESModule(build, 'react-dom/client');
  return joinFunctionsIn(code, {...list, joined: []}).joined;
}

async function main() {
  const [list, joinedInStable] = await withFastBuild('stable', async build => {
    const created = await createList(build);
    return [created, getJoined(build, created)];
  });
  const joinedInExperimental = await withFastBuild('experimental', build =>
    getJoined(build, list)
  );
  list.joined = joinedInStable.filter(name =>
    joinedInExperimental.includes(name)
  );
  const before = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  if (before.start.length === 0 && !process.argv.includes('--start')) {
    // Whether browsers compile those early is a decision of its own.
    list.start = [];
  }
  const isOutdated = [
    compareNames('start', list.start, before.start),
    ...['mostUpdates', 'someUpdates'].map(key =>
      compareNames(key, Object.keys(list[key]), Object.keys(before[key]))
    ),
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

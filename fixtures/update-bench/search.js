'use strict';

// Searches for updates that behave differently in two builds of React. Each search makes
// random apps of one kind that broke before, and compares each step: the page, the focus,
// what was called in which order, and errors. Some also know what's right by themselves.
//
//   node search.js <build a> <build b> [searches]   About a minute for all of them.
//   node search.js --mistakes [searches]            Checks the searches, see below.
//
//   SEED=812         Only this app, or the first of COUNT.
//   COUNT=5000       How many apps for each search.
//   DEV=1            Development builds. STRICT=1 also puts StrictMode around each app.
//   SHOW=10          Print the first 10 differences of each search, instead of 2.
//   JOBS=4           How many run at the same time. The default is one for each processor.
//
// It exits with 1 if anything is different, or wrong in one of them.
//
// Every fourth app renders the whole document, with <html>, if it has a root of its own.
//
// The builds can be those that FAST=1 makes. Don't use React today as the first one if you
// only want to know about bugs: some differences are on purpose, see Decisions in BRANCH.md.
//
// To add a search, put a file in searches/. It exports a description, how many apps take
// about 30 seconds, and `run`, which gets a page and random numbers, see searches/page.js.
//
// A search that never finds anything could be broken. So each one has mistakes to find in
// searches/mistakes, patches that put a bug into React's source. `--mistakes` builds the
// current commit with and without each of them, and fails if a search doesn't notice. If
// a patch doesn't apply anymore, that code changed, and it needs a new mistake.

const {execFileSync, fork} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createRandom,
  loadVersion,
  findDifference,
  printDifferences,
} = require('./src/compare-runs');

const FOLDER = path.join(__dirname, 'searches');
const MISTAKES = path.join(FOLDER, 'mistakes');
const IS_DEVELOPMENT = process.env.DEV === '1';
const options = {
  isDevelopment: IS_DEVELOPMENT,
  isStrict: process.env.STRICT === '1',
};

const allNames = fs
  .readdirSync(FOLDER)
  .filter(file => file.endsWith('.js') && file !== 'page.js')
  .map(file => path.basename(file, '.js'));

// Runs a part of the apps of one search, in a process of its own.
async function runPart({name, folders, seeds}) {
  // It needs jsdom, which only the processes that run apps have to load.
  const {runApp} = require('./searches/page');
  const search = require(path.join(FOLDER, name));
  const [a, b] = await Promise.all(
    folders.map((folder, i) => loadVersion('ab'[i], folder, IS_DEVELOPMENT))
  );
  const results = [];
  const run = (version, seed) => {
    process.send({seed, version: version.name});
    return runApp(search, version, createRandom(seed), {
      ...options,
      isDocument: seed % 4 === 0,
    });
  };
  for (const seed of seeds) {
    const runA = await run(a, seed);
    const runB = await run(b, seed);
    const difference = findDifference(runA, runB);
    if (difference !== null) {
      results.push({...difference, seed});
    }
    [runA, runB].forEach(({wrong}, i) => {
      if (wrong.length > 0) {
        results.push({seed, version: 'ab'[i], wrong});
      }
    });
  }
  return results;
}

// A bug can also be that React never stops. Most apps take a few milliseconds.
const MAX_SECONDS_WITHOUT_END = 60;

function runInProcess(part) {
  return new Promise((resolve, reject) => {
    const child = fork(__filename, ['--part'], {stdio: 'inherit'});
    let timer;
    child.on('message', message => {
      clearTimeout(timer);
      if (Array.isArray(message)) {
        resolve(message);
        return;
      }
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        // The apps after it are left out.
        resolve([{...message, wrong: [{step: 0, message: 'It never ends'}]}]);
      }, MAX_SECONDS_WITHOUT_END * 1000);
    });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`A search ended with ${code}`));
    });
    child.send(part);
  });
}

async function runParts(parts) {
  const jobs = Number(process.env.JOBS || os.availableParallelism());
  const waiting = parts.map((part, index) => ({part, index}));
  const results = [];
  await Promise.all(
    Array.from({length: Math.min(jobs, parts.length)}, async () => {
      while (waiting.length > 0) {
        const {part, index} = waiting.shift();
        results[index] = await runInProcess(part);
      }
    })
  );
  return results;
}

// Splits the apps of each search, so that all processors have something to do.
const APPS_PER_PART = 150;

function createParts(name, folders, firstSeed, count) {
  const parts = [];
  for (let first = 0; first < count; first += APPS_PER_PART) {
    const length = Math.min(APPS_PER_PART, count - first);
    const seeds = Array.from({length}, (_, i) => firstSeed + first + i);
    parts.push({name, folders, seeds});
  }
  return parts;
}

async function runSearches(names, folders, getCount) {
  const firstSeed = Number(process.env.SEED || 1);
  const parts = names.flatMap(name =>
    createParts(name, folders, firstSeed, getCount(name))
  );
  const results = await runParts(parts);
  return names.map(name =>
    results.filter((_, i) => parts[i].name === name).flat()
  );
}

function getDefaultCount(name) {
  const {COUNT, SEED} = process.env;
  return Number(COUNT || (SEED ? 1 : require(path.join(FOLDER, name)).count));
}

function printWrong(results, shown) {
  for (const {seed, version, wrong} of results.slice(0, shown)) {
    console.log(`\nSeed ${seed}, build ${version}, without comparing it:`);
    wrong.slice(0, 5).forEach(({step, message}) => {
      console.log(`  Step ${step}: ${message}`);
    });
  }
  if (results.length > shown) {
    console.log(`\n${results.length - shown} more are wrong.`);
  }
}

async function compareBuilds(names, folders) {
  const start = Date.now();
  const all = await runSearches(names, folders, getDefaultCount);
  const shown = Number(process.env.SHOW || 2);
  let hasFailed = false;
  names.forEach((name, i) => {
    const wrong = all[i].filter(result => result.wrong !== undefined);
    const differences = all[i].filter(result => result.wrong === undefined);
    hasFailed ||= all[i].length > 0;
    console.log(
      `${name}: ${getDefaultCount(name)} apps, ` +
        `${differences.length} different, ${wrong.length} wrong. ` +
        `Looks for ${require(path.join(FOLDER, name)).description}.`
    );
    printDifferences(differences, shown);
    printWrong(wrong, shown);
  });
  console.log(`\nTook ${Math.round((Date.now() - start) / 1000)} seconds.`);
  process.exitCode = hasFailed ? 1 : 0;
}

function build(folder, patch) {
  execFileSync(
    process.execPath,
    [path.join(__dirname, 'build.js'), folder, 'HEAD'],
    {
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {...process.env, FAST: '1', PATCHES: patch ?? ''},
    }
  );
}

function getMistakes(name) {
  const folder = path.join(MISTAKES, name);
  return fs.existsSync(folder)
    ? fs.readdirSync(folder).map(file => path.basename(file, '.patch'))
    : [];
}

async function checkMistakes(names) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mistakes-'));
  try {
    const right = path.join(folder, 'right');
    build(right);
    let hasFailed = false;
    for (const name of names) {
      const mistakes = getMistakes(name);
      if (mistakes.length === 0) {
        hasFailed = true;
        console.log(`${name} has no mistake to find`);
      }
      for (const mistake of mistakes) {
        const wrong = path.join(folder, name, mistake);
        try {
          build(wrong, path.join(MISTAKES, name, `${mistake}.patch`));
        } catch {
          hasFailed = true;
          console.log(`${name}: ${mistake} doesn't apply or build anymore`);
          continue;
        }
        const count = getDefaultCount(name);
        const [results] = await runSearches(
          [name],
          [right, wrong],
          () => count
        );
        // What's wrong without the mistake too doesn't count.
        const found = new Set(
          results.filter(({version}) => version !== 'a').map(({seed}) => seed)
        ).size;
        hasFailed ||= found === 0;
        console.log(
          `${name}: ${found === 0 ? "didn't find" : 'found'} ${mistake} ` +
            `(${found} of ${count} apps)`
        );
      }
    }
    process.exitCode = hasFailed ? 1 : 0;
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

function getNames(names) {
  const unknown = names.filter(name => !allNames.includes(name));
  if (unknown.length > 0) {
    console.error(`There's no search called ${unknown.join(' or ')}.`);
    console.error(`These are: ${allNames.join(', ')}`);
    process.exit(2);
  }
  return names.length > 0 ? names : allNames;
}

if (process.argv[2] === '--part') {
  process.once('message', async part => {
    const results = await runPart(part);
    // Timers of jsdom would keep this running.
    process.send(results, () => process.exit(0));
  });
} else {
  const args = process.argv.slice(2);
  if (args[0] === '--mistakes') {
    checkMistakes(getNames(args.slice(1)));
  } else if (args.length < 2) {
    console.error('Usage: yarn search <build a> <build b> [searches]');
    process.exit(2);
  } else {
    const [a, b, ...names] = args;
    compareBuilds(
      getNames(names),
      [a, b].map(folder => path.resolve(folder))
    );
  }
}

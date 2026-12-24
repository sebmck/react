'use strict';

// Searches for updates that behave differently in two builds of React. Each search makes
// random apps of one kind that broke before, and compares each step: the page, the focus,
// what was called in which order, what was in the same commit, and errors. Some also know
// what's right by themselves.
//
//   node search.js <build a> <build b> [searches]   About a minute for all of them.
//   node search.js --mistakes [searches]            Checks the searches, see below. Or only
//                                                  one mistake: portals/container-of-the-root
//   node search.js --today <React today> <build> [searches]   See below.
//
//   SEED=812         Only this app, or the first of COUNT.
//   COUNT=5000       How many apps for each search.
//   DEV=1            Development builds. STRICT=1 also puts StrictMode around each app.
//   PAUSE=0          Renders never pause. Then each commit has to be the same too.
//   SHOW=10          Print the first 10 differences of each search, instead of 2.
//   SERVER=<build>   Where the HTML comes from for pairs-hydrated, updates-before-hydration and
//                    half of `waiting`. build.js has to make it with SERVER=1.
//   JOBS=4           How many run at the same time. The default is CORES, which the queue of a
//                    server sets, or one for each processor.
//
// It exits with 1 if anything is different, or wrong in one of them.
//
// Every fourth app renders the whole document, with <html>, if it has a root of its own.
//
// At the end of each app, every state changes once more, also while everything is hidden, and in
// every second app every context too. The page can look right for long after React forgot
// something. After each step, what each parent in React's tree says is compared with what's
// in it as well.
//
// The builds can be those that FAST=1 makes.
//
// `--today` is for comparing with React today, which finds bugs that all of our versions
// have. Where a render pauses is different there. So this only reports an app if React today
// can't pause in any way that gives the same pages, effects and errors. Then it makes the app
// as small as it can. It gives up on some apps after MAX_RUNS=1000, which says nothing about
// them. Build React today with what's different on purpose, which takes a few minutes:
//
//   PATCHES=$(ls decisions/*.patch | paste -sd, -) node build.js /tmp/today <its commit>
//
// searches/known-differences.json has the apps that somebody looked at, with the reason. It only
// exits with 1 for others. If a search changes, its apps do too, and so that list.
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
  findOtherDifferences,
  printDifferences,
} = require('./src/compare-runs');
const {
  compareApp,
  findSmallest,
  describe,
} = require('./src/compare-with-today');
const {checkChannels} = require('./builds');
const {checkLoadedFiles} = require('./src/loaded-files');
const {getMistakes, getSearchNames} = require('./src/planted-mistakes');
const knownDifferences = require('./searches/known-differences.json');
// How many apps found each planted mistake the last time, and which test of React or
// other search finds it for sure, if only a few did.
const finds = require('./searches/mistakes/finds.json');

const FOLDER = path.join(__dirname, 'searches');
const MISTAKES = path.join(FOLDER, 'mistakes');
const IS_DEVELOPMENT = process.env.DEV === '1';
const options = {
  isDevelopment: IS_DEVELOPMENT,
  isStrict: process.env.STRICT === '1',
  neverPauses: process.env.PAUSE === '0',
};

const getOptions = seed => ({
  ...options,
  isDocument: seed % 4 === 0,
  hasWrapper: seed % 2 === 1,
});

const allNames = getSearchNames();

function loadVersions(folders) {
  return Promise.all(
    folders.map((folder, i) => loadVersion('ab'[i], folder, IS_DEVELOPMENT))
  );
}

// Runs a part of the apps of one search, in a process of its own.
async function runPart({name, folders, seeds, isForToday, isShrinking}) {
  // It needs jsdom, which only the processes that run apps have to load.
  const {runApp} = require('./searches/page');
  const search = require(path.join(FOLDER, name));
  const [a, b] = await loadVersions(folders);
  const results = [];
  let checkCount = 0;
  if (isForToday) {
    for (const seed of seeds) {
      const app = {
        // So that the timer knows which of the two never ends.
        onRun: ({name}) => process.send({seed, version: name}),
        runApp,
        search,
        createAppRandom: () => createRandom(seed),
        today: a,
        version: b,
        options: getOptions(seed),
      };
      if (isShrinking) {
        const smallest = await findSmallest(app);
        results.push(smallest === null ? null : describe(smallest));
      } else {
        const maxRuns = Number(process.env.MAX_RUNS || 1000);
        const {kind, renders} = await compareApp({...app, maxRuns});
        results.push({seed, kind, renders});
      }
    }
    return results;
  }
  const run = (version, seed) => {
    process.send({seed, version: version.name});
    // For coverage.js.
    globalThis.currentRandomApp = `${name} ${seed}`;
    return runApp(search, version, createRandom(seed), getOptions(seed));
  };
  for (const seed of seeds) {
    const runA = await run(a, seed);
    const runB = await run(b, seed);
    const difference = findDifference(runA, runB);
    if (difference !== null) {
      results.push({
        ...difference,
        seed,
        others: findOtherDifferences(runA, runB, difference),
      });
    }
    [runA, runB].forEach(({wrong, checkCount: count}, i) => {
      checkCount += count;
      if (wrong.length > 0) {
        results.push({seed, version: 'ab'[i], wrong});
      }
    });
  }
  if (seeds.length > 20 && checkCount === 0) {
    results.push({
      seed: seeds[0],
      version: 'a',
      wrong: [{step: 0, message: "React's tree was never checked"}],
    });
  }
  return results;
}

// A bug can also be that React never stops. Most apps take a few milliseconds.
const MAX_SECONDS_WITHOUT_END = 60;
// It runs each app many times.
const MAX_SECONDS_FOR_TODAY = 600;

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
      timer = setTimeout(
        () => {
          child.kill('SIGKILL');
          const endless = {
            ...message,
            wrong: [{step: 0, message: 'It never ends'}],
          };
          // The results of the apps before it are gone too, so they run again.
          const seeds = part.seeds.filter(seed => seed !== message.seed);
          resolve(
            seeds.length === 0
              ? [endless]
              : runInProcess({...part, seeds}).then(rest => [endless, ...rest])
          );
        },
        (part.isForToday
          ? (require(path.join(FOLDER, part.name)).maxSecondsForToday ??
            MAX_SECONDS_FOR_TODAY)
          : MAX_SECONDS_WITHOUT_END) * 1000
      );
    });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`A search ended with ${code}`));
    });
    child.send(part);
  });
}

// Parts of all searches that wait for a process, and how many run.
const waitingParts = [];
let runningCount = 0;

function startNextPart() {
  const jobs = Number(
    process.env.JOBS || process.env.CORES || os.availableParallelism()
  );
  if (runningCount === jobs || waitingParts.length === 0) {
    return;
  }
  runningCount++;
  const {part, resolve} = waitingParts.shift();
  resolve(
    runInProcess(part).finally(() => {
      runningCount--;
      startNextPart();
    })
  );
}

// Returns a promise for each of them.
function runParts(parts, isUrgent = false) {
  return parts.map(
    part =>
      new Promise(resolve => {
        waitingParts[isUrgent ? 'unshift' : 'push']({part, resolve});
        startNextPart();
      })
  );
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

// Returns a promise for the results of each search, so that each can be printed once it's done.
// If something stops the others, that isn't lost.
function runSearches(names, folders, getCount) {
  const firstSeed = Number(process.env.SEED || 1);
  const parts = names.flatMap(name =>
    createParts(name, folders, firstSeed, getCount(name))
  );
  const results = runParts(parts);
  return names.map(async name => {
    const ofSearch = results.filter((_, i) => parts[i].name === name);
    return (await Promise.all(ofSearch)).flat();
  });
}

function getDefaultCount(name) {
  const {COUNT, SEED} = process.env;
  return Number(COUNT || (SEED ? 1 : require(path.join(FOLDER, name)).count));
}

function printWrong(results, shown) {
  for (const {seed, version, wrong} of results.slice(0, shown)) {
    console.log(`\nSeed ${seed}, build ${version}, without comparing it:`);
    // The scorecard asks for all of it, so that it can tell if it's still the same.
    const maxLines = Number(process.env.DIFF_LINES || 5);
    wrong.slice(0, maxLines).forEach(({step, message}) => {
      // Everything of it is indented, so that the scorecard knows where it ends.
      const text = message.replace(/\n\s*/g, '\n    ');
      console.log(`  Step ${step}: ${text}`);
    });
    if (wrong.length > maxLines) {
      console.log(`  (${wrong.length - maxLines} more lines)`);
    }
  }
  if (results.length > shown) {
    console.log(`\n${results.length - shown} more are wrong.`);
  }
}

async function compareBuilds(names, folders) {
  const start = Date.now();
  checkChannels(folders);
  checkLoadedFiles(await loadVersions(folders));
  const searches = runSearches(names, folders, getDefaultCount);
  const shown = Number(process.env.SHOW || 2);
  let hasFailed = false;
  for (const [i, name] of names.entries()) {
    const results = await searches[i];
    const wrong = results.filter(result => result.wrong !== undefined);
    const differences = results.filter(result => result.wrong === undefined);
    hasFailed ||= results.length > 0;
    console.log(
      `${name}: ${getDefaultCount(name)} apps, ` +
        `${differences.length} different, ${wrong.length} wrong. ` +
        `Looks for ${require(path.join(FOLDER, name)).description}.`
    );
    printDifferences(differences, shown);
    printWrong(wrong, shown);
  }
  console.log(`\nTook ${Math.round((Date.now() - start) / 1000)} seconds.`);
  process.exitCode = hasFailed ? 1 : 0;
}

async function compareWithToday(names, folders) {
  const start = Date.now();
  const firstSeed = Number(process.env.SEED || 1);
  const shown = Number(process.env.SHOW || 2);
  // Some take much longer than others.
  const parts = names.flatMap(name =>
    Array.from({length: Math.ceil(getDefaultCount(name) / 10)}, (_, i) => ({
      name,
      folders,
      isForToday: true,
      seeds: Array.from(
        {length: Math.min(10, getDefaultCount(name) - i * 10)},
        (__, j) => firstSeed + i * 10 + j
      ),
    }))
  );
  const all = runParts(parts);
  let hasFailed = false;
  for (const name of names) {
    const ofSearch = all.filter((_, i) => parts[i].name === name);
    const results = (await Promise.all(ofSearch)).flat();
    const withKind = kind => results.filter(result => result.kind === kind);
    const sum = key =>
      results.reduce((total, {renders}) => total + (renders?.[key] ?? 0), 0);
    // Those that never ended have no kind.
    const allDifferent = results.filter(
      ({kind}) => kind === 'different' || kind === undefined
    );
    const known = knownDifferences[name] ?? {};
    // It's never known that ours doesn't end.
    const different = allDifferent.filter(
      ({seed, version}) => !(seed in known) || version === 'b'
    );
    const knownCount = allDifferent.length - different.length;
    hasFailed ||= different.length > 0;
    console.log(
      `${name}: ${results.length} apps, ${withKind('same').length} the same, ` +
        `${withKind('turns').length} if roots take their turns in another order, ` +
        `${withKind('pauses').length} if today pauses elsewhere, ` +
        `${withKind('unknown').length} unknown, ${different.length} different, ` +
        `${knownCount} different as known. ` +
        `Components rendered: ${sum('today')} today, ${sum('version')} now.`
    );
    // Somebody has decided the others.
    const unknown = withKind('unknown')
      .filter(({seed}) => !(seed in known))
      .map(({seed}) => seed);
    hasFailed ||= name in knownDifferences && unknown.length > 0;
    if (unknown.length > 0) {
      console.log(`  Unknown: ${unknown.join(', ')}`);
    }
    if (different.length > 0) {
      console.log(`  Seeds: ${different.map(({seed}) => seed).join(', ')}`);
    }
    const seeds = different.slice(0, shown).map(({seed}) => seed);
    const smallest = await Promise.all(
      runParts(
        seeds.map(seed => ({
          name,
          folders,
          isForToday: true,
          isShrinking: true,
          seeds: [seed],
        })),
        // The next search is only printed after this.
        true
      )
    );
    smallest.forEach(([description], i) => {
      console.log(`\nSeed ${seeds[i]}, as small as it gets:`);
      console.log(
        typeof description === 'string' ? description : '  It takes too long.'
      );
    });
  }
  console.log(`\nTook ${Math.round((Date.now() - start) / 1000)} seconds.`);
  process.exitCode = hasFailed ? 1 : 0;
}

function build(folder, patch) {
  execFileSync(
    process.execPath,
    [path.join(__dirname, 'build.js'), folder, 'HEAD'],
    {
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {...process.env, FAST: '1', SERVER: '1', PATCHES: patch ?? ''},
    }
  );
}

// If fewer find a mistake, it's chance.
const FEW_APPS = 0.005;

// Each is the name of a search, or of one of its mistakes, like `portals/container-of-the-root`.
async function checkMistakes(items) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mistakes-'));
  try {
    const right = path.join(folder, 'right');
    build(right);
    // Some mistakes only break pages that come from a server.
    process.env.SERVER = right;
    let hasFailed = false;
    for (const item of items) {
      const [name, only] = item.split('/');
      const mistakes = getMistakes(name).filter(
        mistake => only === undefined || mistake === only
      );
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
        const [search] = runSearches([name], [right, wrong], () => count);
        const results = await search;
        // An app that's wrong anyway says nothing about the mistake. For example, all of them
        // are if there's no HTML from a server.
        const wrongAnyway = new Set(
          results.filter(({version}) => version === 'a').map(({seed}) => seed)
        );
        if (wrongAnyway.size > 0) {
          hasFailed = true;
          console.log(
            `${name}: can't say if it finds ${mistake} (${wrongAnyway.size} of ` +
              `${count} apps are wrong without it too)`
          );
          printWrong(
            results.filter(({version}) => version === 'a'),
            1
          );
          continue;
        }
        const found = new Set(results.map(({seed}) => seed)).size;
        hasFailed ||= found === 0;
        console.log(
          `${name}: ${found === 0 ? "didn't find" : 'found'} ${mistake} ` +
            `(${found} of ${count} apps)`
        );
        const last = finds[`${name}/${mistake}`];
        if (last === undefined) {
          console.log(`  Add it to searches/mistakes/finds.json.`);
        } else if (found / count < last.found / last.of / 2) {
          console.log(
            `  WARNING: it was ${last.found} of ${last.of} before, more than twice as many.`
          );
        }
        if (found > 0 && found < count * FEW_APPS && !last?.alsoFoundBy) {
          console.log(
            '  WARNING: only a few apps find it, and nothing else. A small change to the search' +
              ' can lose it, so write a test that fails with it, and add that to finds.json.'
          );
        }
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
  if (names.length > 0) {
    return names;
  }
  // The HTML for these has to come from somewhere. The mistakes have a build for that.
  const isLeftOut = name =>
    !process.env.SERVER &&
    process.argv[2] !== '--mistakes' &&
    require(path.join(FOLDER, name)).needsServer;
  allNames
    .filter(isLeftOut)
    .forEach(name => console.log(`${name}: left out, it needs SERVER.`));
  return allNames.filter(name => !isLeftOut(name));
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
    const items = args.slice(1);
    const names = getNames(items.map(item => item.split('/')[0]));
    checkMistakes(items.length > 0 ? items : names);
  } else if (args.filter(arg => arg !== '--today').length < 2) {
    console.error(
      'Usage: yarn search [--today] <build a> <build b> [searches]'
    );
    process.exit(2);
  } else {
    const isForToday = args[0] === '--today';
    const [a, b, ...names] = isForToday ? args.slice(1) : args;
    (isForToday ? compareWithToday : compareBuilds)(
      getNames(names),
      [a, b].map(folder => path.resolve(folder))
    );
  }
}

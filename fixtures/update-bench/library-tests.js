'use strict';

// Runs the tests of many libraries with a build of React, and prints what fails, but
// not with React today and not on purpose. It needs Linux.
//
//   LIBRARIES=/tmp/libraries node library-tests.js /tmp/after
//
// The libraries aren't a part of this repository. This downloads and installs those
// that aren't in the folder yet, without running the scripts of their packages. They're
// other people's code, so their tests can't use the network, and only see their own
// folder. See library-tests/sandbox.sh. It uses `aube` and `yarn` 1, and the browsers
// that Playwright has installed:
//
//   LIBRARIES=/tmp/libraries node library-tests.js --install
//
// They need more packages than other scripts, for development and production:
//
//   COMPLETE=1 CHANNEL=stable yarn build-react /tmp/after
//
//   --only radix mui   Only some libraries.
//   --save             The build is React today: remember what fails with it.
//   --production       Run React's production files, with an `act` from outside. Without
//                      this, nearly all tests run the development files. Many tests need
//                      those, for example for warnings, so these fail with React today too.
//   --modules          The same with the ES modules that bundlers such as Vite take. React
//                      today has none, so this compares with its other production files.
//   LOGS=/tmp/logs     Where the logs go, so that two of these don't share them. Without
//                      this, they're in the folder of the libraries.
//   SHARED=<folder>    The tests can also write to this one. coverage.js needs that.
//   BEFORE=/tmp/logs   The LOGS of a run with another build. Tests that take much longer now run
//                      again with both builds in turns, and it prints those that are slower
//                      each time. A slow test passes until it reaches its time limit, so
//                      nothing else notices it. Neither build can be made with FAST=1.
//                      It doesn't report a test that takes less than 500 ms more. If most tests
//                      of a suite take longer, in two runs, it prints how many times as long.
//                      Not with --production.
//   CORES=32           How many cores it can use. Without this, all of them.
//
// If a test fails, its file runs two more times, and it only counts if it fails each
// time. A suite also fails if it runs fewer tests than before, or none.

const {execFileSync, spawn, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {FAST_BUILD_MARKER} = require('./build');
const libraries = require('./library-tests/libraries');
const {
  compareSuite,
  findSlowerTests,
  isSlower,
  isSlowerSuite,
} = require('./library-tests/slower-tests');
const {makeProductionBuild} = require('./library-tests/production-build');

const HERE = path.join(__dirname, 'library-tests');
const ATTEMPTS = 3;
const WHOLE_FILE = '(the whole file)';
const TIME_LIMIT = 10 * 60 * 1000;
// Versions that are older than these don't work with these packages of React today.
const OLDEST_REACT = {
  react: 18,
  'react-dom': 18,
  'react-is': 19,
  'react-test-renderer': 18,
  scheduler: 0.23,
};

const folder = path.resolve(process.env.LIBRARIES || 'libraries');
const logs = path.resolve(process.env.LOGS || path.join(folder, 'logs'));
const cores = Number(process.env.CORES || os.availableParallelism());

function findTools() {
  const find = name => {
    const {stdout, status} = spawnSync('which', [name], {encoding: 'utf8'});
    if (status !== 0) {
      throw new Error(`Install ${name} first.`);
    }
    return path.dirname(fs.realpathSync(stdout.trim()));
  };
  const upFromBin = tool =>
    path.basename(tool) === 'bin' ? path.dirname(tool) : tool;
  return [find('node'), find('aube'), find('yarn')].map(upFromBin).join('\n');
}

// The sandbox leaves a folder that nobody can read, and fs.rmSync never ends then.
function removeFolder(name) {
  execFileSync('rm', ['-rf', name]);
}

const running = new Set();

// Several of these scripts can run at once.
function getRunFolder(run) {
  return path.join(folder, 'runs', `${process.pid}-${run}`);
}

// Resolves to whether it succeeded.
function runInSandbox(library, run, command, {suiteCores = 4, ...env}) {
  const runFolder = getRunFolder(run);
  removeFolder(runFolder);
  fs.mkdirSync(path.join(runFolder, 'tmp'), {recursive: true});
  for (const file of ['jest-reporter.js', 'pages-server.js']) {
    fs.copyFileSync(path.join(HERE, file), path.join(runFolder, 'tmp', file));
  }
  const log = fs.openSync(path.join(logs, `${run}.txt`), 'w');
  return new Promise(resolve => {
    const child = spawn(path.join(HERE, 'sandbox.sh'), [], {
      stdio: ['ignore', log, log],
      detached: true,
      env: {
        PATH: process.env.PATH,
        HOME: os.homedir(),
        FOLDER: folder,
        LIBRARY: library,
        SHARED: process.env.SHARED,
        RUN: path.basename(runFolder),
        COMMAND: command,
        CORES: String(suiteCores),
        TOOLS: tools,
        BROWSERS:
          process.env.PLAYWRIGHT_BROWSERS_PATH ||
          path.join(os.homedir(), '.cache/ms-playwright'),
        ...env,
      },
    });
    running.add(child);
    const stop = () => process.kill(-child.pid, 'SIGKILL');
    const timer = setTimeout(stop, TIME_LIMIT);
    child.on('close', code => {
      running.delete(child);
      clearTimeout(timer);
      fs.closeSync(log);
      resolve(code === 0);
    });
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const child of running) {
      process.kill(-child.pid, 'SIGKILL');
    }
    process.exit(1);
  });
}

// -----------------------------------------------------------------------------
// Installing
// -----------------------------------------------------------------------------

function findCopiesOfReact(source) {
  const copies = [];
  const search = parent => {
    for (const entry of fs.readdirSync(parent, {withFileTypes: true})) {
      const child = path.join(parent, entry.name);
      if (!entry.isDirectory() || entry.name === '.git') {
        continue;
      }
      if (
        path.basename(parent) === 'node_modules' &&
        OLDEST_REACT.hasOwnProperty(entry.name)
      ) {
        const manifest = path.join(child, 'package.json');
        const {version} = JSON.parse(fs.readFileSync(manifest, 'utf8'));
        if (parseFloat(version) >= OLDEST_REACT[entry.name]) {
          copies.push(path.relative(source, child));
        }
        continue;
      }
      search(child);
    }
  };
  search(source);
  return copies;
}

async function install(name) {
  const {repository, tag, commit, edits = [], ...library} = libraries[name];
  const source = path.join(folder, 'sources', name);
  const marker = path.join(folder, 'copies', `${name}-${commit}.txt`);
  if (fs.existsSync(marker)) {
    return true;
  }
  console.log(`${name}: installing ${tag}`);
  removeFolder(source);
  const git = args => execFileSync('git', args, {encoding: 'utf8'}).trim();
  git([
    ...['-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth=1'],
    ...['--branch', tag, `https://github.com/${repository}`, source],
  ]);
  const actual = git(['-C', source, 'rev-parse', 'HEAD']);
  if (actual !== commit) {
    console.log(`${name}: ${tag} is another commit now, ${actual}`);
    return false;
  }
  for (const [file, from, to] of edits) {
    const fullPath = path.join(source, file);
    const code = from === null ? '' : fs.readFileSync(fullPath, 'utf8');
    const edited = from === null ? to : code.replace(from, to);
    if (edited === code) {
      throw new Error(`There's nothing to replace in ${file} of ${name}.`);
    }
    fs.writeFileSync(fullPath, edited);
  }
  const steps = [['install', library.install, {NETWORK: '1', WRITE: '1'}]];
  if (library.build !== undefined) {
    steps.push(['build', `${ADD_COMMANDS} ${library.build}`, {WRITE: '1'}]);
  }
  for (const [step, command, options] of steps) {
    const run = `${name}-${step}`;
    const succeeded = await runInSandbox(name, run, command, options);
    removeFolder(getRunFolder(run));
    if (!succeeded) {
      console.log(`${name}: ${step} failed, see ${logs}/${run}.txt`);
      return false;
    }
  }
  fs.writeFileSync(marker, findCopiesOfReact(source).join('\n'));
  return true;
}

// Makes the commands of the packages available that the current folder has, like a
// package manager.
const ADD_COMMANDS =
  'export PATH=node_modules/.bin:/mnt/library/node_modules/.bin:$PATH;';

// -----------------------------------------------------------------------------
// Running
// -----------------------------------------------------------------------------

// Vitest and Jest write the same kind of report. Returns the status of each test, with
// its file and name.
function readReport(run, reactVersion) {
  const file = path.join(getRunFolder(run), 'tmp/result.json');
  const tests = new Map();
  if (!fs.existsSync(file)) {
    return tests;
  }
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const add = (testFile, fullName, status, message, duration) => {
    // Lexical has the version in the names of some.
    const name = fullName.replaceAll(reactVersion, '<version>');
    tests.set(`${testFile} > ${name}`, {
      file: testFile,
      name,
      status,
      message,
      duration,
    });
  };
  for (const result of report.testResults || []) {
    const testFile = result.name.replace('/mnt/library/', '');
    if (result.status === 'failed' && result.assertionResults.length === 0) {
      add(testFile, WHOLE_FILE, 'failed', result.message);
    }
    for (const test of result.assertionResults) {
      add(
        testFile,
        test.fullName,
        test.status,
        test.failureMessages?.[0],
        test.duration
      );
    }
  }
  // Playwright has groups in groups.
  const addGroup = (group, names) => {
    for (const spec of group.specs || []) {
      const result = spec.tests[0]?.results[0];
      add(
        spec.file,
        [...names, spec.title].join(' '),
        spec.ok ? 'passed' : 'failed',
        result?.error?.message,
        result?.duration
      );
    }
    for (const inner of group.suites || []) {
      addGroup(inner, [...names, inner.title]);
    }
  };
  for (const group of report.suites || []) {
    addGroup(group, []);
  }
  return tests;
}

function getFailed(tests) {
  return [...tests].filter(([, test]) => test.status === 'failed');
}

// Only what takes long enough to compare. If a test ran out of time, it's in here too.
function getDurations(tests) {
  return Object.fromEntries(
    [...tests]
      .filter(([, {duration}]) => duration > 50)
      .map(([id, {duration}]) => [id, Math.round(duration)])
  );
}

// These are patterns, and the suite can start in another folder than the names do. So it's only
// the end of each name, but with the folder: all of Ariakit's are test.ts.
function getPatterns(tests) {
  return [...new Set(tests.map(test => test.file))]
    .map(file => file.split('/').slice(-2).join('/'))
    .join(' ');
}

function readFileOfRunBefore(name) {
  return JSON.parse(
    fs.readFileSync(path.resolve(process.env.BEFORE, name), 'utf8')
  );
}

// The build of the run that BEFORE says. It has to be made like this one, or the times say more
// about the bundler than about React.
function findBuildBefore(build) {
  if (!process.env.BEFORE) {
    return null;
  }
  const {folder: buildBefore} = readFileOfRunBefore('build.json');
  if (!fs.existsSync(buildBefore)) {
    throw new Error(
      `BEFORE needs its build too, and ${buildBefore} isn't there.`
    );
  }
  for (const folder of [buildBefore, build]) {
    if (fs.existsSync(path.join(folder, FAST_BUILD_MARKER))) {
      throw new Error(
        `${folder} was built with FAST=1. That isn't what we ship, so its times` +
          " can't be compared. Run it without BEFORE, or build it without FAST."
      );
    }
  }
  return buildBefore;
}

// How long the tests of a suite took in the run that BEFORE says, and its build.
function readRunBefore(build, logName) {
  const name = `${logName}-times.json`;
  return build !== null && fs.existsSync(path.resolve(process.env.BEFORE, name))
    ? {build, times: readFileOfRunBefore(name)}
    : null;
}

async function runSuite(
  {library, suite, name, logName, isProduction, before},
  build,
  today
) {
  const different = Object.values(suite.different || {}).flat();
  const reasons = (isProduction && today !== undefined && suite.known) || {};
  const known = new Map();
  const isKnown = (id, test) =>
    today !== undefined &&
    (today.failed.includes(id) ||
      different.some(name =>
        name.endsWith(' ') ? test.name.startsWith(name) : test.name === name
      ));
  const {version: reactVersion} = JSON.parse(
    fs.readFileSync(path.join(build, 'react/package.json'), 'utf8')
  );
  const copies = fs.readFileSync(
    path.join(folder, 'copies', `${library}-${libraries[library].commit}.txt`),
    'utf8'
  );
  const command =
    ADD_COMMANDS +
    (isProduction && libraries[library].production
      ? `${libraries[library].production} || exit 1;`
      : '') +
    (suite.folder ? ` cd ${suite.folder};` : '') +
    ` ${suite.command}`;
  const start = Date.now();
  let attempt = 1;
  let all;
  // The failures so far, with the message of the first time.
  let failures;
  let failedFirst = [];
  let durations = {};
  let files = '';
  for (; attempt <= ATTEMPTS; attempt++) {
    const run = `${logName}-${attempt}`;
    await runInSandbox(library, run, command, {
      REACT: build,
      COPIES: copies,
      FILES: files,
      suiteCores: suite.cores,
    });
    const tests = readReport(run, reactVersion);
    removeFolder(getRunFolder(run));
    const failed = getFailed(tests).filter(([id, test]) => {
      if (isKnown(id, test)) {
        return false;
      }
      if (Object.hasOwn(reasons, test.name)) {
        known.set(id, reasons[test.name]);
        return false;
      }
      return true;
    });
    if (attempt === 1) {
      all = tests;
      failures = new Map(failed);
      failedFirst = [...failures.keys()];
      durations = getDurations(tests);
    } else {
      // If a file didn't load the first time, its tests only show up now.
      const loaded = new Set();
      for (const [id, test] of tests) {
        if (!all.has(id)) {
          all.set(id, test);
        }
        if (test.name !== WHOLE_FILE) {
          loaded.add(test.file);
        }
      }
      for (const [id, {file, name: testName}] of failures) {
        if (
          testName === WHOLE_FILE
            ? loaded.has(file)
            : tests.has(id) && tests.get(id).status !== 'failed'
        ) {
          failures.delete(id);
        }
      }
      for (const [id, test] of failed) {
        // It never ran before.
        if (all.get(id) === test) {
          failures.set(id, test);
        }
      }
    }
    if (failures.size === 0) {
      break;
    }
    files = getPatterns([...failures.values()]);
  }
  let slowerSuite = null;
  if (before !== null && isSlowerSuite(compareSuite(before.times, durations))) {
    // The computer may only have been busy for a moment.
    const run = `${logName}-slower-suite`;
    await runInSandbox(library, run, command, {
      REACT: build,
      COPIES: copies,
      FILES: '',
      suiteCores: suite.cores,
    });
    const again = compareSuite(
      before.times,
      getDurations(readReport(run, reactVersion))
    );
    removeFolder(getRunFolder(run));
    slowerSuite = isSlowerSuite(again) ? again : null;
  }
  let slower = before === null ? [] : findSlowerTests(before.times, durations);
  for (let i = 1; i <= ATTEMPTS && slower.length > 0; i++) {
    const testPatterns = getPatterns(slower.map(({id}) => all.get(id)));
    const pair = [];
    for (const [which, testedBuild] of [
      ['before', before.build],
      ['after', build],
    ]) {
      const run = `${logName}-slower-${which}-${i}`;
      await runInSandbox(library, run, command, {
        REACT: testedBuild,
        COPIES: copies,
        FILES: testPatterns,
        suiteCores: suite.cores,
      });
      pair.push(readReport(run, reactVersion));
      removeFolder(getRunFolder(run));
    }
    slower = slower
      .map(({id}) => ({
        id,
        before: Math.round(pair[0].get(id)?.duration),
        after: Math.round(pair[1].get(id)?.duration),
      }))
      .filter(isSlower);
  }
  const flaky = [...failedFirst].filter(id => !failures.has(id));
  return {
    tests: all.size,
    failures,
    flaky,
    known,
    durations,
    slower,
    slowerSuite,
    seconds: Math.round((Date.now() - start) / 1000),
    attempts: Math.min(attempt, ATTEMPTS),
  };
}

// Starts the ones that use the most cores first, as long as there are enough.
async function runAll(jobs, onDone) {
  const waiting = [...jobs].sort((a, b) => b.cores - a.cores);
  let free = Math.max(cores, 8);
  await new Promise(resolve => {
    let active = 0;
    const next = () => {
      if (waiting.length === 0 && active === 0) {
        resolve();
      }
      for (let i = 0; i < waiting.length; ) {
        if (waiting[i].cores > free) {
          i++;
          continue;
        }
        const [job] = waiting.splice(i, 1);
        free -= job.cores;
        active++;
        job
          .run()
          .catch(error => ({error}))
          .then(result => {
            free += job.cores;
            active--;
            onDone(job, result);
            next();
          });
      }
    };
    next();
  });
}

let tools;

async function main() {
  const args = process.argv.slice(2);
  const flags = ['--install', '--save', '--production', '--modules'].filter(
    flag => args.includes(flag)
  );
  const isModules = flags.includes('--modules');
  const isProduction = isModules || flags.includes('--production');
  const rest = args.filter(arg => !flags.includes(arg));
  const only = rest.includes('--only')
    ? rest.splice(rest.indexOf('--only')).slice(1)
    : Object.keys(libraries);
  const unknown = only.filter(name => !libraries.hasOwnProperty(name));
  const [build] = rest;
  if (
    unknown.length > 0 ||
    (build === undefined && !flags.includes('--install'))
  ) {
    console.error(
      unknown.length > 0
        ? `There's no library ${unknown.join(', ')}.`
        : 'Usage: LIBRARIES=<folder> node library-tests.js <build>'
    );
    process.exit(2);
  }
  if (process.env.BEFORE && isProduction) {
    console.error(
      'BEFORE only compares development builds. Run it without --production or --modules.'
    );
    process.exit(2);
  }
  if (process.platform !== 'linux') {
    console.error('This needs Linux, because the tests run in a sandbox.');
    process.exit(2);
  }
  for (const name of ['react-dom/test-utils.js', 'react-test-renderer']) {
    if (build !== undefined && !fs.existsSync(path.join(build, name))) {
      console.error(`${build} doesn't have ${name}. Build it with COMPLETE=1.`);
      process.exit(2);
    }
  }
  const buildBefore = build === undefined ? null : findBuildBefore(build);
  tools = findTools();
  fs.mkdirSync(logs, {recursive: true});
  for (const name of ['sources', 'homes', 'runs', 'copies']) {
    fs.mkdirSync(path.join(folder, name), {recursive: true});
  }

  let hasFailed = false;
  const installed = [];
  await runAll(
    only.map(name => ({name, cores: 8, run: () => install(name)})),
    ({name}, result) => {
      if (result === true) {
        installed.push(name);
      } else {
        console.log(`${name}: ${result ? result.error : "it isn't installed"}`);
        hasFailed = true;
      }
    }
  );

  if (build !== undefined) {
    const isSaving = flags.includes('--save');
    const todayFile = path.join(
      HERE,
      isProduction ? 'today-production.json' : 'today.json'
    );
    const readToday = () => JSON.parse(fs.readFileSync(todayFile, 'utf8'));
    const today = readToday();
    const saved = {};
    const getLogName = name =>
      name.replace(/\W+/g, '-') +
      (isModules ? '-modules' : isProduction ? '-production' : '');
    let testedBuild = fs.realpathSync(build);
    if (isProduction) {
      testedBuild = path.join(folder, 'runs', `${process.pid}-build`);
      makeProductionBuild(build, testedBuild, isModules);
    }
    fs.writeFileSync(
      path.join(logs, 'build.json'),
      JSON.stringify({folder: fs.realpathSync(build)})
    );
    const jobs = [];
    for (const library of installed) {
      for (const [name, suite] of Object.entries(libraries[library].suites)) {
        if (isProduction && name.endsWith(', production')) {
          // It always does.
          continue;
        }
        const known = isSaving ? undefined : today[name];
        jobs.push({
          name,
          cores: suite.cores || 4,
          run: () =>
            runSuite(
              {
                library,
                suite,
                name,
                logName: getLogName(name),
                isProduction,
                before: readRunBefore(buildBefore, getLogName(name)),
              },
              testedBuild,
              known || {failed: [], tests: 0}
            ),
        });
      }
    }
    let count = 0;
    let known = 0;
    let suites = 0;
    let knownProblems = 0;
    const times = [];
    const slower = [];
    const slowerSuites = [];
    await runAll(jobs, ({name}, result) => {
      const {tests, failures, flaky, error} = result;
      if (error) {
        throw error;
      }
      suites++;
      times.push({name, seconds: result.seconds, attempts: result.attempts});
      count += tests;
      fs.writeFileSync(
        path.join(logs, `${getLogName(name)}-times.json`),
        JSON.stringify(result.durations)
      );
      slower.push(...result.slower.map(test => ({suite: name, ...test})));
      if (result.slowerSuite !== null) {
        slowerSuites.push({name, ...result.slowerSuite});
      }
      const log = path.join(logs, `${getLogName(name)}-failures.txt`);
      fs.writeFileSync(
        log,
        [...failures].map(([id, test]) => `${id}\n${test.message}\n`).join('\n')
      );
      if (isSaving) {
        saved[name] = {tests, failed: [...failures.keys()].sort()};
        console.log(`${name}: ${tests} tests, ${failures.size} fail`);
        return;
      }
      if (flaky.length > 0) {
        // If it's the same one each time, it can still be a race.
        console.log(`\n${name}: ${flaky.length} only failed at first`);
        flaky.forEach(id => console.log(`  ${id}`));
      }
      for (const [id, reason] of result.known) {
        knownProblems++;
        console.log(`\nKNOWN ${name}: ${id}\n    ${reason}`);
      }
      const expected = today[name]?.tests || 0;
      known += today[name]?.failed.length || 0;
      if (tests === 0 || tests < expected) {
        hasFailed = true;
        console.log(
          `\n${name}: only ${tests} of ${expected} tests ran.` +
            ` See ${logs}/${getLogName(name)}-1.txt`
        );
      }
      if (failures.size > 0) {
        hasFailed = true;
        console.log(`\n${name}: ${failures.size} new, see ${log}`);
        for (const [id, {message = ''}] of failures) {
          const line = message
            .split('\n')
            .find(text => /\S/.test(text) && !text.includes('failed to run'));
          console.log(`  ${id}\n    ${(line || '').trim().slice(0, 200)}`);
        }
      }
    });
    if (isProduction) {
      removeFolder(testedBuild);
    }
    for (const {name, count, factor} of slowerSuites) {
      console.log(
        `\nSLOWER SUITE: ${name} takes ${factor.toFixed(2)} times as long as with the` +
          ` build of ${process.env.BEFORE} (median of ${count} tests), twice. If the` +
          ' computer was as busy as before, look at React.'
      );
    }
    if (slower.length > 0) {
      console.log(
        `\nSLOWER: ${slower.length} tests take longer than with the build of` +
          ` ${process.env.BEFORE}, each time in ${ATTEMPTS} turns:`
      );
      for (const {suite, id, before, after} of slower) {
        console.log(`  ${suite}: ${before} ms, now ${after} ms\n    ${id}`);
      }
    }
    times.sort((a, b) => b.seconds - a.seconds);
    console.log(
      '\nThe slowest: ' +
        times
          .slice(0, 5)
          .map(
            ({name, seconds, attempts}) =>
              `${name} ${seconds} s` +
              (attempts > 1 ? ` (ran ${attempts} times)` : '')
          )
          .join(', ')
    );
    if (isSaving) {
      // Others may have saved theirs in the meantime.
      const sorted = Object.fromEntries(
        Object.entries({...readToday(), ...saved}).sort(([a], [b]) =>
          a < b ? -1 : 1
        )
      );
      fs.writeFileSync(todayFile, JSON.stringify(sorted, null, 2) + '\n');
    } else {
      console.log(
        `\n${count} tests in ${suites} suites, ${known} of them fail with React today.` +
          (knownProblems > 0 ? ` KNOWN: ${knownProblems}.` : '') +
          (hasFailed ? '' : ' Nothing new failed.')
      );
    }
  }
  process.exit(hasFailed ? 1 : 0);
}

main();

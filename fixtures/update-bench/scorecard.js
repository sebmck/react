'use strict';

// Runs everything that a release has to pass, except for what measures time, and makes the
// table that says what each check did, on which file, and what nobody checked.
//
//   TODAY=<folder> node scorecard.js <folder> <commit> [--last <commit>] [--only <checks>]
//   TODAY=<folder> node scorecard.js <folder> <commit> --table
//
//   <folder>   Where the builds and the results go. A check that has a result for this commit
//              doesn't run again, unless its script or the builds of React today changed.
//   TODAY      Builds of React today, in folders called `stable`, `experimental` and
//              `development`, all made with SERVER=1, and `decisions` from build-decisions.js.
//              Make them in a checkout of that version, because it needs other packages.
//   --last     The release before. Without it, what compares with that one is missing. If
//              something differs from React today, this also runs that part again with the
//              release before, so that the table can say what's new. Its old results can't,
//              because the scripts may have changed since then. The scripts only print the first
//              difference of an app, so a new one that comes after an old one isn't seen.
//   --only     Only these, for example `--only browsers forms`.
//   --table    Only print the table again.
//   CORES=32   How many cores it can use. The default is half of them.
//   BUNDLERS=<folder>   Has Rollup, webpack, Vite and others in node_modules.
//
// scorecard-checks.js has the checks. Each writes results/<commit>/<check>.json, and other
// scripts can add their own files there. It exits with 1 if something failed, was cut short or
// has no result. What isn't covered on purpose, with a reason, doesn't count as that. But it's
// in the table, and at the top there's how much it is.

const {execFileSync, spawn} = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const {getHashFile, getHashOfPatches} = require('./build-decisions');
const {resolveInBuild} = require('./builds');
const {CHECKS, FILES} = require('./scorecard-checks');
// Failures that aren't bugs: for each check, the failure as it's in the result, and the reason.
const accepted = require('./scorecard-accepted.json');

const REPOSITORY = path.resolve(__dirname, '../..');
const RUN = process.env.RUN ?? path.join(__dirname, 'run.py');
const CORES = Number(process.env.CORES ?? os.availableParallelism() >> 1);
// What an app imports, and the CommonJS file that our scripts load instead.
const IMPORTS_OF_APPS = [
  ['react', 'react/cjs/react.production.js'],
  ['react-dom', 'react-dom/cjs/react-dom.production.js'],
  ['react-dom/client', 'react-dom/cjs/react-dom-client.production.js'],
];

const git = (...args) =>
  execFileSync('git', args, {cwd: REPOSITORY, encoding: 'utf8'}).trim();

// -----------------------------------------------------------------------------
// Running
// -----------------------------------------------------------------------------

let freeCores = CORES;
const waiting = [];

function startNext() {
  while (waiting.length > 0) {
    const cores = Math.min(CORES, waiting[0].cores);
    if (cores > freeCores) {
      return;
    }
    freeCores -= cores;
    waiting.shift().start(() => {
      freeCores += cores;
      startNext();
    });
  }
}

// React today is where this branch began, and its builds have to be from there.
const getCommitOfToday = () => git('merge-base', 'HEAD', 'main');

// Returns the exit code. The queue refuses a command if this checkout has too many there.
async function run(args, {env = {}, cores = 1, cwd = __dirname, log}) {
  const release = await new Promise(resolve => {
    waiting.push({cores, start: resolve});
    startNext();
  });
  try {
    while (true) {
      const file = fs.openSync(log, 'w');
      const code = await new Promise((resolve, reject) => {
        const child = spawn(
          'python3',
          [RUN, 'heavy', process.execPath, ...args.map(String)],
          {
            cwd,
            stdio: ['ignore', file, file],
            // Nothing else from the shell, because ONLY, SEED or COUNT would leave out a part.
            env: {
              ...Object.fromEntries(
                [
                  'PATH',
                  'HOME',
                  'NODE_PATH',
                  'URGENT',
                  'RUN_FOLDER',
                  'TMPDIR',
                  'PLAYWRIGHT_BROWSERS_PATH',
                ]
                  .filter(name => process.env[name] !== undefined)
                  .map(name => [name, process.env[name]])
              ),
              MINUTES: '20',
              // A fingerprint of a difference needs all of it.
              DIFF_LINES: '1000000',
              ...env,
              CORES: String(Math.min(CORES, cores)),
            },
          }
        );
        child.on('error', reject);
        child.on('close', resolve);
      });
      fs.closeSync(file);
      if (code !== 75) {
        return code;
      }
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  } finally {
    release();
  }
}

// React's own tests load its packages through node_modules. If that's a link to another
// checkout, they test the files there, and many fail for no reason.
function checkPackages(repository) {
  const found = path.join(repository, 'node_modules/react');
  const expected = path.join(fs.realpathSync(repository), 'packages/react');
  if (!fs.existsSync(found) || fs.realpathSync(found) !== expected) {
    throw new Error(
      `${found} isn't the package in this checkout. Install the packages here, ` +
        "or copy node_modules, but don't link to those of another checkout."
    );
  }
}

// -----------------------------------------------------------------------------
// Builds
// -----------------------------------------------------------------------------

async function build(folder, commit, env) {
  if (!fs.existsSync(folder)) {
    const log = `${folder}.log`;
    const temporary = `${folder}-unfinished`;
    fs.rmSync(temporary, {recursive: true, force: true});
    const args = [path.join(__dirname, 'build.js'), temporary, commit];
    if ((await run(args, {env, cores: 4, log})) !== 0) {
      throw new Error(`The build failed, see ${log}`);
    }
    fs.renameSync(temporary, folder);
  }
  return folder;
}

// Makes a copy of a build in which every import gets one file: the CommonJS file, or in its place
// the code of the ES module that an app gets. Without that, our scripts take the ES modules of
// both builds, and there's nothing to compare.
function useFilesOfApps(folder, name) {
  const copy = `${folder}-${name}`;
  fs.rmSync(copy, {recursive: true, force: true});
  fs.cpSync(folder, copy, {recursive: true});
  for (const [request, file] of IMPORTS_OF_APPS) {
    const [packageName, ...rest] = request.split('/');
    const manifestFile = path.join(copy, packageName, 'package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.exports[['.', ...rest].join('/')] =
      './' + path.relative(packageName, file);
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    if (name === 'cjs') {
      continue;
    }
    const entry = resolveInBuild({root: folder}, request, [
      'module',
      'production',
    ]);
    if (!entry.includes(`${path.sep}esm${path.sep}`)) {
      throw new Error(`An app that imports ${request} gets ${entry}.`);
    }
    esbuild.buildSync({
      entryPoints: [entry],
      outfile: path.join(copy, file),
      allowOverwrite: true,
      bundle: true,
      packages: 'external',
      format: 'cjs',
      platform: 'neutral',
      define: {'process.env.NODE_ENV': '"production"'},
      banner: {js: '"use strict";'},
      minify: name === 'minified',
      logLevel: 'error',
    });
  }
  return copy;
}

async function createBuilds(folder, commit) {
  fs.mkdirSync(folder, {recursive: true});
  const get = (name, env) =>
    build(path.join(folder, name), commit, {SERVER: '1', ...env});
  const [stable, experimental, development, complete] = await Promise.all([
    get('stable', {CHANNEL: 'stable'}),
    get('experimental', {}),
    get('development', {DEV: '1'}),
    // With the files for development and for production, like the packages.
    get('complete', {CHANNEL: 'stable', COMPLETE: '1'}),
  ]);
  return {
    stable,
    experimental,
    development,
    complete,
    stableCommonJS: useFilesOfApps(stable, 'cjs'),
    stableESM: useFilesOfApps(stable, 'esm'),
    stableMinified: useFilesOfApps(stable, 'minified'),
    experimentalESM: useFilesOfApps(experimental, 'esm'),
  };
}

// Everything that React's tests on built files need, in the build folder of this repository.
const PACKAGE_PARTS = 12;
async function createPackages(commit, logFolder) {
  await Promise.all(
    ['stable', 'experimental'].map(async channel => {
      const folder = path.join(REPOSITORY, 'build', `oss-${channel}`);
      const marker = path.join(REPOSITORY, 'build', `${channel}-commit`);
      if (
        !fs.existsSync(marker) ||
        fs.readFileSync(marker, 'utf8') !== commit
      ) {
        fs.rmSync(marker, {force: true});
        fs.rmSync(folder, {recursive: true, force: true});
        fs.mkdirSync(folder, {recursive: true});
        const codes = await Promise.all(
          Array.from({length: PACKAGE_PARTS}, (_, part) =>
            run(
              [
                path.join(__dirname, 'build-for-tests.js'),
                folder,
                commit,
                channel,
                part,
                PACKAGE_PARTS,
              ],
              {log: path.join(logFolder, `packages-${channel}-${part}.log`)}
            )
          )
        );
        if (codes.some(code => code !== 0)) {
          throw new Error(`The packages failed, see ${logFolder}`);
        }
        fs.writeFileSync(marker, commit);
      }
      useFilesOfApps(folder, 'esm', false);
      useFilesOfApps(folder, 'esm-minified', true);
    })
  );
}

function findBuildsOfToday(folder) {
  if (folder === undefined) {
    throw new Error('Set TODAY to a folder with builds of React today.');
  }
  const get = name => {
    const found = path.resolve(folder, name);
    if (!fs.existsSync(found)) {
      throw new Error(`${found} is missing.`);
    }
    return fs.realpathSync(found);
  };
  const decisions = get('decisions');
  const hashFile = getHashFile(decisions);
  if (
    !fs.existsSync(hashFile) ||
    fs.readFileSync(hashFile, 'utf8') !== getHashOfPatches()
  ) {
    throw new Error(
      `${decisions} is from other patches than those in decisions. ` +
        'Make it again with build-decisions.js.'
    );
  }
  return {
    stable: get('stable'),
    experimental: get('experimental'),
    development: get('development'),
    decisions,
  };
}

// -----------------------------------------------------------------------------
// Checks
// -----------------------------------------------------------------------------

// All commands of a check, as one result.
function addUp(check, results, browser) {
  const sum = key => results.reduce((total, result) => total + result[key], 0);
  const failures = results.flatMap(result => result.failures);
  const cases = sum('cases');
  return {
    check: check.id,
    axis: check.axis,
    file: check.file,
    against: check.against,
    browser: browser && (results.find(it => it.browser)?.browser ?? browser),
    unit: check.unit,
    expected: sum('expected'),
    cases,
    passed: Math.max(
      0,
      cases - sum('onPurpose') - sum('alsoToday') - failures.length
    ),
    onPurpose: sum('onPurpose'),
    // React today fails these too.
    alsoToday: sum('alsoToday'),
    // A part of `passed`: React today does it too, if it's stopped at other places.
    onlyPauses: sum('onlyPauses'),
    failed: failures.length,
    skipped: sum('skipped'),
    repeated: sum('repeated'),
    // Of those, how many only failed with our build before that.
    repeatedInBuild: sum('repeatedInBuild'),
    notCovered: results.flatMap(result => result.notCovered),
    failures,
    isComplete: results.every(({isComplete}) => isComplete),
    whyUnfinished: [
      ...new Set(results.flatMap(result => result.whyUnfinished)),
    ],
  };
}

// What a command found. Everything that isn't clear counts as a failure or as not finished.
function readJob(check, job, output, code, browser) {
  const result = check.read(output, job);
  const isComplete =
    result !== null &&
    result.cases >= (job.atLeast ?? 1) &&
    (job.expected === undefined || result.cases === job.expected);
  const failures = [...(result?.failures ?? [])];
  // The scripts exit with 1 if they found something. Any other code means that something
  // stopped them, also if they had found something before that.
  if (code !== 0 && (code !== 1 || failures.length === 0)) {
    failures.push(`${path.basename(job.script)} exited with ${code}`);
  }
  const whyUnfinished = [];
  if (!isComplete || (code !== 0 && code !== 1)) {
    whyUnfinished.push(
      ...(output.match(
        /^(?:run\.py: stopped after.*|\w+ isn't installed\.)$|\d+ skipped because .*?(?=,|$)/gm
      ) ?? [])
    );
    if (whyUnfinished.length === 0) {
      whyUnfinished.push(
        `${path.basename(job.script)} ` +
          (result === null
            ? `printed no result, and exited with ${code}`
            : isComplete
              ? `exited with ${code}`
              : `ran ${result.cases} of ${job.expected ?? `at least ${job.atLeast ?? 1}`}`)
      );
    }
  }
  const repeated = [
    ...output.matchAll(
      /(\d+) needed more than one try(?:, (\d+) of them only with our build)?/g
    ),
  ];
  return {
    cases: result?.cases ?? 0,
    onPurpose: result?.onPurpose ?? 0,
    alsoToday: result?.alsoToday ?? 0,
    skipped: result?.skipped ?? 0,
    repeated: repeated.reduce((sum, [, all]) => sum + Number(all), 0),
    repeatedInBuild: repeated.reduce(
      (sum, [, , ours]) => sum + Number(ours ?? 0),
      0
    ),
    whyUnfinished,
    notCovered: result?.notCovered ?? [],
    onlyPauses: result?.onlyPauses ?? 0,
    failures,
    isComplete,
    expected: job.expected ?? job.atLeast ?? result?.cases ?? 0,
    browser: output.match(new RegExp(`^${browser} (\\d[\\d.]*)`, 'm'))?.[0],
  };
}

const getName = (check, browser) =>
  browser === null ? check.id : `${check.id}-${browser}`;

// Runs the jobs of a check, or only some of them.
function runJobs(check, browser, jobs, logFolder, name, isNeeded = () => true) {
  fs.mkdirSync(logFolder, {recursive: true});
  return Promise.all(
    jobs.map(async (job, i) => {
      if (!isNeeded(i)) {
        return null;
      }
      const log = path.join(logFolder, `${name}-${i + 1}.log`);
      const code = await run([path.join(__dirname, job.script), ...job.args], {
        env: {...job.env, ...(browser && {BROWSER: browser})},
        cores: job.cores,
        cwd: job.isInRepository ? REPOSITORY : __dirname,
        log,
      });
      const output = fs.readFileSync(log, 'utf8');
      return readJob(check, job, output, code, browser);
    })
  );
}

const writeResult = (file, result) =>
  fs.writeFileSync(file, JSON.stringify(result, null, 2) + '\n');

async function runCheck(check, browser, builds, commit, resultFolder) {
  const name = getName(check, browser);
  const jobs = check.getJobs(builds, browser);
  const logFolder = path.join(resultFolder, 'logs');
  const results = await runJobs(check, browser, jobs, logFolder, name);
  const result = {
    ...addUp(check, results, browser),
    failuresOfJobs: results.map(({failures}) => failures),
    inputs: hashInputs(check, builds.today, builds.last?.commit),
    commit,
    command: jobs.map(({script, args}) =>
      [path.basename(script), ...args].join(' ')
    ),
    log: path.join(logFolder, `${name}-*.log`),
    finished: new Date().toISOString(),
  };
  writeResult(path.join(resultFolder, `${name}.json`), result);
  console.log(`${describe(result)} ${name}`);
}

// Runs what differs from React today again with the last release, and adds what differs there.
async function addFailuresOfLast(check, browser, builds, resultFolder) {
  const name = getName(check, browser);
  const file = path.join(resultFolder, `${name}.json`);
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (
    (result.last?.commit === builds.last.commit && result.last.isComplete) ||
    getOpenFailures(result).length === 0
  ) {
    return;
  }
  const build = await builds.last.getAll();
  const results = await runJobs(
    check,
    browser,
    check.getJobs({...builds, build}, browser),
    path.join(resultFolder, 'logs'),
    `${name}-last`,
    i =>
      result.failuresOfJobs[i].some(
        failure => findReason(check, failure) === undefined
      )
  );
  result.last = {
    commit: builds.last.commit,
    failures: results.flatMap(job => job?.failures ?? []),
    isComplete: results.every(job => job === null || job.isComplete),
  };
  writeResult(file, result);
  console.log(`${describe(result)} ${name}`);
}

// Whether the reason for a failure is in scorecard-accepted.json. Only one with a fingerprint
// can have one, because without that nobody knows if it's the same failure.
const findReason = (check, failure) =>
  / \[[0-9a-f]{8}\]$/.test(failure) ? accepted[check.id]?.[failure] : undefined;

const getOpenFailures = result =>
  result.failures.filter(
    failure => findReason({id: result.check}, failure) === undefined
  );

// How many of the open failures the last release doesn't have. Only one with the same
// fingerprint is the same, and each of them only counts once.
function countNewFailures(result) {
  const old = result.last.failures.filter(failure =>
    / \[[0-9a-f]{8}\]$/.test(failure)
  );
  return getOpenFailures(result).filter(failure => {
    const index = old.indexOf(failure);
    if (index !== -1) {
      old.splice(index, 1);
    }
    return index === -1;
  }).length;
}

// What a result depends on, except for the commit. If a check or a script changes, its old
// result says nothing about the new one. The scripts use each other, so this has all of them.
function hashInputs(check, today, lastCommit) {
  const hash = crypto.createHash('sha256');
  hash.update(String(check.getJobs)).update(String(check.read));
  const files = fs
    .readdirSync(__dirname)
    .filter(
      file => file.endsWith('.js') && !/scorecard|check-numbers/.test(file)
    );
  for (const folder of ['src', 'searches']) {
    files.push(
      ...fs
        .readdirSync(path.join(__dirname, folder), {recursive: true})
        .map(file => path.join(folder, file))
    );
  }
  for (const file of files.sort()) {
    const fullPath = path.join(__dirname, file);
    if (fs.statSync(fullPath).isFile()) {
      hash.update(file).update(fs.readFileSync(fullPath));
    }
  }
  if (check.against === 'React today') {
    hash.update(fs.readFileSync(getHashFile(today.decisions)));
    for (const name of ['stable', 'experimental', 'development']) {
      for (const mode of ['production', 'development']) {
        const file = `react-dom/cjs/react-dom-client.${mode}.js`;
        const fullPath = path.join(today[name], file);
        if (fs.existsSync(fullPath)) {
          hash.update(fs.readFileSync(fullPath));
        }
      }
    }
  }
  if (check.against === 'the last release') {
    hash.update(String(lastCommit));
  }
  return hash.digest('hex').slice(0, 16);
}

// Results from before `--last` ran anything again don't say which command had which failure.
const isFromThisVersion = (result, check, today, lastCommit) =>
  result.failuresOfJobs !== undefined &&
  result.inputs === hashInputs(check, today, lastCommit);

// -----------------------------------------------------------------------------
// The table
// -----------------------------------------------------------------------------

const format = number => number.toLocaleString('en-US');

// Green is only for what passed completely. What failed for a known reason, or didn't run, never
// looks like that.
function getState(result) {
  return getOpenFailures(result).length > 0
    ? 'failed'
    : !result.isComplete || result.notCovered?.length > 0
      ? 'unfinished'
      : result.failures.length > 0 || result.alsoToday > 0
        ? 'explained'
        : 'passed';
}

const SYMBOLS = {
  passed: '🟢',
  explained: '🔵',
  unfinished: '🟡',
  failed: '❌',
  missing: '🔴',
};

function describe(result) {
  const state = getState(result);
  const open = getOpenFailures(result).length;
  const passed = `${format(result.cases - (result.alsoToday ?? 0) - result.failed)} passed`;
  const text =
    state === 'failed'
      ? `${format(open)} of ${format(result.cases)} failed` +
        (result.last === undefined
          ? ''
          : result.last.isComplete
            ? `, ${format(countNewFailures(result))} of them new since the last release`
            : `, at most ${format(countNewFailures(result))} of them new, because the last release didn’t finish`) +
        (open === result.failed
          ? ''
          : `, and ${format(result.failed - open)} ${result.failed - open === 1 ? 'is' : 'are'} different for a known reason`) +
        (result.isComplete ? '' : ', and it didn’t finish')
      : !result.isComplete
        ? `Not finished: ${format(result.cases)} of ${format(result.expected)}`
        : state === 'explained'
          ? result.failed > 0
            ? `${passed}, ${format(result.failed)} are different for a known reason`
            : passed
          : passed;
  return `${SYMBOLS[state]} ${text}`;
}

// Only `isCurrent` ones count. Another version of a check could have found something else.
function readResults(folder, commit, isCurrent) {
  const results = new Map();
  for (const file of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    if (file.endsWith('.json')) {
      const result = JSON.parse(
        fs.readFileSync(path.join(folder, file), 'utf8')
      );
      if (result.commit !== commit) {
        throw new Error(`${file} is about ${result.commit}, not ${commit}.`);
      }
      if (!isCurrent(result)) {
        console.log(`${file} is from an older version of the check.`);
        continue;
      }
      results.set(result.check, [...(results.get(result.check) ?? []), result]);
    }
  }
  return results;
}

// Everyone has to see what the build was compared with, and in which version.
function describeBase(check, lastCommit) {
  const today = `React today (${getCommitOfToday().slice(0, 10)})`;
  return check.against === 'React today'
    ? today
    : check.against === 'the last release'
      ? `the last release (${lastCommit?.slice(0, 10) ?? 'unknown'})`
      : check.showsToday
        ? `What’s right, and ${today}`
        : (check.against ?? 'What’s right');
}

function createTable(checks, results, lastCommit) {
  const known = new Set(checks.map(({id}) => id));
  const others = [...results.values()]
    .flat()
    .filter(({check}) => !known.has(check))
    .map(result => ({...result, id: result.check, what: result.what}));
  const all = [...checks, ...others];
  const counts = {
    passed: 0,
    explained: 0,
    unfinished: 0,
    failed: 0,
    missing: 0,
  };
  const lines = [];
  for (const axis of new Set(all.map(check => check.axis))) {
    lines.push(
      `\n**${axis}**\n`,
      '| What we do | React’s file | Compared with | Result | What it can’t see |',
      '| --- | --- | --- | --- | --- |'
    );
    for (const check of all.filter(it => it.axis === axis)) {
      const found = results.get(check.id) ?? [];
      const isMissing = browser =>
        !found.some(it => (it.browser ?? '').startsWith(browser));
      const cells = found.map(result => {
        const onPurpose =
          result.onPurpose > 0
            ? `, ${format(result.onPurpose)} of them different on purpose`
            : '';
        const alsoToday =
          result.alsoToday > 0
            ? `, ${format(result.alsoToday)} fail in React today too`
            : '';
        const onlyPauses =
          result.onlyPauses > 0
            ? `, ${format(result.onlyPauses)} depend on where a render is paused, in React today too`
            : '';
        const reasons = [
          ...new Set(result.failures.map(it => findReason(check, it))),
        ].filter(Boolean);
        return (
          (result.browser ? `${result.browser}: ` : '') +
          describe(result) +
          onPurpose +
          alsoToday +
          onlyPauses +
          (result.skipped > 0
            ? `, ${format(result.skipped)} skipped by React itself`
            : '') +
          (result.repeated > 0
            ? `, ${format(result.repeated)} needed more than one try` +
              (result.repeatedInBuild > 0
                ? `, **${format(result.repeatedInBuild)} of them only with our build**`
                : '')
            : '') +
          (result.whyUnfinished ?? []).map(reason => `<br>${reason}`).join('') +
          reasons.map(reason => `<br>${reason}`).join('') +
          (result.notCovered?.length > 0
            ? `<br>**Not run:**<br>${result.notCovered.join('<br>')}`
            : '')
        );
      });
      if (found.length === 0) {
        cells.push(
          check.missing === undefined
            ? '🔴 **No result**'
            : `🔴 **Not covered.** ${check.missing}`
        );
      } else {
        for (const browser of check.browsers ?? []) {
          if (isMissing(browser)) {
            cells.push(`${browser}: 🔴 **No result**`);
          }
        }
      }
      cells.forEach((cell, i) => {
        // That would end the cell.
        cells[i] = cell.replace(/\|/g, '\\|');
      });
      for (const cell of cells) {
        for (const state of Object.keys(SYMBOLS)) {
          counts[state] += cell.includes(SYMBOLS[state]) ? 1 : 0;
        }
      }
      lines.push(
        `| ${check.what} (${check.unit}) | ${FILES[check.file]} | ` +
          `${describeBase(check, lastCommit)} | ${cells.join('<br>')} | ` +
          `${check.blind ?? ''} |`
      );
    }
  }
  return {
    counts,
    text:
      `🟢 ${counts.passed} passed, 🔵 ${counts.explained} passed except for known ` +
      `differences, 🟡 ${counts.unfinished} didn’t run completely, ` +
      `❌ ${counts.failed} failed, 🔴 ${counts.missing} not covered\n${lines.join('\n')}\n`,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const getOption = name => {
    const index = args.indexOf(name);
    if (index === -1) {
      return null;
    }
    const next = args.findIndex((it, i) => i > index && it.startsWith('--'));
    return args
      .splice(index, (next === -1 ? args.length : next) - index)
      .slice(1);
  };
  const isOnlyTable = getOption('--table') !== null;
  const last = getOption('--last')?.[0];
  const only = getOption('--only');
  if (args.length !== 2) {
    console.error(
      'Usage: TODAY=<builds> yarn scorecard <folder> <commit> ' +
        '[--last <commit>] [--only <checks>] [--table]'
    );
    process.exit(2);
  }
  const folder = path.resolve(args[0]);
  const commit = git('rev-parse', '--verify', `${args[1]}^{commit}`);
  const unknown = (only ?? []).find(id => !CHECKS.some(it => it.id === id));
  if (unknown !== undefined) {
    throw new Error(`There's no check called ${unknown}.`);
  }
  const resultFolder = path.join(folder, 'results', commit.slice(0, 10));
  fs.mkdirSync(resultFolder, {recursive: true});
  const today = findBuildsOfToday(process.env.TODAY);
  const lastCommit = last && git('rev-parse', '--verify', `${last}^{commit}`);

  if (!isOnlyTable) {
    checkPackages(REPOSITORY);
    const getFolder = hash => path.join(folder, 'builds', hash.slice(0, 10));
    const [ours, stableOfLast] = await Promise.all([
      createBuilds(getFolder(commit), commit),
      lastCommit &&
        (fs.mkdirSync(getFolder(lastCommit), {recursive: true}),
        build(path.join(getFolder(lastCommit), 'stable'), lastCommit, {
          SERVER: '1',
          CHANNEL: 'stable',
        })),
    ]);
    let buildsOfLast;
    const builds = {
      today,
      build: ours,
      last: stableOfLast && {
        stable: stableOfLast,
        commit: lastCommit,
        // Only if something fails, because that takes a while.
        getAll: () =>
          (buildsOfLast ??= createBuilds(getFolder(lastCommit), lastCommit)),
      },
      bundlers: process.env.BUNDLERS,
    };
    // The tests come from this checkout. Other commits on top don't matter, as long as they
    // don't change the packages.
    const hasSamePackages =
      git('diff', '--name-only', commit, '--', 'packages') === '';
    const runs = [];
    const comparisons = [];
    let needsPackages = false;
    for (const check of CHECKS) {
      if (
        check.getJobs === undefined ||
        (only !== null && !only.includes(check.id))
      ) {
        continue;
      }
      if (check.against === 'the last release' && !builds.last) {
        console.log(`Skipped ${check.id}, because there's no --last.`);
        continue;
      }
      if (
        (check.file === 'source' || check.needsPackages) &&
        !hasSamePackages
      ) {
        console.log(
          `Skipped ${check.id}, because the packages here aren't those of ${args[1]}.`
        );
        continue;
      }
      for (const browser of check.browsers ?? [null]) {
        const file = path.join(resultFolder, `${getName(check, browser)}.json`);
        if (builds.last && check.against === 'React today') {
          comparisons.push(() =>
            addFailuresOfLast(check, browser, builds, resultFolder)
          );
        }
        if (
          !fs.existsSync(file) ||
          !isFromThisVersion(
            JSON.parse(fs.readFileSync(file, 'utf8')),
            check,
            today,
            lastCommit
          )
        ) {
          // An old result must not stay if this one doesn't finish.
          fs.rmSync(file, {force: true});
          needsPackages ||= check.needsPackages === true;
          runs.push(() =>
            runCheck(check, browser, builds, commit, resultFolder)
          );
        }
      }
    }
    if (needsPackages) {
      const logFolder = path.join(resultFolder, 'logs');
      fs.mkdirSync(logFolder, {recursive: true});
      await createPackages(commit, logFolder);
    }
    await Promise.all(runs.map(start => start()));
    await Promise.all(comparisons.map(start => start()));
  }

  const {text, counts} = createTable(
    CHECKS,
    readResults(resultFolder, commit, result => {
      const check = CHECKS.find(({id}) => id === result.check);
      // Other scripts can add results that this knows nothing about.
      return (
        check?.getJobs === undefined ||
        isFromThisVersion(result, check, today, lastCommit)
      );
    }),
    lastCommit
  );
  fs.writeFileSync(path.join(resultFolder, 'table.md'), text);
  console.log(`\n${text}`);
  const hasNoResult = text.includes('**No result**');
  process.exitCode =
    counts.failed + counts.unfinished > 0 || hasNoResult ? 1 : 0;
}

module.exports = {checkPackages, addUp, createTable, getState, readJob};

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}

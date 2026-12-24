'use strict';

// Finds out how much of React our checks reach, and what none of them does.
//
//   node coverage.js <folder> [commit]                 Run everything, and write the results.
//   node coverage.js <folder> [commit] --only tests    Only some sources, see coverage-tools/sources.js.
//   node coverage.js <folder> --report                 Only read the results again.
//
//   <folder>          Where the builds and the results go. A source that's done doesn't run
//                     again, so remove its folder in <folder>/ran to repeat it.
//   LIBRARIES=<folder>   Also run the tests of libraries, see library-tests.js. Only on Linux.
//   CORES=32          How many cores it can use. The default is half of them.
//   GUIDE=<file>      Also put the tables into this file, such as ../../BRANCH_TESTING.md.
//   SCORECARD=<folder>   Also write coverage.json for scorecard.js, into its results of this
//                     commit.
//
// It makes a build that's still readable, and changes it so that each function and each
// branch writes down that it ran. Then it runs the tests, random apps, browsers and
// benchmarks with that, and adds up what ran. Branches are if, else, ?:, &&, ||, ??, case and
// catch, and an if without else counts both ways. What Closure removes doesn't count.
//
// It writes to <folder>:
//
//   coverage.json       The numbers, for other scripts.
//   never-ran.json      For each file, the functions and branches that nothing reached.
//   logs/               What each script printed.
//
// That something ran doesn't mean that a check would notice if it was wrong. For that, see
// `node search.js --mistakes`.
//
// If a source is missing or didn't get to its end, the numbers are too low. Then it exits
// with 1 and leaves the guide alone. With --only, some are missing on purpose, so only the
// guide stays as it is.
//
// A folder is for one commit. Without a commit, it takes the files as they are now. If some
// aren't committed, it says so, and the guide stays as it is, too. The same goes for PATCHES,
// see build.js.

const {execFileSync, spawn} = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {REPOSITORY, createCopy} = require('./build');
const {makeRecordingBuild} = require('./coverage-tools/recording-build');
const {
  readPoints,
  countPoints,
  readFeatures,
  listNeverRan,
} = require('./coverage-tools/results');
const {createTables, replaceTables} = require('./coverage-tools/tables');
const features = require('./coverage-tools/features');
const sources = require('./coverage-tools/sources');

const RUN = process.env.RUN ?? path.join(__dirname, 'run.py');
const CORES = Number(process.env.CORES ?? os.availableParallelism() >> 1);
const PACKAGES = [
  ...['react/index', 'react/jsx', 'react.react-server'],
  ...['react/compiler-runtime', 'react-dom/', 'react-dom.react-server'],
  ...['react-jsx-runtime.react-server', 'react-compiler-runtime.react-server'],
  ...['react-dom-server', 'scheduler', 'react-is', 'react-test-renderer'],
  ...['react-noop-renderer', 'react-reconciler', 'react-server-dom-'],
  ...['react-art', 'react-server/', 'react-client/', 'react-refresh'],
  ...['use-sync-external-store', 'use-subscription', 'react-cache'],
  ...['jest-react', 'react-debug-tools', 'react-suspense-test-utils'],
];

const git = (...args) =>
  execFileSync('git', args, {cwd: REPOSITORY, encoding: 'utf8'}).trim();

// What it's about: a commit, and whether there's more in the files than that.
function getVersion(commit) {
  const patches = (process.env.PATCHES || '')
    .split(',')
    .filter(Boolean)
    .map(file => path.basename(file));
  return {
    commit: git('rev-parse', `${commit ?? 'HEAD'}^{commit}`),
    patches,
    hasChanges:
      patches.length > 0 ||
      (commit === undefined &&
        git('status', '--porcelain', '--', 'packages', 'scripts') !== ''),
  };
}

const readVersion = folder =>
  JSON.parse(fs.readFileSync(path.join(folder, 'version.json'), 'utf8'));

// Makes a copy of the repository with a build of all packages. The tests run in there.
function prepare(folder, commit) {
  const copy = path.join(folder, 'copy');
  const plain = path.join(folder, 'plain');
  const version = getVersion(commit);
  if (fs.existsSync(plain)) {
    const before = readVersion(folder);
    if (
      before.commit !== version.commit ||
      before.hasChanges ||
      version.patches.length > 0
    ) {
      throw new Error(
        `${folder} is about ${before.commit}` +
          `${before.hasChanges ? ' with changes' : ''}. Use another folder, or remove it.`
      );
    }
    return {copy, plain};
  }
  fs.rmSync(copy, {recursive: true, force: true});
  fs.mkdirSync(copy, {recursive: true});
  createCopy(copy, commit);
  console.log('Building');
  execFileSync(
    process.execPath,
    [
      './scripts/rollup/build-all-release-channels.js',
      '--release-channel=stable',
      PACKAGES.join(','),
      '--type=NODE_PROD,NODE_DEV,NODE_ES2015,ESM_PROD,ESM_DEV',
    ],
    {
      cwd: copy,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {...process.env, RELEASE_CHANNEL: 'stable', FAST_BUILD: '1'},
    }
  );
  fs.writeFileSync(path.join(folder, 'version.json'), JSON.stringify(version));
  fs.renameSync(path.join(copy, 'build/oss-stable'), plain);
  return {copy, plain};
}

// Browsers can't write files, so they send what ran.
async function startServer(folder) {
  const ran = new Map();
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => {
      body += chunk;
    });
    request.on('end', () => {
      response.writeHead(204, {'access-control-allow-origin': '*'}).end();
      const source = request.url.slice(1);
      if (request.method !== 'POST' || !Object.hasOwn(sources, source)) {
        return;
      }
      const target = path.join(folder, source);
      for (const line of body.split('\n')) {
        const [kind, name, ...rest] = line.split('\t');
        if (kind === 'feature') {
          fs.appendFileSync(
            path.join(target, 'browser.tsv'),
            [name, ...rest].join('\t') + '\n'
          );
        } else if (kind === 'point') {
          const file = path.join(target, `${name}-browser.bin`);
          const bytes = ran.get(file) ?? [];
          ran.set(file, bytes);
          bytes[Number(rest[0])] = 1;
        }
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    save(source) {
      for (const [file, bytes] of ran) {
        if (path.dirname(file) === path.join(folder, source)) {
          fs.writeFileSync(
            file,
            Uint8Array.from(bytes, byte => byte ?? 0)
          );
        }
      }
    },
    close: () => server.close(),
  };
}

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

function runJob({script, args, env, cores, inCopy}, copy, logFile) {
  return new Promise(resolve => {
    waiting.push({
      cores,
      start(onDone) {
        const log = fs.openSync(logFile, 'w');
        const child = spawn(
          'python3',
          [RUN, 'heavy', process.execPath, script, ...args.map(String)],
          {
            cwd: inCopy ? copy : __dirname,
            stdio: ['ignore', log, log],
            env: {
              ...process.env,
              NODE_OPTIONS: [
                process.env.NODE_OPTIONS,
                `--require ${path.join(__dirname, 'coverage-tools/allow-local-requests.js')}`,
              ]
                .filter(Boolean)
                .join(' '),
              CORES: String(cores),
              ...env,
            },
          }
        );
        child.on('close', code => {
          fs.closeSync(log);
          onDone();
          resolve({code, output: fs.readFileSync(logFile, 'utf8')});
        });
      },
    });
    startNext();
  });
}

async function runSource(id, {folder, copy, plain, server}) {
  const source = sources[id];
  const ran = path.join(folder, 'ran', id);
  const recording = path.join(folder, 'recording', id);
  makeRecordingBuild({
    build: plain,
    result: recording,
    folder: ran,
    writesTo: source.writesTo,
    url: `${server.url}/${id}`,
  });
  const jobs = source.jobs({plain, recording, folder: ran});
  if (jobs.some(({inCopy}) => inCopy)) {
    const target = path.join(copy, 'build/oss-stable');
    fs.rmSync(target, {recursive: true, force: true});
    fs.cpSync(recording, target, {recursive: true});
  }
  const results = await Promise.all(
    jobs.map(async (job, i) => {
      const logFile = path.join(folder, 'logs', `${id}-${i + 1}.log`);
      const {code, output} = await runJob(job, copy, logFile);
      return source.isDone(output, code, job)
        ? null
        : `${path.basename(job.script)} ${job.args.slice(2).join(' ')}, see ${logFile}`;
    })
  );
  server.save(id);
  const unfinished = results.filter(result => result !== null);
  fs.writeFileSync(
    path.join(ran, 'done.json'),
    JSON.stringify({jobs: jobs.length, unfinished}, null, 2)
  );
  console.log(
    `${source.name}: ${jobs.length - unfinished.length} of ${jobs.length} done`
  );
  unfinished.forEach(job => console.log(`  Not done: ${job}`));
}

// What scorecard.js reads from each check. Code that nothing reached doesn't fail, it's in the
// text. Only what didn't get to its end does.
function createScorecardResult(
  {commit, hasChanges, files, sources: done, missing},
  folder
) {
  const results = Object.values(done);
  const jobs = results.reduce((sum, source) => sum + source.jobs, 0);
  const failures = results.flatMap(({unfinished}) => unfinished);
  const client = files['react-dom/react-dom-client'];
  const getPercent = (part, all) => Math.round((part / all) * 100);
  return {
    check: 'coverage',
    axis: 'coverage',
    commit,
    channel: 'stable',
    file: 'cjs',
    against: null,
    browser: null,
    unit: 'scripts',
    expected: jobs,
    cases: jobs,
    passed: jobs - failures.length,
    onPurpose: 0,
    failed: failures.length,
    failures,
    isComplete: failures.length === 0 && missing.length === 0 && !hasChanges,
    summary:
      `${getPercent(client.functions, client.allFunctions)}% of the functions and ` +
      `${getPercent(client.branches, client.allBranches)}% of the branches of ` +
      'react-dom/client run in at least one check',
    command: `node coverage.js ${folder}`,
    log: path.join(folder, 'logs'),
    finished: new Date().toISOString(),
  };
}

function report(folder, isPartial) {
  const getFolder = id => path.join(folder, 'ran', id);
  const ids = Object.keys(sources).filter(id =>
    fs.existsSync(path.join(getFolder(id), 'done.json'))
  );
  if (ids.length === 0) {
    throw new Error(`There are no results in ${folder}.`);
  }
  const CLIENT = 'react-dom/react-dom-client';
  const all = readPoints(ids.map(getFolder));
  const pointsBySource = new Map(
    ids.map(id => [id, readPoints([getFolder(id)]).get(CLIENT)])
  );
  const isReachedByOthers = (key, id) =>
    ids.some(
      other => other !== id && pointsBySource.get(other).get(key).hasRun
    );
  const result = {
    ...readVersion(folder),
    files: Object.fromEntries(
      [...all].map(([file, points]) => [file, countPoints(points)])
    ),
    sources: Object.fromEntries(
      ids.map(id => {
        const points = pointsBySource.get(id);
        const onlyHere = [...points].filter(
          ([key, {kind, hasRun}]) =>
            hasRun && kind !== 'function' && !isReachedByOthers(key, id)
        );
        return [
          id,
          {
            name: sources[id].name,
            ...JSON.parse(
              fs.readFileSync(path.join(getFolder(id), 'done.json'), 'utf8')
            ),
            ...countPoints(points),
            branchesOnlyHere: onlyHere.length,
            features: readFeatures([getFolder(id)]),
          },
        ];
      })
    ),
    withoutReactTests: countPoints(
      readPoints(ids.filter(id => id !== 'tests').map(getFolder)).get(CLIENT) ??
        new Map()
    ),
    features: Object.keys(features),
    missing: Object.keys(sources).filter(id => !ids.includes(id)),
  };
  fs.writeFileSync(
    path.join(folder, 'coverage.json'),
    JSON.stringify(result, null, 2) + '\n'
  );
  fs.writeFileSync(
    path.join(folder, 'never-ran.json'),
    JSON.stringify(
      Object.fromEntries(
        [...all].map(([file, points]) => [file, listNeverRan(points)])
      ),
      null,
      2
    ) + '\n'
  );
  if (process.env.SCORECARD) {
    fs.writeFileSync(
      path.join(process.env.SCORECARD, 'coverage.json'),
      JSON.stringify(createScorecardResult(result, folder), null, 2) + '\n'
    );
  }
  const tables = createTables(result);
  console.log(`\n${Object.values(tables).join('\n\n')}`);
  const unfinished = Object.values(result.sources).flatMap(
    source => source.unfinished
  );
  if (result.missing.length > 0) {
    console.log(`\nWithout: ${result.missing.join(', ')}`);
  }
  if (unfinished.length > 0) {
    console.log(
      `\nToo low, because these weren't done:\n${unfinished.join('\n')}`
    );
  }
  if (result.hasChanges) {
    console.log(
      `\nIt also has changes that aren't in ${result.commit}` +
        `${result.patches.length > 0 ? `: ${result.patches.join(', ')}` : ''}.`
    );
  }
  if (process.env.GUIDE) {
    if (
      unfinished.length === 0 &&
      result.missing.length === 0 &&
      !result.hasChanges
    ) {
      replaceTables(path.resolve(process.env.GUIDE), tables);
    } else {
      console.log('\nThe guide stays as it is.');
    }
  }
  return unfinished.length === 0 && (isPartial || result.missing.length === 0);
}

async function main() {
  const args = process.argv.slice(2);
  const isPartial = args.includes('--only');
  const only = isPartial
    ? args.splice(args.indexOf('--only')).slice(1)
    : Object.keys(sources);
  const [folderName, commit] = args.filter(arg => !arg.startsWith('--'));
  const unknown = only.find(id => !Object.hasOwn(sources, id));
  if (folderName === undefined || unknown !== undefined) {
    console.error(
      'Usage: yarn coverage <folder> [commit] [--only <sources>] [--report]\n' +
        `Sources: ${Object.keys(sources).join(', ')}`
    );
    process.exit(2);
  }
  const folder = path.resolve(folderName);
  if (!args.includes('--report')) {
    fs.mkdirSync(path.join(folder, 'logs'), {recursive: true});
    const {copy, plain} = prepare(folder, commit);
    const server = await startServer(path.join(folder, 'ran'));
    try {
      await Promise.all(
        only
          .filter(id => {
            const {needs} = sources[id];
            return (
              (needs === undefined || process.env[needs]) &&
              !fs.existsSync(path.join(folder, 'ran', id, 'done.json'))
            );
          })
          .map(id => runSource(id, {folder, copy, plain, server}))
      );
    } finally {
      server.close();
    }
  }
  process.exitCode = report(folder, isPartial) ? 0 : 1;
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

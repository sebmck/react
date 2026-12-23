'use strict';

// Everything that matters about what someone does in real apps, for two builds of React:
//
//   PACKAGES=<folder> node profile-apps/metrics.js <build> <build> [--only antd/theme ...]
//
// The first build is measured twice, as if it was another one. If those two differ as much
// as the builds do, it says that it's unclear.
//
// Counts come from Linux, where `perf` needs `sudo`, and times and energy from a Mac that
// has nothing else to do. To have both in one report, copy the folder of the results from
// one to the other, and leave out the builds there. The apps are in it too:
//
//   node profile-apps/metrics.js [--only antd]
//
//   OUTPUT=/tmp/metrics   The folder. What's in there already isn't measured again.
//   MAX_SECONDS=220       Doesn't start another round after this. Rounds are complete.
//   ROUNDS=5              At most 12 if it's not set, for times.
//   TIMES=1              Measure times on Linux too, to try it.
//   PRINT=1               Only print the report.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {findBuilds} = require('../builds');
const {
  parseSelected,
  bundleApp,
  readApp,
  toFileName,
  INPUTS,
} = require('./apps');
const {compare, compareRounds} = require('./numbers');

const FOLDER = path.resolve(process.env.OUTPUT || '/tmp/metrics');
const SCRIPTS = path.join(FOLDER, 'apps');
const ROUNDS = Number(process.env.ROUNDS || 5);
const MAX_ROUNDS = Number(process.env.ROUNDS || 12);
const MAX_SECONDS = Number(process.env.MAX_SECONDS || Infinity);
const IS_MAC = os.platform() === 'darwin';
const VERSIONS = ['a', 'b', 'a2'];

// In the order of the report. `digits` is how many are after the point.
const METRICS = {
  firstPaint: ['until the first paint, ms', 1],
  content: ['until the content is there, ms', 1],
  reacts: ['until it reacts, ms', 1],
  nextPaint: ['until the next paint, ms', 1],
  shown: ['until the new page is there, ms', 1],
  mainThread: ['main thread, ms', 2],
  processorTime: ['all threads, ms', 2],
  energy: ['energy, mJ', 2],
  allCycles: ['cycles, million', 1],
  allInstructions: ['instructions, million', 1],
  instructions: ['instructions on the main thread, million', 1],
  cycles: ['cycles on the main thread, million (server)', 1],
  branchMisses: ['wrong branches, thousand', 0],
  cacheMisses: ['data not in the first cache, thousand', 0],
  codeMisses: ['code not in the first cache, thousand', 0],
  compiling: ['compiling on the main thread, ms', 2],
  optimizingHere: ['optimizing on the main thread, ms', 2],
  optimizing: ['optimizing on all threads, ms', 2],
  collecting: ['collecting garbage, ms', 2],
  collections: ['garbage collections', 2],
  longestCollection: ['longest garbage collection, ms', 2],
  reactCalls: ["calls of React's functions", 0],
  allocated: ['allocated, KB', 0],
  memory: ['memory that stays, MB', 2],
};

// These are nearly the same in each run.
const EXACT = ['reactCalls', 'allocated', 'memory'];
const TIMES = [
  'nextPaint',
  'shown',
  'content',
  'mainThread',
  'processorTime',
  'energy',
];

function save(app, action, kind, version, round, result) {
  const file = toFileName(app, action, kind, version, round);
  fs.writeFileSync(path.join(FOLDER, `${file}.json`), JSON.stringify(result));
}

const isSaved = (...parts) =>
  fs.existsSync(path.join(FOLDER, `${toFileName(...parts)}.json`));

// Each build is first in some rounds and last in others, so that warming up or other work
// on the machine doesn't always hit the same one.
const getOrder = round => VERSIONS.map((_, i) => VERSIONS[(i + round) % 3]);

async function measureOnScreen(selected) {
  const {measureTimes} = require('./times');
  const start = Date.now();
  // The first browser takes longer to start than all others.
  const [warmUp] = selected.keys();
  await measureTimes(warmUp, readApp(SCRIPTS, warmUp, 'a'), []);
  let longest = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const roundStart = Date.now();
    const load = os.loadavg()[0].toFixed(1);
    for (const [app, all] of selected) {
      const actions = all.filter(action => INPUTS[app][action] !== undefined);
      for (const version of getOrder(round)) {
        if (!isSaved(app, 'all', 'times', version, round)) {
          const files = readApp(SCRIPTS, app, version);
          const result = await measureTimes(app, files, actions);
          save(app, 'all', 'times', version, round, result);
        }
      }
    }
    const now = Date.now();
    longest = Math.max(longest, now - roundStart);
    console.log(
      `round ${round + 1}: ${((now - roundStart) / 1000).toFixed(0)} s, load ${load}`
    );
    if ((now - start + longest) / 1000 > MAX_SECONDS) {
      return;
    }
  }
}

async function measureCounters(selected) {
  const run = require('./run');
  const jobs = [];
  for (const [app, actions] of selected) {
    for (const action of actions) {
      for (let round = 0; round < ROUNDS; round++) {
        for (const version of getOrder(round)) {
          jobs.push([app, action, 'counts', version, round]);
          // These are nearly the same each time.
          if (round < 2) {
            jobs.push([app, action, 'objects', version, round]);
          }
        }
      }
    }
  }
  await run.inParallel(
    jobs.filter(job => !isSaved(...job)),
    async ([app, action, kind, version, round]) => {
      const files = readApp(SCRIPTS, app, version);
      const measure =
        kind === 'counts' ? run.measureCounts : run.measureObjects;
      save(app, action, kind, version, round, await measure(files, action));
    }
  );
}

// Map of "antd, theme, first" -> metric -> version -> numbers.
function readResults(selected) {
  const results = new Map();
  for (const file of fs.readdirSync(FOLDER)) {
    const match = /^(.+?)~(.+?)~(\w+)~(a2?|b)~(\d+)\.json$/.exec(file);
    if (match === null) {
      continue;
    }
    const [, app, action, kind, version, round] = match;
    if (!selected.has(app)) {
      continue;
    }
    const name = selected.get(app).find(it => toFileName(it) === action);
    if (name === undefined && action !== 'all') {
      continue;
    }
    const phases = JSON.parse(fs.readFileSync(path.join(FOLDER, file), 'utf8'));
    for (const [phase, metrics] of Object.entries(phases)) {
      // Each run of any action opens the app too.
      const label =
        phase === 'open' || action === 'all'
          ? `${app}, ${phase}`
          : `${app}, ${name}, ${phase}`;
      if (!results.has(label)) {
        results.set(label, {});
      }
      const all = results.get(label);
      for (const [metric, value] of Object.entries(metrics)) {
        const values = ((all[metric] ??= {rounds: kind === 'times'})[
          version
        ] ??= []);
        if (kind === 'times') {
          values[round] = value;
        } else {
          values.push(value);
        }
      }
    }
  }
  return results;
}

const formatChange = change =>
  `${change >= 0 ? '+' : ''}${(change * 100).toFixed(1)}%`;

function printReport(selected, names) {
  const results = readResults(selected);
  const order = [...results.keys()].sort((a, b) => {
    const rank = label => (/, open$/.test(label) ? 0 : 1);
    const app = label => label.split(',')[0];
    return (
      app(a).localeCompare(app(b)) || rank(a) - rank(b) || a.localeCompare(b)
    );
  });
  const compared = new Map();
  for (const label of order) {
    console.log(`\n${label}`);
    console.log(
      `  ${''.padEnd(46)}${names[0].padStart(16)}${names[1].padStart(16)}` +
        `${'change'.padStart(10)}${'copy'.padStart(9)}`
    );
    const byMetric = new Map();
    compared.set(label, byMetric);
    for (const [metric, [title, digits]] of Object.entries(METRICS)) {
      const values = results.get(label)[metric];
      if (values?.a && values.b && values.a2) {
        const it = values.rounds
          ? compareRounds(values.a, values.b, values.a2)
          : compare(values.a, values.b, values.a2, EXACT.includes(metric));
        byMetric.set(metric, it);
        const change =
          it.result === 'clear' ? formatChange(it.change) : it.result;
        console.log(
          `  ${title.padEnd(46)}${it.base.toFixed(digits).padStart(16)}` +
            `${it.value.toFixed(digits).padStart(16)}${change.padStart(10)}` +
            `${formatChange(it.copy).padStart(9)}`
        );
      }
    }
  }
  return compared;
}

// Where the number of instructions says something else than the time.
function printDisagreements(compared) {
  const EXPLANATIONS = [
    'optimizing',
    'compiling',
    'collecting',
    'branchMisses',
    'codeMisses',
    'cacheMisses',
    'reactCalls',
    'allocated',
  ];
  console.log('\nWhere instructions say something else than the time');
  let count = 0;
  for (const [label, metrics] of compared) {
    const instructions =
      metrics.get('instructions') ?? metrics.get('allInstructions');
    for (const name of TIMES) {
      const time = metrics.get(name);
      if (
        instructions === undefined ||
        time === undefined ||
        // Only what's certain, and only if they aren't close.
        (time.result !== 'clear' && instructions.result !== 'clear') ||
        time.result === 'unclear' ||
        instructions.result === 'unclear' ||
        Math.abs(time.change - instructions.change) < 0.04
      ) {
        continue;
      }
      count++;
      const reasons = EXPLANATIONS.filter(
        reason => metrics.get(reason)?.result === 'clear'
      ).map(
        reason =>
          `${METRICS[reason][0]} ${formatChange(metrics.get(reason).change)}`
      );
      console.log(
        `  ${label}: ${METRICS[name][0]} ${formatChange(time.change)}, instructions ` +
          `${formatChange(instructions.change)}. Also changed: ${reasons.join('; ') || 'nothing for certain'}`
      );
    }
  }
  if (count === 0) {
    console.log('  Nowhere for certain.');
  }
  console.log('\nHow well each number predicts the time on the main thread');
  for (const name of [
    'instructions',
    'allInstructions',
    'allCycles',
    'cycles',
    'processorTime',
    'energy',
    'reactCalls',
    'allocated',
  ]) {
    const pairs = [...compared.values()]
      .map(metrics => [
        metrics.get(name)?.change,
        metrics.get('mainThread')?.change,
      ])
      .filter(pair => pair.every(Number.isFinite));
    if (pairs.length < 5) {
      continue;
    }
    const mean = i =>
      pairs.reduce((sum, pair) => sum + pair[i], 0) / pairs.length;
    const [x, y] = [mean(0), mean(1)];
    const sum = f => pairs.reduce((total, pair) => total + f(pair), 0);
    const correlation =
      sum(([a, b]) => (a - x) * (b - y)) /
      Math.sqrt(sum(([a]) => (a - x) ** 2) * sum(([, b]) => (b - y) ** 2));
    const off = pairs.map(([a, b]) => Math.abs(a - b)).sort((a, b) => a - b);
    console.log(
      `  ${METRICS[name][0].padEnd(46)} correlation ${correlation.toFixed(2)}, ` +
        `usually ${(off[off.length >> 1] * 100).toFixed(1)} points off, ${pairs.length} cases`
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const folders = separator === -1 ? args : args.slice(0, separator);
  const selected = parseSelected(
    separator === -1 ? [] : args.slice(separator + 1)
  );
  fs.mkdirSync(FOLDER, {recursive: true});
  const namesFile = path.join(FOLDER, 'builds.txt');
  if (folders.length > 0) {
    const [a, b] = findBuilds(folders);
    for (const app of selected.keys()) {
      if (!fs.existsSync(path.join(SCRIPTS, `${app}-b.js`))) {
        await bundleApp({a, b}, app, SCRIPTS);
      }
    }
    fs.writeFileSync(namesFile, `${a.name}\n${b.name}`);
  }
  if (process.env.PRINT !== '1') {
    await (IS_MAC || process.env.TIMES === '1'
      ? measureOnScreen(selected)
      : measureCounters(selected));
  }
  const names = fs.readFileSync(namesFile, 'utf8').split('\n');
  printDisagreements(printReport(selected, names));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {readResults};

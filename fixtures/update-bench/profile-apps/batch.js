'use strict';

// Says what changed most between two builds in what people do in real apps. It's for each
// batch of changes, against the one before:
//
//   PACKAGES=<folder> node profile-apps/batch.js <before> <after> [--only antd/theme ...]
//
// It profiles both, and the first one again, and lists the functions of React, what V8
// made of them, and the work of the browser, with the largest change first. It also counts
// the first 500 updates of one element, and later ones. Only Linux has what it needs:
// `perf`, and `sudo` for it without a password.
//
//   OUTPUT=/tmp/batch      The folder. What's in there already isn't measured again.
//   ROUNDS=2               More find smaller changes.
//   JOBS=8                 How many browsers run at the same time.
//   KEEP=1                 Keep the raw profiles, which are up to 400 MB for each run.
//   PRINT=1                Only print the results.
//   REPOSITORY, COMMITS    Where the names of React's functions come from: a checkout,
//                          and the commits of both builds. Otherwise HEAD and main.

const {fork} = require('child_process');
const fs = require('fs');
const path = require('path');
const {findBuilds} = require('../builds');
const {parseSelected, bundleApp, readApp, toFileName} = require('./apps');
const {getParts} = require('./names');
const {readEngineLog, cleanName} = require('./engine-log');
const {createOwnerFinder} = require('./samples');
const {summarize} = require('./summary');
const run = require('./run');
const {measureSmallUpdates, printSmallUpdates} = require('../small-updates');

const FOLDER = path.resolve(process.env.OUTPUT || '/tmp/batch');
const SCRIPTS = path.join(FOLDER, 'apps');
const SMALL_UPDATES = path.join(FOLDER, 'small-updates.json');
const PERIOD = Number(process.env.PERIOD || 2000003);
// The samples of so many runs are added up. The rest is the same each time.
const ROUNDS = Number(process.env.ROUNDS || 2);
const PHASES = {
  open: 'opening',
  first: 'the first two times',
  later: 'later times',
};

const getFile = job => path.join(FOLDER, `${toFileName(...job)}.json`);

async function runJob(job) {
  const [app, action, kind, version] = job;
  const files = readApp(SCRIPTS, app, version);
  const raw = path.join(FOLDER, 'raw', toFileName(...job));
  let result;
  if (kind === 'samples') {
    const processId = await run.recordSamples(files, action, raw);
    const parts = new Map(
      JSON.parse(fs.readFileSync(path.join(FOLDER, 'parts.json'), 'utf8'))
    );
    result = await summarize(raw, processId, parts);
  } else if (kind === 'engine') {
    await run.recordEngine(files, action, raw);
    result = await readEngineLog(raw);
  } else {
    const isReactAt = createOwnerFinder(files.script);
    const calls = await run.countCalls(files, action);
    result = {};
    for (const [phase, all] of Object.entries(calls)) {
      const counts = {};
      for (const [name, offset, count] of all) {
        // Not what esbuild puts around a CommonJS file.
        if (isReactAt(offset) && !name.includes('/')) {
          const key = cleanName(name);
          counts[key] = (Object.hasOwn(counts, key) ? counts[key] : 0) + count;
        }
      }
      result[phase] = counts;
    }
  }
  if (process.env.KEEP !== '1') {
    fs.rmSync(raw, {recursive: true, force: true});
  }
  fs.writeFileSync(getFile(job), JSON.stringify(result));
}

// In another process, because reading a profile keeps this one busy.
const forkJob = job =>
  new Promise((resolve, reject) => {
    const child = fork(__filename, ['--job', JSON.stringify(job)]);
    child.on('exit', code =>
      code === 0 ? resolve() : reject(new Error(`Failed: ${job.join(', ')}`))
    );
  });

const add = (map, key, amount) => map.set(key, (map.get(key) ?? 0) + amount);

// In millions, for one time of an action.
const getInstructionsOfSample = phase =>
  PERIOD / 1e6 / (run.TIMES[phase] ?? 1) / ROUNDS;

function addAll(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'number') {
      target[key] = (Object.hasOwn(target, key) ? target[key] : 0) + value;
    } else {
      if (!Object.hasOwn(target, key)) {
        target[key] = {};
      }
      addAll(target[key], value);
    }
  }
  return target;
}

// Million instructions for one time, by the name of what it's for.
function getAmounts(samples, phase, each, select) {
  const profile = samples.phases[phase]?.instructions;
  const amounts = new Map();
  if (profile !== undefined) {
    for (const [name, count] of select(profile)) {
      add(amounts, name, count * each);
    }
  }
  return amounts;
}

const selectAll = profile => [['everything', profile.total]];
const selectWork = profile => [
  ...Object.entries(profile.what),
  ...Object.entries(profile.forced).filter(([name]) =>
    /^(compiling|optimizing): React$/.test(name)
  ),
];
const selectParts = profile => Object.entries(profile.parts);
const selectFunctions = profile =>
  Object.entries(profile.withCalls.React).map(([name, count]) => [
    name.replace(/^(?:(\(anonymous\) in ) ?)?(.*)$/, (_, start = '', rest) => {
      return start + cleanName(rest);
    }),
    count,
  ]);

// Adds up changes over all actions, each in percent of its action. A sample is one of
// many, so this also knows how far off they can be by chance.
class Changes {
  constructor() {
    this.all = new Map();
  }
  add(label, {a, b, a2}, total, each) {
    for (const name of new Set([...a.keys(), ...b.keys(), ...a2.keys()])) {
      const [x, y, z] = [a, b, a2].map(map => map.get(name) ?? 0);
      const base = (x + z) / 2;
      const entry = this.all.get(name) ?? {
        name,
        share: 0,
        sum: 0,
        copy: 0,
        variance: 0,
        actions: [],
      };
      this.all.set(name, entry);
      const change = ((y - base) / total) * 100;
      entry.share += (base / total) * 100;
      entry.sum += change;
      entry.copy += ((z - x) / total) * 100;
      entry.variance += ((y + base / 2) * each * 1e4) / total ** 2;
      entry.actions.push({label, change, from: base, to: y});
    }
  }
  getLargest(count) {
    const number = Math.max(
      ...[...this.all.values()].map(e => e.actions.length)
    );
    return [...this.all.values()]
      .filter(
        ({sum, copy, variance}) =>
          Math.abs(sum) > 3 * Math.sqrt(variance) &&
          Math.abs(sum) > 2 * Math.abs(copy) &&
          Math.abs(sum / number) >= 0.02
      )
      .sort((x, y) => Math.abs(y.sum) - Math.abs(x.sum))
      .slice(0, count)
      .map(entry => ({...entry, average: entry.sum / number}));
  }
}

// What an average action consists of, also what didn't change. If one part of React goes
// down and another up, the work may only have moved, and this shows it.
function printShares(title, changes) {
  const entries = [...changes.all.values()];
  const number = Math.max(...entries.map(entry => entry.actions.length));
  console.log(`\n${title}`);
  for (const {name, share, sum, copy} of entries
    .filter(entry => (entry.share + entry.sum) / number >= 1)
    .sort((x, y) => y.share - x.share)) {
    console.log(
      `  ${name.padEnd(28)}${(share / number).toFixed(1).padStart(6)} to ` +
        `${((share + sum) / number).toFixed(1).padEnd(6)}copy ${formatPoints(copy / number)}`
    );
  }
}

const formatPoints = number => `${number >= 0 ? '+' : ''}${number.toFixed(2)}`;

function printChanges(title, changes, count, describe = () => '') {
  console.log(`\n${title}`);
  const largest = changes.getLargest(count);
  if (largest.length === 0) {
    console.log('  Nothing that is more than chance.');
  }
  for (const entry of largest) {
    const most = entry.actions
      .sort((x, y) => Math.abs(y.change) - Math.abs(x.change))
      .slice(0, 2)
      .map(
        ({label, change, from, to}) =>
          `${label} ${formatPoints(change)} (${from.toFixed(2)} to ${to.toFixed(2)})`
      );
    console.log(
      `  ${formatPoints(entry.average).padStart(6)}  ${entry.name.padEnd(44)}` +
        `${describe(entry.name)}${most.join('; ')}`
    );
  }
}

// Something that happens with one build and not with the other, in all actions.
function printEvents(title, results, select) {
  const found = new Map();
  for (const {label, a, b, a2} of results) {
    const [x, y, z] = [a, b, a2].map(phase => new Set(select(phase)));
    for (const name of new Set([...x, ...y, ...z])) {
      // The copy has to be the same.
      if (x.has(name) === z.has(name) && x.has(name) !== y.has(name)) {
        const key = `${y.has(name) ? 'new ' : 'gone'}  ${name}`;
        found.set(key, [...(found.get(key) ?? []), label]);
      }
    }
  }
  console.log(`\n${title}`);
  // What only happens in one action is often because something else moved a little.
  const often = [...found]
    .filter(([, labels]) => labels.length > 1)
    .sort((x, y) => y[1].length - x[1].length);
  for (const [name, labels] of often.slice(0, 12)) {
    console.log(
      `  ${name} | ${labels.length}: ${labels.slice(0, 2).join('; ')}`
    );
  }
  const more = found.size - Math.min(often.length, 12);
  console.log(more > 0 ? `  And ${more} more, or in one action.` : '');
}

function printResults(selected) {
  const read = (...job) => JSON.parse(fs.readFileSync(getFile(job), 'utf8'));
  const everything = [];
  // An improvement of later times can hide that the first ones got slower.
  const byPhase = Object.fromEntries(
    Object.keys(PHASES).map(phase => [
      phase,
      {work: new Changes(), parts: new Changes()},
    ])
  );
  const functions = new Changes();
  const engine = [];
  const browser = [];
  const calls = {a: new Map(), b: new Map()};
  const byVersion = get =>
    Object.fromEntries(
      ['a', 'b', 'a2'].map(version => [version, get(version)])
    );
  for (const [app, actions] of selected) {
    // All rounds of these actions, added up.
    const getSamples = some =>
      byVersion(version =>
        some
          .flatMap(action =>
            Array.from({length: ROUNDS}, (_, round) =>
              read(app, action, 'samples', version, round)
            )
          )
          .reduce(addAll, {})
      );
    for (const action of actions) {
      const get = kind =>
        byVersion(version => read(app, action, kind, version, 0));
      const samples = getSamples([action]);
      const log = get('engine');
      const called = get('calls');
      for (const [phase, title] of Object.entries(PHASES)) {
        // Each action opens the app too, so that's only looked at once, but with the samples
        // of all of them.
        const isOpening = phase === 'open';
        if (isOpening && action !== actions[0]) {
          continue;
        }
        const {
          a: samplesA,
          b: samplesB,
          a2: samplesA2,
        } = isOpening ? getSamples(actions) : samples;
        const each =
          getInstructionsOfSample(phase) / (isOpening ? actions.length : 1);
        const label = `${app}, ${phase === 'open' ? title : `${action}, ${title}`}`;
        const select = pick => ({
          a: getAmounts(samplesA, phase, each, pick),
          b: getAmounts(samplesB, phase, each, pick),
          a2: getAmounts(samplesA2, phase, each, pick),
        });
        const [a, b, a2] = Object.values(select(selectAll)).map(map =>
          map.get('everything')
        );
        const total = (a + a2) / 2;
        const ofReact = select(profile => [['React', profile.what.React ?? 0]]);
        const [reactA, reactB, reactA2] = ['a', 'b', 'a2'].map(
          version => ofReact[version].get('React') ?? 0
        );
        everything.push({
          label,
          total,
          b,
          copy: (a2 - a) / total,
          react: `   React's own ${((reactA + reactA2) / 2).toFixed(1)} to ${reactB.toFixed(1)}`,
        });
        const {work, parts} = byPhase[phase];
        work.add(label, select(selectWork), total, each);
        parts.add(label, select(selectParts), total, each);
        functions.add(label, select(selectFunctions), total, each);
        const [workA, workB, workA2] = ['a', 'b', 'a2'].map(
          version => samples[version].work[phase] ?? {}
        );
        for (const name of Object.keys({...workA, ...workB, ...workA2})) {
          const [x, y, z] = [workA, workB, workA2].map(
            it => (it[name] ?? 0) / (run.TIMES[phase] ?? 1) / ROUNDS
          );
          // Some of it depends on when the frames come.
          if (
            Math.abs(y - (x + z) / 2) > Math.max(2 * Math.abs(x - z), 0.5) &&
            Math.abs(y / x - 1) > 0.1
          ) {
            browser.push([`${label}: ${name}`, [x, y, z]]);
          }
        }
        engine.push({
          label,
          a: log.a[phase],
          b: log.b[phase],
          a2: log.a2[phase],
        });
        for (const version of ['a', 'b']) {
          for (const [name, count] of Object.entries(called[version][phase])) {
            add(calls[version], name, count);
          }
        }
      }
    }
  }
  console.log('Million instructions for one time');
  for (const {label, total, b, copy, react} of everything) {
    console.log(
      `  ${label.padEnd(56)}${total.toFixed(1).padStart(9)}${b.toFixed(1).padStart(9)}` +
        `${formatPoints((b / total - 1) * 100).padStart(9)}%   copy ${formatPoints(copy * 100)}%`.padEnd(
          18
        ) +
        react
    );
  }
  console.log(
    '\nEverything below is in percent of an average action, with the two actions where ' +
      'it changed most.'
  );
  for (const [phase, {work, parts}] of Object.entries(byPhase)) {
    printShares(`All of the page, ${PHASES[phase]}`, work);
    printChanges(`What the page does, ${PHASES[phase]}`, work, 8);
    printChanges(`Parts of React, ${PHASES[phase]}`, parts, 8);
  }
  printChanges(
    'Functions of React, with what they call in the browser',
    functions,
    30,
    name => {
      const [x, y] = ['a', 'b'].map(version => calls[version].get(name) ?? 0);
      return `calls ${x.toFixed(0)} to ${y.toFixed(0)}`.padEnd(32);
    }
  );
  const more = new Map();
  for (const name of new Set([...calls.a.keys(), ...calls.b.keys()])) {
    more.set(name, (calls.b.get(name) ?? 0) - (calls.a.get(name) ?? 0));
  }
  const total = version =>
    [...calls[version].values()].reduce((x, y) => x + y, 0);
  console.log(
    `\nCalls, added up over all actions: ${total('a').toFixed(0)} to ${total('b').toFixed(0)}`
  );
  for (const [name, count] of [...more]
    .sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
    .slice(0, 12)) {
    console.log(`  ${count > 0 ? '+' : ''}${count.toFixed(0)}  ${name}`);
  }
  const optimizing = version =>
    engine.reduce((sum, it) => sum + it[version].optimizing.React, 0);
  console.log(
    `\nV8 optimizes React for ${optimizing('a').toFixed(0)} to ${optimizing('b').toFixed(0)} ms ` +
      `(copy ${optimizing('a2').toFixed(0)} ms)`
  );
  printEvents('Code that V8 threw away', engine, it =>
    Object.keys(it.thrownAway)
  );
  printEvents('Accesses of a property with too many shapes', engine, it =>
    Object.keys(it.megamorphic)
  );
  printEvents('Optimized twice in one phase', engine, it =>
    Object.entries(it.optimized)
      .filter(([, count]) => count > 1)
      .map(([name]) => name)
  );
  printEvents('Which function is inlined where', engine, it =>
    Object.entries(it.inlined).flatMap(([outer, names]) =>
      names.map(name => `${name} in ${outer}`)
    )
  );
  console.log('\nWork of the browser for one time');
  for (const [name, [x, y, z]] of browser.slice(0, 15)) {
    console.log(
      `  ${name}: ${x.toFixed(1)} to ${y.toFixed(1)} (copy ${z.toFixed(1)})`
    );
  }
  console.log(browser.length === 0 ? '  The same.' : '');
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--job') {
    await runJob(JSON.parse(args[1]));
    return;
  }
  const separator = args.indexOf('--only');
  const folders = separator === -1 ? args : args.slice(0, separator);
  const selected = parseSelected(
    separator === -1 ? [] : args.slice(separator + 1)
  );
  if (process.env.PRINT !== '1') {
    const [a, b] = findBuilds(folders);
    fs.mkdirSync(FOLDER, {recursive: true});
    const parts = getParts(
      process.env.REPOSITORY || path.resolve(__dirname, '../../..'),
      (process.env.COMMITS || 'HEAD,main').split(',')
    );
    fs.writeFileSync(
      path.join(FOLDER, 'parts.json'),
      JSON.stringify([...parts])
    );
    const jobs = [];
    for (const [app, actions] of selected) {
      if (!fs.existsSync(path.join(SCRIPTS, `${app}-b.js`))) {
        await bundleApp({a, b}, app, SCRIPTS);
      }
      for (const action of actions) {
        for (const kind of ['samples', 'engine', 'calls']) {
          for (const version of ['a', 'b', 'a2']) {
            for (let i = 0; i < (kind === 'samples' ? ROUNDS : 1); i++) {
              jobs.push([app, action, kind, version, i]);
            }
          }
        }
      }
    }
    await run.inParallel(
      jobs.filter(job => !fs.existsSync(getFile(job))),
      forkJob
    );
    if (!fs.existsSync(SMALL_UPDATES)) {
      const results = await measureSmallUpdates([a, b], 3);
      const names = [a, b].map(({name}) => ({name}));
      fs.writeFileSync(SMALL_UPDATES, JSON.stringify([names, [...results]]));
    }
  }
  printResults(selected);
  const [builds, results] = JSON.parse(fs.readFileSync(SMALL_UPDATES, 'utf8'));
  printSmallUpdates(builds, new Map(results), ['instructions']);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

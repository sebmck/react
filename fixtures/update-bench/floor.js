'use strict';

// Says what each version of React spends its time on in a few benchmarks, next to the least
// that any implementation needs. That's by-hand, which calls the same components once
// and changes the page without React:
//
//   node floor.js <build> [more builds] by-hand [--only 'first click']
//
// It has shares and cycles, and no times. Those are from small.js, list-operations.js and
// scenarios.js, which can run by-hand too. Like profile-apps, it needs Linux and `perf`.
//
//   ROUNDS=5               The samples of so many browsers are added up.
//   COMMITS=main,HEAD      Where the names of the functions come from, one for each build.
//   OUTPUT=/tmp/floor      Where the profiles are while it reads them.
//   JSON=<file>            Also write down the cycles, and all stacks with their samples.

const fs = require('fs');
const path = require('path');
const {findBuilds, bundleWithBuild} = require('./builds');
const {getParts} = require('./profile-apps/names');
const {readSamples} = require('./profile-apps/samples');
const {recordSamples, inParallel} = require('./profile-apps/run');

const ROUNDS = Number(process.env.ROUNDS || 5);
// The kernel leaves some out if there are more than it allows in a second, which is in
// kernel.perf_event_max_sample_rate.
const PERIOD = Number(process.env.PERIOD || 2000003);
const FOLDER = path.resolve(process.env.OUTPUT || '/tmp/floor');
// Each batch has 2,000 updates.
const BATCHES = 200;

const updateElement = name => ({
  file: 'src/small-app.js',
  times: BATCHES * 2000,
  run: page =>
    page.evaluate(
      args => window.measureCase(...args).then(() => {}),
      [name, BATCHES]
    ),
});

const LISTS = 30;

const CASES = {
  'one element': updateElement('one element, flushSync, after 40,000 times'),
  '40 nested components': updateElement(
    '40 components inside of each other, after 40,000 times'
  ),
  'create 1,000 rows': {
    file: 'src/list-operations-app.js',
    times: LISTS,
    async run(page) {
      await page.evaluate(() => window.mountList());
      // The first three are different, like in list-operations.js.
      for (let i = -3; i < LISTS; i++) {
        await page.evaluate(() => {
          window.prepareOperation('create 1,000 rows');
          window.gc({type: 'minor', execution: 'sync'});
        });
        await page.evaluate(i => {
          performance.mark(`phase:${i < 0 ? 'warm' : 'measured'}-${i}`);
          window.measureOperation('create 1,000 rows');
          performance.mark(`phase:after-${i}`);
        }, i);
      }
    },
  },
  'first click': {
    file: 'src/scenarios-app.js',
    times: 1,
    needsHTML: true,
    async run(page) {
      const {done} = await page.evaluate(async () => {
        const code = await (await fetch('/app.js')).text();
        await new Promise(resolve => setTimeout(resolve, 200));
        window.gc({type: 'minor', execution: 'sync'});
        const script = document.createElement('script');
        script.textContent = code;
        performance.mark('phase:measured');
        const start = performance.now();
        document.head.append(script);
        const {results} = await window.runScenario('first-click', start);
        return results['First click while a page opens'];
      });
      // What React does after the page shows the result isn't a part of it.
      return done;
    },
  },
};

const PHASES = {
  components: "The app's components",
  'by hand': 'Calling them and changing the page, by hand',
  elements: 'Creating elements',
  scheduling: 'Scheduling',
  events: 'Events',
  render: 'Rendering components',
  children: 'Comparing children',
  props: 'Comparing and setting props',
  commit: 'Committing',
  other: "React's other functions",
  DOM: 'The browser: calls of the DOM',
  engine: 'V8, for what is not compiled yet',
  compiling: 'Compiling',
  'garbage collection': 'Collecting garbage',
  layout: 'The browser: styles, layout and paint',
  'around script': 'The browser: around script',
};
const OF_PARTS = {
  children: 'children',
  hooks: 'render',
  context: 'render',
  render: 'render',
  commit: 'commit',
  effects: 'commit',
  'props of nodes': 'props',
  events: 'events',
  scheduling: 'scheduling',
  elements: 'elements',
};

// These are in a file with others that do something else.
const OF_FUNCTIONS = {
  updateByTag: 'render',
  prepareForCommit: 'commit',
  resetAfterCommit: 'commit',
  restoreSelection: 'commit',
  getSelectionInformation: 'commit',
};

const cleanName = name => name.replace(/^exports?[._]|\$\d+$/g, '');

// Which of the phases a sample belongs to.
function getPhase({what, frames, isNative}, parts) {
  const owner = frames.find(({kind}) => kind !== 'builtin');
  if (what === 'compiling' || what === 'optimizing') {
    return 'compiling';
  }
  if (what === 'garbage collection') {
    return what;
  }
  if (what !== 'script' && what !== 'nothing') {
    return 'layout';
  }
  if (owner === undefined) {
    return 'around script';
  }
  if (isNative) {
    // The innermost function that isn't native is what called it.
    return /Api/.test(frames[0].name) ? 'DOM' : 'engine';
  }
  if (/by-hand/.test(owner.file)) {
    return 'by hand';
  }
  if (owner.kind !== 'React') {
    return 'components';
  }
  const named = frames.find(
    ({kind, name}) => kind === 'React' && name !== '(anonymous)'
  );
  const name = cleanName(named?.name ?? '');
  return OF_FUNCTIONS[name] ?? OF_PARTS[parts.get(name)] ?? 'other';
}

async function readRun(folder, processId, done, scriptName, parts, result) {
  let start = null;
  await readSamples(
    folder,
    processId,
    sample => {
      const {phase, thread, counter, time} = sample;
      if (
        thread !== undefined ||
        counter !== 'cycles' ||
        !phase?.startsWith('measured')
      ) {
        return;
      }
      start ??= time;
      if (done !== undefined && time > start + done * 1000) {
        return;
      }
      const name = getPhase(sample, parts);
      result.phases[name] = (result.phases[name] ?? 0) + 1;
      const stack = [
        ...sample.frames
          .filter(({kind}) => kind !== 'builtin')
          .map(frame => cleanName(frame.name))
          .reverse(),
        `[${PHASES[name]}]`,
      ].join(';');
      result.stacks[stack] = (result.stacks[stack] ?? 0) + 1;
    },
    scriptName
  );
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  if (builds.length === 0) {
    console.error('Usage: node floor.js <builds> by-hand [--only <cases>]');
    process.exit(2);
  }
  const names = Object.keys(CASES).filter(
    name =>
      separator === -1 ||
      args.slice(separator + 1).some(part => name.includes(part))
  );
  const repository = path.resolve(__dirname, '../..');
  const commits = (process.env.COMMITS || 'main,HEAD').split(',');
  const parts = builds.map((_, i) =>
    commits[i] === undefined ? new Map() : getParts(repository, [commits[i]])
  );
  let html = '';
  if (names.some(name => CASES[name].needsHTML)) {
    const {text} = await bundleWithBuild(
      builds.find(({root}) =>
        fs.existsSync(
          path.join(root, 'react-dom/cjs/react-dom-server.node.production.js')
        )
      ),
      'src/realistic-server.js',
      {platform: 'node', format: 'cjs'}
    );
    fs.mkdirSync(FOLDER, {recursive: true});
    fs.writeFileSync(path.join(FOLDER, 'page.js'), text);
    html = `<div id="root">${await require(path.join(FOLDER, 'page.js')).renderPage('tasks')}</div>`;
  }
  const results = {};
  const jobs = [];
  for (const name of names) {
    results[name] = builds.map(() => ({phases: {}, stacks: {}}));
    for (const [i, build] of builds.entries()) {
      const {text} = await bundleWithBuild(build, CASES[name].file);
      for (let round = 0; round < ROUNDS; round++) {
        jobs.push([name, i, round, text]);
      }
    }
  }
  await inParallel(jobs, async ([name, i, round, script]) => {
    const {run, needsHTML} = CASES[name];
    const folder = path.join(
      FOLDER,
      `${name}-${i}-${round}`.replace(/\W/g, '-')
    );
    let done;
    const processId = await recordSamples(
      {script, css: '', html: needsHTML ? html : ''},
      null,
      folder,
      async page => {
        if (!needsHTML) {
          await page.addScriptTag({url: 'http://app.test/app.js'});
        }
        done = await run(page);
      },
      PERIOD
    );
    await readRun(
      folder,
      processId,
      done,
      needsHTML ? '' : 'app.js',
      parts[i],
      results[name][i]
    );
    if (process.env.KEEP !== '1') {
      fs.rmSync(folder, {recursive: true, force: true});
    }
  });

  for (const name of names) {
    const {times} = CASES[name];
    const each = PERIOD / times / ROUNDS / 1000;
    const print = (label, getCount) => {
      const counts = results[name].map(getCount);
      const totals = results[name].map(getTotal);
      console.log(
        label.padEnd(46) +
          counts
            .map(
              (count, i) =>
                (count * each).toFixed(1).padStart(11) +
                `${((count / totals[i]) * 100).toFixed(0)}%`.padStart(5)
            )
            .join('')
      );
    };
    const getTotal = ({phases}) =>
      Object.values(phases).reduce((sum, count) => sum + count, 0);
    console.log(
      `\n${`${name}, thousand cycles`.padEnd(46)}` +
        builds.map(build => build.name.padStart(16)).join('')
    );
    for (const [phase, label] of Object.entries(PHASES)) {
      if (results[name].some(({phases}) => phases[phase] > 0)) {
        print(label, ({phases}) => phases[phase] ?? 0);
      }
    }
    print('Everything', getTotal);
  }
  if (process.env.JSON !== undefined) {
    const each = Object.fromEntries(
      names.map(name => [name, PERIOD / CASES[name].times / ROUNDS / 1000])
    );
    const versions = builds.map(build => build.name);
    fs.writeFileSync(
      process.env.JSON,
      JSON.stringify({versions, each, results}, null, 2)
    );
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

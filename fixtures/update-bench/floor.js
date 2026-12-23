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
//   PARTS=<file>           Those names from floor-report.js, without the commits.
//   OUTPUT=/tmp/floor      Where the profiles are while it reads them.
//   JSON=<file>            Also write down the cycles, and all stacks with their samples.

const fs = require('fs');
const path = require('path');
const {findBuilds, bundleWithBuild} = require('./builds');
const {bundleApp} = require('./bundle-app');
const {getParts} = require('./profile-apps/names');
const {inParallel} = require('./profile-apps/run');
const {BROWSERS, temporaryFolder} = require('./floor-browsers');

const ROUNDS = Number(process.env.ROUNDS || 5);
const FOLDER = path.resolve(process.env.OUTPUT || temporaryFolder);
if (process.env.BROWSER === 'firefox') {
  // Where it writes its profile is in the environment, which all of them share.
  process.env.JOBS = '1';
}
const {record, unit} = BROWSERS[process.env.BROWSER || 'chromium'];
// Each batch has 2,000 updates.
const BATCHES = 200;

const updateElement = name => ({
  file: 'src/small-app.js',
  times: BATCHES * 2000,
  async run(page, onStart) {
    await page.evaluate(
      args => {
        window.finished = window.measureCase(...args);
      },
      [name, BATCHES]
    );
    if (onStart) {
      await page.waitForFunction(
        () => performance.getEntriesByName('phase:measured').length > 0
      );
      await onStart();
    }
    await page.evaluate(() => window.finished.then(() => {}));
  },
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
    async run(page, onStart) {
      await page.evaluate(() => window.mountList());
      await onStart?.();
      // The first three are different, like in list-operations.js.
      for (let i = -3; i < LISTS; i++) {
        await page.evaluate(() => {
          window.prepareOperation('create 1,000 rows');
          window.gc?.({type: 'minor', execution: 'sync'});
        });
        await page.evaluate(number => {
          const floorMeasured = () =>
            window.measureOperation('create 1,000 rows');
          const isWarm = number < 0;
          performance.mark(`phase:${isWarm ? 'warm' : 'measured'}-${number}`);
          isWarm
            ? window.measureOperation('create 1,000 rows')
            : floorMeasured();
          performance.mark(`phase:after-${number}`);
        }, i);
      }
    },
  },
  'first click': {
    file: 'src/scenarios-app.js',
    times: 1,
    needsHTML: true,
    async run(page, onStart) {
      await onStart?.();
      const {done} = await page.evaluate(async () => {
        await (await fetch('/app.js')).text();
        await new Promise(resolve => setTimeout(resolve, 200));
        window.gc?.({type: 'minor', execution: 'sync'});
        const script = document.createElement('script');
        script.type = 'module';
        script.src = '/app.js';
        const hasLoaded = new Promise(resolve => (script.onload = resolve));
        performance.mark('phase:measured');
        const start = performance.now();
        document.head.append(script);
        await hasLoaded;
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
  engine: 'The engine, for what it has no fast code for',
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

// Like scenarios.js does it, but the names have to stay. Rolldown has another comment above
// each file, and React isn't one of the packages of the app here.
async function bundleForClick(build) {
  const {text} = await bundleApp(build, CASES['first click'].file, {
    minify: false,
  });
  return text
    .replace(/^\/\/#region (?:\\0)?(.*)$/gm, '// $1')
    .replace(
      /^\/\/ .*node_modules\/(react|react-dom|scheduler)\//gm,
      '// ../$1/'
    );
}

const cleanName = name => name.replace(/^exports?[._]|\$\d+$/g, '');

// Which of the phases a sample belongs to.
function getPhase({what, frames}, parts) {
  const owner = frames.find(({kind}) => kind !== 'builtin');
  if (what === 'optimizing') {
    return 'compiling';
  }
  if (what !== 'script' && what !== 'nothing') {
    return PHASES[what] === undefined ? 'layout' : what;
  }
  if (owner === undefined) {
    return 'around script';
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

function addSample(sample, parts, {phases, stacks}) {
  const name = getPhase(sample, parts);
  phases[name] = (phases[name] ?? 0) + sample.amount;
  const stack = [
    ...sample.frames
      .filter(({kind}) => kind !== 'builtin')
      .map(frame => cleanName(frame.name))
      .reverse(),
    `[${PHASES[name]}]`,
  ].join(';');
  stacks[stack] = (stacks[stack] ?? 0) + sample.amount;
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
  const parts =
    process.env.PARTS !== undefined
      ? JSON.parse(fs.readFileSync(process.env.PARTS, 'utf8')).map(
          names => new Map(names)
        )
      : commits.map(commit => getParts(repository, [commit]));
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
      const text = CASES[name].needsHTML
        ? await bundleForClick(build)
        : (await bundleWithBuild(build, CASES[name].file)).text;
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
    await record(
      {script, html: needsHTML ? html : '', loadsItself: needsHTML},
      run,
      folder,
      sample => addSample(sample, parts[i] ?? new Map(), results[name][i])
    );
    if (process.env.KEEP !== '1') {
      fs.rmSync(folder, {recursive: true, force: true});
    }
  });

  for (const name of names) {
    const {times} = CASES[name];
    const each = 1 / times / ROUNDS;
    const format = value =>
      value.toFixed(value < 10 ? 2 : value < 1000 ? 1 : 0);
    const print = (label, getCount) => {
      const counts = results[name].map(getCount);
      const totals = results[name].map(getTotal);
      console.log(
        label.padEnd(46) +
          counts
            .map(
              (count, i) =>
                format(count * each).padStart(11) +
                `${((count / totals[i]) * 100).toFixed(0)}%`.padStart(5)
            )
            .join('')
      );
    };
    const getTotal = ({phases}) =>
      Object.values(phases).reduce((sum, count) => sum + count, 0);
    console.log(
      `\n${`${name}, ${unit}`.padEnd(46)}` +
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
      names.map(name => [name, 1 / CASES[name].times / ROUNDS])
    );
    const versions = builds.map(build => build.name);
    fs.writeFileSync(
      process.env.JSON,
      JSON.stringify({versions, unit, each, results}, null, 2)
    );
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

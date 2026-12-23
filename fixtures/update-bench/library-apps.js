'use strict';

// Uses apps that are made with libraries that many people use, and counts for each
// action how many components render, how much memory is allocated, and how many
// instructions it takes. Our own benchmarks only have the kinds of components that we
// thought of. These have thousands, with forwardRef, contexts and effects everywhere.
// See the README for how to run it.
//
// The packages aren't a part of this repository. Install them in a folder outside of
// it, without running their scripts, and set PACKAGES to that folder:
//
//   antd@5.29.3  ra-data-fakerest@5.15.9  react-admin@5.15.9  tldraw@3.15.6
//   react@19.3.1  react-dom@19.3.1 (only because the others ask for them)
//
// Counts are only the same with the same versions.

const fs = require('fs');
const path = require('path');
const {chromium} = require('playwright');
const {
  findBuilds,
  bundleWithBuild,
  getMedian,
  saveRuns,
  getFileWithCode,
} = require('./builds');
const {startCounters, findRendererProcess, JS_FLAGS} = require('./counters');

const APPS = ['realistic', 'react-admin', 'antd', 'tldraw'];
const PACKAGES = process.env.PACKAGES;
const WARM_UP = 10;
const MEASURED = 10;

const METRICS = {
  renders: 'components rendered',
  kilobytes: 'KB allocated',
  instructions: 'million instructions',
};

// Instructions are counted from the first time that someone does something in a new
// browser, in batches of 10. V8 compiles each function again once it ran often enough,
// and that can take more than an update. It happens after another number of runs in each
// build, so a count of only some of the first ones mostly says when. In tldraw, the same
// update took 31% more or 1% less because of it. So there are two numbers:
//
// - The first times: all of the first 80 runs, added up.
// - After many times: a low one of runs 321 to 480, because compiling and collecting
//   garbage can only add to it. V8 isn't done before that: typing in our own app was
//   4% slower than with another build after 100 runs, and 2% faster after 320.
const BATCHES = 48;
const FIRST_BATCHES = 8;
const LAST_BATCHES = 16;

// It goes on until both halves of the rounds agree about each build, as if there were two
// copies of it. If they don't after this many, the result is unclear.
const ROUNDS_AT_ONCE = 4;
const MAX_ROUNDS = 20;
const MAX_NOISE = 0.01;

// Production builds don't say how often components render, so this puts a counter in
// front of the calls. Only for that metric, because it's also more work.
const countRenders = {
  name: 'count-renders',
  setup(bundler) {
    bundler.onLoad(
      {filter: /react-dom-client(\.exports)?\.production\.js$/},
      async ({path: file}) => {
        if (getFileWithCode(file) !== file) {
          return undefined;
        }
        const source = await fs.promises.readFile(file, 'utf8');
        let calls = 0;
        const contents = source.replace(
          /\bComponent\(props, secondArg\)|\b\w+\.render\(\)/g,
          call => {
            calls++;
            return `(window.renderCount++, ${call})`;
          }
        );
        if (calls < 3) {
          throw new Error(`Where does ${file} call components?`);
        }
        return {contents};
      }
    );
  },
};

function bundleApp(build, name, plugins) {
  return bundleWithBuild(build, `src/library-apps/${name}.js`, {
    nodePaths: PACKAGES ? [path.resolve(PACKAGES, 'node_modules')] : [],
    define: {'process.env': '{}', global: 'window'},
    plugins,
  });
}

function getCSS(name) {
  return name === 'tldraw'
    ? fs.readFileSync(
        path.resolve(PACKAGES, 'node_modules/tldraw/tldraw.css'),
        'utf8'
      )
    : '';
}

async function withApp(script, css, callback, flags = '') {
  const browser = await chromium.launch({
    args: [`--js-flags=${JS_FLAGS} ${flags}`],
  });
  try {
    const page = await browser.newPage({viewport: {width: 1400, height: 900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    // Some apps need storage, which an empty page doesn't have.
    await page.route('http://app.test/**', route =>
      route.fulfill({contentType: 'text/html', body: '<!doctype html><body>'})
    );
    await page.goto('http://app.test/');
    // Some apps sort by their random ids, so each run gets the same ones.
    await page.evaluate(() => {
      let seed = 1;
      Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      crypto.getRandomValues = array =>
        array.map((_, i) => (array[i] = Math.random() * 2 ** 31));
    });
    if (css !== '') {
      await page.addStyleTag({content: css});
    }
    await page.addScriptTag({content: script});
    await page.evaluate(() => window.openApp());
    const result = await callback(page, browser);
    if (errors.length > 0) {
      throw errors[0];
    }
    return result;
  } finally {
    await browser.close();
  }
}

const runAction = (page, name, from, times) =>
  page.evaluate(args => window.runAction(...args), [name, from, times]);

const getAllocated = ({selfSize, children}) =>
  children.reduce((size, child) => size + getAllocated(child), selfSize);

// Each metric is counted on its own, because counting one of them changes the others.
// Returns the result of each action, and the page after it.
const measure = {
  renders: (scripts, css, actions) =>
    withApp(scripts.counted, css, async page => {
      await page.evaluate(() => (window.isCounting = true));
      return forEachAction(page, actions, async run => {
        await page.evaluate(() => (window.renderCount = 0));
        await run();
        return page.evaluate(() => window.renderCount);
      });
    }),
  kilobytes: (scripts, css, actions) =>
    withApp(scripts.normal, css, async page => {
      const session = await page.context().newCDPSession(page);
      return forEachAction(page, actions, async run => {
        await session.send('HeapProfiler.startSampling', {
          // A small update only allocates a few KB.
          samplingInterval: 64,
          includeObjectsCollectedByMajorGC: true,
          includeObjectsCollectedByMinorGC: true,
        });
        await run();
        const {profile} = await session.send('HeapProfiler.stopSampling');
        return getAllocated(profile.head) / 1e3;
      });
    }),
};

// Uses the app in a new browser, so that nothing is compiled yet.
// `seed` changes how V8 lays out its tables, so a round isn't just a copy of another.
function countInstructions(script, css, name, seed) {
  const flags = `--random-seed=${seed} --hash-seed=${seed}`;
  return withApp(
    script,
    css,
    async (page, browser) => {
      const processId = await findRendererProcess(browser);
      const counters = startCounters();
      const batches = [];
      for (let i = 0; i < BATCHES; i++) {
        const before = await counters.read(processId);
        await runAction(page, name, i * MEASURED, MEASURED);
        batches.push(
          ((await counters.read(processId)) - before) / MEASURED / 1e6
        );
      }
      counters.stop();
      const last = batches.slice(-LAST_BATCHES).sort((a, b) => a - b);
      return {
        first:
          batches.slice(0, FIRST_BATCHES).reduce((a, b) => a + b) /
          FIRST_BATCHES,
        last: last[LAST_BATCHES >> 2],
        page: await page.evaluate(() => window.getPage()),
      };
    },
    flags
  );
}

// The average of the middle half. V8 can have two ways to go, and a median would jump
// between them. A round can also collect more garbage, and that would change an average.
function getMiddle(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const skipped = sorted.length >> 2;
  const middle = sorted.slice(skipped, sorted.length - skipped);
  return middle.reduce((a, b) => a + b) / middle.length;
}

// How far the two halves of the rounds are apart, for the build where that's the most.
function getNoise(runs) {
  return Math.max(
    ...runs.map(values => {
      const [a, b] = [0, 1].map(half =>
        getMiddle(values.filter((_, i) => i % 2 === half))
      );
      return Math.abs(a / b - 1);
    })
  );
}

async function forEachAction(page, actions, measureRun) {
  const results = {};
  for (const name of actions) {
    await runAction(page, name, 0, WARM_UP);
    const total = await measureRun(() =>
      runAction(page, name, WARM_UP, MEASURED)
    );
    results[name] = {
      value: total / MEASURED,
      page: await page.evaluate(() => window.getPage()),
    };
  }
  return results;
}

function formatChange(value, base) {
  const change = ((value / base - 1) * 100).toFixed(1);
  return `${change > 0 ? '+' : ''}${change}%`;
}

function printRow(label, averages, noise) {
  console.log(
    label.padEnd(48) +
      averages
        .map((value, i) =>
          (i === 0
            ? value.toFixed(1)
            : noise > MAX_NOISE
              ? `${value.toFixed(1)} (unclear)`
              : `${value.toFixed(1)} (${formatChange(value, averages[0])})`
          ).padStart(20)
        )
        .join('') +
      (noise === 0 ? '' : `   ±${(noise * 100).toFixed(1)}%`)
  );
}

function checkPages(pages) {
  const [page, ...others] = new Set(pages);
  if (others.length > 0) {
    let i = 0;
    while (page[i] === others[0][i]) {
      i++;
    }
    console.log('    The page was not the same each time:');
    for (const html of [page, others[0]]) {
      console.log(`      ${html.slice(Math.max(0, i - 80), i + 80)}`);
    }
    process.exitCode = 1;
  }
}

async function compareInstructions(builds, scripts, css, label, action) {
  const runs = builds.map(() => []);
  const getValues = key => runs.map(rounds => rounds.map(run => run[key]));
  const isUnclear = key => getNoise(getValues(key)) > MAX_NOISE;
  do {
    const next = runs[0].length + 1;
    // Other work on the machine doesn't change these counts, so they can run together.
    await Promise.all(
      Array.from({length: ROUNDS_AT_ONCE}, async (_, i) => {
        for (let build = 0; build < builds.length; build++) {
          runs[build][next - 1 + i] = await countInstructions(
            scripts[build].normal,
            css,
            action,
            next + i
          );
        }
      })
    );
  } while (
    runs[0].length < MAX_ROUNDS &&
    (isUnclear('first') || isUnclear('last'))
  );
  for (const [key, when] of [
    ['first', 'the first times'],
    ['last', 'after many times'],
  ]) {
    const values = getValues(key);
    saveRuns(`${METRICS.instructions}: ${label}, ${when}`, builds, values);
    printRow(`${label}, ${when}`, values.map(getMiddle), getNoise(values));
  }
  checkPages(runs.flat().map(run => run.page));
}

// `tldraw` is all of that app, and `tldraw/theme` one action.
function parseSelected(args) {
  const selected = new Map();
  for (const arg of args) {
    const [name, ...action] = arg.split('/');
    const actions = selected.get(name) ?? [];
    selected.set(name, action.length > 0 ? [...actions, action.join('/')] : []);
  }
  return selected;
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  const selected = parseSelected(
    separator === -1 ? APPS : args.slice(separator + 1)
  );
  const names = [...selected.keys()];
  if (builds.length === 0 || names.some(name => !APPS.includes(name))) {
    console.error(
      'Usage: PACKAGES=<folder> node library-apps.js <build> [more builds] ' +
        `[--only ${APPS.join(' ')} tldraw/theme]`
    );
    process.exit(2);
  }
  if (PACKAGES === undefined && names.some(name => name !== 'realistic')) {
    console.error('Set PACKAGES to the folder with the packages.');
    process.exit(2);
  }
  const metrics = process.env.METRIC
    ? [process.env.METRIC]
    : Object.keys(METRICS);
  for (const metric of metrics) {
    console.log(
      METRICS[metric].padEnd(48) +
        builds.map(({name}) => name.padStart(20)).join('')
    );
    for (const name of names) {
      const scripts = [];
      for (const build of builds) {
        scripts.push({
          normal: (await bundleApp(build, name)).text,
          counted: (await bundleApp(build, name, [countRenders])).text,
        });
      }
      const css = getCSS(name);
      let actions = selected.get(name);
      if (actions.length === 0) {
        actions = await withApp(scripts[0].normal, css, page =>
          page.evaluate(() => window.actionNames)
        );
      }
      if (metric === 'instructions') {
        for (const action of actions) {
          await compareInstructions(
            builds,
            scripts,
            css,
            `${name}, ${action}`,
            action
          );
        }
        continue;
      }
      const runs = builds.map(() => []);
      // How often components render is the same each time.
      const rounds = metric === 'renders' ? 1 : 3;
      for (let round = 0; round < rounds; round++) {
        for (let i = 0; i < builds.length; i++) {
          runs[i].push(await measure[metric](scripts[i], css, actions));
        }
      }
      for (const action of actions) {
        const values = runs.map(all => all.map(run => run[action].value));
        saveRuns(`${METRICS[metric]}: ${name}, ${action}`, builds, values);
        printRow(`${name}, ${action}`, values.map(getMedian), 0);
        checkPages(runs.flat().map(run => run[action].page));
      }
    }
    console.log();
  }
}

module.exports = {APPS, bundleApp, getCSS, withApp, runAction};

if (require.main === module) {
  main();
}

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
const {findBuilds, bundleWithBuild, getMedian, saveRuns} = require('./builds');
const {startCounters, findRendererProcess, JS_FLAGS} = require('./counters');

const APPS = ['realistic', 'react-admin', 'antd', 'tldraw'];
const PACKAGES = process.env.PACKAGES;
const ROUNDS = Number(process.env.ROUNDS || 3);
const WARM_UP = 10;
const MEASURED = 10;

const METRICS = {
  renders: 'components rendered',
  kilobytes: 'KB allocated',
  unoptimized: 'million instructions, before V8 has optimized anything',
  instructions: 'million instructions, after many runs',
};

// V8 compiles each function again once it ran often enough, and that can take more than
// an update. It happens after another number of runs in each build, so a count of a few
// runs mostly says when. In tldraw, the same update took 31% more or 1% less because of
// it. So these are counted in two ways:
//
// - Without V8's optimizing compilers. It's like the first times that someone does
//   something, and each run takes nearly the same.
// - In batches, after a longer warm-up. Only the later ones count, and of those a low
//   one, because compiling and collecting garbage can only add to it.
const UNOPTIMIZED = '--no-turbofan --no-maglev';
const BATCHES = 12;
const WARM_UP_BEFORE_BATCHES = 40;

// Production builds don't say how often components render, so this puts a counter in
// front of the calls. Only for that metric, because it's also more work.
const countRenders = {
  name: 'count-renders',
  setup(bundler) {
    bundler.onLoad(
      {filter: /react-dom-client\.production\.js$/},
      async ({path: file}) => {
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
  renders: (scripts, css) =>
    withApp(scripts.counted, css, async page => {
      await page.evaluate(() => (window.isCounting = true));
      return forEachAction(page, async run => {
        await page.evaluate(() => (window.renderCount = 0));
        await run();
        return page.evaluate(() => window.renderCount);
      });
    }),
  kilobytes: (scripts, css) =>
    withApp(scripts.normal, css, async page => {
      const session = await page.context().newCDPSession(page);
      return forEachAction(page, async run => {
        await session.send('HeapProfiler.startSampling', {
          samplingInterval: 2048,
          includeObjectsCollectedByMajorGC: true,
          includeObjectsCollectedByMinorGC: true,
        });
        await run();
        const {profile} = await session.send('HeapProfiler.stopSampling');
        return getAllocated(profile.head) / 1e3;
      });
    }),
  unoptimized: (scripts, css, counters) =>
    withApp(
      scripts.normal,
      css,
      async (page, browser) => {
        const count = await createCounter(browser, counters);
        return forEachAction(page, count);
      },
      UNOPTIMIZED
    ),
  instructions: (scripts, css, counters) =>
    withApp(scripts.normal, css, async (page, browser) => {
      const count = await createCounter(browser, counters);
      return forEachAction(
        page,
        async run => {
          const batches = [];
          for (let i = 0; i < BATCHES; i++) {
            batches.push(await count(run));
          }
          const later = batches.slice(BATCHES / 2).sort((a, b) => a - b);
          return later[later.length >> 2];
        },
        WARM_UP_BEFORE_BATCHES
      );
    }),
};

async function createCounter(browser, counters) {
  const processId = await findRendererProcess(browser);
  return async run => {
    const before = await counters.read(processId);
    await run();
    return ((await counters.read(processId)) - before) / 1e6;
  };
}

async function forEachAction(page, measureRun, warmUp = WARM_UP) {
  const results = {};
  for (const name of await page.evaluate(() => window.actionNames)) {
    let next = warmUp;
    await runAction(page, name, 0, warmUp);
    const total = await measureRun(async () => {
      await runAction(page, name, next, MEASURED);
      next += MEASURED;
    });
    results[name] = {
      value: total / MEASURED,
      page: await page.evaluate(() => window.getPage()),
    };
  }
  return results;
}

function printResults(name, metric, builds, runs) {
  for (const action of Object.keys(runs[0][0])) {
    const values = runs.map(rounds => rounds.map(run => run[action].value));
    saveRuns(`${METRICS[metric]}: ${name}, ${action}`, builds, values);
    const medians = values.map(getMedian);
    const cells = medians.map((value, i) => {
      const text = value.toFixed(1);
      const change = ((value / medians[0] - 1) * 100).toFixed(1);
      return (
        i === 0 ? text : `${text} (${change > 0 ? '+' : ''}${change}%)`
      ).padStart(20);
    });
    const spread = Math.max(
      ...values.map(all => (Math.max(...all) / Math.min(...all) - 1) * 100)
    );
    console.log(
      `${name}, ${action}`.padEnd(36) +
        cells.join('') +
        `   ±${spread.toFixed(1)}%`
    );
    const [page, ...others] = new Set(runs.flat().map(run => run[action].page));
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
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  const only = separator === -1 ? APPS : args.slice(separator + 1);
  if (builds.length === 0 || only.some(name => !APPS.includes(name))) {
    console.error(
      'Usage: PACKAGES=<folder> node library-apps.js <build> [more builds] ' +
        `[--only ${APPS.join(' ')}]`
    );
    process.exit(2);
  }
  if (PACKAGES === undefined && only.some(name => name !== 'realistic')) {
    console.error('Set PACKAGES to the folder with the packages.');
    process.exit(2);
  }
  const metrics = process.env.METRIC
    ? [process.env.METRIC]
    : Object.keys(METRICS);
  const counters = metrics.some(name => /instructions|unoptimized/.test(name))
    ? startCounters()
    : null;
  try {
    for (const metric of metrics) {
      const names = builds.map(({name}) => name.padStart(20)).join('');
      console.log(`${METRICS[metric].padEnd(36)}${names}`);
      for (const name of only) {
        const scripts = [];
        for (const build of builds) {
          scripts.push({
            normal: (await bundleApp(build, name)).text,
            counted: (await bundleApp(build, name, [countRenders])).text,
          });
        }
        const css = getCSS(name);
        const runs = builds.map(() => []);
        // How often components render is the same each time.
        const rounds = metric === 'renders' ? 1 : ROUNDS;
        for (let round = 0; round < rounds; round++) {
          for (let i = 0; i < builds.length; i++) {
            runs[i].push(await measure[metric](scripts[i], css, counters));
          }
        }
        printResults(name, metric, builds, runs);
      }
      console.log();
    }
  } finally {
    counters?.stop();
  }
}

main();

'use strict';

// Counts what an update takes if there's more on the page than before. Something that goes
// through everything that's already there, or that costs more far below, can be fine with
// the few rows of the other scripts and take several times as long in an app.
//
//   yarn growing <build> [more builds]
//
//   DEV=1    The builds are development builds. Make them with DEV=1 for this.
//   MAX=1.3  How many times as much the last build may take as the first one.
//
// It adds rows one by one, each with its own flushSync, next to 100 and 800 others. Then it
// updates a list of 200 rows with 1 and 32 levels around it. It exits with 1 if the last
// build takes too much in one of them. It counts instructions, so other work on the machine
// doesn't matter.

const {chromium} = require('playwright');
const {bundleWithBuild, findBuilds, getMedian} = require('./builds');
const {startCounters, findRendererProcess, JS_FLAGS} = require('./counters');

const MAX = Number(process.env.MAX || 1.3);
const ROUNDS = Number(process.env.ROUNDS || 3);
const CASES = [
  ['add a row next to 100', 'startRows', 100],
  ['add a row next to 800', 'startRows', 800],
  ['update 200 rows, 1 level below', 'startList', 1],
  ['update 200 rows, 32 levels below', 'startList', 32],
];

async function countUpdates(counters, script, [, start, size]) {
  const browser = await chromium.launch({args: [`--js-flags=${JS_FLAGS}`]});
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.addScriptTag({content: script});
    await page.evaluate(([name, value]) => window[name](value), [start, size]);
    const id = await findRendererProcess(browser);
    await page.evaluate(() => window.update(30));
    const before = await counters.read(id);
    await page.evaluate(() => window.update(30));
    return ((await counters.read(id)) - before) / 30;
  } finally {
    await browser.close();
  }
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn growing <build> [more builds]');
    process.exit(2);
  }
  const isDevelopment = process.env.DEV === '1';
  const scripts = [];
  for (const build of builds) {
    const {text} = await bundleWithBuild(build, 'src/growing-app.js', {
      define: {
        'process.env.NODE_ENV': isDevelopment
          ? '"development"'
          : '"production"',
      },
      jsxDev: isDevelopment,
    });
    scripts.push(text);
  }
  console.log(
    'thousand instructions for each update'.padEnd(40) +
      builds.map(({name}) => name.padStart(16)).join('')
  );
  const counters = startCounters();
  let hasFailed = false;
  for (const item of CASES) {
    const medians = [];
    for (const script of scripts) {
      const counts = [];
      for (let round = 0; round < ROUNDS; round++) {
        counts.push(await countUpdates(counters, script, item));
      }
      medians.push(getMedian(counts));
    }
    const isTooMuch = medians[medians.length - 1] > medians[0] * MAX;
    hasFailed = hasFailed || isTooMuch;
    console.log(
      item[0].padEnd(40) +
        medians.map(count => (count / 1000).toFixed(0).padStart(16)).join('') +
        (isTooMuch ? '   too much' : '')
    );
  }
  counters.stop();
  process.exit(hasFailed ? 1 : 0);
}

main();

'use strict';

// Counts the instructions that one update of 4,000 rows takes, for each kind of
// row in src/row-kinds.js. With --updates, it does that for the cases of updates.js
// instead. Other work on the machine doesn't change that, so it doesn't have to be
// quiet, unlike for `yarn rows`. It works on a Mac, and on Linux with what
// process-counters.py says. Never compare counts from different kinds of processors,
// not even as a percentage: each has its own instructions.
//
// It isn't time: waiting for memory takes long, but no instructions. So use this to
// find out whether something changed, and `yarn rows` for how much faster it is.
// See the README for how to run it.

const {chromium} = require('playwright');
const {
  findBuilds,
  bundleWithBuild,
  getMedian,
  saveRuns,
  withBrowser,
  withNewPage,
} = require('./builds');
const {startCounters, findRendererProcess, JS_FLAGS} = require('./counters');

const UPDATES_PER_ROUND = Number(process.env.UPDATES || 60);
const ROUNDS = Number(process.env.ROUNDS || 3);

async function countRound(counters, script, kind, isUpdate) {
  const browser = await chromium.launch({
    args: [`--js-flags=${JS_FLAGS} --expose-gc`],
  });
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.evaluate(() => {
      window.collectRecentGarbage = () =>
        window.gc({type: 'minor', execution: 'sync'});
    });
    await page.addScriptTag({content: script});
    await page.evaluate(
      ([name, updates]) =>
        updates ? window.mountCase(name, 20) : window.mountRows(name),
      [kind, isUpdate]
    );
    const processId = await findRendererProcess(browser);
    const before = await counters.read(processId);
    await page.evaluate(
      ([name, count, updates]) =>
        updates
          ? window.measureUpdates(count).then(() => {})
          : window.measureUpdates(name, count),
      [kind, UPDATES_PER_ROUND, isUpdate]
    );
    const after = await counters.read(processId);
    return (after - before) / UPDATES_PER_ROUND / 1e6;
  } finally {
    await browser.close();
  }
}

async function main() {
  const isUpdate = process.argv.includes('--updates');
  const args = process.argv.slice(2).filter(arg => arg !== '--updates');
  const separator = args.indexOf('--only');
  const builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  if (builds.length === 0) {
    console.error(
      'Usage: yarn instructions <build> [more] [--updates] [--only <kinds>]'
    );
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    const file = isUpdate ? 'src/updates-app.js' : 'src/rows-app.js';
    scripts.push((await bundleWithBuild(build, file)).text);
  }
  let kinds = args.slice(separator + 1);
  if (separator === -1 || isUpdate) {
    const allKinds = await withNewPage(scripts[0], page =>
      page.evaluate(() => window.caseNames ?? window.kinds)
    );
    // Their names are long, so part of one is enough.
    kinds = allKinds.filter(
      kind => separator === -1 || kinds.some(part => kind.includes(part))
    );
  }

  const names = builds.map(build => build.name.padStart(18)).join('');
  console.log(`${'million instructions'.padEnd(50)}${names}`);
  const counters = startCounters();
  for (const kind of kinds) {
    const runs = builds.map(() => []);
    for (let round = 0; round < ROUNDS; round++) {
      for (let i = 0; i < builds.length; i++) {
        runs[i].push(await countRound(counters, scripts[i], kind, isUpdate));
      }
    }
    saveRuns(kind, builds, runs);
    const medians = runs.map(getMedian);
    const counts = medians.map((count, i) => {
      const change = ((count / medians[0] - 1) * 100).toFixed(1);
      return i === 0
        ? count.toFixed(1).padStart(18)
        : `${count.toFixed(1)} (${change > 0 ? '+' : ''}${change}%)`.padStart(
            18
          );
    });
    // How far apart the rounds of one build were. A smaller difference between
    // two builds means nothing.
    const spread = Math.max(
      ...runs.map(run => (Math.max(...run) / Math.min(...run) - 1) * 100)
    );
    console.log(
      kind.padEnd(50) + counts.join('') + `   ±${spread.toFixed(1)}%`
    );
  }
  counters.stop();
}

withBrowser(main);

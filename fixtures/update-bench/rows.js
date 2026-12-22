'use strict';

// Measures one update of 4,000 rows, for each kind of row in src/row-kinds.js.
// See the README for how to run it.

const {
  UNCLEAR,
  addCopy,
  bundleAll,
  describeSpeedup,
  findBuilds,
  getWorkerCount,
  runPool,
  withBrowserPool,
  withContextPage,
  getMedian,
  getTypicalDuration,
  saveRuns,
} = require('./builds');
const {printProfiles} = require('./profile');

const UPDATES_PER_ROUND = Number(process.env.UPDATES || 20);
const WARM_UP = Number(process.env.WARMUP || 12);
const ROUNDS = Number(process.env.ROUNDS || 5);

// Each (kind, round, build) runs in a fresh isolated BrowserContext inside a reused
// Chromium browser, guaranteeing statistically independent rounds with zero cross-kind
// V8 IC pollution while eliminating Chromium process launch overhead.
async function measureKind(browser, scripts, kind) {
  const durations = scripts.map(() => []);
  const outputs = new Set();

  for (let round = 0; round < ROUNDS; round++) {
    // Every other round starts with the last build, in case the machine gets
    // slower or faster over time.
    const order = scripts.map((_, i) => i);
    if (round % 2 === 1) {
      order.reverse();
    }
    for (const i of order) {
      const {d, hash} = await withContextPage(browser, scripts[i], page =>
        page.evaluate(
          async ([name, wu, cnt]) => {
            await window.mountRows(name, wu);
            if (window.collectRecentGarbage) window.collectRecentGarbage();
            const measured = await window.measureUpdates(name, cnt);
            return {d: measured, hash: window.getOutputHash()};
          },
          [kind, WARM_UP, UPDATES_PER_ROUND]
        )
      );
      durations[i].push(getTypicalDuration(d));
      outputs.add(hash);
    }
  }
  return {durations, isSameOutput: outputs.size === 1};
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const folders = separator === -1 ? args : args.slice(0, separator);
  const onlyKinds = separator === -1 ? null : args.slice(separator + 1);
  if (folders.length === 0) {
    console.error('Usage: yarn rows <build> [more builds] [--only <kinds>]');
    process.exit(2);
  }

  let builds = findBuilds(folders);
  const scripts = (await bundleAll(builds, 'src/rows-app.js')).map(f => f.text);

  if (process.env.PROFILE === '1') {
    let allKinds;
    await withBrowserPool(1, async ([browser]) => {
      allKinds = await withContextPage(browser, scripts[0], page =>
        page.evaluate(() => window.kinds)
      );
    });
    const unknownKind = onlyKinds?.find(kind => !allKinds.includes(kind));
    if (unknownKind !== undefined) {
      console.error(
        `There's no kind "${unknownKind}". These exist:\n${allKinds.join('\n')}`
      );
      process.exit(2);
    }
    for (const kind of onlyKinds || allKinds) {
      await printProfiles(
        builds,
        scripts,
        kind,
        page => page.evaluate(name => window.mountRows(name), kind),
        (page, count) =>
          page.evaluate(args => window.measureUpdates(...args), [kind, count])
      );
    }
    return;
  }

  builds = addCopy(builds);
  scripts.push(scripts[0]);

  const workerCount = getWorkerCount(onlyKinds ? onlyKinds.length : 35);
  let unknownKindError = null;
  await withBrowserPool(workerCount, async browsers => {
    const allKinds = await withContextPage(browsers[0], scripts[0], page =>
      page.evaluate(() => window.kinds)
    );
    const unknownKind = onlyKinds?.find(kind => !allKinds.includes(kind));
    if (unknownKind !== undefined) {
      unknownKindError = `There's no kind "${unknownKind}". These exist:\n${allKinds.join('\n')}`;
      return;
    }
    const targetKinds = onlyKinds || allKinds;

    const names = builds.map(build => build.name.padStart(12)).join('');
    console.log(`${'ms per update'.padEnd(40)}${names}`);

    const resultsByKind = new Array(targetKinds.length);
    let nextToPrint = 0;
    const flushReady = () => {
      while (
        nextToPrint < targetKinds.length &&
        resultsByKind[nextToPrint] !== undefined
      ) {
        const kind = targetKinds[nextToPrint];
        const {durations, isSameOutput} = resultsByKind[nextToPrint++];
        saveRuns(kind, builds, durations);
        const times = durations
          .map(runs => getMedian(runs).toFixed(2).padStart(12))
          .join('');
        const speedups = durations
          .slice(1)
          .map((_, i) => describeSpeedup(durations, i + 1))
          .join('');
        console.log(kind.padEnd(40) + times + speedups);
        if (!isSameOutput) {
          console.log('  The builds rendered different output.');
          process.exitCode = 1;
        }
      }
    };

    await runPool(browsers, targetKinds, async (browser, kind, idx) => {
      resultsByKind[idx] = await measureKind(browser, scripts, kind);
      flushReady();
    });
    console.log(UNCLEAR);
  });

  if (unknownKindError !== null) {
    console.error(unknownKindError);
    process.exit(2);
  }
}

main();

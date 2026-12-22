'use strict';

// Measures mounting and updating 10,000 rows that are mostly plain elements.
// See the README for how to run it.

const {
  bundleAll,
  findBuilds,
  getWorkerCount,
  runPool,
  withBrowserPool,
  withContextPage,
  getMedian,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
// The first ones also compile the code. This doesn't force a collection of garbage in
// between, because the browser also throws away what it knows about the code then.
const RUNS_PER_ROUND = Number(process.env.RUNS || 8);
const WARM_UP_RUNS = RUNS_PER_ROUND <= 1 ? 0 : Math.min(3, RUNS_PER_ROUND - 1);

function measureRound(browser, script) {
  return withContextPage(browser, script, async page => {
    const {names, runs, outputs} = await page.evaluate(
      count => window.runPlainRowsRound(count),
      RUNS_PER_ROUND
    );
    const durations = {};
    for (const step of names) {
      durations[step] = getMedian(
        runs.slice(WARM_UP_RUNS).map(run => run[step])
      );
    }
    durations['mount, first time in a page'] = runs[0].mount;
    return {durations, outputs};
  });
}

function formatMedianAndRange(durations) {
  const [median, min, max] = [
    getMedian(durations),
    Math.min(...durations),
    Math.max(...durations),
  ].map(ms => ms.toFixed(1));
  return `${median} (${min} to ${max})`.padStart(26);
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn plain-rows <build> [more builds]');
    process.exit(2);
  }
  const scripts = (await bundleAll(builds, 'src/plain-rows-app.js')).map(
    f => f.text
  );

  // For each build, the results of its rounds.
  const rounds = builds.map(() => new Array(ROUNDS));
  const workerCount = getWorkerCount(ROUNDS);
  await withBrowserPool(workerCount, async browsers => {
    const roundIndices = Array.from({length: ROUNDS}, (_, r) => r);
    await runPool(browsers, roundIndices, async (browser, round) => {
      const order = builds.map((_, i) => i);
      if (round % 2 === 1) order.reverse();
      for (const i of order) {
        rounds[i][round] = await measureRound(browser, scripts[i]);
      }
    });
  });

  const names = builds.map(build => build.name.padStart(26)).join('');
  console.log('ms for 10,000 rows'.padEnd(44) + names);
  for (const step of Object.keys(rounds[0][0].durations)) {
    const times = rounds.map(results =>
      formatMedianAndRange(results.map(({durations}) => durations[step]))
    );
    console.log(step.padEnd(44) + times.join(''));
  }
  if (new Set(rounds.flat().flatMap(({outputs}) => outputs)).size !== 1) {
    console.log('The output was different.');
    process.exitCode = 1;
  }
}

main();

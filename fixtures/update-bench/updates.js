'use strict';

// Measures one kind of work at a time, on pages with many components: what rows.js
// doesn't have, because every row changes there. That's own state, contexts, stores,
// inputs, Suspense, Activity, many roots, mounting and removing. See the README for
// how to run it.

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

const ROUNDS = Number(process.env.ROUNDS || 5);
const WARM_UP = Number(process.env.WARMUP || 10);
const MEASURED = Number(process.env.MEASURED || 20);

function mount(page, name) {
  return page.evaluate(args => window.mountCase(...args), [name, 20]);
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  let builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  if (builds.length === 0) {
    console.error('Usage: yarn updates <build> [more builds] [--only <cases>]');
    process.exit(2);
  }
  const scripts = (await bundleAll(builds, 'src/updates-app.js')).map(
    f => f.text
  );

  if (process.env.PROFILE === '1') {
    let allNames;
    await withBrowserPool(1, async ([browser]) => {
      allNames = await withContextPage(browser, scripts[0], page =>
        page.evaluate(() => window.caseNames)
      );
    });
    const names =
      separator === -1
        ? allNames
        : allNames.filter(name =>
            args.slice(separator + 1).some(part => name.includes(part))
          );
    for (const name of names) {
      await printProfiles(
        builds,
        scripts,
        name,
        page => mount(page, name),
        (page, count) =>
          page.evaluate(updates => window.measureUpdates(updates), count)
      );
    }
    return;
  }

  builds = addCopy(builds);
  scripts.push(scripts[0]);

  const maxWorkers =
    separator === -1
      ? 25 * ROUNDS
      : Math.max(1, args.slice(separator + 1).length) * ROUNDS;
  const workerCount = getWorkerCount(maxWorkers);
  await withBrowserPool(workerCount, async browsers => {
    const allNames = await withContextPage(browsers[0], scripts[0], page =>
      page.evaluate(() => window.caseNames)
    );
    const names =
      separator === -1
        ? allNames
        : allNames.filter(name =>
            args.slice(separator + 1).some(part => name.includes(part))
          );

    // Combine 'mount 10,000 rows' and 'remove 10,000 rows' into ONE work item when both are requested.
    const hasBothMountAndRemove =
      names.includes('mount 10,000 rows') &&
      names.includes('remove 10,000 rows');
    const workItems = [];
    for (const name of names) {
      if (hasBothMountAndRemove && name === 'remove 10,000 rows') continue;
      if (hasBothMountAndRemove && name === 'mount 10,000 rows') {
        workItems.push({type: 'mount+remove'});
      } else {
        workItems.push({type: 'single', name});
      }
    }

    const runsByName = new Map();
    const completedByName = new Map();
    for (const name of names) {
      runsByName.set(
        name,
        builds.map(() => new Array(ROUNDS))
      );
      completedByName.set(name, 0);
    }

    console.log(
      'ms'.padEnd(50) + builds.map(({name}) => name.padStart(12)).join('')
    );
    let nextToPrint = 0;
    const flushReady = () => {
      while (
        nextToPrint < names.length &&
        completedByName.get(names[nextToPrint]) === ROUNDS
      ) {
        const name = names[nextToPrint++];
        const runs = runsByName.get(name);
        saveRuns(name, builds, runs);
        const medians = runs.map(getMedian);
        console.log(
          name.padEnd(50) +
            medians
              .map(ms => ms.toFixed(ms < 0.1 ? 4 : 3).padStart(12))
              .join('') +
            runs
              .slice(1)
              .map((_, i) => describeSpeedup(runs, i + 1))
              .join('')
        );
      }
    };

    const roundTasks = [];
    for (const item of workItems) {
      for (let round = 0; round < ROUNDS; round++) {
        roundTasks.push({item, round});
      }
    }

    // Each (case, round, build) runs in a fresh isolated BrowserContext inside the
    // reused browser so module globals (store, lastClick, resolveData) and V8 ICs
    // never leak across cases or rounds.
    await runPool(browsers, roundTasks, async (browser, {item, round}) => {
      const order = builds.map((_, i) => i);
      if (round % 2 === 1) order.reverse();
      if (item.type === 'mount+remove') {
        for (const i of order) {
          const {mountDurations, removeDurations} = await withContextPage(
            browser,
            scripts[i],
            page =>
              page.evaluate(
                ([w, m]) => window.runMountAndRemoveRound(w, m),
                [WARM_UP, MEASURED]
              )
          );
          runsByName.get('mount 10,000 rows')[i][round] =
            getTypicalDuration(mountDurations);
          runsByName.get('remove 10,000 rows')[i][round] =
            getTypicalDuration(removeDurations);
        }
        completedByName.set(
          'mount 10,000 rows',
          completedByName.get('mount 10,000 rows') + 1
        );
        completedByName.set(
          'remove 10,000 rows',
          completedByName.get('remove 10,000 rows') + 1
        );
      } else {
        for (const i of order) {
          const durations = await withContextPage(browser, scripts[i], page =>
            page.evaluate(
              ([caseName, w, m]) => window.runCaseRound(caseName, w, m),
              [item.name, WARM_UP, MEASURED]
            )
          );
          runsByName.get(item.name)[i][round] = getTypicalDuration(durations);
        }
        completedByName.set(item.name, completedByName.get(item.name) + 1);
      }
      flushReady();
    });
    console.log(UNCLEAR);
  });
}

main();

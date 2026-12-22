'use strict';

// Measures one kind of work at a time, on pages with many components: what rows.js
// doesn't have, because every row changes there. That's own state, contexts, stores,
// inputs, Suspense, Activity, many roots, mounting and removing. See the README for
// how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');
const {printProfiles} = require('./profile');

const ROUNDS = Number(process.env.ROUNDS || 5);
const WARM_UP = 20;
const MEASURED = 40;

function getLowerQuartile(durations) {
  const sorted = [...durations].sort((a, b) => a - b);
  return sorted[sorted.length >> 2];
}

function mount(page, name) {
  return page.evaluate(args => window.mountCase(...args), [name, WARM_UP]);
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  if (builds.length === 0) {
    console.error('Usage: yarn updates <build> [more builds] [--only <cases>]');
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/updates-app.js')).text);
  }
  const allNames = await withNewPage(scripts[0], page =>
    page.evaluate(() => window.caseNames)
  );
  // Part of a name is enough.
  const names =
    separator === -1
      ? allNames
      : allNames.filter(name =>
          args.slice(separator + 1).some(part => name.includes(part))
        );
  if (process.env.PROFILE === '1') {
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
  console.log(
    'ms'.padEnd(50) + builds.map(({name}) => name.padStart(12)).join('')
  );
  for (const name of names) {
    const runs = builds.map(() => []);
    for (let round = 0; round < ROUNDS; round++) {
      const order = builds.map((_, i) => i);
      if (round % 2 === 1) {
        order.reverse();
      }
      for (const i of order) {
        const durations = await withNewPage(scripts[i], async page => {
          const enoughRuns = await mount(page, name);
          return page.evaluate(
            count => window.measureUpdates(count),
            enoughRuns ?? MEASURED
          );
        });
        runs[i].push(getLowerQuartile(durations));
      }
    }
    saveRuns(name, builds, runs);
    const medians = runs.map(getMedian);
    console.log(
      name.padEnd(50) +
        medians.map(ms => ms.toFixed(ms < 0.1 ? 4 : 3).padStart(12)).join('') +
        medians
          .slice(1)
          .map(ms => `${(medians[0] / ms).toFixed(2)}x`.padStart(8))
          .join('')
    );
  }
}

main();

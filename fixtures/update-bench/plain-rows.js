'use strict';

// Measures mounting and updating 10,000 rows that are mostly plain elements.
// See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
  getMedian,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
// The first ones also compile the code. This doesn't force a collection of garbage in
// between, because the browser also throws away what it knows about the code then.
const RUNS_PER_ROUND = 16;
const WARM_UP_RUNS = 5;

function measureRound(script) {
  return withNewPage(script, async page => {
    const names = await page.evaluate(() => window.stepNames);
    const runs = [];
    for (let i = 0; i < RUNS_PER_ROUND; i++) {
      const run = {durations: {}, outputs: []};
      for (const name of names) {
        const {duration, output} = await page.evaluate(
          step => window.runStep(step),
          name
        );
        run.durations[name] = duration;
        run.outputs.push(output);
      }
      runs.push(run);
    }
    const durations = {};
    for (const step of names) {
      durations[step] = getMedian(
        runs.slice(WARM_UP_RUNS).map(run => run.durations[step])
      );
    }
    durations['mount, first time in a page'] = runs[0].durations.mount;
    return {durations, outputs: runs.map(({outputs}) => outputs.join())};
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
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/plain-rows-app.js')).text);
  }

  // For each build, the results of its rounds.
  const rounds = builds.map(() => []);
  for (let round = 0; round < ROUNDS; round++) {
    const order = builds.map((_, i) => i);
    if (round % 2 === 1) {
      order.reverse();
    }
    for (const i of order) {
      rounds[i].push(await measureRound(scripts[i]));
    }
  }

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

withBrowser(main);

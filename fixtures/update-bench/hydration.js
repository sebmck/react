'use strict';

// Measures how long it takes to hydrate 10,000 rows.
// See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
const RUNS_PER_ROUND = 30;
// This doesn't force a collection of garbage before each run. The browser would also throw
// away what it knows about the code, and no page does that. With it, a build that hydrates
// a third faster looked slower.
const WARM_UP_RUNS = 5;

function measureRound(script) {
  return withNewPage(script, async page => {
    const durations = [];
    const outputs = [];
    for (let i = 0; i < RUNS_PER_ROUND; i++) {
      const {duration, output} = await page.evaluate(() =>
        window.measureHydration()
      );
      durations.push(duration);
      outputs.push(output);
    }
    // A page only hydrates once, but the later runs vary less.
    const later = getMedian(durations.slice(WARM_UP_RUNS));
    return {first: durations[0], later, outputs};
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
    console.error('Usage: yarn hydration <build> [more builds]');
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/hydration-app.js')).text);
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
  console.log('ms to hydrate 10,000 rows'.padEnd(44) + names);
  const printRow = (label, key) => {
    const times = rounds.map(results =>
      formatMedianAndRange(results.map(result => result[key]))
    );
    saveRuns(
      label,
      builds,
      rounds.map(results => results.map(result => result[key]))
    );
    console.log(label.padEnd(44) + times.join(''));
  };
  printRow('first time in a page', 'first');
  printRow('after it ran before', 'later');
  if (new Set(rounds.flat().flatMap(({outputs}) => outputs)).size !== 1) {
    console.log('The output was different.');
    process.exitCode = 1;
  }
}

withBrowser(main);

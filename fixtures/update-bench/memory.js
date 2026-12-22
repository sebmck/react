'use strict';

// Measures how much memory a list of 10,000 rows takes, from mounting to
// unmounting it. See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
const UPDATES = 5;
// React finishes an update without pausing once it has waited for 5 seconds, so
// this can't be a lot more.
const INTERRUPTIONS = 10;
const REMOUNTS = 10;

// Returns how many bytes are in use, without what can be collected. The
// elements themselves are in the browser's memory, everything else is in the
// JavaScript heap.
async function measureMemory(session) {
  // Some objects can only be collected after others are gone.
  for (let i = 0; i < 4; i++) {
    await session.send('HeapProfiler.collectGarbage');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const usage = await session.send('Runtime.getHeapUsage');
  return {javascript: usage.usedSize, browser: usage.embedderHeapUsedSize};
}

function measureRound(script) {
  return withNewPage(script, async page => {
    const session = await page.context().newCDPSession(page);
    const empty = await measureMemory(session);
    const stages = {};
    const measureStage = async name => {
      const {javascript, browser} = await measureMemory(session);
      stages[name] = {
        javascript: javascript - empty.javascript,
        browser: browser - empty.browser,
      };
    };

    await page.evaluate(() => window.mountList());
    await measureStage('mounted');

    for (let i = 0; i < UPDATES; i++) {
      await page.evaluate(() => window.updateList());
    }
    await measureStage('updated');

    await page.evaluate(() => window.pauseUpdate());
    await measureStage('paused at 9,000 rows');

    await page.evaluate(() => window.typeInInput());
    await measureStage('paused, then something else updated');

    // Each of these starts a newer update of the list before the last one was
    // done. The memory shouldn't grow with how many there were.
    for (let i = 1; i < INTERRUPTIONS; i++) {
      await page.evaluate(() => window.pauseUpdate());
      await page.evaluate(() => window.typeInInput());
    }
    await measureStage(`the same ${INTERRUPTIONS} times`);

    await page.evaluate(() => window.finishUpdate());
    await measureStage('finished');
    const output = await page.evaluate(() => window.getOutput());

    await page.evaluate(() => window.unmountList());
    await measureStage('unmounted');

    // What's left after the first time is mostly compiled code. If more is left
    // after more times, something leaks.
    for (let i = 0; i < REMOUNTS; i++) {
      await page.evaluate(() => {
        window.mountList();
        window.updateList();
        window.unmountList();
      });
    }
    await measureStage(`mounted and unmounted ${REMOUNTS} more times`);
    return {stages, output};
  });
}

function formatMedianAndRange(sizes) {
  const [median, min, max] = [
    getMedian(sizes),
    Math.min(...sizes),
    Math.max(...sizes),
  ].map(bytes => (bytes / 1e6).toFixed(2));
  return `${median} (${min} to ${max})`.padStart(26);
}

function printTable(title, builds, rounds, kind) {
  const names = builds.map(build => build.name.padStart(26)).join('');
  console.log(title.padEnd(44) + names);
  for (const stage of Object.keys(rounds[0][0].stages)) {
    saveRuns(
      `${title}: ${stage}`,
      builds,
      rounds.map(results => results.map(({stages}) => stages[stage][kind]))
    );
    const sizes = rounds.map(results =>
      formatMedianAndRange(results.map(({stages}) => stages[stage][kind]))
    );
    console.log(stage.padEnd(44) + sizes.join(''));
  }
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn memory <build> [more builds]');
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/memory-app.js')).text);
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

  printTable('MB of JavaScript objects', builds, rounds, 'javascript');
  console.log();
  printTable('MB of elements in the browser', builds, rounds, 'browser');
  if (new Set(rounds.flat().map(({output}) => output)).size !== 1) {
    console.log('The builds rendered different output.');
    process.exitCode = 1;
  }
}

main();

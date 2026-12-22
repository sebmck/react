'use strict';

// Measures how long a page takes to open in a transition, when nothing else
// happens and while someone keeps typing. The page has 240 components that take
// 4 ms each. See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
const TIME_LIMIT = 30000;

// Returns null if the page didn't open in time. A build that starts over after
// each key may never get to the end.
function measureRound(script, isTyping) {
  return withNewPage(script, async page => {
    await page.evaluate(() => window.mountApp());
    let timer;
    const timeLimit = new Promise(resolve => {
      timer = setTimeout(resolve, TIME_LIMIT, null);
    });
    try {
      // The timer isn't in the page, where it couldn't run if React never
      // yielded.
      return await Promise.race([
        page.evaluate(typing => window.openPage(typing), isTyping),
        timeLimit,
      ]);
    } finally {
      clearTimeout(timer);
    }
  });
}

function formatDuration(ms) {
  return ms === Infinity
    ? `over ${TIME_LIMIT / 1000} s`
    : `${(ms / 1000).toFixed(2)} s`;
}

function printResults(build, results) {
  const opened = results.filter(result => result !== null);
  // The rounds that took too long count as the slowest ones.
  const durations = results.map(result => result?.duration ?? Infinity);
  const range = [Math.min(...durations), Math.max(...durations)];
  const columns = [
    formatDuration(getMedian(durations)),
    range.map(formatDuration).join(' to '),
  ];
  if (opened.length > 0) {
    columns.push(
      `${getMedian(opened.map(result => result.renderedMessages))} renders`,
      `${getMedian(opened.map(result => result.keyCount))} keys`
    );
  }
  console.log(
    `  ${build.name.padEnd(12)}` +
      columns.map(column => column.padStart(24)).join('')
  );
  const missedCount = results.length - opened.length;
  if (missedCount > 0) {
    console.log(
      `  ${build.name} didn't open the page within ${TIME_LIMIT / 1000} ` +
        `seconds in ${missedCount} of ${results.length} rounds.`
    );
  }
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn interruptions <build> [more builds]');
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push(
      (await bundleWithBuild(build, 'src/interruptions-app.js')).text
    );
  }

  const outputs = new Set();
  for (const isTyping of [false, true]) {
    // For each build, the results of its rounds.
    const rounds = builds.map(() => []);
    for (let round = 0; round < ROUNDS; round++) {
      const order = builds.map((_, i) => i);
      if (round % 2 === 1) {
        order.reverse();
      }
      for (const i of order) {
        const result = await measureRound(scripts[i], isTyping);
        rounds[i].push(result);
        if (result !== null) {
          outputs.add(result.output);
        }
      }
    }
    console.log(isTyping ? 'Open a page while typing' : 'Open a page');
    builds.forEach((build, i) => printResults(build, rounds[i]));
    saveRuns(
      isTyping ? 'typing' : 'no typing',
      builds,
      // null if it took too long
      rounds.map(results => results.map(result => result?.duration ?? null))
    );
  }
  if (outputs.size > 1) {
    console.log('The builds rendered different output.');
    process.exitCode = 1;
  }
}

main();

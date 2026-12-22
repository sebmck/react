'use strict';

// Measures how long a page takes to open in a transition: when nothing else happens,
// while someone keeps typing, also with the context of a router, and when another page
// is still opening. All but the last have 240 components that take 4 ms each. See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
const TIME_LIMIT = 30000;

// Returns null if the page didn't open in time. A build that starts over after
// each key may never get to the end.
function measureRound(script, isTyping, app) {
  return withNewPage(script, async page => {
    await page.evaluate(name => window.mountApp(name), app);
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

// Runs a scenario with each build, and collects the results for each of them.
async function runRounds(builds, measure) {
  const rounds = builds.map(() => []);
  for (let round = 0; round < ROUNDS; round++) {
    const order = builds.map((_, i) => i);
    if (round % 2 === 1) {
      order.reverse();
    }
    for (const i of order) {
      rounds[i].push(await measure(i));
    }
  }
  return rounds;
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

  let isSameOutput = true;
  const report = (title, label, rounds, print) => {
    console.log(title);
    builds.forEach((build, i) => print(build, rounds[i]));
    saveRuns(
      label,
      builds,
      // null if it took too long
      rounds.map(results => results.map(result => result?.duration ?? null))
    );
    const outputs = rounds.flat().map(result => result?.output);
    if (new Set(outputs.filter(output => output !== undefined)).size > 1) {
      isSameOutput = false;
    }
  };
  for (const [title, label, isTyping, app] of [
    ['Open a page', 'no typing', false, 'default'],
    ['Open a page while typing', 'typing', true, 'default'],
    ['Open a page with a router while typing', 'router', true, 'router'],
    ['Open a page while typing, with the text above it', 'text', true, 'text'],
  ]) {
    report(
      title,
      label,
      await runRounds(builds, i => measureRound(scripts[i], isTyping, app)),
      printResults
    );
  }
  report(
    'Switch pages while the first still opens',
    'switch pages',
    await runRounds(builds, i =>
      withNewPage(scripts[i], page => page.evaluate(() => window.switchPages()))
    ),
    (build, results) => {
      const durations = results.map(({duration}) => duration);
      const range = [Math.min(...durations), Math.max(...durations)];
      console.log(
        `  ${build.name.padEnd(12)}` +
          `${getMedian(durations).toFixed(1)} ms`.padStart(24) +
          range
            .map(ms => `${ms.toFixed(1)} ms`)
            .join(' to ')
            .padStart(24)
      );
    }
  );
  if (!isSameOutput) {
    console.log('The builds rendered different output.');
    process.exitCode = 1;
  }
}

withBrowser(main);

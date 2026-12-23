'use strict';

// Changes one element again and again, and says what one update takes at first, and once
// V8 is done with it:
//
//   node small-updates.js <before> <after> [more builds]
//
// What's between those two says nothing. V8 optimizes React in several steps, and each
// build gets there after another number of updates. The same two builds took 42% fewer
// instructions there, and then 64% more.
//
//   ROUNDS=9          Each one has its own browsers.
//   MAX_SECONDS=200   Doesn't start another round after this.
//   JSON=<file>       Saves each run.
//
// Times need a machine that's quiet. The instructions are within 2% also on one that's not.

const {chromium} = require('playwright');
const {findBuilds, bundleWithBuild, getMedian, saveRuns} = require('./builds');
const {startCounters, findRendererProcess} = require('./counters');

const KINDS = ['flushSync', 'setState', 'startTransition'];
const FIRST = 500;
const WARM_UP = 80000;
const WARM = 80000;

// Nanoseconds and thousand instructions for one update, at first and warm.
async function measureOnce(script, kind) {
  const browser = await chromium.launch();
  const counters = startCounters();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({content: script});
    await page.evaluate(name => window.mount(name), kind);
    const processId = await findRendererProcess(browser);
    const measure = async times => {
      // V8 may still compile something on another thread.
      await page.waitForTimeout(60);
      const before = await counters.read(processId);
      const ms = await page.evaluate(n => window.updateTimes(n), times);
      const after = await counters.read(processId);
      return {
        nanoseconds: (ms * 1e6) / times,
        instructions: (after - before) / times / 1e3,
      };
    };
    const first = await measure(FIRST);
    await page.evaluate(n => window.updateTimes(n), WARM_UP);
    return {first, warm: await measure(WARM)};
  } finally {
    counters.stop();
    await browser.close();
  }
}

// Map of "flushSync, first" -> runs of each build. The last one is the first build again.
async function measureSmallUpdates(builds, rounds, maxSeconds = Infinity) {
  const scripts = [];
  for (const build of builds) {
    scripts.push(
      (await bundleWithBuild(build, 'src/small-updates-app.js')).text
    );
  }
  scripts.push(scripts[0]);
  const results = new Map();
  const start = Date.now();
  let longest = 0;
  for (let round = 0; round < rounds; round++) {
    const roundStart = Date.now();
    if ((roundStart - start + longest) / 1000 > maxSeconds) {
      break;
    }
    for (const kind of KINDS) {
      for (let i = 0; i < scripts.length; i++) {
        // Another build is first in each round.
        const version = (i + round) % scripts.length;
        const run = await measureOnce(scripts[version], kind);
        for (const [phase, values] of Object.entries(run)) {
          const label = `${kind}, ${phase === 'first' ? `first ${FIRST}` : 'warm'}`;
          if (!results.has(label)) {
            results.set(
              label,
              scripts.map(() => [])
            );
          }
          results.get(label)[version].push(values);
        }
      }
    }
    longest = Math.max(longest, Date.now() - roundStart);
  }
  return results;
}

const METRICS = {
  nanoseconds: ['Nanoseconds', 0],
  instructions: ['Thousand instructions, with what V8 compiles', 1],
};

// Each has its median, how it compares to the first build, and the lowest and highest.
function printSmallUpdates(builds, results, metrics = Object.keys(METRICS)) {
  const names = [...builds.map(({name}) => name), `${builds[0].name} again`];
  const [{length: rounds}] = results.values().next().value;
  for (const metric of metrics) {
    const [title, digits] = METRICS[metric];
    console.log(`\n${title} for one update, ${rounds} rounds`);
    console.log(
      ' '.repeat(28) + names.map(name => name.slice(-32).padStart(34)).join('')
    );
    for (const [label, runs] of results) {
      const all = runs.map(values => values.map(value => value[metric]));
      const base = getMedian(all[0]);
      console.log(
        label.padEnd(28) +
          all
            .map((values, i) => {
              const median = getMedian(values);
              const change = Math.round((median / base - 1) * 100);
              const range = [Math.min(...values), Math.max(...values)]
                .map(value => value.toFixed(digits))
                .join(' to ');
              return (
                median.toFixed(digits) +
                (i === 0 ? '' : ` ${change > 0 ? '+' : ''}${change}%`) +
                ` (${range})`
              ).padStart(34);
            })
            .join('')
      );
      saveRuns(
        `${title}: ${label}`,
        names.map(name => ({name})),
        all
      );
    }
  }
}

async function main() {
  const folders = process.argv.slice(2);
  if (folders.length === 0) {
    console.error('Usage: node small-updates.js <build> [more builds]');
    process.exit(2);
  }
  const builds = findBuilds(folders);
  const results = await measureSmallUpdates(
    builds,
    Number(process.env.ROUNDS || 9),
    Number(process.env.MAX_SECONDS || Infinity)
  );
  printSmallUpdates(builds, results);
}

module.exports = {measureSmallUpdates, printSmallUpdates};

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}

'use strict';

// Counts the instructions that one update of 4,000 rows takes, for each kind of
// row in src/row-kinds.js. Other work on the machine doesn't change that, so it
// doesn't have to be quiet, unlike for `yarn rows`. It works on a Mac, and on Linux
// with what process-counters.py says. Never compare counts from different kinds of
// processors, not even as a percentage: each has its own instructions.
//
// It isn't time: waiting for memory takes long, but no instructions. So use this to
// find out whether something changed, and `yarn rows` for how much faster it is.
// See the README for how to run it.

const {spawn} = require('child_process');
const path = require('path');
const readline = require('readline');
const {chromium} = require('playwright');
const {
  bundleAll,
  findBuilds,
  getMedian,
  getWorkerCount,
  runPool,
  saveRuns,
  withNewPage,
} = require('./builds');

const UPDATES_PER_ROUND = Number(process.env.UPDATES || 25);
const WARMUP_UPDATES = Number(process.env.WARMUP || 30);
const ROUNDS = Number(process.env.ROUNDS || 3);

// V8 decides when to compile and to collect garbage on other threads, which is
// different each time. Like this, it does the same in each run.
const JS_FLAGS = '--single-threaded --random-seed=1 --hash-seed=1';

function startCounters() {
  const child = spawn(
    'python3',
    [path.join(__dirname, 'process-counters.py')],
    {
      stdio: ['pipe', 'pipe', 'inherit'],
    }
  );
  child.stdin.on('error', () => {});
  const lines = readline.createInterface({input: child.stdout});
  const iterator = lines[Symbol.asyncIterator]();
  // Serialize counter reads cleanly across concurrent workers.
  let queue = Promise.resolve();
  return {
    read(processId) {
      const next = queue.then(async () => {
        child.stdin.write(`${processId}\n`);
        const {value, done} = await iterator.next();
        if (done) {
          throw new Error('The counters of a process could not be read.');
        }
        return Number(value);
      });
      queue = next.catch(() => {});
      return next;
    },
    stop: () => child.stdin.end(),
  };
}

async function findRendererProcess(browser) {
  const session = await browser.newBrowserCDPSession();
  const {processInfo} = await session.send('SystemInfo.getProcessInfo');
  const renderers = processInfo.filter(({type}) => type === 'renderer');
  if (renderers.length !== 1) {
    throw new Error(`Expected one page, but there are ${renderers.length}.`);
  }
  return renderers[0].id;
}

// Each round uses a fresh isolated Chromium process so V8's --single-threaded
// heap, JIT, and GC schedule is 100% deterministic across rounds (±0.2% spread).
// Hardware instruction counts are independent of CPU contention, so all rounds
// execute concurrently across all CPU cores!
async function countRound(counters, script, kind) {
  const browser = await chromium.launch({args: [`--js-flags=${JS_FLAGS}`]});
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    // Intentionally do NOT inject window.nextMacrotask here: setTimeout(0) idle
    // slots let single-threaded V8 complete TurboFan compilation during warmup.
    await page.addScriptTag({content: script});
    await page.evaluate(
      ([name, wu]) => window.mountRows(name, wu),
      [kind, WARMUP_UPDATES]
    );
    const processId = await findRendererProcess(browser);
    const before = await counters.read(processId);
    await page.evaluate(
      ([name, count]) => window.measureUpdates(name, count),
      [kind, UPDATES_PER_ROUND]
    );
    const after = await counters.read(processId);
    return (after - before) / UPDATES_PER_ROUND / 1e6;
  } finally {
    await browser.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  if (builds.length === 0) {
    console.error('Usage: yarn instructions <build> [more] [--only <kinds>]');
    process.exit(2);
  }
  const scripts = (await bundleAll(builds, 'src/rows-app.js')).map(f => f.text);
  const kinds =
    separator === -1
      ? await withNewPage(scripts[0], page => page.evaluate(() => window.kinds))
      : args.slice(separator + 1);

  const allRuns = kinds.map(() => builds.map(() => []));
  const tasks = [];
  for (let k = 0; k < kinds.length; k++) {
    for (let round = 0; round < ROUNDS; round++) {
      for (let b = 0; b < builds.length; b++) {
        tasks.push({k, b});
      }
    }
  }

  const workerCount = getWorkerCount(tasks.length, {deterministic: true});
  const counters = startCounters();
  try {
    const workers = Array.from({length: workerCount}, (_, id) => id);
    await runPool(workers, tasks, async (_, {k, b}) => {
      const count = await countRound(counters, scripts[b], kinds[k]);
      allRuns[k][b].push(count);
    });
  } finally {
    counters.stop();
  }

  const names = builds.map(build => build.name.padStart(18)).join('');
  console.log(`${'million instructions'.padEnd(40)}${names}`);
  for (let k = 0; k < kinds.length; k++) {
    const kind = kinds[k];
    const runs = allRuns[k];
    saveRuns(kind, builds, runs);
    const medians = runs.map(getMedian);
    const counts = medians.map((count, i) => {
      const change = ((count / medians[0] - 1) * 100).toFixed(1);
      return i === 0
        ? count.toFixed(1).padStart(18)
        : `${count.toFixed(1)} (${change > 0 ? '+' : ''}${change}%)`.padStart(
            18
          );
    });
    const spread = Math.max(
      ...runs.map(run => (Math.max(...run) / Math.min(...run) - 1) * 100)
    );
    console.log(
      kind.padEnd(40) + counts.join('') + `   ±${spread.toFixed(1)}%`
    );
  }
}

main();

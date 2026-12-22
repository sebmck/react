'use strict';

// Runs one action of an app in a new browser, and writes down what happened. Each kind
// has its own browser, because recording one thing changes the others.

const fs = require('fs');
const path = require('path');
const {spawn, execFileSync} = require('child_process');
const {chromium} = require('playwright');

// If something else on the machine stops every `perf`, this can be a copy of it.
const PERF = process.env.PERF || 'perf';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// V8 decides on other threads when to compile and to collect garbage. Like this, it does
// the same in each run. FLAGS=normal leaves that to the browser.
const STABLE_FLAGS =
  process.env.FLAGS === 'normal'
    ? ''
    : '--single-threaded --random-seed=1 --hash-seed=1';

// How often each action runs. People do most things only a few times in a page, so the
// first two are on their own. An even and an odd one together leave the app as it was.
const TIMES = {first: 2, more: 18, warm: Number(process.env.WARM ?? 20)};
if (TIMES.warm === 0) {
  delete TIMES.more;
  delete TIMES.warm;
}

// More than five at once aren't all counted on an AMD processor in a virtual machine.
const COUNTERS = [
  'cycles:u,instructions:u,L1-dcache-load-misses:u,ls_refills_from_sys.ls_mabresp_lcl_l2:u,ls_refills_from_sys.ls_mabresp_lcl_dram:u',
  'cycles:u,instructions:u,branch-misses:u,iTLB-load-misses:u,ic_fw32_miss:u',
];

async function withPage({script, css}, flags, callback) {
  const browser = await chromium.launch({
    args: [`--js-flags=${STABLE_FLAGS} ${flags}`],
  });
  try {
    const page = await browser.newPage({viewport: {width: 1400, height: 900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    await page.route('http://app.test/**', route =>
      route.fulfill(
        route.request().url().endsWith('/app.js')
          ? {contentType: 'text/javascript', body: script}
          : {contentType: 'text/html', body: '<!doctype html><body>'}
      )
    );
    await page.goto('http://app.test/');
    await page.evaluate(() => {
      let seed = 1;
      Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
      crypto.getRandomValues = array =>
        array.map((_, i) => (array[i] = Math.random() * 2 ** 31));
    });
    if (css !== '') {
      await page.addStyleTag({content: css});
    }
    const session = await browser.newBrowserCDPSession();
    const {processInfo} = await session.send('SystemInfo.getProcessInfo');
    const renderers = processInfo.filter(({type}) => type === 'renderer');
    if (renderers.length !== 1) {
      throw new Error(`Expected one page, but there are ${renderers.length}.`);
    }
    const processId = renderers[0].id;
    const result = await callback(page, processId, browser);
    if (errors.length > 0) {
      throw errors[0];
    }
    return result;
  } finally {
    await browser.close();
  }
}

// Everyone does this all the time, and it sends more events than anything else. One
// time goes through the page in 25 steps.
const MOVE_MOUSE = 'move the mouse';

async function moveMouse(page, times) {
  for (let i = 0; i < times; i++) {
    for (let step = 0; step < 25; step++) {
      await page.mouse.move(100 + step * 45, 60 + ((step * 30 + i * 7) % 700));
      await wait(17);
    }
  }
}

// Calls `during` for each phase, with a function that does it.
async function forEachPhase(page, actions, during) {
  await during('open', async () => {
    // With `content`, Playwright's own work on it is a tenth of opening the app.
    await page.addScriptTag({
      url: 'http://app.test/app.js',
      type: process.env.FORMAT === 'iife' ? undefined : 'module',
    });
    await page.evaluate(() => window.openApp());
  });
  for (const action of actions) {
    let from = 0;
    for (const [phase, times] of Object.entries(TIMES)) {
      const name = actions.length > 1 ? `${action}: ${phase}` : phase;
      await during(name, () =>
        action === MOVE_MOUSE
          ? moveMouse(page, times)
          : page.evaluate(
              args => window.runAction(...args),
              [action, from, times]
            )
      );
      from += times;
    }
  }
}

function startPerf(args) {
  const child = spawn('sudo', ['-n', PERF, ...args], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let output = '';
  child.stderr.on('data', data => (output += data));
  const exited = new Promise(resolve => child.on('exit', resolve));
  return {
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          `perf stopped with ${child.exitCode ?? child.signalCode}: ${output}`
        );
      }
      // Depending on its settings, sudo becomes perf or starts it.
      const stop = `pkill -INT -P ${child.pid} || kill -INT ${child.pid}`;
      execFileSync('sudo', ['-n', 'sh', '-c', stop]);
      await exited;
      return output;
    },
  };
}

// Instructions, cycles and cache misses by where they happen, and what the browser did.
async function recordSamples(app, action, folder) {
  fs.rmSync(folder, {recursive: true, force: true});
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(`${folder}/app.js`, app.script);
  const flags = `--perf-prof --perf-basic-prof --interpreted-frames-native-stack --perf-prof-path=${folder}`;
  return withPage(app, flags, async (page, processId, browser) => {
    await browser.startTracing(page, {
      path: `${folder}/trace.json`,
      categories: [
        'devtools.timeline',
        'v8',
        'blink.user_timing',
        'disabled-by-default-v8.compile',
        'disabled-by-default-v8.gc',
      ],
    });
    // The kernel leaves samples out if there are more than it allows in a second, which
    // is in kernel.perf_event_max_sample_rate, and that's not the same for all code.
    const every = process.env.PERIOD || '2000003';
    const perf = startPerf([
      ...['record', '-g', '-k', 'CLOCK_MONOTONIC', '-m', '1024'],
      ...[
        '-e',
        `instructions/period=${every}/u`,
        '-e',
        `cycles/period=${every}/u`,
      ],
      ...['-e', 'ls_refills_from_sys.ls_mabresp_lcl_l2/period=20011/u'],
      ...['-p', String(processId), '-o', `${folder}/perf.data`],
    ]);
    await wait(1000);
    await forEachPhase(page, [action], async (phase, run) => {
      await page.evaluate(name => performance.mark(`phase:${name}`), phase);
      await run();
    });
    await page.evaluate(() => performance.mark('phase:end'));
    await browser.stopTracing();
    await perf.stop();
    execFileSync('sudo', [
      '-n',
      'chown',
      String(process.getuid()),
      `${folder}/perf.data`,
    ]);
    fs.copyFileSync(`/tmp/perf-${processId}.map`, `${folder}/perf.map`);
    return processId;
  });
}

// The exact number of each counter, only on the main thread.
function countEvents(app, actions, counters) {
  return withPage(app, '', async (page, processId) => {
    const results = {};
    await forEachPhase(page, actions, async (phase, run) => {
      const perf = startPerf([
        'stat',
        '-x',
        ',',
        '-e',
        counters,
        '-t',
        String(processId),
      ]);
      await wait(400);
      await run();
      const counts = {};
      for (const line of (await perf.stop()).split('\n')) {
        const [value, , name, , percent] = line.split(',');
        if (/^\d+$/.test(value)) {
          counts[name.replace(/:u$/, '')] =
            Number(value) / (Number(percent) / 100);
        }
      }
      results[phase] = counts;
    });
    return results;
  });
}

// How often each function is called.
function countCalls(app, action) {
  return withPage(app, '', async page => {
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    const results = {};
    await session.send('Profiler.startPreciseCoverage', {callCount: true});
    await forEachPhase(page, [action], async (phase, run) => {
      await run();
      const {result} = await session.send('Profiler.takePreciseCoverage');
      const calls = [];
      for (const {url, functions} of result) {
        if (url.endsWith('app.js')) {
          for (const {functionName, ranges} of functions) {
            if (ranges[0].count > 0) {
              calls.push([
                functionName,
                ranges[0].startOffset,
                ranges[0].count,
              ]);
            }
          }
        }
      }
      results[phase] = calls;
    });
    return results;
  });
}

// What's allocated where.
function recordAllocations(app, action) {
  return withPage(app, '', async page => {
    const session = await page.context().newCDPSession(page);
    const results = {};
    await forEachPhase(page, [action], async (phase, run) => {
      await session.send('HeapProfiler.startSampling', {
        samplingInterval: 4096,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      });
      await run();
      results[phase] = (
        await session.send('HeapProfiler.stopSampling')
      ).profile.head;
    });
    return results;
  });
}

// V8's own log: inline caches, deoptimizations and what it compiles.
async function recordEngine(app, action, folder) {
  fs.rmSync(folder, {recursive: true, force: true});
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(`${folder}/app.js`, app.script);
  const flags = `--log-ic --log-deopt --log-maps --log-code --log-function-events --no-logfile-per-isolate --logfile=${folder}/v8.log`;
  await withPage(app, flags, page =>
    forEachPhase(page, [action], async (phase, run) => {
      // The log has no other way to say when something started.
      await page.evaluate(name => {
        // eslint-disable-next-line no-eval
        (0, eval)(
          `(function PHASE_${name}() {})()\n//# sourceURL=phase-${name}.js`
        );
      }, phase);
      await run();
    })
  );
  return path.join(folder, 'v8.log');
}

module.exports = {
  COUNTERS,
  TIMES,
  recordSamples,
  countEvents,
  countCalls,
  recordAllocations,
  recordEngine,
};

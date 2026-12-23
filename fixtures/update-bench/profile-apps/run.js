'use strict';

// Runs one action of an app in a new browser, and writes down what happened. Each kind
// has its own browser, because recording one thing changes the others.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawn, execFileSync} = require('child_process');
const {chromium} = require('playwright');
const {createOwnerFinder} = require('./samples');

// If something else on the machine stops every `perf`, this can be a copy of it.
const PERF = process.env.PERF || 'perf';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// How often each action runs. The first two are on their own, because people do most
// things only a few times in a page. An even and an odd one leave the app as it was.
const TIMES = {first: 2, more: 18, later: Number(process.env.LATER || 20)};

// More than five at once aren't all counted on an AMD processor in a virtual machine.
const COUNTERS = [
  {
    instructions: 'instructions:u',
    cycles: 'cycles:u',
    cacheMisses: 'L1-dcache-load-misses:u',
  },
  {branchMisses: 'branch-misses:u', codeMisses: 'ic_fw32_miss:u'},
];

// Runs several at the same time. Each one mostly waits for its browser.
async function inParallel(jobs, run) {
  const waiting = [...jobs];
  let done = 0;
  const work = async () => {
    while (waiting.length > 0) {
      await run(waiting.shift());
      done++;
      if (done % 50 === 0 || done === jobs.length) {
        console.log(`${done} of ${jobs.length} runs`);
      }
    }
  };
  const count = Number(process.env.JOBS || 8);
  await Promise.all(Array.from({length: count}, work));
}

async function withPage({script, css, html = ''}, flags, callback) {
  const browser = await chromium.launch({
    args: flags === '' ? [] : [`--js-flags=${flags}`],
  });
  try {
    const page = await browser.newPage({viewport: {width: 1400, height: 900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    await page.route('http://app.test/**', route =>
      route.fulfill(
        route.request().url().endsWith('/app.js')
          ? {contentType: 'text/javascript', body: script}
          : {contentType: 'text/html', body: `<!doctype html><body>${html}`}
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

// Calls `during` for each phase, with a function that does it. It's without a mouse or
// keys, so that nothing but the app adds to what's counted.
async function forEachPhase(page, action, during) {
  await during('open', 1, async () => {
    // With `content`, Playwright's own work on it is a tenth of opening the app.
    await page.addScriptTag({url: 'http://app.test/app.js', type: 'module'});
    await page.evaluate(() => window.openApp());
  });
  let from = 0;
  for (const [phase, times] of Object.entries(TIMES)) {
    await during(phase, times, () =>
      page.evaluate(args => window.runAction(...args), [action, from, times])
    );
    from += times;
  }
}

// Resolves once it really counts, because that can take seconds on a busy machine.
async function startPerf(kind, args) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-'));
  const [control, answer] = ['control', 'answer'].map(name =>
    path.join(folder, name)
  );
  execFileSync('mkfifo', [control, answer]);
  const child = spawn(
    'sudo',
    [
      ...['-n', PERF, kind, '-D', '-1'],
      ...['--control', `fifo:${control},${answer}`, ...args],
    ],
    {stdio: ['ignore', 'ignore', 'pipe']}
  );
  let output = '';
  child.stderr.on('data', data => (output += data));
  const exited = new Promise(resolve => child.on('exit', resolve));
  // For both directions, so that this doesn't wait for the other side.
  const commands = await fs.promises.open(control, 'r+');
  const answers = await fs.promises.open(answer, 'r+');
  const send = async command => {
    await commands.write(`${command}\n`);
    const {buffer, bytesRead} = await answers.read(Buffer.alloc(16), 0, 16);
    if (!buffer.toString('utf8', 0, bytesRead).startsWith('ack')) {
      throw new Error(`perf didn't answer: ${output}`);
    }
  };
  await send('enable');
  return {
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`perf stopped: ${output}`);
      }
      await send('disable');
      // Depending on its settings, sudo becomes perf or starts it.
      const stop = `pkill -INT -P ${child.pid} || kill -INT ${child.pid}`;
      execFileSync('sudo', ['-n', 'sh', '-c', stop]);
      await exited;
      await commands.close();
      await answers.close();
      fs.rmSync(folder, {recursive: true});
      return output;
    },
  };
}

const runAllPhases = (page, action) =>
  forEachPhase(page, action, async (phase, times, run) => {
    await page.evaluate(name => performance.mark(`phase:${name}`), phase);
    await run();
  });

// Instructions, cycles and cache misses by where they happen, and what the browser did.
// `runPhases` marks the phases itself, for a page that isn't one of the apps.
async function recordSamples(
  app,
  action,
  folder,
  runPhases = runAllPhases,
  every = process.env.PERIOD || '2000003'
) {
  fs.rmSync(folder, {recursive: true, force: true});
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(`${folder}/app.js`, app.script);
  const flags = `--expose-gc --perf-prof --perf-basic-prof --interpreted-frames-native-stack --perf-prof-path=${folder}`;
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
    const perf = await startPerf('record', [
      ...['-g', '-k', 'CLOCK_MONOTONIC', '-m', '1024'],
      ...[
        '-e',
        `instructions/period=${every}/u`,
        '-e',
        `cycles/period=${every}/u`,
      ],
      ...['-p', String(processId), '-o', `${folder}/perf.data`],
    ]);
    await runPhases(page, action);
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

// What the processor counts on the main thread, for one time.
async function measureCounts(app, action) {
  const results = {};
  for (const counters of COUNTERS) {
    await withPage(app, '', (page, processId) =>
      forEachPhase(page, action, async (phase, times, run) => {
        if (phase === 'more') {
          await run();
          return;
        }
        const names = Object.keys(counters);
        const perf = await startPerf('stat', [
          ...['-x', ',', '-e', Object.values(counters).join(',')],
          ...['-t', String(processId)],
        ]);
        await run();
        const lines = (await perf.stop())
          .split('\n')
          .filter(line => /^\d+,/.test(line));
        if (lines.length !== names.length) {
          throw new Error(`Not everything was counted: ${lines.join(' ')}`);
        }
        lines.forEach((line, i) => {
          const unit = /Misses/.test(names[i]) ? 1e3 : 1e6;
          (results[phase] ??= {})[names[i]] =
            Number(line.split(',')[0]) / unit / times;
        });
      })
    );
  }
  return results;
}

// How often each function is called, as [name, offset, count].
function countCalls(app, action, flags = '') {
  return withPage(app, flags, async page => {
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    await session.send('Profiler.startPreciseCoverage', {callCount: true});
    const results = {};
    await forEachPhase(page, action, async (phase, times, run) => {
      await run();
      const {result} = await session.send('Profiler.takePreciseCoverage');
      results[phase] = result
        .filter(({url}) => url.endsWith('app.js'))
        .flatMap(({functions}) => functions)
        .filter(({ranges}) => ranges[0].count > 0)
        .map(({functionName, ranges}) => [
          functionName,
          ranges[0].startOffset,
          ranges[0].count / times,
        ]);
    });
    return results;
  });
}

// What React calls, what's allocated, and what stays after the garbage was collected.
// Each in its own browser, because they change each other.
async function measureObjects(app, action) {
  const results = {};
  const set = (phase, metric, value) => {
    (results[phase] ??= {})[metric] = value;
  };
  const isReactAt = createOwnerFinder(app.script);
  for (const [phase, calls] of Object.entries(await countCalls(app, action))) {
    const ofReact = calls.filter(([, offset]) => isReactAt(offset));
    set(
      phase,
      'reactCalls',
      ofReact.reduce((sum, [, , count]) => sum + count, 0)
    );
  }
  await withPage(app, '', async page => {
    const session = await page.context().newCDPSession(page);
    const getSize = ({selfSize, children}) =>
      children.reduce((size, child) => size + getSize(child), selfSize);
    await forEachPhase(page, action, async (phase, times, run) => {
      await session.send('HeapProfiler.startSampling', {
        samplingInterval: 4096,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      });
      await run();
      const {profile} = await session.send('HeapProfiler.stopSampling');
      set(phase, 'allocated', getSize(profile.head) / 1e3 / times);
    });
  });
  await withPage(app, '', async page => {
    const session = await page.context().newCDPSession(page);
    await forEachPhase(page, action, async (phase, times, run) => {
      await run();
      if (phase === 'later') {
        // Some objects can only be collected after others are gone.
        for (let i = 0; i < 4; i++) {
          await session.send('HeapProfiler.collectGarbage');
          await wait(50);
        }
        const {usedSize} = await session.send('Runtime.getHeapUsage');
        set(phase, 'memory', usedSize / 1e6);
      }
    });
  });
  delete results.more;
  return results;
}

// V8's own log: inline caches, deoptimizations and what it compiles.
async function recordEngine(app, action, folder) {
  fs.rmSync(folder, {recursive: true, force: true});
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(`${folder}/app.js`, app.script);
  // On one thread, V8 does the same each time.
  const flags = `--single-threaded --random-seed=1 --hash-seed=1 --log-ic --log-deopt --log-maps --log-code --log-function-events --no-logfile-per-isolate --logfile=${folder}/v8.log`;
  await withPage(app, flags, page =>
    forEachPhase(page, action, async (phase, times, run) => {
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
  withPage,
  TIMES,
  inParallel,
  measureCounts,
  countCalls,
  measureObjects,
  recordSamples,
  recordEngine,
};

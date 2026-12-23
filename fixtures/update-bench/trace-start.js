'use strict';

// Where the time goes from adding the script of an app to the page until a click in it is
// handled, as in scenarios.js. It splits the time of the main thread by what V8 and the
// browser say about it, and shows how long the page waits for other threads.
//
//   node trace-start.js <build> [more builds]
//
//   ROUNDS=9, BUNDLER=webpack, INLINE=1, CPU=6   The same as in scenarios.js.
//   JSON=<file>                           Also write down each run.
//   SCENARIO=hydrate                      Or open, or first-click, which it is otherwise.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {chromium} = require('playwright');
const {bundleApp} = require('./bundle-app');
const {bundleWithBuild, findBuilds, getMedian} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 9);
const SCENARIO = process.env.SCENARIO || 'first-click';
const CPU = Number(process.env.CPU || 1);
const TRACE = path.join(os.tmpdir(), `trace-start-${process.pid}.json`);

const GROUPS = [
  [
    'parsing with the script',
    /^V8\.(ParseProgram|CompileScript)|^v8\.(compile|parse)/,
  ],
  [
    'parsing functions when called',
    /^V8\.(ParseFunction|PreParse|Rewrite|Analy)/,
  ],
  ['bytecode', /^V8\.CompileIgnition/],
  ['around compiling a function', /^V8\.(CompileCode|Compile$|CollectSource)/],
  [
    'taking over from other threads',
    /Finalize|Install|Committing|Merge|Deserial/i,
  ],
  [
    'faster code',
    /Baseline|Sparkplug|Maglev|Optimize|Turbofan|Deopt|FlushInstruction|BytecodeBudget/,
  ],
  ['collecting garbage', /GC/],
  [
    'styles and layout',
    /^(Layout|UpdateLayoutTree|ScheduleStyle|Invalidate|PrePaint|Paint|Layerize|Commit|HitTest)/,
  ],
  [
    'running code',
    /^(FunctionCall|v8\.run|v8\.callFunction|EvaluateScript|v8\.evaluateModule|EventDispatch|RunMicrotasks|V8\.Execute|v8\.produce)/i,
  ],
];

function readRun({traceEvents}, done) {
  const mark = traceEvents.find(({name}) => name === 'start');
  const from = mark.ts;
  const to = from + done * 1000;
  const inPage = traceEvents.filter(
    ({pid, ph}) => pid === mark.pid && ph === 'X'
  );
  const events = inPage
    .filter(({tid, ts}) => tid === mark.tid && ts >= from && ts < to)
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const result = {done};
  const add = (name, us) => {
    result[name] = (result[name] ?? 0) + us / 1000;
  };
  const open = [];
  const getGroup = name =>
    GROUPS.find(([, pattern]) => pattern.test(name))?.[0] ?? `other: ${name}`;
  let covered = 0;
  for (const event of events) {
    while (open.length > 0 && open.at(-1).ts + open.at(-1).dur <= event.ts) {
      open.pop();
    }
    const duration = Math.min(event.dur, to - event.ts);
    add(getGroup(event.name), duration);
    if (open.length > 0) {
      add(getGroup(open.at(-1).name), -duration);
    } else {
      covered += duration;
    }
    open.push(event);
  }
  add('nothing on the main thread', to - from - covered);
  const evaluated = events.find(({name}) =>
    /^(v8\.evaluateModule|EvaluateScript|v8\.run)$/i.test(name)
  );
  if (evaluated) {
    add('(until the script starts)', evaluated.ts - from);
  }
  const onOtherThreads = inPage.filter(
    ({tid, ts, name}) =>
      tid !== mark.tid &&
      ts >= from &&
      ts < to &&
      /^v8\.parseOnBackground$/.test(name)
  );
  if (onOtherThreads.length > 0) {
    const ends = onOtherThreads.map(({ts, dur}) => ts + dur);
    add(
      '(the other thread starts with the script)',
      onOtherThreads[0].ts - from
    );
    add('(the other thread is done with the script)', Math.max(...ends) - from);
  }
  result['(functions compiled when called)'] = events.filter(
    ({name}) => name === 'V8.CompileCode'
  ).length;
  add(
    '(parsing and compiling on other threads)',
    inPage
      .filter(
        ({tid, ts, name}) =>
          tid !== mark.tid &&
          ts >= from &&
          ts < to &&
          /^(V8\.CompileScriptBackground|v8\.parseOnBackground|V8\.BackgroundCompile|V8\.CompileStreamed\w*)/i.test(
            name
          )
      )
      .reduce((sum, {dur}) => sum + dur, 0)
  );
  return result;
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  const hasServer = builds.find(({root}) =>
    fs.existsSync(
      path.join(root, 'react-dom/cjs/react-dom-server.node.production.js')
    )
  );
  const file = path.join(os.tmpdir(), `trace-start-${process.pid}.js`);
  const server = await bundleWithBuild(hasServer, 'src/realistic-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  fs.writeFileSync(file, server.text);
  const html =
    SCENARIO === 'open' ? '' : await require(file).renderPage('tasks');
  const scripts = [];
  for (const build of builds) {
    scripts.push(await bundleApp(build, 'src/scenarios-app.js'));
  }
  const runs = builds.map(() => []);
  for (let round = 0; round < ROUNDS; round++) {
    for (let turn = 0; turn < builds.length; turn++) {
      const i = (turn + round) % builds.length;
      const {text, isModule} = scripts[i];
      const browser = await chromium.launch({
        args: [
          '--js-flags=--expose-gc',
          '--disable-frame-rate-limit',
          '--disable-gpu-vsync',
        ],
      });
      const page = await browser.newPage();
      await page.route('http://app.test/**', route =>
        route.fulfill(
          route.request().url().endsWith('.js')
            ? {
                contentType: 'text/javascript',
                body: text,
                headers: {'Cache-Control': 'max-age=3600'},
              }
            : {
                contentType: 'text/html',
                body: `<!doctype html><body><div id="root">${html}</div>`,
              }
        )
      );
      await page.goto('http://app.test/');
      if (CPU !== 1) {
        const session = await page.context().newCDPSession(page);
        await session.send('Emulation.setCPUThrottlingRate', {rate: CPU});
      }
      await browser.startTracing(page, {
        path: TRACE,
        categories: [
          'v8',
          'devtools.timeline',
          'blink.user_timing',
          'disabled-by-default-v8.compile',
          'disabled-by-default-v8.gc',
        ],
      });
      const done = await page.evaluate(
        async ([name, isInModule, isInline]) => {
          const code = await (await fetch('/app.js')).text();
          await new Promise(resolve => setTimeout(resolve, 200));
          window.gc({type: 'minor', execution: 'sync'});
          const script = document.createElement('script');
          if (isInModule) {
            script.type = 'module';
          }
          const hasLoaded = new Promise(resolve => {
            window.finishScript = resolve;
            script.onload = resolve;
          });
          if (isInline) {
            script.textContent = `${code}\n;window.finishScript();`;
          } else {
            script.src = '/app.js';
          }
          performance.mark('start');
          const start = performance.now();
          document.head.append(script);
          await hasLoaded;
          const {results} = await window.runScenario(name, start);
          return Object.values(results)[0].done;
        },
        [SCENARIO, isModule, process.env.INLINE === '1']
      );
      await browser.stopTracing();
      await browser.close();
      runs[i].push(readRun(JSON.parse(fs.readFileSync(TRACE, 'utf8')), done));
    }
  }
  fs.rmSync(TRACE);
  fs.rmSync(file);
  if (process.env.JSON !== undefined) {
    fs.writeFileSync(
      process.env.JSON,
      JSON.stringify({builds: builds.map(({name}) => name), runs}, null, 1)
    );
  }
  const names = new Set(runs.flat().flatMap(run => Object.keys(run)));
  const get = (i, name) => getMedian(runs[i].map(run => run[name] ?? 0));
  const order = [...names].sort((a, b) => get(0, b) - get(0, a));
  console.log(
    `${SCENARIO}, ms, medians of ${ROUNDS} runs`.padEnd(46) +
      builds.map(({name}) => name.padStart(16)).join('')
  );
  for (const name of order) {
    if (builds.some((_, i) => get(i, name) >= 0.1)) {
      console.log(
        name.padEnd(46) +
          builds.map((_, i) => get(i, name).toFixed(1).padStart(16)).join('')
      );
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

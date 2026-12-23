'use strict';

// Uses an app with a real mouse and keyboard, and measures how long it takes.

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {chromium} = require('playwright');
const {startCounters, findRendererProcess} = require('../counters');
const {INPUTS, CONTENT} = require('./apps');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The first two are on their own, because people do most things only a few times in a
// page. An even and an odd one together leave the app as it was.
const TIMES = {first: 2, more: 2, later: 4};
const SETTLE_MS = 100;

const PAGE = `<!doctype html><link rel="stylesheet" href="/app.css"><body><script>
let seed = 1;
Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
crypto.getRandomValues = array =>
  array.map((_, i) => (array[i] = Math.random() * 2 ** 31));
// Resolves after the frame that shows an element.
window.whenShown = (selector, start) => new Promise(resolve => {
  const check = () => {
    if (document.querySelector(selector) === null) return;
    observer.disconnect();
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve(performance.now() - start);
      channel.port2.postMessage(null);
    });
  };
  const observer = new MutationObserver(check);
  observer.observe(document, {childList: true, subtree: true, attributes: true});
});
window.contentShown = window.whenShown(CONTENT, 0);
</script><script type="module" src="/app.js"></script><script type="module">
window.openApp().then(() => (window.isOpen = true));
</script>`;

// A real server, so that the browser can compile the script while it arrives.
async function withServer(app, {script, css}, callback) {
  const files = {
    '/': ['text/html', PAGE.replace('CONTENT', JSON.stringify(CONTENT[app]))],
    '/app.js': ['text/javascript', script],
    '/app.css': ['text/css', css],
  };
  const server = http.createServer((request, response) => {
    const file = files[request.url];
    if (file === undefined) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {'content-type': `${file[0]}; charset=utf-8`});
    response.end(file[1]);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await callback(`http://127.0.0.1:${server.address().port}/`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

// Playwright only starts the headless shell for this, which never shows a window.
const withPage = (app, files, callback) =>
  withServer(app, files, async url => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        viewport: {width: 1400, height: 900},
      });
      const errors = [];
      page.on('pageerror', error => errors.push(error));
      const result = await callback(page, url, browser);
      if (errors.length > 0) {
        throw errors[0];
      }
      return result;
    } finally {
      await browser.close();
    }
  });

async function openPage(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => window.isOpen === true);
}

// What someone does before the click itself, like moving the mouse there.
async function prepareInput(page, input) {
  // On a busy machine, the page from before can still be there.
  await page.waitForSelector(input.focus ?? input.click, {state: 'attached'});
  if (input.focus !== undefined) {
    await page.evaluate(
      selector => document.querySelector(selector).focus(),
      input.focus
    );
    return;
  }
  const point = await page.evaluate(selector => {
    const element = document.querySelector(selector);
    element.scrollIntoView({block: 'nearest'});
    const {left, top, width, height} = element.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!element.contains(hit) && !hit?.contains(element)) {
      throw new Error(`Something else is over ${selector}.`);
    }
    return {x, y};
  }, input.click);
  await page.mouse.move(point.x, point.y);
  await wait(50);
}

async function sendInput(page, input) {
  if (input.press !== undefined) {
    await page.keyboard.press(input.press);
  } else {
    await page.mouse.down();
    await page.mouse.up();
  }
}

// Calls `during` for each phase of each action, with a function that does it. That one
// calls `onInput` right before each click or key, which can return what to wait for after
// it.
async function useApp(page, app, actions, during) {
  for (const action of actions) {
    const inputs = INPUTS[app][action];
    let next = 0;
    for (const [phase, times] of Object.entries(TIMES)) {
      await during(`${action}, ${phase}`, phase, times, async onInput => {
        for (let i = 0; i < times; i++) {
          const input = inputs[next++ % inputs.length];
          await prepareInput(page, input);
          const isDone = await onInput?.(input);
          await sendInput(page, input);
          await isDone?.();
          await wait(input.settle ?? SETTLE_MS);
        }
      });
    }
  }
}

const COMPILING =
  /^V8\.(Compile|Parse|PreParse|Finalize|Baseline|Sparkplug|BytecodeBudget)|^v8\.(compile|parse)/;
const OPTIMIZING =
  /^V8\.(Optimize|Maglev|TF|MarkCandidates|Concurrent|Recompile|Install|Turbo|GetOptimized)/;
const COLLECTING = /^(V8\.)?GC_|^(Minor|Major)GC|^V8\.GC|^BlinkGC|^CppGC/;

// How long at least one of these events was going on, in ms. They can be in each other.
function addUp(events) {
  let total = 0;
  let last = -Infinity;
  for (const {ts, dur} of [...events].sort((a, b) => a.ts - b.ts)) {
    if (ts + dur > last) {
      total += ts + dur - Math.max(ts, last);
      last = ts + dur;
    }
  }
  return total / 1e3;
}

function readTrace(file) {
  const {traceEvents} = JSON.parse(fs.readFileSync(file, 'utf8'));
  const {pid} = traceEvents.find(({name}) => name.startsWith('mark:'));
  const events = traceEvents.filter(event => event.pid === pid);
  const {tid} = events.find(
    ({name, args}) => name === 'thread_name' && args.name === 'CrRendererMain'
  );
  const complete = events.filter(({ph, dur}) => ph === 'X' && dur > 0);
  const tasks = complete.filter(
    event => event.tid === tid && event.name === 'RunTask'
  );
  tasks.sort((a, b) => a.ts - b.ts);
  const marks = new Map();
  const inputs = [];
  for (const event of events) {
    if (event.name.startsWith('mark:')) {
      marks.set(event.name.slice(5), event.ts);
    } else if (event.name === 'EventTiming' && event.ph === 'b') {
      const {interactionId, duration} = event.args.data;
      if (interactionId > 0) {
        inputs.push({start: event.ts, interactionId, duration});
      }
    }
  }
  inputs.sort((a, b) => a.start - b.start);
  return {
    marks,
    // From each click or key to the frame that shows what it did. It's several events,
    // and the slowest one counts, like in INP.
    getInputTimes(from, to) {
      const slowest = [];
      let last = {start: -Infinity};
      for (const input of inputs) {
        if (input.start >= from && input.start < to) {
          if (
            input.interactionId === last.interactionId ||
            // Two keys that are pressed together are one input here.
            input.start - last.start < 40e3
          ) {
            slowest.push(Math.max(input.duration, slowest.pop()));
          } else {
            slowest.push(input.duration);
          }
          last = input;
        }
      }
      return slowest;
    },
    getWork(from, to, times) {
      const inside = complete.filter(({ts}) => ts >= from && ts < to);
      const main = inside.filter(event => event.tid === tid);
      const addUpAll = pattern =>
        [...new Set(inside.map(event => event.tid))].reduce(
          (total, thread) =>
            total +
            addUp(
              inside.filter(
                event => event.tid === thread && pattern.test(event.name)
              )
            ),
          0
        );
      const collections = main.filter(({name}) =>
        /^(Minor|Major)GC$/.test(name)
      );
      return {
        mainThread:
          addUp(tasks.filter(({ts}) => ts >= from && ts < to)) / times,
        compiling: addUp(main.filter(({name}) => COMPILING.test(name))) / times,
        optimizingHere:
          addUp(main.filter(({name}) => OPTIMIZING.test(name))) / times,
        optimizing: addUpAll(OPTIMIZING) / times,
        collecting:
          addUp(main.filter(({name}) => COLLECTING.test(name))) / times,
        collections: collections.length / times,
        longestCollection: Math.max(
          0,
          ...collections.map(({dur}) => dur / 1e3)
        ),
      };
    },
    // The end of the work before the first 50 ms without any, once the content is there.
    // A click before that may have to wait.
    getEndOfWork(content) {
      let last = content;
      for (const {ts, dur} of tasks) {
        if (ts > last + 50e3) {
          break;
        }
        // Even an idle page has some short ones.
        if (dur > 1e3) {
          last = Math.max(last, ts + dur);
        }
      }
      return last;
    },
  };
}

const CATEGORIES = [
  'blink.user_timing',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-v8.compile',
  'disabled-by-default-v8.gc',
  'v8',
];

// Only a Mac says how much energy a process needs, and what all of its threads did.
function startEnergyCounters() {
  if (os.platform() !== 'darwin') {
    return null;
  }
  const counters = startCounters('all');
  return {
    stop: counters.stop,
    // Without `before`, it's everything that the process did until now.
    async read(browser) {
      return counters.read(await findRendererProcess(browser));
    },
    compare(before, after, times) {
      const get = key => (after[key] - (before?.[key] ?? 0)) / 1e6 / times;
      return {
        processorTime: get('nanoseconds'),
        energy: get('nanojoules'),
        allInstructions: get('instructions'),
        allCycles: get('cycles'),
      };
    },
  };
}

// Returns {open: {metric: number}, 'typing, first': {metric: number}, ...}.
function measureTimes(app, files, actions) {
  return withPage(app, files, async (page, url, browser) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'times-'));
    const energy = startEnergyCounters();
    const energyOf = new Map();
    const file = path.join(folder, 'trace.json');
    const mark = name =>
      page.evaluate(text => performance.mark(`mark:${text}`), name);
    await browser.startTracing(page, {path: file, categories: CATEGORIES});
    await openPage(page, url);
    const opened = await page.evaluate(async () => {
      const content = await window.contentShown;
      performance.mark('mark:opened');
      return {
        content,
        firstPaint: performance.getEntriesByName('first-contentful-paint')[0]
          .startTime,
        // To find when the page began in the trace, which has another clock.
        now: performance.getEntriesByName('mark:opened')[0].startTime,
      };
    });
    energyOf.set(
      'open',
      energy?.compare(null, await energy.read(browser), 1) ?? {}
    );
    const shown = new Map();
    const measured = [];
    await useApp(page, app, actions, async (name, phase, times, run) => {
      const waiting = [];
      const before = await energy?.read(browser);
      await mark(`${name}:start`);
      await run(async input => {
        if (input.shows === undefined) {
          return null;
        }
        const result = await page.evaluateHandle(selector => {
          const it = {time: null};
          addEventListener(
            'pointerdown',
            event =>
              window
                .whenShown(selector, event.timeStamp)
                .then(time => (it.time = time)),
            {capture: true, once: true}
          );
          return it;
        }, input.shows);
        waiting.push(result);
        return () => page.waitForFunction(it => it.time !== null, result);
      });
      await mark(`${name}:end`);
      energyOf.set(
        name,
        energy?.compare(before, await energy.read(browser), times) ?? {}
      );
      if (phase !== 'more') {
        measured.push([name, times]);
        for (const handle of waiting) {
          const time = await handle.evaluate(result => result.time);
          shown.set(name, [...(shown.get(name) ?? []), time]);
        }
      }
    });
    energy?.stop();
    await browser.stopTracing();
    const trace = readTrace(file);
    fs.rmSync(folder, {recursive: true});
    const getMean = list => list.reduce((a, b) => a + b) / list.length;
    const end = trace.marks.get('opened');
    const start = end - opened.now * 1e3;
    const results = {
      open: {
        firstPaint: opened.firstPaint,
        content: opened.content,
        reacts:
          (trace.getEndOfWork(start + opened.content * 1e3) - start) / 1e3,
        ...trace.getWork(start, end, 1),
        ...energyOf.get('open'),
      },
    };
    for (const [name, times] of measured) {
      const from = trace.marks.get(`${name}:start`);
      const to = trace.marks.get(`${name}:end`);
      const inputs = trace.getInputTimes(from, to);
      if (inputs.length !== times) {
        throw new Error(
          `${app}, ${name}: ${inputs.length} clicks or keys, not ${times}.`
        );
      }
      results[name] = {
        nextPaint: getMean(inputs),
        ...(shown.has(name) && {shown: getMean(shown.get(name))}),
        ...trace.getWork(from, to, times),
        ...energyOf.get(name),
      };
    }
    return results;
  });
}

module.exports = {measureTimes};

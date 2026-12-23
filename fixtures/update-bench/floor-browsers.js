'use strict';

// Records what a page does in each browser for floor.js, with the browser's own profiler.
// Each calls `onSample` with {what, frames, amount}: `frames` are the functions from the
// innermost, with {kind, name, file}. `what` is 'script', or what the browser did instead.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {launchBrowser} = require('./builds');
const {
  readModules,
  readSamples,
  describeFunction,
} = require('./profile-apps/samples');
const {recordSamples} = require('./profile-apps/run');

const URL = 'http://app.test/';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The kernel leaves some out if there are more than it allows in a second, which is in
// kernel.perf_event_max_sample_rate.
const PERIOD = Number(process.env.PERIOD || 2000003);

// Cycles, from perf. If the script `loadsItself`, that's a part of the case.
async function recordChromium(
  {script, html, loadsItself},
  run,
  folder,
  onSample
) {
  let done;
  const processId = await recordSamples(
    {script, css: '', html},
    null,
    folder,
    async page => {
      if (!loadsItself) {
        await page.addScriptTag({url: `${URL}app.js`});
      }
      done = await run(page);
    },
    PERIOD
  );
  let start = null;
  await readSamples(
    folder,
    processId,
    ({phase, thread, counter, time, what, frames, isNative}) => {
      if (
        thread !== undefined ||
        counter !== 'cycles' ||
        !phase?.startsWith('measured')
      ) {
        return;
      }
      start ??= time;
      if (done !== undefined && time > start + done * 1000) {
        return;
      }
      if (isNative && (what === 'script' || what === 'nothing')) {
        // The innermost function that isn't native is what called it.
        what = /Api/.test(frames[0]?.name) ? 'DOM' : 'engine';
      }
      onSample({what, frames, amount: PERIOD / 1000});
    }
  );
}

async function withPage(name, {script, html, loadsItself}, callback) {
  const browser = await launchBrowser(name);
  try {
    const page = await browser.newPage({viewport: {width: 1400, height: 900}});
    await page.route(`${URL}**`, route =>
      route.fulfill(
        route.request().url().endsWith('.js')
          ? {contentType: 'text/javascript', body: script}
          : {contentType: 'text/html', body: `<!doctype html><body>${html}`}
      )
    );
    await page.goto(URL);
    if (!loadsItself) {
      await page.addScriptTag({url: `${URL}app.js`});
    }
    return await callback(page);
  } finally {
    await browser.close();
  }
}

const FIREFOX_CATEGORIES = {
  DOM: 'DOM',
  Layout: 'layout',
  Graphics: 'layout',
  'GC / CC': 'garbage collection',
};

// Microseconds of the main thread, from Firefox's own profiler. It writes them down when
// the browser is closed.
async function recordFirefox(app, run, folder, onSample) {
  fs.mkdirSync(folder, {recursive: true});
  const file = path.join(folder, 'profile.json');
  fs.rmSync(file, {force: true});
  const settings = {
    MOZ_PROFILER_STARTUP: '1',
    MOZ_PROFILER_STARTUP_FEATURES: 'js,cpu,stackwalk',
    MOZ_PROFILER_STARTUP_FILTERS: 'GeckoMain',
    MOZ_PROFILER_STARTUP_ENTRIES: '20000000',
    MOZ_PROFILER_STARTUP_INTERVAL: '0.25',
    MOZ_PROFILER_SHUTDOWN: file,
  };
  // Playwright gives its own environment to the browser.
  Object.assign(process.env, settings);
  const done = await withPage('firefox', app, run);
  let profile;
  while (profile === undefined) {
    await wait(200);
    try {
      profile = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      // It isn't completely there yet.
    }
  }
  const modules = readModules(app.script);
  const threads = [];
  const visit = it => {
    threads.push(...it.threads.map(thread => [it, thread]));
    it.processes.forEach(visit);
  };
  visit(profile);
  const getMarks = ({markers}) =>
    markers.data
      .map(marker => [
        marker[markers.schema.data]?.name ?? '',
        marker[markers.schema.startTime],
      ])
      .filter(([name]) => String(name).startsWith('phase:'));
  const [owner, thread] = threads.find(([, it]) => getMarks(it).length > 0);
  const marks = getMarks(thread);
  const strings = thread.stringTable ?? owner.stringTable;
  const {samples, stackTable, frameTable} = thread;
  const {categories} = profile.meta;
  let start = null;
  for (const sample of samples.data) {
    const time = sample[samples.schema.time];
    const [mark] = marks.findLast(([, from]) => from <= time) ?? [''];
    if (!mark.startsWith('phase:measured')) {
      continue;
    }
    start ??= time;
    if (done !== undefined && time > start + done) {
      continue;
    }
    let what = null;
    const frames = [];
    let isInVM = false;
    for (
      let stack = sample[samples.schema.stack];
      stack != null;
      stack = stackTable.data[stack][stackTable.schema.prefix]
    ) {
      const frame =
        frameTable.data[stackTable.data[stack][stackTable.schema.frame]];
      const location = strings[frame[frameTable.schema.location]];
      const match = /^(.*?) ?\((\S+?):(\d+):(\d+)\)(\[\d+\])?$/.exec(location);
      if (match) {
        if (what === null) {
          what = isInVM ? 'engine' : 'script';
        }
        const [, name, url, line] = match;
        frames.push(
          describeFunction(
            // Those are names like `Outer/inner/<`.
            name.replace(/[/<]+$/, '').replace(/^.*\//, ''),
            /app\.js$|injectedScript|line \d+ > /.test(url),
            Number(line),
            modules
          )
        );
        continue;
      }
      if (location.startsWith('0x')) {
        // Code that it compiled is somewhere else than its own.
        if (frames.length === 0 && what === null && /^0x[57]/.test(location)) {
          isInVM = true;
        }
        continue;
      }
      const category = categories[frame[frameTable.schema.category]];
      if (what === null && category !== undefined) {
        const detail =
          category.subcategories[frame[frameTable.schema.subcategory]] ?? '';
        what = /Pars|Compil/.test(detail)
          ? 'compiling'
          : (FIREFOX_CATEGORIES[category.name] ?? null);
      }
    }
    const used = sample[samples.schema.threadCPUDelta] ?? 0;
    onSample({what: what ?? 'script', frames, amount: used / 1000});
  }
}

// The names of what JavaScript itself has. Any other function that isn't in a script is the
// DOM's.
const BUILT_IN = new Set(
  [Array, Map, Set, WeakMap, WeakSet, Object, String, Number, Function, Promise]
    .flatMap(it => [it, it.prototype])
    .concat(Math, JSON, Reflect)
    .flatMap(it => Object.getOwnPropertyNames(it))
);
BUILT_IN.delete('constructor');

// Microseconds, from the profiler of WebKit's inspector. It only sees script, so a layout is
// the time of the function that asked for it.
async function recordWebKit(app, run, folder, onSample) {
  const modules = readModules(app.script);
  await withPage('webkit', app, async page => {
    // Playwright only has a public way to do this for Chromium.
    const session = page._connection.toImpl(page).delegate._session;
    const collections = [];
    session.on('Heap.garbageCollected', ({collection}) =>
      collections.push(collection)
    );
    const completed = new Promise(resolve =>
      session.on('ScriptProfiler.trackingComplete', resolve)
    );
    await session.send('Heap.enable');
    // The case says when it starts, because the warm-up isn't a part of it.
    let hasStarted = false;
    const done = await run(page, async () => {
      if (!hasStarted) {
        hasStarted = true;
        await session.send('ScriptProfiler.startTracking', {
          includeSamples: true,
        });
      }
    });
    await session.send('ScriptProfiler.stopTracking');
    const {samples} = await completed;
    const traces = samples.stackTraces;
    let first = null;
    traces.forEach(({timestamp, stackFrames}, i) => {
      const next = traces[i + 1];
      if (next === undefined) {
        return;
      }
      // The harness around what's measured has this name.
      const names = stackFrames.map(({name}) => name);
      if (!names.some(name => name === 'repeat' || name === 'floorMeasured')) {
        if (done === undefined) {
          return;
        }
      }
      if (stackFrames.some(({url}) => url.endsWith('app.js'))) {
        first ??= timestamp;
      }
      if (
        done !== undefined &&
        (first === null || timestamp > first + done / 1000)
      ) {
        return;
      }
      let what = 'script';
      const end = Math.min(next.timestamp, timestamp + 0.002);
      const [leaf] = stackFrames;
      if (
        collections.some(it => it.startTime < end && it.endTime > timestamp)
      ) {
        what = 'garbage collection';
      } else if (leaf.name === 'layOutPage') {
        what = 'layout';
      } else if (leaf.line === -1 && !BUILT_IN.has(leaf.name)) {
        what = 'DOM';
      }
      const frames = stackFrames
        .filter(({line}) => line !== -1)
        .map(({name, url, line}) =>
          describeFunction(name, url.endsWith('app.js'), line, modules)
        );
      onSample({what, frames, amount: (end - timestamp) * 1e6});
    });
  });
}

const BROWSERS = {
  chromium: {record: recordChromium, unit: 'thousand cycles'},
  firefox: {record: recordFirefox, unit: 'microseconds'},
  webkit: {record: recordWebKit, unit: 'microseconds'},
};

module.exports = {BROWSERS, temporaryFolder: path.join(os.tmpdir(), 'floor')};

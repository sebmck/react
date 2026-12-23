'use strict';

// Which functions of React a page compiles until a click in it is handled, by the feature
// that they belong to, and how long that takes:
//
//   COMMITS=<before>,<after> node compiled-features.js <before> <after>
//
//   ROUNDS=9              Each one is a new browser. The times are medians.
//   SCENARIO=hydrate      Or open, or first-click, which it is otherwise. Or only what comes after
//                         a small page mounted: after-mount-update, after-mount-click or
//                         after-mount-dialog.
//   ROWS=10               How many components the small page has, and that after-mount-update
//                         updates at once.
//   PARTS=<file>          The files of all functions, from PARTS=<file> PRINT_PARTS=1. For a
//                         machine without the commits.
//   JSON=<file>           Also write down each function.
//
// The page is the one of scenarios.js, bundled with Rolldown, but with the names of the
// functions. V8 writes down what it compiles. `checked` is what it reads while the script
// loads, on another thread, also for functions that never run. The last line is how many bytes V8
// makes of what it compiles, because a large function takes longer than a small one.

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {chromium} = require('playwright');
const {bundleApp} = require('./bundle-app');
const {bundleWithBuild, findBuilds, getMedian} = require('./builds');
const {readModules, isReact} = require('./profile-apps/samples');

const ROUNDS = Number(process.env.ROUNDS || 9);
const SCENARIO = process.env.SCENARIO || 'first-click';
const IS_AFTER_MOUNT = SCENARIO.startsWith('after-mount-');
const ROWS = Number(process.env.ROWS || 10);

// The first one that fits. Each has the names of files, and of functions that are in a file
// with other things.
const FEATURES = [
  [
    'Pausing a render and going on later',
    /^ReactFiberPausedRender$/,
    /^(continueResumedWork|continueAfterSuspending|pauseUncommittedRenders|replayBeginWork)$/,
  ],
  [
    'Rendering components early',
    /^ReactFiberEarlyRender$/,
    /^renderOrTakeEarly$/,
  ],
  [
    'Updates without fibers',
    /^ReactFiberDirect(Updates|Children)$/,
    /^(performOnlyUpdate|commitDirectUpdates?|cloneChildrenWithWork)$/,
  ],
  ['One tree instead of two', /^ReactFiberPermanent(Tree|Fiber)$/],
  [
    'What the page changed itself',
    /^(ReactDOMChangedOutside|ReactDOMMissedChanges|ReactDOMLateCustomElements|wasChangedBeforeHydration)$/,
  ],
  ['Hydration', /Hydrat|EventReplaying/, /[hH]ydrat/],
  [
    'Fields of forms',
    /^(ReactDOM(Input|Select|Textarea|Option|ControlledComponent)|inputValueTracking)$/,
  ],
  ['Forms and actions', /FormAction|AsyncAction/],
  [
    'Events',
    /react-dom-bindings\/src\/events\/|^(DOM\w*EventSystem|ReactDOMEventListener|\w*EventPlugin|EventRegistry|EventListener|SyntheticEvent)$/,
  ],
  [
    'Properties and nodes of the page',
    /^(ReactDOMComponent\w*|DOMPropertyOperations|CSS\w*|ReactFiberConfigDOM|ReactInputSelection|ReactDOMContainer|ReactDOMNamespaces|set\w+|get\w+|is\w+|sanitizeURL|ReactDOMUpdatePriority)$/,
  ],
  [
    'Suspense, Activity and lazy',
    /Suspense|Offscreen|Activity|Thenable|HiddenContext|ReactLazy/,
    /Suspen|Offscreen|Retry|Reappear|Disappear|Reconnect/,
  ],
  [
    'Class components',
    /Class(Component|UpdateQueue)/,
    /ClassComponent|ClassLifecycles/,
  ],
  ['Hooks', /^(ReactFiberHooks|ReactHooks)$/],
  ['Context', /^(ReactFiberNewContext|ReactFiberLegacyContext|ReactContext)$/],
  [
    'Scheduling and the render loop',
    /Scheduler|WorkLoop|Lane|ConcurrentUpdates|EventPriorities|StateQueue|^ReactFiberRoot$/,
  ],
  ['Comparing children', /^ReactChildFiber$/],
  [
    'Rendering',
    /BeginWork|CompleteWork|UnwindWork|TreeContext|FiberStack|HostContext|^ReactFiber$/,
  ],
  ['Committing', /Commit|TreeReflection/],
  ['Entry points, elements and the rest', /^/],
];

const cleanName = name => name.replace(/^exports?[._]|\$\d+$/g, '');

function getFiles(commit) {
  const files = {};
  const found = execFileSync(
    'git',
    [
      ...['grep', '-E', 'function \\*?[A-Za-z_$]+|(const|let) [A-Za-z_$]+'],
      ...[commit, '--', 'packages/react-reconciler/src'],
      ...['packages/react-dom-bindings/src', 'packages/react-dom/src'],
      ...['packages/scheduler/src', 'packages/react/src', 'packages/shared'],
    ],
    {
      cwd: path.resolve(__dirname, '../..'),
      encoding: 'utf8',
      maxBuffer: 2 ** 28,
    }
  );
  for (const line of found.split('\n')) {
    const match =
      /^[^:]+:([^:]+):(?:export )?(?:default )?(?:async )?(?:function \*?([\w$]+)|(?:const|let) ([\w$]+))/.exec(
        line
      );
    if (match !== null && !/__tests__|\.(native|test|art)/.test(match[1])) {
      files[match[2] ?? match[3]] ??= match[1];
    }
  }
  return files;
}

function getFeature(name, files) {
  const file = Object.hasOwn(files, name) ? files[name] : '';
  const base = path.basename(file, '.js');
  return FEATURES.find(
    ([, ofFile, ofFunction]) =>
      ofFunction?.test(name) || ofFile.test(base) || ofFile.test(file)
  )[0];
}

async function getServerHTML(builds) {
  if (SCENARIO === 'open' || IS_AFTER_MOUNT) {
    return '';
  }
  const build = builds.find(({root}) =>
    fs.existsSync(
      path.join(root, 'react-dom/cjs/react-dom-server.node.production.js')
    )
  );
  const {text} = await bundleWithBuild(build, 'src/realistic-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  const file = path.join(os.tmpdir(), `compiled-features-${process.pid}.js`);
  fs.writeFileSync(file, text);
  try {
    return await require(file).renderPage('tasks');
  } finally {
    fs.rmSync(file);
  }
}

// Rolldown has another comment above each file, and React isn't one of the packages here.
const nameFiles = code =>
  code
    .replace(/^\/\/#region (?:\\0)?(.*)$/gm, '// $1')
    .replace(
      /^\/\/ .*node_modules\/(react|react-dom|scheduler)\//gm,
      '// ../$1/'
    );

// Runs a page once, and returns the lines of V8's log until it was done.
async function recordLog(script, html) {
  const log = path.join(os.tmpdir(), `compiled-features-${process.pid}.log`);
  fs.rmSync(log, {force: true});
  const browser = await chromium.launch({
    args: [
      `--js-flags=--expose-gc --log-function-events --log-code --no-logfile-per-isolate --logfile=${log}`,
      '--disable-frame-rate-limit',
      '--disable-gpu-vsync',
    ],
  });
  try {
    const page = await browser.newPage();
    await page.route('http://app.test/**', route =>
      route.fulfill(
        route.request().url().endsWith('.js')
          ? {contentType: 'text/javascript', body: script}
          : {
              contentType: 'text/html',
              body: `<!doctype html><body><div id="root">${html}</div>`,
            }
      )
    );
    await page.goto('http://app.test/');
    await page.evaluate(
      async ([name, rows]) => {
        const mark = what =>
          // eslint-disable-next-line no-eval
          (0, eval)(`(function PHASE_${what}() {})()`);
        await (await fetch('/app.js')).text();
        await new Promise(resolve => setTimeout(resolve, 200));
        const isDone = {
          'first-click': () => document.querySelector('.card .details'),
          open: () => document.querySelector('main .content > *'),
          hydrate: () => false,
        }[name];
        const observer = new MutationObserver(() => {
          if (isDone()) {
            observer.disconnect();
            mark('END');
          }
        });
        observer.observe(document, {subtree: true, childList: true});
        const element = document.createElement('script');
        element.type = 'module';
        element.src = '/app.js';
        const hasLoaded = new Promise(resolve => (element.onload = resolve));
        if (rows !== null) {
          document.head.append(element);
          await hasLoaded;
          await window.runFirstTime(name, rows, mark);
          return;
        }
        mark('START');
        const start = performance.now();
        document.head.append(element);
        await hasLoaded;
        await window.runScenario(name, start);
        mark('END');
      },
      [SCENARIO, IS_AFTER_MOUNT ? ROWS : null]
    );
  } finally {
    await browser.close();
  }
  const lines = fs.readFileSync(log, 'utf8').split('\n');
  fs.rmSync(log);
  const find = what =>
    lines.findIndex(
      line => line.includes(`PHASE_${what}`) && line.includes('interpreter')
    );
  return lines.slice(find('START') + 1, find('END'));
}

function readLog(lines, script, files) {
  const modules = readModules(script);
  const lineStarts = [0];
  for (
    let i = script.indexOf('\n');
    i !== -1;
    i = script.indexOf('\n', i + 1)
  ) {
    lineStarts.push(i + 1);
  }
  const isReactAt = offset => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      lineStarts[middle] <= offset ? (low = middle) : (high = middle - 1);
    }
    return isReact(modules[low + 1] ?? '');
  };
  const functions = new Map();
  for (const line of lines) {
    const [kind, event, , start, end, ms, , name] = line.split(',');
    // The largest are around whole files, and today's React is a function in one.
    if (kind !== 'function' || Number(start) <= 0 || end - start > 100000) {
      continue;
    }
    const it = functions.get(end) ?? {
      name: '',
      start: Number(start),
      end: Number(end),
      checked: 0,
      compiling: 0,
      isCompiled: false,
    };
    functions.set(end, it);
    it.name ||= name;
    if (/^preparse/.test(event)) {
      it.checked += Number(ms);
    } else if (/^(parse-function|interpreter|baseline)$/.test(event)) {
      it.compiling += Number(ms);
      it.isCompiled ||= event === 'interpreter';
    }
  }
  // One without a name belongs to the one around it.
  const sorted = [...functions.values()].sort(
    (a, b) => a.start - b.start || b.end - a.end
  );
  const open = [];
  for (const it of sorted) {
    while (open.length > 0 && open.at(-1).end <= it.start) {
      open.pop();
    }
    const outer = open.at(-1);
    it.isOutermost = outer === undefined;
    const name = cleanName(it.name);
    it.feature = !isReactAt(it.start)
      ? 'The app'
      : outer !== undefined && !Object.hasOwn(files, name)
        ? outer.feature
        : getFeature(name, files);
    open.push(it);
  }
  return sorted;
}

// Those of the page, and not of the marks in the log.
function getBytes(lines) {
  let bytes = 0;
  for (const line of lines) {
    const parts = line.split(',');
    if (
      parts[0] === 'code-creation' &&
      parts.at(-1).trim() === '~' &&
      line.includes('/app.js:')
    ) {
      bytes += Number(parts[5]);
    }
  }
  return bytes;
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  const parts =
    process.env.PARTS && process.env.PRINT_PARTS !== '1'
      ? JSON.parse(fs.readFileSync(process.env.PARTS, 'utf8'))
      : process.env.COMMITS.split(',').map(getFiles);
  if (process.env.PRINT_PARTS === '1') {
    fs.writeFileSync(process.env.PARTS, JSON.stringify(parts));
    return;
  }
  const html = await getServerHTML(builds);
  const scripts = [];
  for (const build of builds) {
    const app = IS_AFTER_MOUNT ? 'first-times-app' : 'scenarios-app';
    const {text} = await bundleApp(build, `src/${app}.js`, {minify: false});
    scripts.push(nameFiles(text));
  }
  const runs = builds.map(() => []);
  const bytes = builds.map(() => []);
  const functions = [];
  for (let round = 0; round < ROUNDS; round++) {
    for (const i of builds.keys()) {
      const lines = await recordLog(scripts[i], html);
      const all = readLog(lines, scripts[i], parts[i]);
      functions[i] = all;
      bytes[i].push(getBytes(lines));
      const features = {};
      for (const it of all) {
        const sum = (features[it.feature] ??= {
          count: 0,
          compiling: 0,
          checked: 0,
          size: 0,
        });
        sum.count += it.isCompiled ? 1 : 0;
        sum.compiling += it.compiling;
        if (it.isOutermost) {
          sum.checked += it.checked;
          sum.size += it.end - it.start;
        }
      }
      runs[i].push(features);
    }
  }
  const get = (i, feature, key) =>
    getMedian(runs[i].map(run => run[feature]?.[key] ?? 0));
  const names = [...FEATURES.map(([name]) => name), 'The app'];
  const getDifference = name =>
    builds.length < 2
      ? 0
      : get(1, name, 'compiling') - get(0, name, 'compiling');
  names.sort((a, b) => getDifference(b) - getDifference(a));
  const result = names.map(name => ({
    name,
    builds: builds.map((_, i) => ({
      count: get(i, name, 'count'),
      compiling: get(i, name, 'compiling'),
      checked: get(i, name, 'checked'),
      size: get(i, name, 'size'),
    })),
  }));
  console.log(
    `${SCENARIO}: functions compiled, ms for that, ms to check all, medians of ${ROUNDS}`.padEnd(
      78
    ) + builds.map(({name}) => name.padStart(24)).join('')
  );
  const print = (name, values) =>
    console.log(
      name.padEnd(78) +
        values
          .map(
            ({count, compiling, checked}) =>
              `${count} `.padStart(8) +
              compiling.toFixed(2).padStart(8) +
              checked.toFixed(2).padStart(8)
          )
          .join('')
    );
  for (const {name, builds: values} of result) {
    print(name, values);
  }
  print(
    'All',
    builds.map((_, i) =>
      Object.fromEntries(
        ['count', 'compiling', 'checked'].map(key => [
          key,
          result.reduce((sum, {builds: values}) => sum + values[i][key], 0),
        ])
      )
    )
  );
  console.log(
    'Bytes that V8 makes of these'.padEnd(78) +
      bytes.map(all => String(getMedian(all)).padStart(8).padEnd(24)).join('')
  );
  if (process.env.JSON !== undefined) {
    fs.writeFileSync(
      process.env.JSON,
      JSON.stringify(
        {builds: builds.map(({name}) => name), result, bytes, functions},
        null,
        1
      )
    );
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

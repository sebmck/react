'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const playwright = require('playwright');

const PACKAGES = ['react', 'react-dom', 'scheduler'];
const manifestCache = new Map();

// Each argument is a folder that has react, react-dom and scheduler in it.
function findBuilds(folders) {
  return folders.map(folder => {
    const given = path.resolve(folder);
    // Bundlers follow links in some imports. If the folder is a link, like /tmp on a
    // Mac, an app would get two copies of React.
    const root = fs.existsSync(given) ? fs.realpathSync(given) : given;
    for (const name of PACKAGES) {
      if (!fs.existsSync(path.join(root, name, 'package.json'))) {
        console.error(`There's no build of ${name} in ${root}.`);
        process.exit(2);
      }
    }
    return {name: path.basename(given), root};
  });
}

// Finds the file that a bundler gets for an import. It's not the same as in Node,
// which doesn't use the ES modules.
function resolveInBuild(build, request, conditions) {
  const [name, ...rest] = request.split('/');
  const folder = path.join(build.root, name);
  const manifestPath = path.join(folder, 'package.json');
  let manifest = manifestCache.get(manifestPath);
  if (manifest === undefined) {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifestCache.set(manifestPath, manifest);
  }
  let target = manifest.exports?.[['.', ...rest].join('/')];
  while (typeof target === 'object') {
    target =
      target[
        Object.keys(target).find(condition => conditions.includes(condition))
      ];
  }
  return target === undefined
    ? require.resolve(path.join(build.root, request))
    : path.join(folder, target);
}

// Bundles a file of this fixture with the React of one build.
async function bundleWithBuild(build, file, options) {
  const define = {
    'process.env.NODE_ENV': '"production"',
    ...options?.define,
  };
  const conditions = [
    'module',
    JSON.parse(define['process.env.NODE_ENV']),
    'default',
  ];
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, file)],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    loader: {'.js': 'jsx'},
    ...options,
    define,
    plugins: [
      {
        name: 'react-from-build',
        setup(bundler) {
          bundler.onResolve(
            {filter: /^(react|react-dom|scheduler)(\/|$)/},
            args => ({
              path: resolveInBuild(
                build,
                args.path,
                args.kind === 'require-call'
                  ? ['require', ...conditions]
                  : conditions
              ),
            })
          );
        },
      },
    ],
  });
  return result.outputFiles[0];
}

// Bundles the same fixture file for all builds concurrently.
function bundleAll(builds, file, options) {
  return Promise.all(
    builds.map(build => bundleWithBuild(build, file, options))
  );
}

// In-page helper injected once per page:
// - collectRecentGarbage: minor sync GC (only Chromium has this; does not discard JIT code)
// - hashString: fast dual-32-bit FNV-1a hash so benchmarks verify identical DOM
//   without serializing/shipping hundreds of MB of innerHTML over CDP
// - nextMacrotask: zero-delay MessageChannel yield (avoids HTML5 4ms setTimeout clamping)
const PAGE_HELPERS_SCRIPT = `
window.collectRecentGarbage = () => window.gc?.({type: 'minor', execution: 'sync'});
window.hashString = str => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return str.length + ':' + (h1 >>> 0).toString(16) + ':' + (h2 >>> 0).toString(16);
};
(() => {
  const ch = new MessageChannel();
  const queue = [];
  ch.port1.onmessage = () => {
    const r = queue.shift();
    if (r) r();
  };
  window.nextMacrotask = () =>
    new Promise(resolve => {
      queue.push(resolve);
      ch.port2.postMessage(null);
    });
})();
`;

// Starts Chromium, or the browser in BROWSER. It uses the one that's installed, also if this
// version of Playwright would download another one, and returns null without any.
async function launchBrowser(
  name = process.env.BROWSER || 'chromium',
  extraOptions
) {
  const type = playwright[name];
  const baseOptions = {
    // Lets a page collect garbage before it measures something.
    chromium: {args: ['--js-flags=--expose-gc']},
    // It rounds times to a millisecond otherwise.
    firefox: {firefoxUserPrefs: {'privacy.reduceTimerPrecision': false}},
  }[name];
  const options = extraOptions
    ? {...baseOptions, ...extraOptions}
    : baseOptions;
  const expected = type.executablePath();
  if (fs.existsSync(expected) || name === 'chromium') {
    return type.launch(options);
  }
  const folder = expected.slice(0, expected.indexOf(`${path.sep}${name}-`));
  const installed =
    fs.existsSync(folder) &&
    fs.readdirSync(folder).find(it => it.startsWith(`${name}-`));
  if (!installed) {
    return null;
  }
  const version = path.relative(folder, expected).split(path.sep)[0];
  return type.launch({
    ...options,
    executablePath: expected.replace(version, installed),
  });
}

async function initPage(context, script) {
  const page = await context.newPage();
  await page.setContent('<body></body>');
  await page.addScriptTag({content: PAGE_HELPERS_SCRIPT + '\n' + script});
  return page;
}

// Runs a callback with a pool of browsers, closing all cleanly on exit.
async function withBrowserPool(workerCount, callback, launchOptions) {
  const count = Math.max(1, workerCount);
  const settled = await Promise.allSettled(
    Array.from({length: count}, async () => {
      const browser = await launchBrowser(undefined, launchOptions);
      if (browser === null) {
        throw new Error(
          `Browser "${process.env.BROWSER || 'chromium'}" is not installed.`
        );
      }
      return browser;
    })
  );
  const browsers = [];
  let firstError = null;
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      browsers.push(res.value);
    } else if (firstError === null) {
      firstError = res.reason;
    }
  }
  if (firstError !== null) {
    await Promise.allSettled(browsers.map(b => b.close()));
    throw firstError;
  }
  try {
    return await callback(browsers);
  } finally {
    await Promise.allSettled(browsers.map(b => b.close()));
  }
}

// Runs `fn(worker, item, index)` concurrently across `workers` pulling from `items`.
async function runPool(workers, items, fn) {
  let next = 0;
  await Promise.all(
    workers.map(async worker => {
      while (next < items.length) {
        const index = next++;
        await fn(worker, items[index], index);
      }
    })
  );
}

// Recommended concurrency for parallel benchmark workers.
// Deterministic benchmarks (instructions, memory) scale across CPU cores.
// Timing benchmarks default to 1 worker to avoid CPU/memory-bandwidth contention
// (override with WORKERS=N for fast sweeps).
function getWorkerCount(maxNeeded, {deterministic = false, max = 8} = {}) {
  if (process.env.WORKERS !== undefined) {
    const parsed = Number(process.env.WORKERS);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.max(1, Math.min(maxNeeded, Math.floor(parsed)));
    }
  }
  if (!deterministic) {
    return 1;
  }
  const cpus = os.cpus().length;
  return Math.max(1, Math.min(maxNeeded, cpus, max));
}

// Runs a callback with an isolated BrowserContext + Page inside an existing browser.
async function withContextPage(browser, script, callback) {
  const context = await browser.newContext();
  try {
    const page = await initPage(context, script);
    return await callback(page);
  } finally {
    await context.close();
  }
}

// Runs a callback with a page in a new browser (or isolated context in a pooled browser).
async function withNewPage(script, callback) {
  const browser = await launchBrowser();
  if (browser === null) {
    throw new Error(
      `Browser "${process.env.BROWSER || 'chromium'}" is not installed.`
    );
  }
  try {
    return await withContextPage(browser, script, callback);
  } finally {
    await browser.close();
  }
}

function getMedian(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function getLowerQuartile(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[sorted.length >> 2];
}

// How long an update takes, from many in a row. Something else on the machine can only
// make one slower, so this uses a fast one, but not the fastest.
//
// If a case switches between two states, every other update does the opposite, for
// example removing what the one before added. Often only one of them is slow, and a fast
// one of all updates would never show that. So this is the average of both.
function getTypicalDuration(durations) {
  const even = durations.filter((_, i) => i % 2 === 0);
  const odd = durations.filter((_, i) => i % 2 === 1);
  return odd.length === 0
    ? getLowerQuartile(even)
    : (getLowerQuartile(even) + getLowerQuartile(odd)) / 2;
}

// Two builds that are the same can still take different times. With other work on the
// machine, the processor gets less done in the same time, and that changes from one minute
// to the next. So the first build is always measured a second time, as if it was another
// one.
function addCopy(builds) {
  return [...builds, {...builds[0], name: `${builds[0].name} again`}];
}

// Says how many times faster a build is than the first one. The runs of each build are in
// the order of the rounds, and the last ones are those of the copy. This compares the
// builds within each round, because those ran right after each other. If the copy was as
// far off in any round, this says that it's unclear.
function describeSpeedup(runs, index) {
  const getRatios = i => runs[0].map((ms, round) => ms / runs[i][round]);
  const speedup = getMedian(getRatios(index));
  const ofCopy = getRatios(runs.length - 1);
  const isUnclear =
    index !== runs.length - 1 &&
    speedup >= Math.min(1, ...ofCopy) &&
    speedup <= Math.max(1, ...ofCopy);
  return `${speedup.toFixed(2)}x${isUnclear ? '?' : ' '}`.padStart(9);
}

const UNCLEAR =
  '? means that the first build differed from itself by as much, so this could be chance.';

const savedRuns = {};

// With JSON=<file>, the benchmarks also write down each run, for each build.
function saveRuns(label, builds, runs) {
  if (process.env.JSON === undefined) {
    return;
  }
  savedRuns[label] = Object.fromEntries(
    builds.map((build, i) => [build.name, runs[i]])
  );
  fs.writeFileSync(process.env.JSON, JSON.stringify(savedRuns, null, 2) + '\n');
}

module.exports = {
  UNCLEAR,
  addCopy,
  bundleAll,
  describeSpeedup,
  resolveInBuild,
  findBuilds,
  bundleWithBuild,
  launchBrowser,
  getWorkerCount,
  initPage,
  runPool,
  withBrowserPool,
  withContextPage,
  withNewPage,
  getMedian,
  getTypicalDuration,
  saveRuns,
};

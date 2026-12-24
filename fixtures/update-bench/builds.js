'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const playwright = require('playwright');
const {COMMIT_FILE, FAST_BUILD_MARKER} = require('./build');
const {getLoadedFiles} = require('./src/loaded-files');

const PACKAGES = ['react', 'react-dom', 'scheduler'];

// Which commit a build is from, or null. The packages of a release have it in their version.
function findCommit(root) {
  const file = path.join(root, COMMIT_FILE);
  if (fs.existsSync(file)) {
    return fs.readFileSync(file, 'utf8');
  }
  const client = path.join(
    root,
    'react-dom/cjs/react-dom-client.production.js'
  );
  return (
    (fs.existsSync(client) &&
      fs
        .readFileSync(client, 'utf8')
        .match(/["']\d+\.\d+\.\d+[^"']*[+-]([0-9a-f]{10})["'-]/)?.[1]) ||
    null
  );
}

// The version says it: experimental, or canary for what npm gets as the next stable one.
function findChannel(root) {
  const folder = path.join(root, 'react/cjs');
  const file = fs
    .readdirSync(folder)
    .find(name => /^react\.(production|development)\.js$/.test(name));
  const code = fs.readFileSync(path.join(folder, file), 'utf8');
  return /["']\d+\.\d+\.\d+-experimental-/.test(code)
    ? 'experimental'
    : 'stable';
}

// The experimental channel has more code, so comparing it with a stable build shows
// differences that aren't ours. MIXED_CHANNELS=1 is for who wants that.
function checkChannels(folders) {
  const channels = folders.map(findChannel);
  if (new Set(channels).size > 1 && process.env.MIXED_CHANNELS !== '1') {
    console.error(
      'These builds are from different channels, so they cannot be compared:\n' +
        folders.map((folder, i) => `  ${channels[i]}: ${folder}\n`).join('') +
        'build.js makes a stable one with CHANNEL=stable. MIXED_CHANNELS=1 compares them anyway.'
    );
    process.exit(2);
  }
}

// Each argument is a folder that has react, react-dom and scheduler in it.
function findBuilds(folders, {allowFastBuilds = false} = {}) {
  const builds = folders.map(folder => {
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
    if (!allowFastBuilds && fs.existsSync(path.join(root, FAST_BUILD_MARKER))) {
      console.error(
        `${root} was built with FAST=1. That isn't what we ship, so it can't be measured.`
      );
      process.exit(2);
    }
    return {
      name: path.basename(given),
      root,
      commit: findCommit(root),
      channel: findChannel(root),
    };
  });
  checkChannels(builds.map(({root}) => root));
  return builds;
}

// Finds the file that a bundler gets for an import. It's not the same as in Node,
// which doesn't use the ES modules.
function resolveInBuild(build, request, conditions) {
  const [name, ...rest] = request.split('/');
  const folder = path.join(build.root, name);
  const manifest = JSON.parse(
    fs.readFileSync(path.join(folder, 'package.json'), 'utf8')
  );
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

// The ES modules of react and react-dom/client only pass on what's in another file, so that
// they can be their own default export. This returns the one with the code.
function getFileWithCode(file) {
  const other = file.replace(/\.production\.js$/, '.exports.production.js');
  return fs.existsSync(other) ? other : file;
}

// Without this, a bundle that isn't an ES module runs in sloppy mode, also what comes from
// ES modules. Only CommonJS files with their own 'use strict' would be in strict mode, and
// that's React today, but not this branch. Then a function that uses `arguments`, such as
// createElement, needs twice the memory in one of them. Apps load ES modules.
const STRICT = {js: '"use strict";'};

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
    metafile: true,
    format: 'iife',
    banner: STRICT,
    jsx: 'automatic',
    loader: {'.js': 'jsx'},
    ...options,
    define,
    plugins: [
      ...(options?.plugins ?? []),
      {
        name: 'react-from-build',
        setup(bundler) {
          bundler.onResolve(
            {filter: /^(react|react-dom|react-refresh|scheduler)(\/|$)/},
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
  const bundle = result.outputFiles[0];
  bundle.files = getLoadedFiles(result.metafile, build.root);
  return bundle;
}

// Starts Chromium, or the browser in BROWSER. It uses the one that's installed, also if this
// version of Playwright would download another one, and returns null without any.
async function launchBrowser(
  name = process.env.BROWSER || 'chromium',
  jsFlags = ''
) {
  const flags = `--js-flags=--expose-gc${jsFlags ? ' ' + jsFlags : ''}`;
  if (name === 'chrome') {
    // Google's own build of what people use. It has to be chrome-headless-shell, because the
    // Chrome that's installed shows up in the Dock each time that it starts.
    return playwright.chromium.launch({
      executablePath: process.env.CHROME,
      args: [flags],
    });
  }
  const type = playwright[name];
  const options = {
    // Lets a page collect garbage before it measures something.
    chromium: {args: [flags]},
    // It rounds times to a millisecond otherwise.
    firefox: {firefoxUserPrefs: {'privacy.reduceTimerPrecision': false}},
  }[name];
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

let browser = null;

// Runs a script that opens pages. They're all in one browser, because starting one
// takes longer than many of the measurements.
async function withBrowser(main) {
  browser = await launchBrowser();
  try {
    await main();
  } finally {
    await browser.close();
  }
}

// Runs a callback with a new page. Each one is in a context of its own. Chromium, Firefox
// and WebKit all start another process for that, so nothing is left over from what was
// measured before, also no compiled code.
async function withNewPage(script, callback) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.setContent('<body></body>');
    // Only what was created recently. If the browser has to collect everything it can, with
    // HeapProfiler.collectGarbage, it also throws away what it knows about the code. That
    // can make the faster of two builds look slower.
    await page.evaluate(() => {
      window.collectRecentGarbage = () =>
        // Only Chromium has this.
        window.gc?.({type: 'minor', execution: 'sync'});
    });
    await page.addScriptTag({content: script});
    return await callback(page);
  } finally {
    await context.close();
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
  // WebKit's clock only has whole milliseconds. One update takes 0 or 1 of them, but
  // the mean of many is right.
  if (process.env.BROWSER === 'webkit') {
    return durations.reduce((sum, ms) => sum + ms, 0) / durations.length;
  }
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

function addToResults(label, builds, runs) {
  const script = path.basename(process.argv[1], '.js');
  const browserName = process.env.BROWSER || 'chromium';
  const result = {
    script,
    browser: browserName === 'chrome' ? 'chromium' : browserName,
    builds: builds.map(({name, root, commit}) => ({name, root, commit})),
    runs: {},
  };
  fs.mkdirSync(process.env.RESULTS, {recursive: true});
  const file = path.join(
    process.env.RESULTS,
    `${script}-${result.browser}.json`
  );
  if (fs.existsSync(file)) {
    // Another part of the cases, or the same ones with a slower processor.
    const before = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (JSON.stringify(before.builds) === JSON.stringify(result.builds)) {
      result.runs = before.runs;
    }
  }
  result.runs[label] = Object.fromEntries(
    builds.map((build, i) => [build.name, runs[i]])
  );
  fs.writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
}

// With JSON=<file>, the benchmarks also write down each run, for each build. RESULTS=<folder>
// does that too, in a file for each benchmark and browser, for check-numbers.js.
function saveRuns(label, builds, runs) {
  if (process.env.RESULTS !== undefined) {
    addToResults(label, builds, runs);
  }
  if (process.env.JSON === undefined) {
    return;
  }
  savedRuns[label] = Object.fromEntries(
    builds.map((build, i) => [build.name, runs[i]])
  );
  fs.writeFileSync(process.env.JSON, JSON.stringify(savedRuns, null, 2) + '\n');
}

module.exports = {
  checkChannels,
  STRICT,
  UNCLEAR,
  addCopy,
  describeSpeedup,
  resolveInBuild,
  getFileWithCode,
  findBuilds,
  bundleWithBuild,
  launchBrowser,
  withBrowser,
  withNewPage,
  getMedian,
  getTypicalDuration,
  saveRuns,
};

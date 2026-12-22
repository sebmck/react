'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const {chromium} = require('playwright');

const PACKAGES = ['react', 'react-dom', 'scheduler'];

// Each argument is a folder that has react, react-dom and scheduler in it.
function findBuilds(folders) {
  return folders.map(folder => {
    const root = path.resolve(folder);
    for (const name of PACKAGES) {
      if (!fs.existsSync(path.join(root, name, 'package.json'))) {
        console.error(`There's no build of ${name} in ${root}.`);
        process.exit(2);
      }
    }
    return {name: path.basename(root), root};
  });
}

// Bundles a file of this fixture with the React of one build.
async function bundleWithBuild(build, file, options) {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, file)],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    loader: {'.js': 'jsx'},
    define: {'process.env.NODE_ENV': '"production"'},
    ...options,
    plugins: [
      {
        name: 'react-from-build',
        setup(bundler) {
          bundler.onResolve(
            {filter: /^(react|react-dom|scheduler)(\/|$)/},
            args => ({path: require.resolve(path.join(build.root, args.path))})
          );
        },
      },
    ],
  });
  return result.outputFiles[0];
}

// Runs a callback with a page in a new browser, so that nothing is left over
// from what was measured before.
async function withNewPage(script, callback) {
  // Lets a page collect garbage before it measures something.
  const browser = await chromium.launch({args: ['--js-flags=--expose-gc']});
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.addScriptTag({content: script});
    return await callback(page);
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
  describeSpeedup,
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  getTypicalDuration,
  saveRuns,
};

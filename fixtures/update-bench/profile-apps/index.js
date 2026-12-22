'use strict';

// Shows where the time of real apps goes with two builds of React:
//
//   PACKAGES=<folder> node profile-apps <build> <build> [--only app/action ...]
//
// The first build is also measured a second time, as a copy. A smaller difference than
// between those two means nothing. Needs Linux, with `perf` and `sudo` for it.
//
//   OUTPUT=/tmp/profile-apps   Where the results and the raw profiles go.
//   KINDS=samples,counts,calls,allocations,engine   Only some of these.
//   ROUNDS=3                   For samples and counts. The others are always the same.
//   FORMAT=iife                Bundle like the other scripts do, instead of like Vite.
//   EAGER=1                    Compile every function of the second build while it loads.
//   MINIFY=1                   Minify the app and React, to see what loading costs.

const {execFileSync} = require('child_process');
const fs = require('fs');
const path = require('path');
const {findBuilds, bundleWithBuild} = require('../builds');
const run = require('./run');
const {getParts} = require('./names');
const {summarize} = require('./summary');
const {readAll, print} = require('./report');

const OUTPUT = path.resolve(process.env.OUTPUT || '/tmp/profile-apps');
const PACKAGES = process.env.PACKAGES;
const REPOSITORY =
  process.env.REPOSITORY || path.resolve(__dirname, '../../..');
const COMMITS = (process.env.COMMITS || 'HEAD,main').split(',');
const ROUNDS = Number(process.env.ROUNDS || 3);
const KINDS = (
  process.env.KINDS || 'counts,samples,calls,allocations,engine'
).split(',');
// With `--only`, also `<app>/move the mouse`.
const ACTIONS = {
  realistic: ['typing', 'theme', 'navigation', 'checkbox in a card'],
  'react-admin': ['typing', 'theme', 'navigation', 'checkbox in a row'],
  antd: ['typing', 'theme', 'navigation', 'checkbox in a row'],
  tldraw: ['choose a tool', 'theme', 'move a shape', 'select all'],
};

async function bundleApp(build, name, isEager) {
  const {text} = await bundleWithBuild(build, `src/library-apps/${name}.js`, {
    nodePaths: PACKAGES ? [path.resolve(PACKAGES, 'node_modules')] : [],
    define: {'process.env': '{}', global: 'window'},
    // Like Vite. With FORMAT=iife, as in the other scripts, esbuild leaves out
    // 'use strict' for ES modules, but not for CommonJS files that have it. So only
    // one of the builds is then in strict mode.
    format: process.env.FORMAT || 'esm',
    ...(process.env.MINIFY === '1' ? {minify: true} : null),
    // Tells V8 to compile everything while it loads. It has to be the first line.
    banner: isEager ? {js: '//# allFunctionsCalledOnLoad'} : {},
  });
  const css =
    name === 'tldraw'
      ? fs.readFileSync(
          path.resolve(PACKAGES, 'node_modules/tldraw/tldraw.css'),
          'utf8'
        )
      : '';
  return {script: text, css};
}

const toFileName = (...parts) => parts.join('-').replace(/[^\w.]+/g, '-');

function save(name, result) {
  fs.writeFileSync(path.join(OUTPUT, `${name}.json`), JSON.stringify(result));
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  const only =
    separator === -1 ? Object.keys(ACTIONS) : args.slice(separator + 1);
  fs.mkdirSync(OUTPUT, {recursive: true});
  const versions = [
    ['a', builds[0]],
    ['b', builds[1]],
    ['a2', builds[0]],
  ];
  const parts = KINDS.includes('samples')
    ? getParts(REPOSITORY, COMMITS)
    : null;
  for (const entry of only) {
    const [name, action] = entry.split('/');
    const actions = action === undefined ? ACTIONS[name] : [action];
    const apps = {};
    for (const [version, build] of versions) {
      apps[version] = await bundleApp(
        build,
        name,
        process.env.EAGER === '1' && version === 'b'
      );
    }
    for (const kind of KINDS) {
      const isExact = kind !== 'samples' && kind !== 'counts';
      for (const current of kind === 'order' ? ['all'] : actions) {
        for (let round = 0; round < (isExact ? 1 : ROUNDS); round++) {
          for (const [version] of versions) {
            if (isExact && version === 'a2') {
              continue;
            }
            const file = toFileName(kind, name, current, version, round);
            const folder = path.join(OUTPUT, 'raw', file);
            const app = apps[version];
            if (fs.existsSync(path.join(OUTPUT, `${file}.json`))) {
              continue;
            }
            const start = Date.now();
            if (kind === 'counts' || kind === 'order') {
              const all = kind === 'order' ? actions : [current];
              save(file, [
                await run.countEvents(app, all, run.COUNTERS[0]),
                await run.countEvents(app, all, run.COUNTERS[1]),
              ]);
            } else if (kind === 'samples') {
              const processId = await run.recordSamples(app, current, folder);
              save(file, await summarize(folder, processId, parts));
              fs.writeFileSync(`${folder}/pid`, String(processId));
              if (round > 0) {
                fs.rmSync(folder, {recursive: true});
              } else {
                // Up to 400 MB otherwise.
                execFileSync('gzip', [
                  '-1',
                  `${folder}/trace.json`,
                  `${folder}/perf.data`,
                ]);
              }
            } else if (kind === 'calls') {
              save(file, await run.countCalls(app, current));
              fs.writeFileSync(
                path.join(OUTPUT, `${toFileName('app', name, version)}.js`),
                app.script
              );
            } else if (kind === 'allocations') {
              save(file, await run.recordAllocations(app, current));
            } else if (kind === 'engine') {
              await run.recordEngine(app, current, folder);
              save(file, folder);
            }
            console.log(
              `${file}: ${((Date.now() - start) / 1000).toFixed(0)} s`
            );
          }
        }
      }
    }
  }
  // Exact calls, allocations and V8's log are in the same folder, for calls.js,
  // allocations.js and engine-log.js.
  const all = readAll(OUTPUT);
  for (const action of Object.keys(all)) {
    for (const phase of ['open', ...Object.keys(run.TIMES)]) {
      if (phase !== 'more') {
        print(all, action, phase);
      }
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

'use strict';

// What coverage.js runs. Each source has a build of its own that writes down what ran.
//
//   name      How the guide calls it.
//   jobs      From the builds: {script, args, env, cores, inCopy}. `plain` is a build that
//             writes nothing down, to compare with. Those with `inCopy` run in the copy of the
//             repository that has the builds of all packages.
//   isDone    Whether a job got to its end, from what it printed, its exit code and the job.
//             If not, the numbers would be too low, so coverage.js says so.

const FEATURES_OF_HYDRATION =
  'children,editable,forms,throws,inputs,controls,fallbacks,slow,rare';
const SHARDS = 4;

const range = (from, to, step) =>
  Array.from({length: (to - from + 1) / step}, (_, i) => [
    from + i * step,
    from + i * step + step - 1,
  ]);
const isSuccess = (output, code) => code === 0;
// These also exit with 1 if they find something: a difference that's on purpose, or that this
// build is slower. A crash looks the same, so this is the last thing that they print.
const LAST_LINES = {
  'check-browsers.js': /^stream +\w/m,
  'check-forms.js': /^hydrated #10657 /m,
  'check-loading.js': /missing at the end, document, transition: /,
  'check-early-use.js': /^ +submit reached its handler: /m,
  'check-changed-outside.js': /^ +random apps +\d+ of \d+ failed$/m,
  'compare-apps-in-browser.js': /: \d+ apps with \d+ steps, \d+ different$/m,
  'rows.js': /^transition: next to a ViewTransition /m,
  'updates.js': /^remove 10,000 rows /m,
  'small.js': /^key in a page with 200 rows, after 5,000 times /m,
  'lists.js': /^ +Update a tree of 3000 nested added elements /m,
  'list-operations.js': /^update the parent of 10,000 rows /m,
  'memory.js': /^typing while a list renders, the list is done /m,
  'interruptions.js': /^ +benchmarks +[\d.]+ ms/m,
  'first-mount.js': /^fields, from a server +[\d.]+/m,
  'hydration.js': /^after it ran before +[\d.]+/m,
  'responsiveness.js': /^ +the slowest 2% wait for: /m,
  'scenarios.js': /^The same loop in every run, without React +[\d.]+/m,
  'small-updates.js': /^startTransition, warm +[\d.]+/m,
  'whole-page.js': /^benchmarks \| shop \|/m,
  'server.js': /^ +benchmarks +[\d.]+ ms .* gzipped/m,
};
const printedLastLine = (output, code, {script}) =>
  (code === 0 || code === 1) && LAST_LINES[script].test(output);

function createBrowserSource(browser, name) {
  const checks = [
    ['check-browsers.js'],
    ['check-forms.js'],
    ['check-loading.js'],
    ['check-early-use.js'],
    ['check-changed-outside.js'],
    ['compare-apps-in-browser.js', 1, 300],
    ['compare-apps-in-browser.js', 1, 100, 'all'],
  ];
  return {
    name: `Checks in ${name}`,
    jobs: ({plain, recording}) =>
      checks.map(([script, ...args]) => ({
        script,
        args: [plain, recording, ...args],
        env: {BROWSER: browser, SERVER: plain},
        cores: 2,
      })),
    isDone: printedLastLine,
  };
}

module.exports = {
  tests: {
    name: 'React’s own tests, with ours',
    jobs: () =>
      ['production', 'development'].flatMap(mode =>
        Array.from({length: SHARDS}, (_, i) => ({
          script: 'scripts/jest/jest-cli.js',
          args: [
            ...['--build', '-r=stable', `--env=${mode}`, '--ci'],
            ...['--maxWorkers=6', '--testTimeout=90000'],
            `--shard=${i + 1}/${SHARDS}`,
          ],
          env: {RELEASE_CHANNEL: 'stable'},
          cores: 6,
          inCopy: true,
        }))
      ),
    // A few fail on purpose, or because of what's added to the build. But if a file doesn't
    // even start, none of its tests ran.
    isDone: output =>
      /^Tests: /m.test(output) && !/Test suite failed to run/.test(output),
  },
  apps: {
    name: 'Random apps',
    jobs: ({plain, recording}) => [
      {
        script: 'search.js',
        args: [plain, recording],
        env: {JOBS: 8},
        cores: 8,
      },
      ...range(1, 1000, 250).flatMap(seeds =>
        ['all', 'portal,suspense,store,activity,error,deferred,rare'].map(
          features => ({
            script: 'compare-apps.js',
            args: [plain, recording, ...seeds, features],
            cores: 1,
          })
        )
      ),
      {script: 'compare-props.js', args: [plain, recording], cores: 2},
    ],
    isDone: isSuccess,
  },
  pages: {
    name: 'Random pages from a server, also hydrated',
    jobs: ({plain, recording}) => [
      ...range(1, 600, 200).flatMap(seeds =>
        ['', 'all', FEATURES_OF_HYDRATION].map(features => ({
          script: 'compare-hydration.js',
          args: [plain, recording, ...seeds, features].filter(Boolean),
          env: {SERVER: recording},
          cores: 1,
        }))
      ),
      // Each platform has files of its own.
      ...['node', 'edge', 'browser'].flatMap(RUNTIME =>
        ['compare-server.js', 'compare-flight.js'].flatMap(script =>
          range(1, 3000, 500).map(seeds => ({
            script,
            args: [plain, recording, ...seeds],
            env: {RUNTIME},
            cores: 1,
          }))
        )
      ),
      {script: 'check-loader.js', args: [recording], cores: 1},
    ],
    isDone: (output, code, {script}) =>
      isSuccess(output, code) ||
      // If it finds something, it still went through all of them.
      (script === 'check-loader.js' && /^seeds 1 to /m.test(output)),
  },
  chromium: createBrowserSource('chromium', 'Chromium'),
  firefox: createBrowserSource('firefox', 'Firefox'),
  webkit: createBrowserSource('webkit', 'WebKit'),
  benchmarks: {
    name: 'Benchmarks',
    jobs: ({plain, recording}) =>
      [
        ...['rows', 'updates', 'small', 'lists', 'list-operations', 'memory'],
        ...['interruptions', 'first-mount', 'hydration', 'responsiveness'],
        ...['scenarios', 'small-updates', 'whole-page', 'server'],
      ].map(name => ({
        script: `${name}.js`,
        args: [plain, recording],
        env: {ROUNDS: 1, SERVER: plain},
        cores: 2,
      })),
    isDone: printedLastLine,
  },
  libraries: {
    name: 'The tests of libraries',
    // They can only write to this folder, see library-tests/sandbox.sh.
    writesTo: '/mnt/shared',
    needs: 'LIBRARIES',
    jobs: ({recording, folder}) =>
      Object.keys(require('../library-tests/libraries')).map(library => ({
        script: 'library-tests.js',
        args: [recording, '--only', library],
        env: {SHARED: folder, CORES: 6},
        cores: 6,
      })),
    isDone: output => /^[1-9]\d* tests in /m.test(output),
  },
};

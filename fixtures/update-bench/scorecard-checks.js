'use strict';

// Everything that a release has to pass, for scorecard.js. Each check says in plain words what
// it does, and what it can't see. What nobody checks is in here too, with the reason, so that
// the table shows it next to everything else.
//
//   id         The name of its result file.
//   axis       What it's about. The table has these as headlines.
//   what       What happens in it, for someone who doesn't know our scripts.
//   file       Which file of React it runs, see FILES.
//   against    What it's compared with, or null if it knows by itself what's right.
//   showsToday   Whether it also says what React today fails, although it knows what's right.
//   unit       What is counted.
//   blind      What it can't see.
//   browsers   Runs once in each of these.
//   getJobs    The commands, from the builds and the browser: {args, env, cores, expected}. They can run at
//              the same time, and `expected` is how many cases each has. Without it, it only
//              has to have one, or `atLeast` this many.
//   read       Gets the output of a command and the command, and returns {cases, onPurpose, alsoToday, failures},
//              or null if it didn't finish. Each failure has a fingerprint of everything that
//              was wrong, see describeFailure. Also `alsoToday`, how many React today fails as
//              well, `skipped`, and `notCovered`, a list of what this machine can't run,
//              with the reason. Any script can print "2 needed more than one try".
//   needsPackages   Whether it needs all packages in the build folder of the repository.
//   missing    Why there's no check yet. It has no getJobs then.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILES = {
  esm: 'the ES module, which bundlers use for production',
  'esm-minified': 'the ES module, minified',
  cjs: 'the CommonJS file for production, which Node uses',
  development: 'the development file',
  source: 'the source, before it is built',
  package: 'the packages that people download',
};
const BROWSERS = ['chromium', 'firefox', 'webkit'];
const TODAY = 'React today';
const LAST = 'the last release';
const COMMONJS = 'our CommonJS file';

const FEATURES =
  'portal,suspense,store,activity,error,deferred,toggle,suspenselist,kinds,' +
  'lateeffect,single,memorows';

// scorecard-accepted.json has the failures that aren't bugs, with the reason. It isn't enough
// that the same case fails again, because it could be for another reason. So a failure has a
// fingerprint of what was different in it. That's only the first step that was different, and
// a reason says nothing about later ones.
function describeFailure(title, details) {
  if (/^ *\(\d+ more lines\)$/m.test(details)) {
    // Nobody knows if the rest is still the same.
    return `${title.trim()} [not all of it was printed]`;
  }
  const text = details
    .split('\n')
    .map(line => line.trim())
    // Not where in a file it was, what a build is called, and nothing of the queue.
    .filter(
      line => line !== '' && !/^(at |run\.py: |>? ?\d* ?\||[\w-]+:$)/.test(line)
    )
    .join('\n');
  const hash = crypto.createHash('sha256').update(text).digest('hex');
  return `${title.trim().replace(/ {2,}/g, ' ')} [${hash.slice(0, 8)}]`;
}

// What the scripts print for each app, with everything until the next one.
const readSeeds = output =>
  [
    ...output.matchAll(
      /^(Seed \d+, step \d+: .*)\n([^]*?)(?=^(?:Seed \d+|\S+: \d+ apps|apps |elements|Took |run\.py)|$(?![^]))/gm
    ),
  ].map(([, title, details]) => describeFailure(title, details));

// If a script says that there are more failures than it prints, the others count too.
const fillUp = (failures, count, name) => [
  ...failures,
  ...Array(Math.max(0, count - failures.length)).fill(name),
];

function split(first, last, size, createJob) {
  const jobs = [];
  for (let from = first; from <= last; from += size) {
    const to = Math.min(last, from + size - 1);
    jobs.push({...createJob(from, to), expected: to - from + 1});
  }
  return jobs;
}

const countOnPurpose = output =>
  [...output.matchAll(/^ +different because of ".*": (.*)$/gm)].reduce(
    (sum, [, seeds]) => sum + seeds.split(',').length,
    0
  );

// compare-apps.js and compare-hydration.js
function readApps(output) {
  const same = output.match(/^apps that were the same: (\d+)/m);
  const different = output.match(/^apps that were different: (\d+)/m);
  if (same === null || different === null) {
    return null;
  }
  const onPurpose = countOnPurpose(output);
  const failed = Number(different[1]);
  // With PAUSES, what React today does too if it's stopped at other places.
  const onlyPauses = Number(
    output.match(/^ +of these, only with other pauses: (\d+)/m)?.[1] ?? 0
  );
  const lost = Number(
    output.match(
      /^apps where something was not cleaned up exactly once: \d+ in a, (\d+) in b/m
    )?.[1] ?? 0
  );
  return {
    cases: Number(same[1]) + onPurpose + failed,
    onlyPauses,
    onPurpose,
    failures: [
      ...fillUp(readSeeds(output), failed, 'Another app'),
      // These can be apps that are the same, because React today does it too.
      ...Array(lost).fill("Something wasn't cleaned up exactly once"),
    ],
  };
}

// search.js
function readSearches(output) {
  const lines = [
    ...output.matchAll(/^([\w-]+): (\d+) apps, (\d+) different, (\d+) wrong/gm),
  ];
  return lines.length === 0 || !/^Took /m.test(output)
    ? null
    : {
        cases: lines.reduce((sum, [, , apps]) => sum + Number(apps), 0),
        onPurpose: 0,
        failures: fillUp(
          [
            ...readSeeds(output),
            ...[
              ...output.matchAll(
                /^(Seed \d+, build \w+, without comparing it):\n((?: .*\n)*)/gm
              ),
            ].map(([, title, details]) => describeFailure(title, details)),
          ],
          lines.reduce(
            (sum, [, , , different, wrong]) =>
              sum + Number(different) + Number(wrong),
            0
          ),
          'Another app'
        ),
      };
}

// Only the full Chromium has a page cache, which is one more way to go back.
const countRestoredFields = browser => {
  const {pages, navigations} = require('./check-restored-fields');
  const ways =
    Object.keys(navigations).length * (browser === 'chromium' ? 2 : 1);
  return pages.length * ways;
};

const countMistakes = () => {
  const folder = path.join(__dirname, 'searches/mistakes');
  return fs
    .readdirSync(folder)
    .reduce(
      (sum, name) => sum + fs.readdirSync(path.join(folder, name)).length,
      0
    );
};

// Each search says how many apps it has.
const countSearchedApps = () =>
  fs
    .readdirSync(path.join(__dirname, 'searches'))
    .filter(file => file.endsWith('.js') && file !== 'page.js')
    .reduce(
      (sum, file) =>
        sum + require(path.join(__dirname, 'searches', file)).count,
      0
    );

// compare-server.js and compare-flight.js print how many seeds had a problem in each build.
function readServer(output) {
  if (!/^(No problems\.|Problems, with)/m.test(output)) {
    return null;
  }
  // [how many in React today, how many in ours, which problem]
  const problems = [...output.matchAll(/^ +(\d+), ([1-9]\d*): (.*)$/gm)].map(
    ([, a, b, problem]) => [Number(a), Number(b), problem]
  );
  return {
    cases: Number(output.match(/^in b: .*\bseeds (\d+)/m)?.[1] ?? 0),
    onPurpose: 0,
    alsoToday: problems.reduce((sum, [a, b]) => sum + Math.min(a, b), 0),
    failures: problems.flatMap(([a, b, problem]) =>
      Array(Math.max(0, b - a)).fill(problem)
    ),
  };
}

// check-early-use.js prints what's wrong in each build. How fast the browser is decides what
// happens in a race, so it can also go wrong in React today.
function readMistakesOfBoth(output) {
  const mistakes = [
    ...output.matchAll(/^ +(\d+)x (?:(React today|the build): )?(.*)$/gm),
  ];
  let alsoToday = 0;
  const failures = mistakes.flatMap(([, times, build, text]) => {
    if (build === 'React today') {
      return [];
    }
    const today =
      build === undefined
        ? undefined
        : mistakes.find(it => it[2] === 'React today' && it[3] === text);
    const inBoth = Math.min(Number(times), Number(today?.[1] ?? 0));
    alsoToday += inBoth;
    return Array(Number(times) - inBoth).fill(text);
  });
  return {alsoToday, failures};
}

// Tables with a row for each case. The last column is ours. What was different can be below.
const readRows = (row, isRight) => output => {
  const rows = [...output.matchAll(row)];
  return rows.length === 0
    ? null
    : {
        cases: rows.length,
        onPurpose: 0,
        failures: rows
          .filter(([title]) => !isRight(title))
          .map(match =>
            describeFailure(
              match[0],
              output
                .slice(match.index + match[0].length)
                .match(/^\n((?: .*\n|\n)*)/)?.[1] ?? ''
            )
          ),
      };
};

function readJest(output) {
  const counts = output.match(/^Tests: +(.*)$/m);
  if (counts === null) {
    return null;
  }
  const get = name =>
    Number((counts[1].match(new RegExp(`(\\d+) ${name}`)) ?? [0, 0])[1]);
  // Jest prints them once more at the end.
  const failures = new Set(
    [
      ...output.matchAll(/^ {2}● (.* › .*)\n([^]*?)(?=^ {2}● |^\S|$(?![^]))/gm),
    ].map(([, title, details]) => describeFailure(title, details))
  );
  return {
    // If Jest stops before all files ran, it says "3 of 20 total". Then nobody knows how many
    // tests are missing.
    cases: /^Test Suites: .* of \d+ total$/m.test(output)
      ? 0
      : get('passed') + get('failed'),
    skipped: get('skipped'),
    onPurpose: 0,
    failures: [
      ...fillUp([...failures], get('failed'), 'Another test'),
      ...(/^ {2}● Test suite failed to run/m.test(output)
        ? ["A file with tests couldn't start"]
        : []),
    ],
  };
}

function runJest(name, options, env = {}) {
  return Array.from({length: 4}, (_, i) => ({
    name: `${name} ${i + 1}`,
    script: '../../scripts/jest/jest-cli.js',
    isInRepository: true,
    args: [
      ...options,
      '--maxWorkers=3',
      '--testTimeout=90000',
      '--ci',
      `--shard=${i + 1}/4`,
    ],
    env: {npm_lifecycle_event: 'test', NODE_NO_WARNINGS: '1', ...env},
    cores: 3,
    // The quarters aren't equal. The smallest one of release 23 had 1,771 tests.
    atLeast: 1500,
  }));
}

// `name` is the folder in build that createPackages in scorecard.js makes.
const runJestOnBuild = (channel, mode, ending = '') =>
  runJest(`${channel} ${mode}`, ['--build', `-r=${channel}`, `--env=${mode}`], {
    BUILD_NAME: `oss-${channel}${ending}`,
  });

const CHECKS = [
  // ---------------------------------------------------------------------------
  {
    id: 'tests-source',
    axis: 'React’s own tests',
    what: 'All tests of React, with the stable and the experimental channel, for development and production',
    file: 'source',
    against: null,
    unit: 'tests',
    blind: 'What the build does to the code',
    getJobs: () => [
      ...runJest('stable', ['-r=stable']),
      ...runJest('stable production', ['-r=stable', '--prod']),
      ...runJest('experimental', ['-r=experimental']),
      ...runJest('experimental production', ['-r=experimental', '--prod']),
      ...runJest('stable persistent', ['-r=stable', '--persistent']),
    ],
    read: readJest,
  },
  {
    id: 'tests-built',
    axis: 'React’s own tests',
    what: 'The tests that don’t need the source, with built files, for development and production',
    file: 'cjs',
    against: null,
    unit: 'tests',
    blind: 'The file that bundlers use',
    needsPackages: true,
    getJobs: () =>
      ['stable', 'experimental'].flatMap(channel =>
        ['development', 'production'].flatMap(mode =>
          runJestOnBuild(channel, mode)
        )
      ),
    read: readJest,
  },
  ...['esm', 'esm-minified'].map(file => ({
    id: `tests-${file}`,
    axis: 'React’s own tests',
    what:
      file === 'esm'
        ? 'The same tests with what an app gets in production'
        : 'And after a minifier, which is what people’s browsers run',
    file,
    against: null,
    unit: 'tests',
    blind: 'What else a bundler does to the code',
    needsPackages: true,
    getJobs: () =>
      ['stable', 'experimental'].flatMap(channel =>
        runJestOnBuild(channel, 'production', `-${file}`)
      ),
    read: readJest,
  })),
  // ---------------------------------------------------------------------------
  {
    id: 'apps-today',
    axis: 'The same behavior as React today',
    what: 'Random apps get the same updates and clicks in both versions, and are interrupted at the same points. The page, the effects and the errors are compared after each step',
    file: 'esm',
    against: TODAY,
    unit: 'apps',
    blind: 'Layout, and what a real browser does by itself',
    getJobs: ({today, build}) => {
      const run = features => (from, to) => ({
        script: 'compare-apps.js',
        args: [today.experimental, build.experimentalESM, from, to, features],
        env: {DECISIONS: today.decisions, PAUSES: 40, SHOW: 1000},
        cores: 1,
      });
      return [
        ...split(1, 1000, 100, run(FEATURES)),
        ...split(1001, 2000, 100, run('all')),
      ];
    },
    read: readApps,
  },
  {
    id: 'hydration-today',
    axis: 'The same behavior as React today',
    what: 'Random pages from a server hydrate while more HTML arrives, people click, and things update',
    file: 'esm',
    against: TODAY,
    unit: 'pages',
    blind: 'Layout, and the order in which a real network delivers',
    getJobs: ({today, build}) =>
      // On a full server, 50 of them took longer than the 20 minutes that a command has.
      split(1, 2000, 20, (from, to) => ({
        script: 'compare-hydration.js',
        args: [today.experimental, build.experimentalESM, from, to],
        env: {DECISIONS: today.decisions, PAUSES: 40, SHOW: 1000},
        cores: 1,
      })),
    read: readApps,
  },
  {
    id: 'apps-development-today',
    axis: 'The same behavior as React today',
    what: 'The same random apps while developing',
    file: 'development',
    against: TODAY,
    unit: 'apps',
    blind: 'The text of warnings',
    getJobs: ({today, build}) =>
      split(1, 300, 50, (from, to) => ({
        script: 'compare-apps.js',
        args: [
          today.development,
          build.development,
          from,
          to,
          'single,memorows,suspense,toggle,activity',
        ],
        env: {DEV: 1, SHOW: 1000},
        cores: 1,
      })),
    read: readApps,
  },
  {
    id: 'props-today',
    axis: 'The same behavior as React today',
    what: 'Random elements get random props and events',
    file: 'esm',
    against: TODAY,
    unit: 'elements',
    blind: 'Events that a browser sends by itself',
    getJobs: ({today, build}) =>
      split(1, 3000, 500, (from, to) => ({
        script: 'compare-props.js',
        args: [today.experimental, build.experimental, from, to],
        env: {DECISIONS: today.decisions, SHOW: 1000},
        cores: 1,
      })),
    read: output => {
      const all = output.match(/^elements: (\d+)$/m);
      const different = output.match(/^elements that were different: (\d+)$/m);
      return all === null
        ? null
        : {
            cases: Number(all[1]),
            onPurpose: countOnPurpose(output),
            failures: fillUp(
              readSeeds(output),
              Number(different[1]),
              'Another element'
            ),
          };
    },
  },
  // ---------------------------------------------------------------------------
  {
    id: 'searches-last',
    axis: 'No new bugs since the last release',
    what: 'Random apps of the kinds that broke before: moved rows, hidden content, contexts, paused renders, effects, forms',
    file: 'esm',
    against: LAST,
    unit: 'apps',
    blind: 'Bugs that the last release has too',
    getJobs: ({last, build}) => [
      {
        script: 'search.js',
        args: [last.stable, build.stableESM],
        env: {JOBS: 8, SHOW: 1000, SERVER: build.stable},
        cores: 8,
        expected: countSearchedApps(),
      },
    ],
    read: readSearches,
  },
  ...[
    [
      'esm',
      'stableESM',
      'The file that apps get in production does the same as the one that most checks use',
    ],
    ['esm-minified', 'stableMinified', 'And it still does after a minifier'],
  ].map(([file, name, what]) => ({
    id: `searches-${file}`,
    axis: 'The built files',
    what,
    file,
    against: COMMONJS,
    unit: 'apps and pages',
    blind: 'Bugs that both files have',
    getJobs: ({build: builds}) => [
      {
        script: 'search.js',
        args: [builds.stableCommonJS, builds[name]],
        env: {JOBS: 8, SHOW: 1000, SERVER: builds.stable},
        cores: 8,
        expected: countSearchedApps(),
      },
      {
        script: 'compare-apps.js',
        args: [builds.stableCommonJS, builds[name], 1, 300, FEATURES],
        env: {SHOW: 1000},
        cores: 1,
        expected: 300,
      },
      {
        script: 'compare-apps.js',
        args: [builds.stableCommonJS, builds[name], 301, 600, 'all'],
        env: {SHOW: 1000},
        cores: 1,
        expected: 300,
      },
      {
        script: 'compare-hydration.js',
        args: [builds.stableCommonJS, builds[name], 1, 100],
        env: {SHOW: 1000},
        cores: 1,
        expected: 100,
      },
    ],
    read: output => readSearches(output) ?? readApps(output),
  })),
  {
    id: 'mistakes',
    axis: 'The checks themselves',
    what: 'Known bugs are put into React on purpose. The random apps have to find each of them',
    file: 'cjs',
    against: null,
    unit: 'bugs',
    blind: 'Kinds of bugs that nobody thought of',
    getJobs: () => [
      {
        script: 'search.js',
        args: ['--mistakes'],
        env: {JOBS: 16},
        cores: 16,
        expected: countMistakes(),
      },
    ],
    read: readRows(
      /^[\w-]+: (?:(?:didn't find|found) .*|.* doesn't apply or build anymore|has no mistake to find)$/gm,
      line => /: found /.test(line)
    ),
  },
  // ---------------------------------------------------------------------------
  {
    id: 'browsers',
    axis: 'Real browsers',
    what: 'Focus, selection, mouse, touch, media, layout, moved iframes, and HTML that arrives while someone uses the page',
    file: 'esm',
    against: TODAY,
    unit: 'cases',
    blind: 'A browser with a window, and a real phone',
    browsers: BROWSERS,
    getJobs: ({today, build}) => [
      {
        script: 'check-browsers.js',
        args: [today.stable, build.stable],
        env: {SERVER: today.stable},
        cores: 2,
        expected: require('./check-browsers').checks.length,
      },
    ],
    read: readRows(/^\w+ +(?:same|different|WRONG).*$/gm, it =>
      /same$/.test(it.trim())
    ),
  },
  {
    id: 'forms',
    axis: 'Real browsers',
    what: 'Typing, composing text, clicking, resetting and submitting in form fields',
    file: 'esm',
    against: null,
    showsToday: true,
    unit: 'cases',
    blind: 'Real keyboards for languages like Japanese',
    browsers: BROWSERS,
    getJobs: ({today, build}) => [
      {
        script: 'check-forms.js',
        args: [today.stable, build.stable],
        env: {SERVER: today.stable},
        cores: 2,
        expected: require('./check-forms').checks.length,
      },
    ],
    read: output => {
      const rows = output.match(/^.* (?:yes|no) +(?:yes|no) *$/gm) ?? [];
      const wrong = rows.filter(row => /no *$/.test(row));
      const both = wrong.filter(row => /no +no *$/.test(row));
      return rows.length === 0
        ? null
        : {
            cases: rows.length,
            onPurpose: 0,
            alsoToday: both.length,
            failures: wrong
              .filter(row => !both.includes(row))
              .map(row => row.trim()),
          };
    },
  },
  {
    id: 'restored-fields',
    axis: 'Real browsers',
    what: 'Going back, forward and reloading, when the browser fills in form fields again',
    file: 'esm',
    against: null,
    showsToday: true,
    unit: 'cases',
    blind: 'Duplicated tabs',
    browsers: BROWSERS,
    getJobs: ({today, build}, browser) => [
      {
        script: 'check-restored-fields.js',
        args: [today.stable, build.stable],
        env: {SERVER: today.stable},
        cores: 2,
        expected: countRestoredFields(browser),
      },
    ],
    read: readRows(/^(?:client|server)\/.*$/gm, it =>
      /right(?:,[^,]*)*$/.test(it.trim().split(/ {2,}/).pop())
    ),
  },
  {
    id: 'loading',
    axis: 'Real browsers',
    what: 'Pages that hydrate before all of their HTML is there, cut at each place',
    file: 'esm',
    against: null,
    unit: 'pages',
    blind: 'Slow networks',
    browsers: BROWSERS,
    getJobs: ({today, build}) => [
      {
        script: 'check-loading.js',
        args: [build.stable],
        env: {SERVER: today.stable},
        cores: 2,
        expected: 240,
      },
    ],
    read: output => {
      const result = output.match(/: (\d+) of (\d+) pages were wrong/);
      return result === null
        ? null
        : {
            cases: Number(result[2]),
            onPurpose: 0,
            failures: Array(Number(result[1])).fill('A page'),
          };
    },
  },
  {
    id: 'early-use',
    axis: 'Real browsers',
    what: 'Someone clicks, types and moves the mouse while the page still loads and hydrates',
    file: 'esm',
    against: TODAY,
    unit: 'pages',
    blind: 'Touch',
    browsers: BROWSERS,
    getJobs: ({today, build}) =>
      ['steps', 'cut', 'race'].flatMap(kind =>
        split(1, 40, 10, (from, to) => ({
          script: 'check-early-use.js',
          // Only this channel of React today tells the app what was typed that early.
          args: [today.experimental, build.experimental, from, to],
          env: {ONLY: kind},
          cores: 2,
        }))
      ),
    read: output => {
      const pages = output.match(/, \w+: (\d+) pages/);
      return pages === null
        ? null
        : {
            cases:
              Number(pages[1]) -
              Number(output.match(/(\d+) skipped/)?.[1] ?? 0),
            onPurpose: 0,
            ...readMistakesOfBoth(output),
          };
    },
  },
  {
    id: 'view-transitions',
    axis: 'Real browsers',
    what: 'View transitions of several apps on one page, which have to wait for each other',
    file: 'esm',
    against: null,
    unit: 'cases',
    blind: 'How they look',
    browsers: BROWSERS,
    getJobs: ({build}) => [
      {
        script: 'check-view-transitions.js',
        args: [build.experimental],
        env: {},
        cores: 2,
        expected: 13,
      },
    ],
    read: readRows(/^ {4}\S.*: (?:right|WRONG) after .*$/gm, it =>
      /: right/.test(it)
    ),
  },
  {
    id: 'changed-outside',
    axis: 'Real browsers',
    what: 'A translator or an extension changes the page, and React goes on',
    file: 'esm',
    against: null,
    unit: 'apps',
    blind: 'The real translators of browsers. It imitates what they do',
    browsers: BROWSERS,
    getJobs: ({build}) => [
      {
        script: 'check-changed-outside.js',
        args: [build.stable],
        env: {},
        cores: 2,
        expected: 500,
      },
    ],
    read: output => {
      const result = output.match(/random apps +(\d+) of (\d+) failed/);
      return result === null
        ? null
        : {
            cases: Number(result[2]),
            onPurpose: 0,
            failures: [
              ...Array(Number(result[1])).fill('A random app'),
              ...(output.match(/^ +.*: no\b.*$/gm) ?? []),
            ],
          };
    },
  },
  {
    id: 'apps-in-browser',
    axis: 'Real browsers',
    what: 'The random apps in a real browser',
    file: 'esm',
    against: TODAY,
    unit: 'apps',
    blind: 'Layout',
    browsers: BROWSERS,
    getJobs: ({today, build}) => [
      {
        script: 'compare-apps-in-browser.js',
        args: [today.experimental, build.experimentalESM, 1, 300, FEATURES],
        env: {DECISIONS: today.decisions, SHOW: 1000},
        cores: 4,
        expected: 300,
      },
    ],
    read: output => {
      const result = output.match(
        /: (\d+) apps with \d+ steps, (\d+) different/
      );
      return result === null
        ? null
        : {
            cases: Number(result[1]),
            onPurpose: 0,
            failures: fillUp(
              readSeeds(output),
              Number(result[2]),
              'Another app'
            ),
          };
    },
  },
  {
    id: 'fixtures',
    axis: 'Real browsers',
    what: 'React’s own example pages, used like a person would, with screenshots',
    file: 'cjs',
    against: TODAY,
    unit: 'pages',
    blind: 'Whether the page was right in React today',
    browsers: ['chromium'],
    getJobs: ({today, build}) => [
      {
        script: 'check-fixtures.js',
        args: [today.experimental, build.experimental],
        env: {},
        cores: 4,
        expected: Object.values(require('./check-fixtures').FIXTURES).reduce(
          (sum, {pages}) => sum + (pages?.() ?? ['/']).length,
          0
        ),
      },
    ],
    read: output => {
      const result = output.match(/^(\d+) the same, (\d+) different$/m);
      return result === null
        ? null
        : {
            cases: Number(result[1]) + Number(result[2]),
            onPurpose: 0,
            failures: fillUp(
              [
                ...output.matchAll(
                  /^(\S.*: different in .*)\n((?: .*\n|\n)*)/gm
                ),
              ].map(([, title, details]) => describeFailure(title, details)),
              Number(result[2]),
              'Another page'
            ),
            // The same error in both isn't more than that.
            alsoToday: (output.match(/^ {4}but in both: /gm) ?? []).length,
            notCovered: (
              output.match(/^Couldn't run:\n((?: .*\n?)*)/m)?.[1] ?? ''
            )
              .split('\n')
              .filter(Boolean)
              .map(line => line.trim()),
          };
    },
  },
  {
    id: 'real-devices',
    axis: 'Real browsers',
    what: 'Safari itself, phones, and browsers with a window',
    file: 'package',
    against: TODAY,
    unit: 'cases',
    missing:
      'Our servers only have Linux browsers without a window. It needs a person with the devices',
  },
  // ---------------------------------------------------------------------------
  {
    id: 'server',
    axis: 'Servers',
    what: 'Random apps are rendered to HTML in all ways that React has, with slow data, errors and aborts. The finished page has to be what the browser would render itself',
    file: 'cjs',
    against: TODAY,
    unit: 'groups of apps',
    blind: 'Edge servers and Bun',
    getJobs: ({today, build}) =>
      split(1, 1000, 50, (from, to) => ({
        script: 'compare-server.js',
        args: [today.experimental, build.experimental, from, to],
        // Without this, the script also makes each app that differs smaller, which takes long.
        // The table only needs the counts.
        env: {NODE_OPTIONS: '--max-old-space-size=8000', REDUCE: '0'},
        cores: 1,
      })),
    read: readServer,
  },
  {
    id: 'server-components',
    axis: 'Servers',
    what: 'Random Server Components and Server Functions, with everything that can be sent',
    file: 'cjs',
    against: TODAY,
    unit: 'trees',
    blind: 'Bundlers other than webpack',
    getJobs: ({today, build}) =>
      split(1, 2000, 200, (from, to) => ({
        script: 'compare-flight.js',
        args: [today.experimental, build.experimental, from, to],
        env: {},
        cores: 1,
      })),
    read: readServer,
  },
  // ---------------------------------------------------------------------------
  {
    id: 'bundlers',
    axis: 'Bundlers and packages',
    what: 'An app and its libraries get one copy of React, no matter how they import it, for development and production',
    file: 'package',
    against: null,
    unit: 'bundles',
    blind: 'What large apps do with a bundler',
    getJobs: ({build, bundlers}) => [
      {
        script: 'check-es-modules.js',
        args: [build.complete, ...(bundlers ? [bundlers] : [])],
        env: {},
        cores: 2,
        // With everything but vite-plugin-node-polyfills, which counts as not run.
        atLeast: 24,
      },
    ],
    read: output => {
      const result = readRows(/^(?:ok {2}|FAIL) .*$/gm, it =>
        it.startsWith('ok')
      )(output);
      const skipped = output.match(/^Not installed, so skipped: (.*)$/m);
      return (
        result && {
          ...result,
          notCovered: (skipped?.[1].split(', ') ?? []).map(
            name => `${name}: It isn't installed on this machine.`
          ),
        }
      );
    },
  },
  {
    id: 'next',
    axis: 'Bundlers and packages',
    what: 'Next.js, Turbopack, Parcel, and SWC as a minifier',
    file: 'package',
    against: TODAY,
    unit: 'builds',
    missing:
      'Not set up yet. The App Router of Next.js brings its own copy of React, so this branch isn’t used there',
  },
  {
    id: 'install',
    axis: 'Bundlers and packages',
    what: 'A new app installs the packages, checks its types, and is built and used',
    file: 'package',
    against: null,
    unit: 'apps',
    missing:
      'It runs by hand for each release, with aube and yarn. npm and pnpm were never tried',
  },
  // ---------------------------------------------------------------------------
  {
    id: 'libraries',
    axis: 'Libraries',
    what: 'The tests of 33 libraries, such as MUI, React Router and React Query',
    file: 'development',
    against: TODAY,
    unit: 'tests',
    blind: 'Production. Only 84 of the tests use a production file',
    missing: 'It runs on its own, with library-tests.js',
  },
  {
    id: 'libraries-production',
    axis: 'Libraries',
    what: 'The same tests in production',
    file: 'esm',
    against: TODAY,
    unit: 'tests',
    missing: 'Being written',
  },
  // ---------------------------------------------------------------------------
  {
    id: 'devtools',
    axis: 'Developing',
    what: 'The tests of React DevTools',
    file: 'development',
    against: null,
    unit: 'tests',
    missing: 'It runs by hand for each release, with check-devtools.js',
  },
  {
    id: 'production-errors',
    axis: 'Developing',
    what: 'What an error says in production, and whether its link explains it',
    file: 'esm',
    against: TODAY,
    unit: 'errors',
    blind:
      'The page behind the link. For an error that only we have, it is empty until React has it too',
    getJobs: ({today, build}) => [
      {
        script: 'check-error-messages.js',
        args: [today.stable, build.complete],
        env: {},
        cores: 1,
        // Release 26 has 83. It can become fewer.
        atLeast: 70,
      },
    ],
    read: readRows(/^.*: (?:right|WRONG)$/gm, it => /: right$/.test(it)),
  },
  // ---------------------------------------------------------------------------
  {
    id: 'long-session',
    axis: 'Long sessions',
    what: 'Someone uses an app at random, four times for 16 minutes. The page is compared after each step, and memory, listeners and elements must not pile up',
    file: 'esm-minified',
    against: TODAY,
    unit: 'steps',
    blind: 'Other browsers, and what a real person does',
    browsers: ['chromium'],
    // The queue stops everything after 20 minutes, so that's as long as one session can be.
    getJobs: ({today, build}) =>
      [1, 2, 3, 4].map(number => ({
        script: 'long-session.js',
        args: [today.stable, build.stable],
        env: {MINUTES_OF_USE: 16, SEED: number * 1000000},
        cores: 3,
        // On a server that others use too, it's about 11,000.
        atLeast: 5000,
      })),
    read: output => {
      const steps = output.match(/^steps: (\d+)$/m);
      return steps === null
        ? null
        : {
            cases: Number(steps[1]),
            onPurpose: 0,
            failures: (output.match(/^problems: \d+\n([^]*)/m)?.[1] ?? '')
              .split('\n')
              .filter(line => line.startsWith('  '))
              .map(line => line.trim()),
          };
    },
  },
];

module.exports = {CHECKS, FILES};

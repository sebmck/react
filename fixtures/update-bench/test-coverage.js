'use strict';

// Checks that coverage.js can't pass off numbers that are too low, or from another version.
// It runs the real command, with a tiny build and a script that only says that it's done.
// Each case has something in it that went wrong.
//
//   yarn test-coverage

const assert = require('assert');
const {execFileSync, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {REPOSITORY} = require('./build');
const {readPoints} = require('./coverage-tools/results');
const features = require('./coverage-tools/features');
const sources = require('./coverage-tools/sources');

const temporaryFolder = fs.mkdtempSync(
  path.join(os.tmpdir(), 'test-coverage-')
);
const git = (...args) =>
  execFileSync('git', args, {cwd: REPOSITORY, encoding: 'utf8'}).trim();
const COMMIT = git('rev-parse', 'HEAD');

// What each script prints at its end, from a real run.
const LAST_LINES = {
  'check-browsers.js': 'stream                  same',
  'check-forms.js': 'hydrated #10657 #21801      yes         yes',
  'check-loading.js':
    '    missing at the end, document, transition: reported after 143 ms',
  'check-early-use.js':
    '  submit reached its handler: 9 of 10 and 0 replayed, 9 of 10 and 0 replayed',
  'check-changed-outside.js': '    random apps             0 of 500 failed',
  'compare-apps-in-browser.js':
    'chromium 161.0.8219.4: 300 apps with 6300 steps, 0 different',
  'rows.js': 'transition: next to a ViewTransition     13.15   22.75   12.30',
  'updates.js': 'remove 10,000 rows     3.550      11.650       3.700   0.30x',
  'small.js': 'key in a page with 200 rows, after 5,000 times     1.0',
  'lists.js': '  Update a tree of 3000 nested added elements     works',
  'list-operations.js':
    'update the parent of 10,000 rows    2.80    3.30   0.85x',
  'memory.js':
    'typing while a list renders, the list is done     431 (431 to 431)',
  'interruptions.js': '  benchmarks                  437.9 ms    437.9 ms',
  'first-mount.js':
    'fields, from a server        35.86 (0.0%)     62.89 (75.4%)',
  'hydration.js': 'after it ran before          46.0 (46.0 to 46.0)',
  'responsiveness.js':
    '    the slowest 2% wait for: component of 5 ms 513.3 ms',
  'scenarios.js':
    'The same loop in every run, without React    18.1 (14.8 to 24.2)',
  'small-updates.js': 'startTransition, warm         52.6 (52.6 to 52.6)',
  'whole-page.js': 'benchmarks | shop | size 219.6 kB, 54.0 compressed',
  'server.js':
    '  benchmarks        3.87 ms  (3.87 to 3.87)  114.8 KB, 10.9 gzipped',
  'jest-cli.js': 'Tests:       3 failed, 2724 passed, 2727 total',
  'library-tests.js': '298 tests in 1 suites, 0 of them fail with React today.',
};

let failures = 0;
function check(title, run) {
  try {
    run();
    console.log(`ok   ${title}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${title}\n  ${String(error.message).slice(0, 600)}`);
  }
}

// Has every function that coverage.js looks for, and one that nothing calls.
function createClient() {
  const bodies = new Map([['unused', '']]);
  for (const place of Object.values(features).flat()) {
    const name = place.in ?? place;
    const code =
      place.after === undefined
        ? ''
        : place.after.startsWith('case')
          ? `switch (a) { ${place.after} break; }`
          : `const ref = a; if (${place.after} }`;
    bodies.set(name, (bodies.get(name) ?? '') + code);
  }
  return [...bodies]
    .map(([name, code]) => `function ${name}(a) { ${code} }`)
    .join('\n');
}

const TABLES = ['files', 'checks', 'gaps', 'features', 'version'].map(
  name => `<!-- coverage-${name} -->\n\nold\n\n<!-- /coverage-${name} -->`
);

// Runs coverage.js with a build that's there already. `answers` is what scripts do instead of
// getting to their end: {output, code}, by the name of the script.
let runCount = 0;
function runCoverage(args, {answers = {}, version, folder, env} = {}) {
  folder ??= path.join(temporaryFolder, String(++runCount));
  const guide = path.join(folder, 'guide.md');
  if (!fs.existsSync(folder)) {
    const files = path.join(folder, 'plain/react-dom/cjs');
    fs.mkdirSync(files, {recursive: true});
    fs.mkdirSync(path.join(folder, 'copy'));
    fs.writeFileSync(
      path.join(files, 'react-dom-client.production.js'),
      createClient()
    );
    fs.writeFileSync(
      path.join(folder, 'version.json'),
      JSON.stringify({
        commit: COMMIT,
        patches: [],
        hasChanges: false,
        ...version,
      })
    );
    fs.writeFileSync(guide, TABLES.join('\n'));
  }
  const answersFile = path.join(folder, 'answers.json');
  fs.writeFileSync(answersFile, JSON.stringify({LAST_LINES, answers}));
  const runner = path.join(folder, 'run.py');
  // Like run.py, it gets `heavy`, node, the script and what belongs to it.
  fs.writeFileSync(
    runner,
    [
      'import json, os, sys',
      `data = json.load(open(${JSON.stringify(answersFile)}))`,
      'name = os.path.basename(sys.argv[3])',
      "answer = data['answers'].get(name)",
      'if answer is None:',
      "    answer = {'output': data['LAST_LINES'].get(name, ''), 'code': 0}",
      "print(answer['output'])",
      "sys.exit(answer['code'])",
    ].join('\n')
  );
  const {status, stdout, stderr} = spawnSync(
    process.execPath,
    [path.join(__dirname, 'coverage.js'), folder, ...args],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        RUN: runner,
        GUIDE: guide,
        LIBRARIES: temporaryFolder,
        ...env,
      },
    }
  );
  return {
    folder,
    code: status,
    output: stdout + stderr,
    isGuideNew: !fs.readFileSync(guide, 'utf8').includes('\nold\n'),
  };
}

function expectRun({code, output, isGuideNew}, expected) {
  assert.strictEqual(code, expected.code, `It exits with ${code}: ${output}`);
  assert.strictEqual(isGuideNew, expected.isGuideNew, 'The guide is wrong.');
  assert.match(output, expected.says ?? /(?:)/);
}

try {
  check('everything is done', () => {
    expectRun(runCoverage([COMMIT]), {code: 0, isGuideNew: true});
  });

  // 1. Another version.
  check('the folder is about another commit', () => {
    const {folder} = runCoverage([COMMIT, '--only', 'chromium']);
    expectRun(runCoverage([`${COMMIT}^`], {folder}), {
      code: 1,
      isGuideNew: false,
      says: /is about \w+\. Use another folder/,
    });
  });
  check('the folder is about files that were not committed', () => {
    expectRun(runCoverage([COMMIT], {version: {hasChanges: true}}), {
      code: 1,
      isGuideNew: false,
      says: /with changes\. Use another folder/,
    });
  });
  check('the numbers are from files that were not committed', () => {
    const {folder} = runCoverage([COMMIT]);
    fs.writeFileSync(
      path.join(folder, 'version.json'),
      JSON.stringify({commit: COMMIT, patches: [], hasChanges: true})
    );
    fs.writeFileSync(path.join(folder, 'guide.md'), TABLES.join('\n'));
    expectRun(runCoverage(['--report'], {folder}), {
      code: 0,
      isGuideNew: false,
      says: /It also has changes that aren't in/,
    });
  });
  check('the numbers are from a build with patches', () => {
    const {folder} = runCoverage([COMMIT, '--only', 'chromium']);
    const env = {PATCHES: '/tmp/a.patch,/tmp/b.patch'};
    // A build without them is there already.
    expectRun(runCoverage([COMMIT], {folder, env}), {
      code: 1,
      isGuideNew: false,
      says: /Use another folder/,
    });
    const patched = {patches: ['a.patch', 'b.patch'], hasChanges: true};
    const result = runCoverage(['--report'], {version: patched, env});
    assert.match(result.output, /There are no results/);
    fs.cpSync(path.join(folder, 'ran'), path.join(result.folder, 'ran'), {
      recursive: true,
    });
    expectRun(runCoverage(['--report', '--only'], {folder: result.folder}), {
      code: 0,
      isGuideNew: false,
      says: /aren't in \w+: a\.patch, b\.patch\./,
    });
  });

  // 2. A script that didn't get to its end.
  for (const [id, source] of Object.entries(sources)) {
    const jobs = source.jobs({plain: 'a', recording: 'b', folder: 'c'});
    check(`${id}: a script crashes, or it's stopped`, () => {
      for (const job of jobs) {
        const name = path.basename(job.script);
        const crash =
          'Error: Install the browser first.\n    at main (x.js:1:1)';
        assert(!source.isDone(crash, 1, job), `${name} exits with 1`);
        assert(!source.isDone(crash, null, job), `${name} is stopped`);
        assert(
          source.isDone(LAST_LINES[name] ?? '', 0, job),
          `${name} is done`
        );
      }
    });
  }
  check('a browser is not installed', () => {
    expectRun(
      runCoverage([COMMIT], {
        answers: {'check-forms.js': {output: 'Install the browser.', code: 1}},
      }),
      {code: 1, isGuideNew: false, says: /Not done: check-forms\.js/}
    );
  });
  check('a difference on purpose is not a crash', () => {
    const output = LAST_LINES['check-browsers.js'];
    expectRun(
      runCoverage([COMMIT], {
        answers: {'check-browsers.js': {output, code: 1}},
      }),
      {code: 0, isGuideNew: true}
    );
  });
  check('a file with tests does not start', () => {
    const output = `  ● Test suite failed to run\n\n${LAST_LINES['jest-cli.js']}`;
    expectRun(
      runCoverage([COMMIT], {answers: {'jest-cli.js': {output, code: 1}}}),
      {code: 1, isGuideNew: false, says: /Not done: jest-cli\.js/}
    );
  });

  // 3. and 4. A source that's missing.
  check('the libraries are missing', () => {
    expectRun(runCoverage([COMMIT], {env: {LIBRARIES: ''}}), {
      code: 1,
      isGuideNew: false,
      says: /Without: libraries/,
    });
  });
  check('only some were asked for', () => {
    const result = runCoverage([COMMIT, '--only', 'chromium']);
    expectRun(result, {code: 0, isGuideNew: false, says: /Without: tests/});
    expectRun(runCoverage(['--report'], {folder: result.folder}), {
      code: 1,
      isGuideNew: false,
    });
  });

  // 5. A branch that's only in development, in front of one with the same name.
  check('a branch of development does not count as another one', () => {
    const folder = path.join(temporaryFolder, 'points');
    fs.mkdirSync(folder);
    const createPoints = count =>
      Array.from({length: count}, (_, i) => ({key: `f|if|a|${i}`, kind: 'if'}));
    fs.writeFileSync(
      path.join(folder, 'points.json'),
      JSON.stringify({
        p: {file: 'react/react', mode: 'production', points: createPoints(1)},
        d: {file: 'react/react', mode: 'development', points: createPoints(2)},
      })
    );
    fs.writeFileSync(path.join(folder, 'd-1.bin'), Uint8Array.of(1, 0));
    const [point] = readPoints([folder]).get('react/react').values();
    assert.strictEqual(point.hasRun, false);
  });
} finally {
  fs.rmSync(temporaryFolder, {recursive: true, force: true});
}
console.log(failures === 0 ? '\nAll as expected.' : `\n${failures} wrong.`);
process.exit(failures === 0 ? 0 : 1);

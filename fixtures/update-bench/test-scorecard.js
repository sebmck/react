'use strict';

// Checks that the scorecard can't show green for something that failed. Each case is what a
// script prints and its exit code, with a mistake in it that a table could hide.
//
//   yarn test-scorecard

const assert = require('assert');
const {spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const accepted = require('./scorecard-accepted.json');
const {CHECKS} = require('./scorecard-checks');
const {
  addUp,
  checkPackages,
  createTable,
  getState,
  readJob,
} = require('./scorecard');
const {findDifference, findOtherDifferences} = require('./src/compare-runs');

const COMMIT = 'a'.repeat(40);
const findCheck = id => CHECKS.find(check => check.id === id);

function getResult(id, output, code, job = {}) {
  const check = findCheck(id);
  const jobResult = readJob(
    check,
    {script: 'x.js', ...job},
    output,
    code,
    null
  );
  return {...addUp(check, [jobResult], null), commit: COMMIT};
}

let failed = 0;
function check(title, result, expected) {
  const {text} = createTable(
    [findCheck(result.check)],
    new Map([[result.check, [result]]])
  );
  const {what} = findCheck(result.check);
  const row = text.split('\n').find(line => line.startsWith(`| ${what}`));
  try {
    assert.strictEqual(getState(result), expected);
    assert.strictEqual(row.includes('🟢'), expected === 'passed');
    console.log(`ok   ${title}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${title}: ${getState(result)}, not ${expected}\n${row}`);
  }
}

// The output of compare-apps.js. `body` is what it prints for the ones that are different.
const getApps = (same, different, body = '', lost = 0) =>
  `apps that were the same: ${same}\napps that were different: ${different}\n\n${body}\n` +
  `apps where something was not cleaned up exactly once: 0 in a, ${lost} in b\n`;
const FIFTY = {expected: 50};

// 0. If only one case is skipped, a check isn't done. This is what each of them prints if `n`
// cases ran and all were right.
{
  const row = text => n => `${text}\n`.repeat(n);
  const jest = n => `Tests:       ${n} passed, ${n} total\n`;
  const search = n =>
    `moves: ${n} apps, 0 different, 0 wrong. x\nTook 1 seconds.\n`;
  const server = n => `in b: bytes 1, seeds ${n}, errors 0\n\nNo problems.\n`;
  const outputs = {
    'tests-source': jest,
    'tests-built': jest,
    'tests-esm': jest,
    'tests-esm-minified': jest,
    'apps-today': n => getApps(n, 0),
    'hydration-today': n => getApps(n, 0),
    'apps-development-today': n => getApps(n, 0),
    'props-today': n => `elements: ${n}\nelements that were different: 0\n`,
    'searches-last': search,
    'searches-esm': search,
    'searches-esm-minified': search,
    mistakes: row('moves: found a-mistake (3 of 9 apps)'),
    browsers: row('mouse                   same'),
    forms: row('typed text   yes         yes         '),
    'restored-fields': row(
      'client/early/plain back   right, 1 restored   right, 1 restored'
    ),
    loading: n => `  build: 0 of ${n} pages were wrong, x\n`,
    'early-use': n =>
      `webkit, cut: 10 pages, ${n} the same` +
      (n < 10 ? `, ${10 - n} skipped because of a slow browser\n` : '\n'),
    'view-transitions': row('    two apps: right after 9 ms'),
    'changed-outside': n => `    random apps             0 of ${n} failed\n`,
    'apps-in-browser': n => `webkit 1: ${n} apps with 9 steps, 0 different\n`,
    fixtures: n => `\n${n} the same, 0 different\n`,
    server,
    'server-components': server,
    bundlers: row('ok   esbuild production'),
    'production-errors': row('error 31: right'),
    'long-session': n => `steps: ${n}\nproblems: 0\n`,
  };
  const build = new Proxy({}, {get: (_, name) => name});
  const builds = {today: build, build, last: build, bundlers: null};
  for (const {id, getJobs, browsers} of CHECKS) {
    if (getJobs === undefined) {
      continue;
    }
    const jobs = getJobs(builds, browsers?.[0] ?? null);
    for (const {args, env = {}} of jobs) {
      // A build with a wrong name would be missing without an error.
      const isMissing = [...args, ...Object.values(env)].includes(undefined);
      assert(!isMissing, `${id} gets a build that isn't there`);
    }
    const [job] = jobs;
    const count = job.expected ?? job.atLeast;
    assert(count > 1, `${id} doesn't say how many cases it has`);
    const get = (n, code = 0) => getResult(id, outputs[id](n), code, job);
    check(`${id}: all of it`, get(count), 'passed');
    check(`${id}: one was skipped`, get(count - 1), 'unfinished');
    assert(get(count - 1).whyUnfinished.length > 0, `${id} doesn't say why`);
    check(`${id}: it was stopped in the end`, get(count, 143), 'failed');
    assert(get(count, 143).whyUnfinished[0].endsWith('exited with 143'), id);
    check(`${id}: it printed nothing`, getResult(id, '', 0, job), 'unfinished');
  }
}
{
  // A row with a long title has to count too.
  const {checks, padTitle} = require('./check-forms');
  const rows = checks.map(
    ([app, issue]) => padTitle(`${app} ${issue}`) + 'yes         yes         '
  );
  const [job] = findCheck('forms').getJobs({today: {}, build: {}});
  check(
    'forms: each real title',
    getResult('forms', rows.join('\n'), 0, job),
    'passed'
  );
}
{
  const repeated = getResult(
    'browsers',
    'mouse   same\n1 needed more than one try, 1 of them only with our build\n',
    0
  );
  check('one needed more than one try', repeated, 'passed');
  assert.strictEqual(repeated.repeatedInBuild, 1);
  const {text} = createTable(
    [findCheck('browsers')],
    new Map([['browsers', [repeated]]])
  );
  assert(
    text.includes(
      '1 needed more than one try, **1 of them only with our build**'
    )
  );
  assert(/\| React today \([0-9a-f]{10}\) \|/.test(text), text);
}

// 1. An explained difference has to be exactly the same one. This is one of them, with what
// compare-apps prints for it. The test doesn't know its text, so it makes up one of its own.
const DIFFERENCE =
  'Seed 7, step 3: different DOM\n  The step: click\n\n    - <p>1</p>\n    + <p>2</p>\n';
const explain = getResult('apps-today', getApps(49, 1, DIFFERENCE), 1, FIFTY);
accepted['apps-today'][explain.failures[0]] = 'It is known';

check('a difference that is explained, and nothing else', explain, 'explained');
for (const [title, body] of [
  ['other values', DIFFERENCE.replace('<p>2</p>', '<p>3</p>')],
  ['another step', DIFFERENCE.replace('step 3', 'step 4')],
  ['another kind', DIFFERENCE.replace('different DOM', 'different log')],
  ['one more line', DIFFERENCE + '    + <b>more</b>\n'],
  ['nothing about what is different', 'Seed 7, step 3: different DOM\n'],
]) {
  check(
    `the same app is different in another way: ${title}`,
    getResult('apps-today', getApps(49, 1, body), 1, FIFTY),
    'failed'
  );
}
{
  const body = DIFFERENCE + '    (26 more lines)\n';
  const result = getResult('apps-today', getApps(49, 1, body), 1, FIFTY);
  assert(!(result.failures[0] in accepted['apps-today']));
  check('a part of the difference was not printed', result, 'failed');
}
check(
  'another app is different too',
  getResult(
    'apps-today',
    getApps(48, 2, DIFFERENCE + DIFFERENCE.replace('Seed 7', 'Seed 8')),
    1,
    FIFTY
  ),
  'failed'
);
{
  // Both numbers have to be there, or else the table and the result don't seem to match.
  const body = DIFFERENCE + DIFFERENCE.replace('Seed 7', 'Seed 8');
  const {text} = createTable(
    [findCheck('apps-today')],
    new Map([
      ['apps-today', [getResult('apps-today', getApps(48, 2, body), 1, FIFTY)]],
    ])
  );
  assert(
    text.includes('1 of 50 failed, and 1 is different for a known reason'),
    text
  );
  console.log('ok   an open difference and a known one');
}
check(
  'another app is different too, but it was not printed',
  getResult('apps-today', getApps(48, 2, DIFFERENCE), 1, FIFTY),
  'failed'
);
check(
  'a case in a browser is wrong in another way than the explained one',
  getResult(
    'browsers',
    'focus   same\nmouse   different\n  today:\n    [1]\n  ours:\n    [2]\n',
    1
  ),
  'failed'
);

// What the last release does too, with the scripts of now, isn't new.
for (const [title, failures, expected, isComplete = true] of [
  ['the same one', result => result.failures, '0 of them new'],
  ['nothing, but it was cut short', () => [], 'at most 1 of them new', false],
  ['nothing', () => [], '1 of them new'],
  [
    'the same app in another way',
    () =>
      getResult(
        'apps-today',
        getApps(49, 1, DIFFERENCE.replace('<p>2</p>', '<p>4</p>')),
        1,
        FIFTY
      ).failures,
    '1 of them new',
  ],
]) {
  const body = DIFFERENCE.replace('<p>2</p>', '<p>3</p>');
  const result = getResult('apps-today', getApps(49, 1, body), 1, FIFTY);
  result.last = {commit: COMMIT, failures: failures(result), isComplete};
  check(`the last release has ${title}`, result, 'failed');
  const {text} = createTable(
    [findCheck('apps-today')],
    new Map([['apps-today', [result]]])
  );
  assert(text.includes(expected), text);
}
{
  // Nobody knows which ones these are, so they could be others.
  const result = getResult('apps-today', getApps(48, 2), 1, FIFTY);
  result.last = {
    commit: COMMIT,
    failures: result.failures,
    isComplete: true,
  };
  const {text} = createTable(
    [findCheck('apps-today')],
    new Map([['apps-today', [result]]])
  );
  assert(text.includes('2 of them new'), text);
  console.log('ok   failures without a fingerprint are always new');
}

// The same for what a search finds without comparing anything.
{
  const getSearch = message =>
    getResult(
      'searches-last',
      'moves: 50 apps, 0 different, 1 wrong. x\n\n' +
        `Seed 7, build b, without comparing it:\n${message}\nTook 1 seconds.\n`,
      1,
      FIFTY
    );
  const WRONG = '  Step 3: one value is shown as 0 and as 1\n';
  const known = getSearch(WRONG);
  accepted['searches-last'] = {[known.failures[0]]: 'It is known'};
  check('a search finds something known', known, 'explained');
  for (const [title, message] of [
    ['something else', WRONG.replace('as 1', 'as 2')],
    ['one more thing', WRONG + '  Step 4: it never ends\n'],
    ['more than it prints', WRONG + '  (3 more lines)\n'],
  ]) {
    check(`a search finds ${title} in that app`, getSearch(message), 'failed');
  }
}

// A new bug must not hide behind a known one, in the same step or after it.
{
  const createRun = steps => ({
    steps: steps.map(step => ({description: 'x', html: '', log: [], ...step})),
  });
  const find = (a, b) => {
    const [runA, runB] = [createRun(a), createRun(b)];
    return findOtherDifferences(runA, runB, findDifference(runA, runB)).map(
      ({stepIndex, kind}) => `${stepIndex} ${kind}`
    );
  };
  const before = [{html: 'a'}, {}, {}];
  assert.deepStrictEqual(find(before, [{html: 'b'}, {}, {}]), []);
  assert.deepStrictEqual(find(before, [{html: 'b', log: ['1']}, {}, {}]), [
    '0 different log',
  ]);
  assert.deepStrictEqual(find(before, [{html: 'b'}, {}, {log: ['1']}]), [
    '2 different log',
  ]);
  // The steps after that are others, so they can't be compared.
  assert.deepStrictEqual(
    find(before, [{html: 'b'}, {description: 'y'}, {log: ['1']}]),
    ['1 different steps']
  );
  console.log('ok   what else is different after the first difference');
}

// The packages of another checkout.
{
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'checkouts-'));
  for (const name of ['a', 'b']) {
    fs.mkdirSync(path.join(folder, name, 'packages/react'), {recursive: true});
  }
  fs.mkdirSync(path.join(folder, 'a/node_modules'));
  fs.symlinkSync(
    '../packages/react',
    path.join(folder, 'a/node_modules/react')
  );
  fs.symlinkSync('../a/node_modules', path.join(folder, 'b/node_modules'));
  checkPackages(path.join(folder, 'a'));
  assert.throws(
    () => checkPackages(path.join(folder, 'b')),
    /isn't the package/
  );
  fs.rmSync(folder, {recursive: true});
  console.log('ok   packages that are linked to another checkout');
}

// 2. The exit code.
check(
  'an explained difference, but an effect was never cleaned up',
  getResult('apps-today', getApps(49, 1, DIFFERENCE, 7), 1, FIFTY),
  'failed'
);
check(
  'an explained difference, but it was stopped',
  getResult('apps-today', getApps(49, 1, DIFFERENCE), 124, FIFTY),
  'failed'
);
check(
  'everything is the same, but it exits with 1',
  getResult('apps-today', getApps(50, 0), 1, FIFTY),
  'failed'
);
check(
  'everything is the same',
  getResult('apps-today', getApps(50, 0), 0, FIFTY),
  'passed'
);
check(
  'a file with tests did not start',
  getResult(
    'tests-esm',
    '  ● Test suite failed to run\n\n    x\n\nTests:       100 passed, 100 total\n',
    1
  ),
  'failed'
);

// 3. What didn't run.
check(
  'bundlers that are not installed',
  getResult(
    'bundlers',
    'ok   esbuild production   esm\nNot installed, so skipped: webpack, vite\n',
    0
  ),
  'unfinished'
);
check(
  'a browser that is not installed',
  getResult('forms', "firefox isn't installed.\n", 0),
  'unfinished'
);
check(
  'fewer apps than expected',
  getResult('apps-today', getApps(20, 0), 0, FIFTY),
  'unfinished'
);
check(
  'a session that was too short',
  getResult('long-session', 'steps: 600\nproblems: 0\n', 0, {atLeast: 5000}),
  'unfinished'
);
check(
  'something that React today fails too',
  getResult('forms', 'a   yes   yes\nb   no   no\n', 0),
  'explained'
);
check('no output at all', getResult('server', '', 1, FIFTY), 'failed');
{
  const {text, counts} = createTable([findCheck('server')], new Map());
  assert(text.includes('🔴 **No result**') && counts.missing === 1);
  console.log('ok   a check without a result');
}

// 4. How many apps the searches have.
{
  const folder = path.join(__dirname, 'searches');
  const count = fs
    .readdirSync(folder)
    .filter(file => file.endsWith('.js') && file !== 'page.js')
    .reduce((sum, file) => sum + require(path.join(folder, file)).count, 0);
  const [job] = findCheck('searches-last').getJobs({
    last: {stable: ''},
    build: {stableESM: ''},
  });
  assert.strictEqual(job.expected, count);
  check(
    'a search is missing',
    getResult(
      'searches-last',
      `moves: ${count - 1} apps, 0 different, 0 wrong. x\n\nTook 1 seconds.\n`,
      0,
      job
    ),
    'unfinished'
  );
}

// 5. The numbers. Each case is a folder of results, for one or more benchmarks.
{
  const SCRIPTS = fs
    .readFileSync(path.join(__dirname, 'check-numbers.js'), 'utf8')
    .match(/const SCRIPTS = \[([^]*?)\]/)[1]
    .match(/[\w-]+/g);
  const BROWSERS = ['chromium', 'firefox', 'webkit'];
  const run = (
    title,
    scripts,
    browsers,
    [ours, copy, version],
    isRight,
    says
  ) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'numbers-'));
    for (const script of scripts) {
      for (const browser of browsers) {
        fs.writeFileSync(
          path.join(folder, `${script}-${browser}.json`),
          JSON.stringify({
            script,
            browser,
            builds: [
              {name: 'today', root: '/a', commit: 'b'},
              {name: 'today again', root: '/a', commit: 'b'},
              {name: 'ours', root: '/b', commit: version},
            ],
            runs: {click: {today: [1], 'today again': [copy], ours: [ours]}},
          })
        );
      }
    }
    const {status, stdout} = spawnSync(
      process.execPath,
      [path.join(__dirname, 'check-numbers.js'), folder, COMMIT],
      {encoding: 'utf8'}
    );
    fs.rmSync(folder, {recursive: true});
    const passed = (status === 0) === isRight && stdout.includes(says);
    failed += passed ? 0 : 1;
    console.log(`${passed ? 'ok  ' : 'FAIL'} numbers: ${title}`);
  };
  const right = [1, 1, COMMIT];
  run('all are there', SCRIPTS, BROWSERS, right, true, 'is from this release');
  run('none', [], [], right, false, '| small: everything | chromium |');
  run(
    'one benchmark',
    ['small'],
    BROWSERS,
    right,
    false,
    'updates: everything'
  );
  run('no WebKit', SCRIPTS, BROWSERS.slice(0, 2), right, false, 'webkit |');
  run('another version', SCRIPTS, BROWSERS, [1, 1, 'c'], false, '| c |');
  run('slower', SCRIPTS, BROWSERS, [1.4, 1, COMMIT], true, '40% slower');
  run('noise', SCRIPTS, BROWSERS, [1.4, 1.45, COMMIT], false, 'by 45%');
  run(
    'unclear',
    SCRIPTS,
    BROWSERS,
    [1.06, 1.07, COMMIT],
    true,
    'Unclear, because'
  );
}

console.log(failed === 0 ? '\nAll right.' : `\n${failed} are wrong.`);
process.exit(failed === 0 ? 0 : 1);

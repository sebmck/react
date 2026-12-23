'use strict';

// Checks that the scorecard can't show green for something that failed. Each case is what a
// script prints and its exit code, with a mistake in it that a table could hide.
//
//   yarn test-scorecard

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const accepted = require('./scorecard-accepted.json');
const {CHECKS} = require('./scorecard-checks');
const {addUp, createTable, getState, readJob} = require('./scorecard');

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

console.log(failed === 0 ? '\nAll right.' : `\n${failed} are wrong.`);
process.exit(failed === 0 ? 0 : 1);

'use strict';

// Shows whether a test fails without a change to the source. A test that passes
// either way doesn't check the change.
//
//   node test-without.js <commit> <arguments of yarn test>
//
// The commit is the one with the change and its test, or `uncommitted` for what
// isn't committed yet. Everything that isn't in a __tests__ folder counts as the
// change. This works in a temporary copy, so the files of this checkout stay as
// they are.

const {execFileSync, spawnSync} = require('child_process');
const fs = require('fs');
const path = require('path');
const {REPOSITORY, withCopy} = require('./build');

function git(...args) {
  return execFileSync('git', args, {
    cwd: REPOSITORY,
    encoding: 'utf8',
    maxBuffer: 1024 ** 3,
    // It says so if a file doesn't exist in a commit, which is fine here.
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

// The source files that changed since `base`.
function findChangedSource(base, commit) {
  const changed = git(
    'diff',
    '--no-renames',
    '--name-only',
    base,
    ...(commit === undefined ? [] : [commit]),
    '--',
    'packages'
  ).split('\n');
  const added =
    commit === undefined
      ? git(
          'ls-files',
          '--others',
          '--exclude-standard',
          '--',
          'packages'
        ).split('\n')
      : [];
  return [...changed, ...added].filter(
    file => file !== '' && !file.includes('/__tests__/')
  );
}

function takeOutChange(folder, base, files) {
  for (const file of files) {
    const target = path.join(folder, file);
    if (git('ls-tree', '--name-only', base, '--', file) === '') {
      fs.rmSync(target, {force: true});
    } else {
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, git('show', `${base}:${file}`));
    }
  }
}

function runTests(folder, args) {
  const {stdout, stderr} = spawnSync(
    process.execPath,
    // Without --ci, Jest would write new snapshots.
    ['./scripts/jest/jest-cli.js', ...args, '--ci'],
    {cwd: folder, encoding: 'utf8', maxBuffer: 1024 ** 3}
  );
  const output = stdout + stderr;
  const counts = output.match(/^Tests: +(.*)$/m);
  if (counts === null) {
    throw new Error(`The tests didn't run:\n${output}`);
  }
  const getCount = kind =>
    Number(counts[1].match(`([0-9]+) ${kind}`)?.[1] ?? 0);
  // A file that couldn't start has no test that failed.
  const failures = output.match(/^  ● .*( › |failed to run).*$/gm) || [];
  return {passed: getCount('passed'), failures: [...new Set(failures)].sort()};
}

function printResult(title, {passed, failures}) {
  console.log(`${title}: ${passed} passed, ${failures.length} failed`);
  failures.forEach(failure => console.log(failure));
}

function main() {
  const [name, ...args] = process.argv.slice(2);
  if (name === undefined || args.length === 0) {
    console.error(
      'Usage: yarn test-without <commit, or uncommitted> <arguments of yarn test>'
    );
    process.exit(2);
  }
  const commit = name === 'uncommitted' ? undefined : name;
  const base = commit === undefined ? 'HEAD' : `${commit}^`;
  const files = findChangedSource(base, commit);
  if (files.length === 0) {
    console.error('There are no changes to the source of a package.');
    process.exit(2);
  }
  withCopy(commit, folder => {
    const before = runTests(folder, args);
    printResult('With the change', before);
    takeOutChange(folder, base, files);
    const after = runTests(folder, args);
    printResult(`\nWithout it (${files.join(', ')})`, after);

    if (before.passed + before.failures.length === 0) {
      console.log('\nNo test ran.');
      process.exitCode = 1;
    } else if (before.failures.length > 0) {
      console.log('\nIt has to pass with the change first.');
      process.exitCode = 1;
    } else if (after.failures.length === 0) {
      console.log("\nThese tests pass without it too, so they don't check it.");
      process.exitCode = 1;
    }
  });
}

main();

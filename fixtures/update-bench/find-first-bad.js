'use strict';

// Finds the commit that broke an app that keep-searching.js saved.
//
//   node find-first-bad.js <saved app> <good commit> [bad commit]
//
// The bad commit is HEAD if you don't give one. It builds one commit after the other with
// FAST=1, always half of those that are left, and keeps the builds in BUILDS=<folder>.

const {execFileSync, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const git = (...args) =>
  execFileSync('git', args, {cwd: __dirname, encoding: 'utf8'}).trim();

function main(file, good, bad = 'HEAD') {
  const {env} = process;
  const folder = env.BUILDS || path.join(os.tmpdir(), 'builds-of-commits');
  fs.mkdirSync(folder, {recursive: true});
  const isBad = commit => {
    const build = path.join(folder, commit);
    if (!fs.existsSync(build)) {
      const {status} = spawnSync(
        process.execPath,
        [path.join(__dirname, 'build.js'), build, commit],
        {stdio: 'ignore', env: {...env, FAST: '1'}}
      );
      if (status !== 0) {
        fs.rmSync(build, {recursive: true, force: true});
        return null;
      }
    }
    const {status} = spawnSync(
      process.execPath,
      [path.join(__dirname, 'keep-searching.js'), build, folder],
      {stdio: 'ignore', env: {...env, REPLAY: path.resolve(file)}}
    );
    // Anything else than these means that it couldn't run with this build.
    return {0: false, 3: true}[status] ?? null;
  };
  // Without the commits of a merge. If it's one, the message says what it merged.
  const commits = git(
    'rev-list',
    '--reverse',
    '--first-parent',
    `${good}..${bad}`
  ).split('\n');
  const fail = message => {
    console.error(message);
    process.exit(2);
  };
  const ends = [
    [git('rev-parse', good), false, 'The good commit has it too.'],
    [commits.at(-1), true, "The bad commit doesn't have it."],
  ];
  for (const [commit, expected, message] of ends) {
    const result = isBad(commit);
    if (result === null) {
      fail(`${commit} can't be checked. It has to build with FAST=1.`);
    }
    if (result !== expected) {
      fail(message);
    }
  }
  // The first of these is good, and the last is bad. Some between them can't be checked.
  let low = -1;
  let high = commits.length - 1;
  const unknown = new Set();
  for (;;) {
    const left = [];
    for (let i = low + 1; i < high; i++) {
      if (!unknown.has(i)) {
        left.push(i);
      }
    }
    if (left.length === 0) {
      break;
    }
    const middle = left[left.length >> 1];
    const result = isBad(commits[middle]);
    if (result === null) {
      unknown.add(middle);
    } else if (result) {
      high = middle;
    } else {
      low = middle;
    }
    console.log(`${high - low} left`);
  }
  if (high - low > 1) {
    console.log("It's one of these, but only the last one could be checked:");
  }
  for (let i = low + 1; i <= high; i++) {
    console.log(git('log', '-1', '--format=%h %s', commits[i]));
  }
}

const [file, good, bad] = process.argv.slice(2);
if (good === undefined) {
  console.error(
    'Usage: node find-first-bad.js <saved app> <good commit> [bad commit]'
  );
  process.exit(2);
}
main(file, good, bad);

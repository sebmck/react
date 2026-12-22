'use strict';

// Makes builds of React with one difference that's on purpose, for compare-apps.
//
//   node build-decisions.js <result folder> <commit>
//
// The commit is the one that the first build of compare-apps is from. There's a build
// for each file in `decisions`, and one with all of them.

const {execFileSync} = require('child_process');
const fs = require('fs');
const path = require('path');

const [folder, commit] = process.argv.slice(2);
if (commit === undefined) {
  console.error('Usage: yarn build-decisions <result folder> <commit>');
  process.exit(2);
}
const patchFolder = path.join(__dirname, 'decisions');
const patches = fs
  .readdirSync(patchFolder)
  .map(file => path.join(patchFolder, file));
const builds = patches.map(patch => [path.basename(patch, '.patch'), [patch]]);
builds.push([builds.map(([name]) => name).join(' and '), patches]);
fs.mkdirSync(folder, {recursive: true});
for (const [name, files] of builds) {
  execFileSync(
    process.execPath,
    [path.join(__dirname, 'build.js'), path.join(folder, name), commit],
    {stdio: 'inherit', env: {...process.env, PATCHES: files.join(',')}}
  );
}

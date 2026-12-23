'use strict';

// Makes builds of React with one difference that's on purpose, for compare-apps.
//
//   node build-decisions.js <result folder> <commit>
//
// The commit is the one that the first build of compare-apps is from. There's a build
// for each file in `decisions`, and one with all of them.

const {execFile} = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {promisify} = require('util');

const patchFolder = path.join(__dirname, 'decisions');

// Which patches a folder of builds is made from. After one of them changed, the old builds would
// explain something else than what's on purpose.
function getHashOfPatches() {
  const hash = crypto.createHash('sha256');
  for (const file of fs.readdirSync(patchFolder).sort()) {
    hash.update(file).update(fs.readFileSync(path.join(patchFolder, file)));
  }
  return hash.digest('hex');
}

// Next to the folder, because everything in it is a build.
const getHashFile = folder => `${path.resolve(folder)}.patches`;

module.exports = {getHashOfPatches, getHashFile};

if (require.main === module) {
  main();
}

async function main() {
  const [folder, commit] = process.argv.slice(2);
  if (commit === undefined) {
    console.error('Usage: yarn build-decisions <result folder> <commit>');
    process.exit(2);
  }
  const patches = fs
    .readdirSync(patchFolder)
    .map(file => path.join(patchFolder, file));
  const builds = patches.map(patch => [
    path.basename(patch, '.patch'),
    [patch],
  ]);
  builds.push([builds.map(([name]) => name).join(' and '), patches]);
  fs.mkdirSync(folder, {recursive: true});
  // Each takes half a minute, mostly on one core.
  const waiting = [...builds];
  const buildNext = async () => {
    while (waiting.length > 0) {
      const [name, files] = waiting.shift();
      await promisify(execFile)(
        process.execPath,
        [path.join(__dirname, 'build.js'), path.join(folder, name), commit],
        {
          env: {...process.env, PATCHES: files.join(',')},
          maxBuffer: 1024 ** 3,
        }
      );
      console.log(`Built ${name}`);
    }
  };
  await Promise.all(Array.from({length: os.availableParallelism()}, buildNext));
  fs.writeFileSync(getHashFile(folder), getHashOfPatches());
}

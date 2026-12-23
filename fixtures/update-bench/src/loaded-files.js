'use strict';

// A build has several files with the same code, for example a CommonJS one and an ES module.
// If only one of them was changed, a script that loads another one compares two builds that
// are the same, and says that nothing is different. So the scripts that compare what React
// does say what they loaded, and stop if it's the same.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Takes what esbuild says about a bundle. Returns the files of a build in it, by name, each
// with a hash.
function getLoadedFiles({inputs}, folder) {
  // esbuild follows links, like /tmp on a Mac.
  const root = fs.realpathSync(folder);
  const files = new Map();
  for (const input of Object.keys(inputs).sort()) {
    const file = path.resolve(input);
    const name = path.relative(root, file);
    if (!name.startsWith('..') && fs.existsSync(file)) {
      const hash = crypto.createHash('sha256').update(fs.readFileSync(file));
      files.set(name, hash.digest('hex'));
    }
  }
  return files;
}

function areSame(filesA, filesB) {
  return (
    filesA.size === filesB.size &&
    [...filesA].every(([name, hash]) => filesB.get(name) === hash)
  );
}

// Each version has a name, a folder, and the files that were loaded from it.
function checkLoadedFiles([a, b]) {
  for (const {name, files} of [a, b]) {
    // Without those that only load another one.
    const code = [...files.keys()].filter(file =>
      /[\\/](cjs|esm)[\\/]/.test(file)
    );
    console.log(`${name} loads ${code.join(', ')}`);
  }
  // The same folder twice is on purpose, for example to see if an app is stable.
  if (
    fs.realpathSync(a.folder) !== fs.realpathSync(b.folder) &&
    areSame(a.files, b.files)
  ) {
    console.error(
      'These files are the same in both builds, so there is nothing to compare. If ' +
        'only another file of a build was changed, change these too.'
    );
    process.exit(2);
  }
}

module.exports = {checkLoadedFiles, getLoadedFiles};

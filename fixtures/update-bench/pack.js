'use strict';

// Builds the stable channel of react and react-dom, and packs them like npm does,
// so that an app can install them instead of the published ones.
//
//   node pack.js <result folder> [commit]
//
// The scheduler package is the same as the published one, so it isn't packed.

const {execFileSync} = require('child_process');
const fs = require('fs');
const path = require('path');
const {REPOSITORY, buildInCopy} = require('./build');

const PACKAGES = ['react', 'react-dom'];

// All files that have this version as a string. React compares the version of both
// packages, and shows it as React.version.
function replaceVersion(folder, from, to) {
  for (const file of fs.readdirSync(folder, {recursive: true})) {
    if (file.endsWith('.js')) {
      const fullPath = path.join(folder, file);
      const code = fs.readFileSync(fullPath, 'utf8');
      const replaced = code
        .replaceAll(`"${from}"`, `"${to}"`)
        .replaceAll(`'${from}'`, `'${to}'`);
      if (replaced !== code) {
        fs.writeFileSync(fullPath, replaced);
      }
    }
  }
}

function main() {
  const [result, commit = 'HEAD'] = process.argv.slice(2);
  if (result === undefined) {
    console.error('Usage: yarn pack-react <result folder> [commit]');
    process.exit(2);
  }
  const resultFolder = path.resolve(result);
  fs.mkdirSync(resultFolder, {recursive: true});
  const hash = execFileSync('git', ['rev-parse', '--short=10', commit], {
    cwd: REPOSITORY,
    encoding: 'utf8',
  }).trim();

  buildInCopy(
    hash,
    ['react/,react-dom/', '--type=NODE,BUN,ESM', '--release-channel=stable'],
    {RELEASE_CHANNEL: 'stable'},
    build => {
      for (const name of PACKAGES) {
        const folder = path.join(build, 'oss-stable-semver', name);
        const manifestPath = path.join(folder, 'package.json');
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        // What's after the + doesn't matter for ranges like ^19.0.0.
        replaceVersion(folder, manifest.version, `${manifest.version}+${hash}`);
        // npm expects everything in a folder with this name.
        const packed = path.join(build, 'packed', name);
        fs.mkdirSync(packed, {recursive: true});
        fs.renameSync(folder, path.join(packed, 'package'));
        const archive = path.join(resultFolder, `${name}-${hash}.tgz`);
        execFileSync(
          'tar',
          // On a Mac, tar also adds attributes of the files. Yarn stops forever when
          // it unpacks those.
          ['--format=ustar', '-czf', archive, '-C', packed, 'package'],
          {env: {...process.env, COPYFILE_DISABLE: '1'}}
        );
        console.log(archive);
      }
    }
  );
}

main();

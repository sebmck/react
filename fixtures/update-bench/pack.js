'use strict';

// Builds the stable channel of react and react-dom, and packs them like npm does,
// so that an app can install them instead of the published ones.
//
//   node pack.js <result folder> [commit]
//
// It also packs @types/react for them, see pack-types.js. ONLY_TYPES=1 packs only that.
// The scheduler package is the same as the published one, so it isn't packed.

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {REPOSITORY, buildInCopy} = require('./build');
const {createTypes} = require('./pack-types');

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

function pack(temporaryFolder, folder, archive) {
  // npm expects everything in a folder with this name.
  const packed = path.join(temporaryFolder, 'packed', path.basename(archive));
  fs.mkdirSync(packed, {recursive: true});
  fs.renameSync(folder, path.join(packed, 'package'));
  execFileSync(
    'tar',
    // On a Mac, tar also adds attributes of the files. Yarn stops forever when it
    // unpacks those.
    ['--format=ustar', '-czf', archive, '-C', packed, 'package'],
    {env: {...process.env, COPYFILE_DISABLE: '1'}}
  );
  console.log(archive);
}

async function main() {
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

  const temporaryFolder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'react-types-')
  );
  try {
    const types = await createTypes(temporaryFolder, hash);
    const archive = path.join(resultFolder, `types-react-${hash}.tgz`);
    pack(temporaryFolder, types, archive);
  } finally {
    fs.rmSync(temporaryFolder, {recursive: true, force: true});
  }
  if (process.env.ONLY_TYPES === '1') {
    return;
  }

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
        pack(build, folder, path.join(resultFolder, `${name}-${hash}.tgz`));
      }
    }
  );
}

main();

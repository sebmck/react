'use strict';

// Builds the React DevTools extension for Chrome and Firefox, so that people can use it
// with the packages of the same commit from pack.js. It doesn't need Java.
//
//   node pack-devtools.js <result folder> [commit]

const {execFileSync} = require('child_process');
const fs = require('fs');
const path = require('path');
const {REPOSITORY, buildInCopy, linkPackages} = require('./build');

const EXTENSIONS = 'packages/react-devtools-extensions';
const BROWSERS = ['chrome', 'firefox'];
// The same as `yarn build-for-devtools`.
const [ENTRY_POINTS, ...OPTIONS] = require('../../package.json')
  .scripts['build-for-devtools'].replace('yarn build ', '')
  .split(' ');

// So that nobody mixes it up with the one from React, also when both are installed.
function getManifestChanges(browser, hash) {
  return {
    name: 'React Developer Tools (one-update-path)',
    description:
      'Only for React from github.com/sebmck/react, and only for the packages ' +
      `of ${hash}.`,
    ...(browser === 'chrome'
      ? {version_name: hash}
      : {
          browser_specific_settings: {
            gecko: {
              id: '@react-devtools-one-update-path',
              strict_min_version: '128.0',
            },
          },
        }),
  };
}

function main() {
  const [result, commit = 'HEAD'] = process.argv.slice(2);
  if (result === undefined) {
    console.error('Usage: yarn pack-devtools <result folder> [commit]');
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
    [ENTRY_POINTS, ...OPTIONS],
    {RELEASE_CHANNEL: 'experimental'},
    build => {
      const copy = path.dirname(build);
      // Some package managers put what only one package needs next to it.
      for (const name of fs.readdirSync(path.join(copy, 'packages'))) {
        const packages = path.join('packages', name, 'node_modules');
        if (fs.existsSync(path.join(REPOSITORY, packages))) {
          linkPackages(
            path.join(REPOSITORY, packages),
            path.join(copy, packages)
          );
        }
      }
      for (const browser of BROWSERS) {
        const folder = path.join(copy, EXTENSIONS, browser);
        execFileSync(process.execPath, [path.join(folder, 'build.js')], {
          cwd: path.join(copy, EXTENSIONS),
          stdio: 'inherit',
          env: {
            ...process.env,
            NODE_ENV: 'production',
            DEVTOOLS_COMMIT: hash,
            MANIFEST_CHANGES: JSON.stringify(getManifestChanges(browser, hash)),
          },
        });
        const archive = path.join(
          resultFolder,
          `react-devtools-${browser}-${hash}.zip`
        );
        fs.copyFileSync(
          path.join(folder, 'build', 'ReactDevTools.zip'),
          archive
        );
        console.log(archive);
      }
    }
  );
}

main();

'use strict';

// Makes a production build of React for the other scripts.
//
//   node build.js <result folder> [commit]
//
// Without a commit, it builds the files as they are now, also if they aren't
// committed. It works in a temporary copy, so the `build` folder and the files
// of this checkout stay as they are.
//
//   PATCHES=a.patch,b.patch   Apply these first.
//   DEV=1            Make a development build, with the runtime of Fast Refresh.
//   SERVER=1         Also build react-dom/server and Server Components for Node, for
//                    compare-hydration.js, compare-server.js and compare-flight.js.
//   SERVER=all       The same for each platform that has files of its own, not only for Node.
//   COMPLETE=1       Make both, with everything that an app or its tests could use, for
//                    library-tests.js.
//   CHANNEL=stable   Build what npm has, instead of the experimental channel.
//   LONG_NAMES=1     Don't shorten the names of internal fields. That's for
//                    scripts/rollup/choose-short-field-names.js.
//   FAST=1           Takes seconds, for scripts that check behavior, such as
//                    compare-apps.js. It leaves out Closure and uses another bundler,
//                    so it isn't what we ship, and benchmarks refuse it.

const {execFileSync, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPOSITORY = path.resolve(__dirname, '../..');
// FLAT=0 with DEV=1 makes a development build that updates like production does, also far
// below. The build of React reads it.
const CHANNEL = process.env.CHANNEL ?? 'experimental';
const IS_FAST = process.env.FAST === '1';
// This file is in a build that's only for checking behavior.
const FAST_BUILD_MARKER = 'not-for-benchmarks';
const COMMIT_FILE = 'commit';
const IS_COMPLETE = process.env.COMPLETE === '1';
const ENTRY_POINTS =
  'react/index,react/jsx,react/compiler-runtime,' +
  'react-dom/index,react-dom/client,scheduler' +
  (process.env.SERVER === 'all'
    ? ',react-dom-server,react.react-server,jsx-runtime.react-server,' +
      'react-dom.react-server,react-server-dom-webpack'
    : '') +
  (process.env.SERVER === '1'
    ? ',react-dom-server.node,react-dom-server-legacy.node,react.react-server,' +
      'jsx-runtime.react-server,react-dom.react-server,' +
      'react-server-dom-webpack-server.node,react-server-dom-webpack-client.node'
    : '') +
  (process.env.DEV === '1' ? ',react-refresh/runtime' : '') +
  (IS_COMPLETE
    ? ',react.react-server,react-jsx,react-compiler-runtime,react-dom.react-server,' +
      'react-dom-server,react-dom/test-utils,react-dom/profiling,react-is,' +
      'react-test-renderer'
    : '');

// Copying node_modules takes minutes. This only makes a link for each package. The
// ones of this repository are links already, to the folders next to node_modules, so
// they lead to the source in the copy.
function linkPackages(from, to) {
  fs.mkdirSync(to, {recursive: true});
  for (const entry of fs.readdirSync(from, {withFileTypes: true})) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isSymbolicLink()) {
      fs.symlinkSync(fs.readlinkSync(source), target);
    } else if (entry.name.startsWith('@')) {
      linkPackages(source, target);
    } else {
      fs.symlinkSync(source, target);
    }
  }
}

// React's packages don't need these, and they're two thirds of all files.
const NEEDED_FILES = ['.', ':(exclude)compiler', ':(exclude)fixtures'];

// Lists the files of a commit, or those that are in the checkout now.
function copySource(folder, commit) {
  const git = (args, options) =>
    execFileSync('git', args, {
      cwd: REPOSITORY,
      maxBuffer: 1024 ** 3,
      ...options,
    });
  if (commit !== undefined) {
    const archive = git(['archive', commit, '--', ...NEEDED_FILES]);
    execFileSync('tar', ['-x', '-C', folder], {input: archive});
    return;
  }
  const files = git(
    [
      ...['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--'],
      ...NEEDED_FILES,
    ],
    {encoding: 'utf8'}
  );
  // A file that was deleted can still be in the index.
  const existing = [...new Set(files.split('\0'))].filter(
    file => file !== '' && fs.existsSync(path.join(REPOSITORY, file))
  );
  const archive = execFileSync('tar', ['-c', '--null', '-T', '-'], {
    cwd: REPOSITORY,
    input: existing.join('\0'),
    maxBuffer: 1024 ** 3,
  });
  execFileSync('tar', ['-x', '-C', folder], {input: archive});
}

// The build of older commits requires these, but only calls them for packages in
// TypeScript. Those aren't built here, so the packages can be empty.
function addMissingPackages(folder) {
  for (const name of ['rollup-plugin-dts', '@rollup/plugin-typescript']) {
    const target = path.join(folder, 'node_modules', name);
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, {recursive: true});
      fs.writeFileSync(path.join(target, 'index.js'), '');
    }
  }
}

// On a Mac without Java, there's a `java` command that only says so.
function hasJava() {
  return spawnSync('java', ['-version']).status === 0;
}

// Puts a copy of the repository into an empty folder, with everything to build or test it.
function createCopy(folder, commit) {
  copySource(folder, commit);
  for (const patch of (process.env.PATCHES || '').split(',').filter(Boolean)) {
    execFileSync('git', ['apply', path.resolve(patch)], {cwd: folder});
  }
  linkPackages(
    path.join(REPOSITORY, 'node_modules'),
    path.join(folder, 'node_modules')
  );
  addMissingPackages(folder);
}

// Calls `callback` with a copy that's gone after it.
function withCopy(commit, callback) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'react-copy-'));
  try {
    createCopy(folder, commit);
    return callback(folder);
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

// Runs React's build in a temporary copy, and calls `callback` with the result.
function buildInCopy(commit, options, env, callback) {
  return withCopy(commit, folder => {
    execFileSync(
      process.execPath,
      ['./scripts/rollup/build-all-release-channels.js', ...options],
      {
        cwd: folder,
        stdio: IS_FAST ? ['ignore', 'ignore', 'inherit'] : 'inherit',
        env: {
          ...process.env,
          ...env,
          FAST_BUILD: IS_FAST ? '1' : '',
          NODE_OPTIONS: [
            process.env.NODE_OPTIONS,
            IS_FAST || hasJava()
              ? null
              : `--require ${JSON.stringify(
                  path.join(__dirname, 'closure-without-java.js')
                )}`,
          ]
            .filter(Boolean)
            .join(' '),
        },
      }
    );
    return callback(path.join(folder, 'build'));
  });
}

function main() {
  const [result, commit] = process.argv.slice(2);
  if (result === undefined) {
    console.error('Usage: yarn build-react <result folder> [commit]');
    process.exit(2);
  }
  const resultFolder = path.resolve(result);
  if (fs.existsSync(resultFolder)) {
    console.error(`${resultFolder} exists already.`);
    process.exit(2);
  }
  buildInCopy(
    commit,
    [
      ENTRY_POINTS,
      `--type=ESM,${
        IS_COMPLETE
          ? 'NODE_DEV,NODE_PROD'
          : process.env.DEV === '1'
            ? 'NODE_DEV'
            : 'NODE_PROD'
      }`,
      `--release-channel=${CHANNEL}`,
    ],
    {RELEASE_CHANNEL: CHANNEL},
    build => {
      fs.cpSync(path.join(build, `oss-${CHANNEL}`), resultFolder, {
        recursive: true,
      });
      if (IS_FAST) {
        fs.writeFileSync(path.join(resultFolder, FAST_BUILD_MARKER), '');
      }
      // So that a number says which version it's from.
      const version = execFileSync(
        'git',
        ['rev-parse', '--verify', `${commit ?? 'HEAD'}^{commit}`],
        {cwd: REPOSITORY, encoding: 'utf8'}
      ).trim();
      fs.writeFileSync(
        path.join(resultFolder, COMMIT_FILE),
        commit === undefined ? `${version} with changes` : version
      );
      console.log(`Made a build of the ${CHANNEL} channel: ${resultFolder}`);
    }
  );
}

if (require.main === module) {
  main();
}

module.exports = {
  COMMIT_FILE,
  FAST_BUILD_MARKER,
  REPOSITORY,
  linkPackages,
  createCopy,
  withCopy,
  buildInCopy,
};

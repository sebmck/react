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
//   DEV=1            Make a development build.
//   SERVER=1         Also build react-dom/server for Node, for compare-hydration.js.
//   CHANNEL=stable   Build what npm has, instead of the experimental channel.

const {execFileSync, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPOSITORY = path.resolve(__dirname, '../..');
const CHANNEL = process.env.CHANNEL ?? 'experimental';
const ENTRY_POINTS =
  'react/index,react/jsx,react/compiler-runtime,' +
  'react-dom/index,react-dom/client,scheduler' +
  (process.env.SERVER === '1'
    ? ',react-dom-server.node,react-dom-server-legacy.node'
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
  for (const file of new Set(files.split('\0'))) {
    // A file that was deleted can still be in the index.
    if (file !== '' && fs.existsSync(path.join(REPOSITORY, file))) {
      const target = path.join(folder, file);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.cpSync(path.join(REPOSITORY, file), target, {verbatimSymlinks: true});
    }
  }
}

// On a Mac without Java, there's a `java` command that only says so.
function hasJava() {
  return spawnSync('java', ['-version']).status === 0;
}

// Calls `callback` with a temporary copy of the repository, that has everything to
// build or test it.
function withCopy(commit, callback) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'react-copy-'));
  try {
    copySource(folder, commit);
    for (const patch of (process.env.PATCHES || '')
      .split(',')
      .filter(Boolean)) {
      execFileSync('git', ['apply', path.resolve(patch)], {cwd: folder});
    }
    linkPackages(
      path.join(REPOSITORY, 'node_modules'),
      path.join(folder, 'node_modules')
    );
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
        stdio: 'inherit',
        env: {
          ...process.env,
          ...env,
          NODE_OPTIONS: [
            process.env.NODE_OPTIONS,
            hasJava()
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

async function main() {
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
  if (process.env.LEGACY_BUILD !== '1') {
    const {fastBuildReact, ensureFastStripBinary} = require(
      path.join(REPOSITORY, 'scripts/rollup/fast-build')
    );
    if (ensureFastStripBinary() !== null) {
      const patches = (process.env.PATCHES || '').split(',').filter(Boolean);
      await fastBuildReact({
        resultFolder,
        commit,
        patches,
        channel: CHANNEL,
        dev: process.env.DEV === '1',
        server: process.env.SERVER === '1',
      });
      return;
    }
  }
  buildInCopy(
    commit,
    [
      ENTRY_POINTS,
      `--type=ESM,${process.env.DEV === '1' ? 'NODE_DEV' : 'NODE_PROD'}`,
      `--release-channel=${CHANNEL}`,
    ],
    {RELEASE_CHANNEL: CHANNEL},
    build =>
      fs.cpSync(path.join(build, `oss-${CHANNEL}`), resultFolder, {
        recursive: true,
      })
  );
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {REPOSITORY, withCopy, buildInCopy};

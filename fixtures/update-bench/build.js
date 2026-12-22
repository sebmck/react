'use strict';

// Makes a production build of React for the other scripts.
//
//   node build.js <result folder> [commit]
//
// Without a commit, it builds the files as they are now, also if they aren't
// committed. It works in a temporary copy, so the `build` folder and the files
// of this checkout stay as they are.
//
//   DEV=1   Make a development build.

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPOSITORY = path.resolve(__dirname, '../..');
const ENTRY_POINTS =
  'react/index,react/jsx-runtime,react-dom/index,react-dom/client,scheduler';

function copy(from, to) {
  fs.cpSync(from, to, {
    recursive: true,
    // node_modules links to the packages next to it. If these links pointed to
    // this checkout, the build would have the wrong source.
    verbatimSymlinks: true,
    // Takes no space where the file system supports it.
    mode: fs.constants.COPYFILE_FICLONE,
  });
}

// Lists the files of a commit, or those that are in the checkout now.
function copySource(folder, commit) {
  const git = (args, options) =>
    execFileSync('git', args, {
      cwd: REPOSITORY,
      maxBuffer: 1024 ** 3,
      ...options,
    });
  if (commit !== undefined) {
    const archive = git(['archive', commit]);
    execFileSync('tar', ['-x', '-C', folder], {input: archive});
    return;
  }
  const files = git(
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {encoding: 'utf8'}
  );
  for (const file of new Set(files.split('\0'))) {
    // A file that was deleted can still be in the index.
    if (file !== '' && fs.existsSync(path.join(REPOSITORY, file))) {
      copy(path.join(REPOSITORY, file), path.join(folder, file));
    }
  }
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

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'react-build-'));
  try {
    copySource(folder, commit);
    copy(
      path.join(REPOSITORY, 'node_modules'),
      path.join(folder, 'node_modules')
    );
    execFileSync(
      process.execPath,
      [
        './scripts/rollup/build-all-release-channels.js',
        ENTRY_POINTS,
        `--type=${process.env.DEV === '1' ? 'NODE_DEV' : 'NODE_PROD'}`,
        '--release-channel=experimental',
      ],
      {
        cwd: folder,
        stdio: 'inherit',
        env: {...process.env, RELEASE_CHANNEL: 'experimental'},
      }
    );
    copy(path.join(folder, 'build/oss-experimental'), resultFolder);
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

main();

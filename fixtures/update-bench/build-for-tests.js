'use strict';

// Makes one part of all packages, for the tests on built files. scorecard.js runs all parts.
//
//   node build-for-tests.js <folder> <commit> <channel> <part> <parts>
//
// All parts write into the same folder, which then has what `yarn test --build` needs.

const fs = require('fs');
const path = require('path');
const {buildInCopy} = require('./build');

const [folder, commit, channel, part, parts] = process.argv.slice(2);

buildInCopy(
  commit,
  [
    '--ci',
    `--releaseChannel=${channel}`,
    `--index=${part}`,
    `--total=${parts}`,
    // Everything except React Native, which has no tests on built files.
    '--type=NODE_ES2015,ESM_DEV,ESM_PROD,NODE_DEV,NODE_PROD,NODE_PROFILING,BUN_DEV,' +
      'BUN_PROD,BROWSER_SCRIPT',
  ],
  {},
  build =>
    fs.cpSync(path.join(build, `oss-${channel}`), folder, {recursive: true})
);

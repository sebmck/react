'use strict';

// Runs the tests of DevTools with a build of React, and prints which failed.
// DevTools reads fibers directly, so a change to them can break it while React
// itself works. See the README for how to run it.
//
// `yarn test --build --project devtools` does the same, but only with what's in
// the build folder of the repository. This reads the build from where it is.

const {spawn} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPOSITORY = path.resolve(__dirname, '../..');
const NEEDED_FILES = [
  'react/cjs/react.development.js',
  'react-art/cjs/react-art.development.js',
  'react-debug-tools/cjs/react-debug-tools.development.js',
  'react-dom/cjs/react-dom-client.development.js',
  'react-refresh/cjs/react-refresh-runtime.development.js',
  'react-test-renderer/cjs/react-test-renderer.development.js',
  'scheduler/cjs/scheduler.development.js',
];
const USAGE = `Usage: yarn check-devtools <build> [names of test files]

The build needs more packages than the other scripts, and has to be a
development build. From the root of the repository:

  yarn build react/index,react/jsx,react/compiler-runtime,react-dom/index,react-dom/client,react-dom/unstable_testing,react-dom/test-utils,react-is,react-art,react-debug-tools,react-refresh,react-test-renderer,scheduler \\
    --type=NODE_DEV --release-channel=experimental`;

function escapeForRegExp(text) {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
}

// The configuration of the repository, but with the packages of this build.
function createJestConfig(buildFolder) {
  const config = require('../../scripts/jest/config.build-devtools');
  const moduleNameMapper = {};
  for (const [pattern, target] of Object.entries(config.moduleNameMapper)) {
    moduleNameMapper[pattern] = target.replace(
      '<rootDir>/build/oss-experimental',
      () => buildFolder
    );
  }
  return {
    ...config,
    moduleNameMapper,
    // For what the packages of the build depend on.
    modulePaths: [path.join(REPOSITORY, 'node_modules')],
    testPathIgnorePatterns: [
      ...config.testPathIgnorePatterns,
      // This builds the browser extension inside of the repository, and only
      // checks its source maps.
      'ignoreList-test.js$',
    ],
    // A build is already compiled.
    transformIgnorePatterns: [
      ...config.transformIgnorePatterns,
      `^${escapeForRegExp(buildFolder)}/`,
    ],
  };
}

function runJest(configFile, resultFile, testNames) {
  const child = spawn(
    process.execPath,
    [
      './scripts/jest/jest.js',
      '--config',
      configFile,
      // Without this, Jest would add new snapshots to the repository.
      '--ci',
      '--maxWorkers=4',
      // The stress tests can take longer than the default on a busy machine.
      '--testTimeout=90000',
      '--json',
      '--outputFile',
      resultFile,
      ...testNames,
    ],
    {
      cwd: REPOSITORY,
      // The results are printed from the file.
      stdio: ['ignore', 'ignore', 'pipe'],
    }
  );
  let log = '';
  child.stderr.on('data', data => {
    log += data;
  });
  return new Promise(resolve => {
    child.on('close', () => resolve(log));
  });
}

function printResults(results) {
  const failures = [];
  for (const file of results.testResults) {
    const name = path.basename(file.name);
    const failed = file.assertionResults.filter(
      test => test.status === 'failed'
    );
    for (const test of failed) {
      const [reason] = test.failureMessages[0].split('\n');
      failures.push(`${name}: ${test.fullName}\n    ${reason}`);
    }
    if (file.status === 'failed' && failed.length === 0) {
      failures.push(`${name}: couldn't run\n    ${file.message}`);
    }
  }
  console.log(
    `${results.numPassedTests} passed, ${results.numFailedTests} failed, ` +
      `${results.numPendingTests} skipped, in ` +
      `${results.numTotalTestSuites} files`
  );
  for (const failure of failures.sort()) {
    console.log(`  ${failure}`);
  }
  return results.success;
}

async function main() {
  const [folder, ...testNames] = process.argv.slice(2);
  if (folder === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  const missingFiles = NEEDED_FILES.filter(
    file => !fs.existsSync(path.join(folder, file))
  );
  if (missingFiles.length > 0) {
    console.error(
      `These files are missing in ${folder}:\n  ` +
        `${missingFiles.join('\n  ')}\n\n${USAGE}`
    );
    process.exit(2);
  }

  process.env.NODE_ENV = 'development';
  process.env.RELEASE_CHANNEL = 'experimental';
  const temporaryFolder = fs.mkdtempSync(
    path.join(os.tmpdir(), 'check-devtools-')
  );
  try {
    const configFile = path.join(temporaryFolder, 'config.json');
    const resultFile = path.join(temporaryFolder, 'results.json');
    // Jest compares real paths.
    const config = createJestConfig(fs.realpathSync(folder));
    fs.writeFileSync(configFile, JSON.stringify(config));
    const log = await runJest(configFile, resultFile, testNames);
    if (!fs.existsSync(resultFile)) {
      console.error(`Jest didn't finish:\n${log}`);
      process.exitCode = 1;
      return;
    }
    const results = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    if (results.numTotalTests === 0) {
      console.error(`No test ran:\n${log}`);
      process.exitCode = 1;
    } else if (!printResults(results)) {
      process.exitCode = 1;
    }
  } finally {
    fs.rmSync(temporaryFolder, {recursive: true});
  }
}

main();

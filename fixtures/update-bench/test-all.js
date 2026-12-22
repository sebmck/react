'use strict';

// Runs React's tests in every setup that has its own flags or reconciler mode,
// and prints what failed in each. See the README for how to run it.
//
//   yarn test-all                           Everything
//   yarn test-all stable xplat              Only these setups
//   yarn test-all stable -- ReactHooks -t x What's after -- goes to `yarn test`

const {spawn} = require('child_process');
const fs = require('fs');
const path = require('path');

const REPOSITORY = path.resolve(__dirname, '../..');
const LOG_FOLDER = path.join(__dirname, 'test-logs');

// CI has all combinations. These are the ones that found something different.
const SETUPS = {
  stable: ['-r=stable'],
  'stable-persistent': ['-r=stable', '--persistent'],
  'stable-production': ['-r=stable', '--prod'],
  experimental: ['-r=experimental'],
  'experimental-production': ['-r=experimental', '--prod'],
  'www-modern': ['-r=www-modern', '--variant=true'],
  'www-modern-off': ['-r=www-modern', '--variant=false'],
  'www-modern-production': ['-r=www-modern', '--variant=true', '--prod'],
  'www-classic': ['-r=www-classic', '--variant=false'],
  xplat: ['-r=xplat', '--variant=true'],
};

function runSetup(name, testArguments) {
  const logFile = path.join(LOG_FOLDER, `${name}.log`);
  const log = fs.openSync(logFile, 'w');
  return new Promise(resolve => {
    const child = spawn(
      'python3',
      [
        path.join(__dirname, 'run.py'),
        'heavy',
        process.execPath,
        './scripts/jest/jest-cli.js',
        ...SETUPS[name],
        '--maxWorkers=3',
        // Tests that take long only because of the others shouldn't fail.
        '--testTimeout=90000',
        // Otherwise new snapshots would be written.
        '--ci',
        ...testArguments,
      ],
      {
        cwd: REPOSITORY,
        // All tests with three workers can take longer than run.py allows.
        env: {MINUTES: '60', ...process.env},
        stdio: ['ignore', log, log],
      }
    );
    child.on('close', () => {
      fs.closeSync(log);
      resolve(fs.readFileSync(logFile, 'utf8'));
    });
  });
}

function printResult(name, output) {
  const counts = output.match(/^Tests: +(.*)$/m);
  const failures = new Set(output.match(/^  ● .*( › |failed to run).*$/gm));
  console.log(`\n${name}: ${counts === null ? 'did not finish' : counts[1]}`);
  for (const failure of [...failures].sort()) {
    console.log(failure);
  }
  if (counts === null) {
    console.log(`  See test-logs/${name}.log`);
  }
  return counts !== null && !/failed/.test(counts[1]);
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--');
  const names = separator === -1 ? args : args.slice(0, separator);
  const testArguments = separator === -1 ? [] : args.slice(separator + 1);
  const unknownName = names.find(name => !(name in SETUPS));
  if (unknownName !== undefined) {
    console.error(
      `There's no setup "${unknownName}". These exist:\n` +
        Object.keys(SETUPS).join('\n')
    );
    process.exit(2);
  }
  fs.mkdirSync(LOG_FOLDER, {recursive: true});
  // They wait for each other in the queue.
  const results = await Promise.all(
    (names.length > 0 ? names : Object.keys(SETUPS)).map(async name =>
      printResult(name, await runSetup(name, testArguments))
    )
  );
  process.exitCode = results.every(Boolean) ? 0 : 1;
}

main();

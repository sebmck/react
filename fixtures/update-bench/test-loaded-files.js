'use strict';

// Checks that the scripts that compare two builds notice if they loaded the same code twice.
//
//   yarn test-loaded-files <build>
//
// It copies the build, which needs SERVER=1, and changes only its ES module of React DOM.
// Someone did that by hand once, and compare-apps said that 1,500 apps were the same. But
// it had loaded the CommonJS file, which was the same in both.

const {spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {findBuilds} = require('./builds');

const PACKAGES = ['react', 'react-dom', 'scheduler'];
const CJS = 'react-dom/cjs/react-dom-client.production.js';
const ESM = 'react-dom/esm/react-dom-client.production.js';

const SCRIPTS = [
  {file: 'compare-apps.js', args: ['1', '2'], loads: CJS},
  {file: 'compare-apps-in-browser.js', args: ['1', '2'], loads: CJS},
  {file: 'compare-hydration.js', args: ['1', '2'], loads: CJS},
  {file: 'find-slow.js', args: [], env: {CASES: 'none of them'}, loads: CJS},
  {
    file: 'search.js',
    args: ['moves'],
    env: {COUNT: '2', JOBS: '1'},
    loads: CJS,
  },
];

function run({file, args, env}, folders) {
  const {status, stdout, stderr} = spawnSync(
    process.execPath,
    [path.join(__dirname, file), ...folders, ...args],
    {encoding: 'utf8', env: {...process.env, ...env}}
  );
  return {status, output: stdout + stderr};
}

function main() {
  const [{root}] = findBuilds(process.argv.slice(2, 3));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'loaded-files-'));
  let hasFailed = false;
  const check = (script, folders, expected) => {
    const {status, output} = run(script, folders);
    const isRight =
      status === (expected === 'stops' ? 2 : 0) &&
      output.includes('the same in both builds') === (expected === 'stops') &&
      output.includes(script.loads);
    hasFailed ||= !isRight;
    const names = folders.map(folder => path.basename(folder)).join(' and ');
    console.log(
      `${isRight ? 'ok    ' : 'FAILED'} ${script.file} ${expected}: ${names}`
    );
    if (!isRight) {
      console.log(output);
    }
  };
  try {
    const copy = (name, changed) => {
      const folder = path.join(temporary, name);
      for (const it of PACKAGES) {
        fs.cpSync(path.join(root, it), path.join(folder, it), {
          recursive: true,
        });
      }
      for (const file of changed) {
        fs.appendFileSync(path.join(folder, file), '\n// Changed\n');
      }
      return folder;
    };
    const original = copy('original', []);
    const onlyModule = copy('only-the-module', [ESM]);
    const both = copy('both-files', [CJS, ESM]);
    for (const script of SCRIPTS) {
      check(script, [original, onlyModule], 'stops');
      check(script, [original, both], 'runs');
      check(script, [original, original], 'runs');
    }
  } finally {
    fs.rmSync(temporary, {recursive: true, force: true});
  }
  process.exitCode = hasFailed ? 1 : 0;
}

main();

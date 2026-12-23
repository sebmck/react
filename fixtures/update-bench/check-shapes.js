'use strict';

// Checks that V8 doesn't have to give React's objects another shape, one by one. That
// happens if a field gets a number that isn't a small integer for the first time, like
// 1 << 30 in Chrome: then the next read of each older object with that shape is slow. It takes
// a microsecond or more, so it's many milliseconds in a page with thousands of fibers. There
// aren't more calls or operations then, and Node has larger small integers. So only this
// finds it.
//
//   yarn check-shapes <build> [more builds]
//
//   MAX=200   How many objects can get another shape in each app. Some always do.
//
// It exits with 1 if there are more in the last build.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {chromium} = require('playwright');
const {bundleWithBuild, findBuilds} = require('./builds');

const MAX = Number(process.env.MAX || 200);

const runScenario = name => page =>
  page.evaluate(
    it => window.runScenario(it, performance.now()).then(() => {}),
    name
  );
const search = kind => async page => {
  await page.evaluate(it => window.openSearch(1000, it), kind);
  await page.evaluate(() => window.typeLetters(5).then(() => {}));
  await page.evaluate(() => window.interruptLetters(10, 2).then(() => {}));
};
const APPS = {
  'open a dialog': ['src/scenarios-app.js', runScenario('dialog')],
  'filter a table': ['src/scenarios-app.js', runScenario('filter')],
  'go to another page': ['src/scenarios-app.js', runScenario('navigate')],
  'a deferred list with the same rows': [
    'src/search-field-app.js',
    search('same rows'),
  ],
  'a deferred list with other rows': [
    'src/search-field-app.js',
    search('filtered'),
  ],
  'a deferred value in a context': [
    'src/search-field-app.js',
    search('context'),
  ],
};

// The fields that were read when V8 found an object with an old shape, by how often.
async function countOldShapes(script, run) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'check-shapes-'));
  const log = path.join(folder, 'v8.log');
  try {
    const browser = await chromium.launch({
      // Otherwise the page can't write a file.
      args: [
        '--no-sandbox',
        `--js-flags=--expose-gc --log-ic --no-logfile-per-isolate --logfile=${log}`,
      ],
    });
    try {
      const page = await browser.newPage();
      await page.setContent('<body><div id="root"></div></body>');
      await page.addScriptTag({content: script});
      await run(page);
    } finally {
      await browser.close();
    }
    const fields = new Map();
    let reads = 0;
    for (const line of fs.readFileSync(log, 'utf8').split('\n')) {
      // The type, code, time, line, column, old state, new state, map and name.
      const [type, , , , , oldState, , , name] = line.split(',');
      if (type.endsWith('IC')) {
        reads++;
        if (oldState === '^') {
          fields.set(name, (fields.get(name) ?? 0) + 1);
        }
      }
    }
    if (reads === 0) {
      throw new Error('V8 wrote nothing about reads in its log.');
    }
    return fields;
  } finally {
    fs.rmSync(folder, {recursive: true});
  }
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn check-shapes <build> [more builds]');
    process.exit(2);
  }
  let failures = 0;
  for (const [name, [file, run]] of Object.entries(APPS)) {
    for (const build of builds) {
      const {text} = await bundleWithBuild(build, file);
      const fields = await countOldShapes(text, run);
      const total = [...fields.values()].reduce((a, b) => a + b, 0);
      const isWrong = total > MAX;
      if (isWrong && build === builds.at(-1)) {
        failures++;
      }
      const most = [...fields].sort((a, b) => b[1] - a[1]).slice(0, 3);
      console.log(
        name.padEnd(38) +
          build.name.padStart(18) +
          String(total).padStart(8) +
          (isWrong
            ? `  too many, for example: ${most
                .map(([field, count]) => `${field} ${count}`)
                .join(', ')}`
            : '')
      );
    }
  }
  console.log(
    `${failures} of ${Object.keys(APPS).length} apps have objects that get another shape`
  );
  process.exit(failures > 0 ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

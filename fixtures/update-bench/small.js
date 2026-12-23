'use strict';

// Measures how long small updates and events take. Most of what happens in an app is this
// small, and long lists hide it: what React does once per update is nothing next to 10,000
// rows, and most of the time here. See the README for how to run it.

const {
  UNCLEAR,
  addCopy,
  describeSpeedup,
  findBuilds,
  bundleWithBuild,
  launchBrowser,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 7);
// With a library that requires React, bundlers can put React into a function that runs later.
// V8 can compile less into the code then. 8 of the 33 libraries in library-tests need one.
const APP =
  process.env.LIBRARY === '0'
    ? 'src/small-app.js'
    : 'src/small-with-library-app.js';

// Each run has its own browser. So nothing is compiled before, and one that happened to
// start badly only changes one run.
async function withNewBrowser(script, callback) {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.addScriptTag({content: script});
    return await callback(page);
  } finally {
    await browser.close();
  }
}

// PART=2/8 is the second of eight parts. They take turns, so that slow cases aren't all in one.
function takePart(names) {
  if (process.env.PART === undefined) {
    return names;
  }
  const [part, parts] = process.env.PART.split('/').map(Number);
  return names.filter((_, i) => i % parts === part - 1);
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  let builds = findBuilds(separator === -1 ? args : args.slice(0, separator));
  if (builds.length === 0) {
    console.error('Usage: yarn small <build> [more builds] [--only <cases>]');
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, APP)).text);
  }
  const namesOfBuilds = [];
  for (const script of scripts) {
    namesOfBuilds.push(
      await withNewBrowser(script, page =>
        page.evaluate(() => window.caseNames)
      )
    );
  }
  // React 19 doesn't have everything that newer versions have.
  const allNames = namesOfBuilds[0].filter(name =>
    namesOfBuilds.every(names => names.includes(name))
  );
  const names = takePart(
    separator === -1
      ? allNames
      : allNames.filter(name =>
          args.slice(separator + 1).some(part => name.includes(part))
        )
  );
  builds = addCopy(builds);
  scripts.push(scripts[0]);
  const width = Math.max(...names.map(name => name.length)) + 2;
  console.log(
    'microseconds'.padEnd(width) +
      builds.map(({name}) => name.padStart(18)).join('') +
      '  taken off'
  );
  for (const name of names) {
    const runs = builds.map(() => []);
    const allEmpty = [];
    for (let round = 0; round < ROUNDS; round++) {
      const pages = new Set();
      const order = builds.map((_, i) => i);
      if (round % 2 === 1) {
        order.reverse();
      }
      for (const i of order) {
        const {durations, emptyDurations, page} = await withNewBrowser(
          scripts[i],
          newPage => newPage.evaluate(it => window.measureCase(it), name)
        );
        const empty = getMedian(emptyDurations);
        runs[i].push(getMedian(durations) - empty);
        allEmpty.push(empty);
        pages.add(page);
      }
      if (pages.size !== 1) {
        throw new Error(`${name}: ${[...pages].join('\n')}`);
      }
    }
    saveRuns(name, builds, runs);
    const format = ms => (ms * 1000).toFixed(ms < 0.1 ? 2 : 0);
    console.log(
      name.padEnd(width) +
        runs.map(all => format(getMedian(all)).padStart(18)).join('') +
        format(getMedian(allEmpty)).padStart(11) +
        runs
          .slice(1)
          .map((_, i) => describeSpeedup(runs, i + 1))
          .join('')
    );
  }
  console.log(UNCLEAR);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

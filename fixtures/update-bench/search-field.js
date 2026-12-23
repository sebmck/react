'use strict';

// Measures a search field whose list follows with useDeferredValue: the letter, which has to
// be there at once, its list, and letters that come soon after each other. With 1,000 rows,
// the list of the one before often still renders then. With 50, it's done.
//
//   yarn search-field <build> [more builds]
//
//   BROWSER=firefox  Which browser to use. The default is Chromium.
//   ROUNDS=21        How many pages for each build. The default is 13.
//   ROWS=50,1000     How long the list is.
//   JSON=file        Also save each run.

const {
  addCopy,
  bundleWithBuild,
  describeSpeedup,
  findBuilds,
  getMedian,
  launchBrowser,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 13);
const ROWS = (process.env.ROWS || '50,1000').split(',').map(Number);
const APP = 'src/search-field-app.js';
const getMean = values => values.reduce((a, b) => a + b, 0) / values.length;

async function measure(script, rows, gap) {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.addScriptTag({content: script});
    await page.evaluate(count => window.openSearch(count), rows);
    const type = count => page.evaluate(it => window.typeLetters(it), count);
    const first = await type(1);
    const next = await type(20);
    await type(rows > 500 ? 80 : 400);
    const warm = await type(60);
    const interruptions = await page.evaluate(
      it => window.interruptLetters(40, it),
      gap ?? Math.max(1, getMean(warm.lists) / 2)
    );
    return {
      warmList: getMean(warm.lists),
      results: {
        'the first letter': first.letters[0],
        'the first letter, its list': first.lists[0],
        'letters 2 to 21': getMean(next.letters),
        'letters 2 to 21, their list': getMean(next.lists),
        'a letter after 100 others': getMean(warm.letters),
        'a letter after 100 others, its list': getMean(warm.lists),
        'a letter soon after another': getMean(interruptions.letters.slice(1)),
      },
    };
  } finally {
    await browser.close();
  }
}

async function main() {
  let builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn search-field <build> [more builds]');
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, APP)).text);
  }
  builds = addCopy(builds);
  scripts.push(scripts[0]);
  for (const rows of ROWS) {
    const runs = {};
    // The same for all builds, or a slow one would be interrupted later.
    let gap = null;
    for (let round = 0; round < ROUNDS; round++) {
      for (let i = 0; i < builds.length; i++) {
        const index = (i + round) % builds.length;
        const {results, warmList} = await measure(scripts[index], rows, gap);
        gap ??= Math.max(1, warmList / 2);
        for (const [name, time] of Object.entries(results)) {
          runs[name] ??= builds.map(() => []);
          runs[name][index].push(time);
        }
      }
    }
    console.log(
      `\n${rows} rows, ms`.padEnd(39) +
        builds.map(({name}) => name.padStart(18)).join('')
    );
    for (const [name, all] of Object.entries(runs)) {
      saveRuns(`${rows} rows, ${name}`, builds, all);
      console.log(
        name.padEnd(38) +
          all.map(it => getMedian(it).toFixed(3).padStart(18)).join('') +
          all
            .slice(1)
            .map((_, i) => describeSpeedup(all, i + 1))
            .join('')
      );
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

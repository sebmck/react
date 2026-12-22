'use strict';

// Each restored field updates the state shared by the entire form. Increasing
// its size also increases the number of changes waiting to be replayed.
const {
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
const SIZES = (process.env.SIZES || '250,500,1000').split(',').map(Number);

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    throw new Error('Usage: yarn replay-inputs <build> [more builds]');
  }
  if (![ROUNDS, ...SIZES].every(n => Number.isInteger(n) && n > 0)) {
    throw new Error('ROUNDS and SIZES must be positive integers.');
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push(
      (await bundleWithBuild(build, 'src/replay-inputs-app.js')).text
    );
  }
  const runs = SIZES.map(() => builds.map(() => []));
  for (let round = 0; round < ROUNDS; round++) {
    // Rotate which build runs first.
    for (let i = 0; i < builds.length; i++) {
      const index = (round + i) % builds.length;
      await withNewPage(scripts[index], async page => {
        const measure = n =>
          page.evaluate(count => window.measureReplay(count), n);
        await measure(32);
        for (let j = 0; j < SIZES.length; j++) {
          runs[j][index].push(await measure(SIZES[j]));
        }
      });
    }
  }
  console.log('ms'.padEnd(44) + builds.map(b => b.name.padStart(15)).join(''));
  for (let j = 0; j < SIZES.length; j++) {
    const print = (label, key) => {
      const values = runs[j].map(rounds => rounds.map(run => run[key]));
      saveRuns(label, builds, values);
      console.log(
        label.padEnd(44) +
          values.map(xs => getMedian(xs).toFixed(2).padStart(15)).join('')
      );
    };
    print(`Hydrate and replay ${SIZES[j]} fields`, 'total');
    print(`From first change on ${SIZES[j]} fields`, 'replay');
  }
}

withBrowser(main);

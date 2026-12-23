'use strict';

// Counts in how many random apps each two features meet, and in which situation.
//
//   node count-pairs.js <build> [searches]
//
//   COUNT=300      How many apps for each search.
//   SERVER=<build> Where the HTML of pairs-hydrated comes from. It needs react-dom/server.
//   LIST=missing   Print each pair that never meets, instead of only how many.
//   JSON=<file>    Write all of the numbers there.
//
// Two features meet if the same component has both, or if one is in a component and the other
// one next to it or right around it. What can't meet is left out. See src/count-features.js for what counts as what.

const {fork} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {createRandom, loadVersion} = require('./src/compare-runs');
const {
  FEATURES,
  SITUATIONS,
  createFeatureCounter,
} = require('./src/count-features');

const {isPossible} = require('./src/random-pairs');

const FOLDER = path.join(__dirname, 'searches');

async function countPart({name, folder, seeds}) {
  const {runApp} = require('./searches/page');
  const search = require(path.join(FOLDER, name));
  const version = await loadVersion('a', folder);
  const counts = {};
  for (const seed of seeds) {
    const counter = createFeatureCounter();
    const {wrong} = await runApp(search, version, createRandom(seed), {
      isDocument: seed % 4 === 0,
      hasWrapper: false,
      counter,
    });
    const failure = wrong.find(({message}) => /itself failed/.test(message));
    if (failure !== undefined) {
      counts.failed = (counts.failed ?? 0) + 1;
      counts.why = failure.message.slice(0, 300);
    }
    for (const key of counter.found) {
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
}

function countInProcess(part) {
  return new Promise((resolve, reject) => {
    const child = fork(__filename, ['--part'], {stdio: 'inherit'});
    child.once('message', resolve);
    child.once('exit', code => reject(new Error(`It ended with ${code}`)));
    child.send(part);
  });
}

async function main([folder, ...given]) {
  const names =
    given.length > 0
      ? given
      : fs
          .readdirSync(FOLDER)
          .filter(file => file.endsWith('.js') && file !== 'page.js')
          .map(file => path.basename(file, '.js'));
  for (let i = names.length - 1; i >= 0; i--) {
    if (
      !process.env.SERVER &&
      require(path.join(FOLDER, names[i])).needsServer
    ) {
      console.log(`${names[i]}: left out, it needs SERVER.`);
      names.splice(i, 1);
    }
  }
  const count = Number(process.env.COUNT || 300);
  const parts = names.flatMap(name =>
    Array.from({length: Math.ceil(count / 50)}, (_, i) => ({
      name,
      folder: path.resolve(folder),
      seeds: Array.from(
        {length: Math.min(50, count - i * 50)},
        (__, j) => 1 + i * 50 + j
      ),
    }))
  );
  const total = {};
  const bySearch = {};
  const waiting = [...parts];
  await Promise.all(
    Array.from(
      {length: Number(process.env.CORES || os.availableParallelism())},
      async () => {
        while (waiting.length > 0) {
          const part = waiting.shift();
          const counts = await countInProcess(part);
          const own = (bySearch[part.name] ??= {});
          for (const key in counts) {
            if (typeof counts[key] === 'number') {
              total[key] = (total[key] ?? 0) + counts[key];
              own[key] = (own[key] ?? 0) + counts[key];
            } else {
              own[key] = counts[key];
            }
          }
        }
      }
    )
  );
  for (const name of names) {
    if (bySearch[name].failed) {
      console.log(
        `${name}: ${bySearch[name].failed} failed, ${bySearch[name].why}`
      );
    }
  }
  console.log(`${names.length * count} apps\n`);
  for (const where of ['same', 'near']) {
    // Not all can be in one component, for example hooks and a class.
    const pairs = FEATURES.flatMap((a, i) =>
      FEATURES.slice(i + 1)
        .filter(b =>
          isPossible(a, b, where === 'same' ? 'same' : 'first around')
        )
        .map(b => [a, b])
    );
    console.log(
      where === 'same' ? 'In the same component' : 'Next to each other'
    );
    for (const situation of SITUATIONS) {
      const get = ([a, b]) => total[`${situation}|${a}|${b}|${where}`] ?? 0;
      const missing = pairs.filter(
        pair =>
          get(pair) === 0 &&
          // That takes an update.
          !(
            situation === 'only data arrives' &&
            pair.includes('first read later')
          )
      );
      const rare = pairs.filter(pair => get(pair) > 0 && get(pair) < 10);
      console.log(
        `  ${situation}: ${missing.length} of ${pairs.length} never, ` +
          `${rare.length} in fewer than 10 apps`
      );
      if (process.env.LIST === 'missing') {
        missing.forEach(pair => console.log(`    ${pair.join(' + ')}`));
      }
    }
  }
  if (process.env.JSON) {
    fs.writeFileSync(process.env.JSON, JSON.stringify({total, bySearch}));
  }
}

if (process.argv[2] === '--part') {
  process.once('message', async part => {
    process.send(await countPart(part), () => process.exit(0));
  });
} else {
  main(process.argv.slice(2));
}

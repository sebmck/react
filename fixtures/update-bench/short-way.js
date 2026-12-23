'use strict';

// Says how often an update works without fibers, why it doesn't, and how much was compared
// in vain. It needs a build with the counters of short-way-counters.js. See the README.
//
//   PACKAGES=/tmp/packages node short-way.js <build> [--json <file>]
//
// For the four apps of library-apps, and for each case of small.js. It has no times.

const fs = require('fs');
const {
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
} = require('./builds');
const {APPS, bundleApp, getCSS, withApp, runAction} = require('./library-apps');

const {PACKAGES} = process.env;
const args = process.argv.slice(2);
const [buildFolder] = args;
const jsonFile = args[1] === '--json' ? args[2] : null;
// The first two times, and later ones. An even and an odd one leave an app as it was.
const PARTS = [
  ['first 2 times', 0, 2],
  ['times 7 to 10', 6, 4],
];

// React asks again each time that a paused transition goes on.
const NO_UPDATE = 'no update, a render goes on';

const readCounts = () => {
  const {tries, notStarted} = window.__shortWay;
  return JSON.parse(JSON.stringify({tries, notStarted}));
};

function summarize({tries, notStarted}) {
  const result = {
    updates: 0,
    worked: 0,
    gaveUp: 0,
    notStarted: 0,
    nodes: 0,
    inVain: 0,
  };
  for (const [reason, times] of Object.entries(notStarted)) {
    if (reason !== NO_UPDATE) {
      result.updates += times;
      result.notStarted += times;
    }
  }
  for (const [key, {times, nodes}] of Object.entries(tries)) {
    const didWork = key.endsWith('| worked');
    result.nodes += nodes;
    result.inVain += didWork ? 0 : nodes;
    if (!key.startsWith('child')) {
      result.updates += times;
      result[didWork ? 'worked' : 'gaveUp'] += times;
    }
  }
  return result;
}

function add(sum, {tries, notStarted}) {
  for (const [reason, times] of Object.entries(notStarted)) {
    sum.notStarted[reason] = (sum.notStarted[reason] || 0) + times;
  }
  for (const [key, counts] of Object.entries(tries)) {
    const all = (sum.tries[key] ??= {
      times: 0,
      nodes: 0,
      entries: 0,
      renders: 0,
    });
    for (const name in counts) {
      all[name] += counts[name];
    }
  }
}

const describe = ({updates, worked, gaveUp, notStarted, nodes, inVain}) =>
  `${updates} updates: ${worked} worked, ${gaveUp} gave up, ${notStarted} didn't start; ` +
  `${inVain} of ${nodes} compared in vain`;

function printReasons({tries, notStarted}) {
  for (const [reason, times] of Object.entries(notStarted).sort(
    (a, b) => b[1] - a[1]
  )) {
    console.log(
      reason === NO_UPDATE
        ? `  ${reason}: ${times}`
        : `  didn't start, ${reason}: ${times}`
    );
  }
  for (const [key, {times, nodes}] of Object.entries(tries).sort(
    (a, b) => b[1].nodes - a[1].nodes
  )) {
    if (!key.endsWith('| worked')) {
      console.log(`  gave up, ${key}: ${times} times, ${nodes} compared`);
    }
  }
}

async function countApps(build, result) {
  const sums = PARTS.map(() => ({tries: {}, notStarted: {}}));
  for (const app of APPS) {
    const {text} = await bundleApp(build, app);
    await withApp(text, getCSS(app), async page => {
      const actions = await page.evaluate(() => window.actionNames);
      for (const action of actions) {
        let done = 0;
        for (const [i, [part, from, times]] of PARTS.entries()) {
          if (from > done) {
            await runAction(page, action, done, from - done);
          }
          done = from + times;
          await page.evaluate(() => window.__shortWay.reset());
          await runAction(page, action, from, times);
          const counts = await page.evaluate(readCounts);
          result[`${app}, ${action}, ${part}`] = summarize(counts);
          add(sums[i], counts);
          console.log(
            `${app}, ${action}, ${part}: ${describe(summarize(counts))}`
          );
        }
      }
    });
  }
  sums.forEach((sum, i) => {
    console.log(`\nAll apps, ${PARTS[i][0]}: ${describe(summarize(sum))}`);
    printReasons(sum);
    result[`all apps, ${PARTS[i][0]}`] = {...summarize(sum), reasons: sum};
  });
}

async function countSmallCases(build, result) {
  const {text: script} = await bundleWithBuild(build, 'src/small-app.js');
  const names = await withNewPage(script, page =>
    page.evaluate(() => window.caseNames)
  );
  console.log('\nSmall cases that compare something in vain, for each update:');
  for (const name of names) {
    // The first ones are the same cases.
    if (name.includes(', the first ')) {
      continue;
    }
    const counts = await withNewPage(script, page =>
      page.evaluate(async it => {
        const {mark} = performance;
        let measured = null;
        performance.mark = (...rest) => {
          if (rest[0] === 'phase:measured') {
            window.__shortWay.reset();
          } else if (rest[0] === 'phase:after') {
            const {tries, notStarted} = window.__shortWay;
            measured = JSON.parse(JSON.stringify({tries, notStarted}));
          }
          return mark.apply(performance, rest);
        };
        await window.measureCase(it, 1);
        return measured;
      }, name)
    );
    result[name] = summarize(counts);
    const {updates, gaveUp, nodes, inVain} = summarize(counts);
    if (inVain > 0) {
      const each = count => (count / Math.max(updates, 1)).toFixed(1);
      console.log(
        `${name}: ${each(inVain)} of ${each(nodes)}, gave up in ${gaveUp} of ${updates}`
      );
    }
  }
}

withBrowser(async () => {
  const [build] = findBuilds([buildFolder]);
  const result = {};
  if (PACKAGES === undefined) {
    console.log('Without PACKAGES, it only counts the small cases.');
  } else {
    await countApps(build, result);
  }
  await countSmallCases(build, result);
  if (jsonFile !== null) {
    fs.writeFileSync(jsonFile, JSON.stringify(result, null, 1) + '\n');
  }
});

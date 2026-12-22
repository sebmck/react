'use strict';

// Prints what index.js saved:  node profile-apps/report.js [folder] [phase] [app/action ...]

const fs = require('fs');
const path = require('path');
const {TIMES} = require('./run');

const median = numbers =>
  [...numbers].sort((a, b) => a - b)[numbers.length >> 1];
const VERSIONS = ['a', 'b', 'a2'];
const toFileName = text => text.replace(/[^\w.]+/g, '-');

function readAll(folder) {
  const all = {};
  for (const file of fs.readdirSync(folder)) {
    const match = /^(counts|samples)-(.*)-(a|b|a2)-(\d+)\.json$/.exec(file);
    if (match) {
      const [, kind, action, version] = match;
      (((all[action] ??= {})[kind] ??= {})[version] ??= []).push(
        JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'))
      );
    }
  }
  return all;
}

// Adds up the rounds of the samples of one counter.
function addRounds(rounds, phase, counter) {
  const sum = {};
  const addTo = (target, source) => {
    for (const [key, value] of Object.entries(source)) {
      if (typeof value === 'number') {
        target[key] = (Object.hasOwn(target, key) ? target[key] : 0) + value;
      } else {
        addTo((target[key] ??= {}), value);
      }
    }
  };
  for (const {phases} of rounds) {
    addTo(sum, phases[phase]?.[counter] ?? {});
  }
  return sum;
}

function getCount(rounds, phase, name) {
  const values = rounds.flatMap(groups =>
    groups
      .map(group => group[phase]?.[name])
      .filter(value => value !== undefined)
  );
  return values.length === 0 ? NaN : median(values) / (TIMES[phase] ?? 1);
}

// How much of what the processor did is in the samples. If it's much less than all of
// it, the kernel left some out, and those that are missing aren't a random choice.
function getCaptured(rounds, sum, phase, counter, count) {
  const period = Number(process.env.PERIOD || 2000003);
  return (sum.total * period) / (count * (TIMES[phase] ?? 1) * rounds.length);
}

const COUNTERS = {
  instructions: 'instructions',
  cycles: 'cycles',
  'L2 fills': 'ls_refills_from_sys.ls_mabresp_lcl_l2',
};
const change = (a, b) =>
  `${b >= a ? '+' : ''}${((b / a - 1) * 100).toFixed(1)}%`;

function print(all, action, phase) {
  const {counts, samples} = all[action];
  console.log(`\n=== ${action}, ${phase}`);
  if (counts?.b) {
    for (const name of [
      'instructions',
      'cycles',
      'L1-dcache-load-misses',
      'ls_refills_from_sys.ls_mabresp_lcl_l2',
      'ls_refills_from_sys.ls_mabresp_lcl_dram',
      'branch-misses',
      'iTLB-load-misses',
      'ic_fw32_miss',
    ]) {
      const [a, b, a2] = VERSIONS.map(version =>
        getCount(counts[version] ?? [], phase, name)
      );
      console.log(
        `${name.padEnd(42)}${(a / 1e6).toFixed(3).padStart(10)}${(b / 1e6).toFixed(3).padStart(10)}  ${change(a, b)}  copy ${change(a, a2)}`
      );
    }
  }
  if (!samples?.b) {
    return;
  }
  for (const [label, counter] of Object.entries(COUNTERS)) {
    const sums = VERSIONS.map(version =>
      addRounds(samples[version] ?? [], phase, counter)
    );
    if (!sums[0].total || !sums[1].total) {
      continue;
    }
    // In millions for each action, from the exact count and the share of the samples.
    const totals = VERSIONS.map(version =>
      counts?.[version] ? getCount(counts[version], phase, counter) / 1e6 : 100
    );
    const table = (title, get, limit, minimum = 0) => {
      const names = new Set(
        sums.flatMap(sum => Object.keys(sum.total ? (get(sum) ?? {}) : {}))
      );
      const value = (name, i) =>
        sums[i].total
          ? ((get(sums[i])?.[name] ?? 0) / sums[i].total) * totals[i]
          : NaN;
      const rows = [...names].map(name => [
        name,
        value(name, 0),
        value(name, 1),
        value(name, 2),
      ]);
      rows.sort((x, y) => Math.max(y[1], y[2]) - Math.max(x[1], x[2]));
      console.log(`  ${title}`);
      for (const [name, a, b, a2] of rows.slice(0, limit)) {
        if (Math.max(a, b) >= minimum) {
          const share = (v, i) =>
            `${((v / totals[i]) * 100).toFixed(1)}%`.padStart(7);
          console.log(
            `    ${name.slice(0, 70).padEnd(70)}${a.toFixed(2).padStart(9)}${share(a, 0)}${b.toFixed(2).padStart(9)}${share(b, 1)}${a2.toFixed(2).padStart(9)}`
          );
        }
      }
    };
    console.log(
      `-- ${label}: ${totals.map(total => total.toFixed(1)).join(' / ')} million, ${sums.map(sum => sum.total).join(' / ')} samples`
    );
    if (counts?.b && counter !== COUNTERS['L2 fills']) {
      const captured = VERSIONS.map((version, i) =>
        getCaptured(
          samples[version] ?? [],
          sums[i],
          phase,
          counter,
          totals[i] * 1e6
        )
      );
      console.log(
        `   in the samples: ${captured.map(share => `${(share * 100).toFixed(0)}%`).join(' / ')}`
      );
      if (captured.some(share => share < 0.8)) {
        console.log('   Too many are missing. Set a higher PERIOD.');
      }
    }
    table('everything', sum => sum.what, 14);
    if (process.env.SHORT !== '1') {
      table('parts of React', sum => sum.parts, 14);
      if (counter === 'instructions') {
        table('tiers of React', sum => sum.tiers.React, 8);
        table('during', sum => sum.forced, 10);
        table('events', sum => sum.events, 8);
        table(
          'functions of React, with what they call in the browser',
          sum => sum.withCalls.React,
          40
        );
        table('app', sum => sum.withCalls.app, 8);
        table('built-in', sum => sum.self.builtin, 16);
        table(
          'built-in functions that React calls',
          sum => sum.builtinsOfReact,
          24
        );
      }
    }
  }
}

module.exports = {readAll, addRounds, getCount, print};

if (require.main === module) {
  const [folder = '/tmp/profile-apps', phase = 'warm', ...only] =
    process.argv.slice(2);
  const all = readAll(folder);
  for (const action of Object.keys(all)) {
    if (only.length === 0 || only.map(toFileName).includes(action)) {
      print(all, action, phase);
    }
  }
}

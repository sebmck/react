'use strict';

// Checks that every number of a release was measured with that release, in each browser, and
// says what got slower.
//
//   RESULTS=/tmp/numbers/<release> yarn small /tmp/today /tmp/last /tmp/release
//   node check-numbers.js /tmp/numbers/<release> <commit> [/tmp/numbers/<release before>]
//
// With RESULTS=<folder>, each benchmark writes a file there for itself and its browser. The
// first build is React today, and the last one is the release. Copies of the first one say how
// much the same build differs from itself.
//
// These benchmarks have to be there. There's no list of their cases to keep up to date. A case is expected in each browser as soon as
// one of them has it, or the release before had it. So a case can't disappear when it's slow, and
// one that only runs in Chromium shows up. If that's how it has to be, write the reason into
// check-numbers-exceptions.json, for `<script>: <case>, in <browser>`. A * stands for anything.
//
// It exits with 1 if a number is missing or from another version, and prints the text for the
// release notes. Nobody chooses what's in it.

const fs = require('fs');
const path = require('path');
const exceptions = require('./check-numbers-exceptions.json');
const {getMedian} = require('./builds');

const SCRIPTS = [
  'small',
  'updates',
  'list-operations',
  'lists',
  'rows',
  'first-mount',
  'hydration',
  'interruptions',
  'responsiveness',
  'scenarios',
  'memory',
  'size',
];
const BROWSERS = ['chromium', 'firefox', 'webkit'];
// Runs of the same build differ by about this much, also if the copy happened to be closer.
const MIN_NOISE = 0.03;
// If it differs more from itself, something else was running, and the number says nothing.
const MAX_NOISE = 0.1;

function readFolder(folder) {
  // For each `<script>: <case>`, the numbers of each browser.
  const cases = new Map();
  for (const file of fs.readdirSync(folder)) {
    if (!file.endsWith('.json')) {
      continue;
    }
    const {script, browser, builds, runs} = JSON.parse(
      fs.readFileSync(path.join(folder, file), 'utf8')
    );
    const [today] = builds;
    const isCopy = ({root}) => root === today.root;
    const ours = builds.filter(build => !isCopy(build)).pop();
    if (ours === undefined) {
      throw new Error(`${file} only has React today.`);
    }
    const copies = builds.slice(1).filter(isCopy);
    for (const [name, ofBuilds] of Object.entries(runs)) {
      const getRatio = build =>
        getMedian(ofBuilds[build.name]) / getMedian(ofBuilds[today.name]);
      if (name === 'browser') {
        // Its version.
        continue;
      }
      const id = `${script}: ${name}`;
      if (!cases.has(id)) {
        cases.set(id, {id, browsers: new Map()});
      }
      cases.get(id).browsers.set(browser, {
        commit: ours.commit,
        ratio: getRatio(ours),
        noise: Math.max(
          MIN_NOISE,
          ...copies.map(copy => Math.abs(getRatio(copy) - 1))
        ),
        hasCopy: copies.length > 0,
        today: getMedian(ofBuilds[today.name]),
        ours: getMedian(ofBuilds[ours.name]),
      });
    }
  }
  return cases;
}

const patterns = Object.entries(exceptions).map(([pattern, reason]) => [
  new RegExp(
    `^${pattern
      .split('*')
      .map(text => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`
  ),
  reason,
]);
const findException = (id, browser) =>
  patterns.find(([pattern]) => pattern.test(`${id}, in ${browser}`))?.[1];

const formatRatio = (id, ratio) => {
  const [more, less] = /^(size|memory):/.test(id)
    ? ['larger', 'smaller']
    : ['slower', 'faster'];
  return ratio > 1
    ? `${Math.round((ratio - 1) * 100)}% ${more}`
    : `${Math.round((1 - ratio) * 100)}% ${less}`;
};

// Otherwise it was too short for the clock, or for what the empty page takes.
const isNumber = ({ratio}) => Number.isFinite(ratio) && ratio > 0;

function printTable(title, rows, columns) {
  console.log(`\n**${title}**\n`);
  if (rows.length === 0) {
    console.log('Nothing.');
    return;
  }
  console.log(
    `| ${columns.join(' | ')} |\n|${' --- |'.repeat(columns.length)}`
  );
  rows.forEach(row => console.log(`| ${row.join(' | ')} |`));
}

function main() {
  const [folder, commit, lastFolder] = process.argv.slice(2);
  if (commit === undefined) {
    console.error(
      'Usage: node check-numbers.js <results> <commit> [results before]'
    );
    process.exit(2);
  }
  const now = readFolder(folder);
  const last = lastFolder === undefined ? new Map() : readFolder(lastFolder);

  const missing = [];
  const old = [];
  const allowed = new Map();
  const slowerThanLast = [];
  const slowerThanToday = [];
  const counts = Object.fromEntries(
    BROWSERS.map(browser => [
      browser,
      {slower: 0, faster: 0, same: 0, unclear: 0},
    ])
  );
  const unclear = [];
  let withoutCopy = 0;

  const names = new Map([...last, ...now]);
  for (const script of SCRIPTS) {
    if (![...names.keys()].some(id => id.startsWith(`${script}: `))) {
      // Without any case, nobody knows which ones it has.
      names.set(`${script}: everything`, {id: `${script}: everything`});
    }
  }

  for (const {id} of names.values()) {
    for (const browser of BROWSERS) {
      const result = now.get(id)?.browsers.get(browser);
      if (result === undefined) {
        const reason = findException(id, browser);
        if (reason === undefined) {
          missing.push([id, browser]);
        } else {
          allowed.set(reason, (allowed.get(reason) ?? 0) + 1);
        }
        continue;
      }
      if (!result.commit?.startsWith(commit)) {
        old.push([id, browser, result.commit ?? 'unknown']);
        continue;
      }
      withoutCopy += result.hasCopy ? 0 : 1;
      if (!isNumber(result)) {
        missing.push([id, `${browser}, too short for its clock`]);
        continue;
      }
      const {ratio, noise} = result;
      if (noise > MAX_NOISE) {
        missing.push([
          id,
          `${browser}, the same build differed from itself by ${Math.round(noise * 100)}%`,
        ]);
        continue;
      }
      const kind =
        ratio > 1 + noise
          ? 'slower'
          : ratio < 1 - noise
            ? 'faster'
            : Math.abs(ratio - 1) > MIN_NOISE
              ? 'unclear'
              : 'same';
      counts[browser][kind]++;
      if (kind === 'slower') {
        slowerThanToday.push({
          ratio,
          row: [id, browser, formatRatio(id, ratio)],
        });
      }
      if (kind === 'unclear') {
        unclear.push([
          id,
          browser,
          formatRatio(id, ratio),
          `${Math.round(noise * 100)}%`,
        ]);
      }
      const before = last.get(id)?.browsers.get(browser);
      if (
        before !== undefined &&
        isNumber(before) &&
        before.noise <= MAX_NOISE
      ) {
        const change = ratio / before.ratio;
        if (change > 1 + noise + before.noise) {
          slowerThanLast.push({
            ratio: change,
            row: [
              id,
              browser,
              formatRatio(id, change),
              formatRatio(id, before.ratio),
              formatRatio(id, ratio),
            ],
          });
        }
      }
    }
  }

  const sortRows = rows =>
    rows.sort((a, b) => b.ratio - a.ratio).map(({row}) => row);
  if (lastFolder !== undefined) {
    printTable(
      'What got slower or larger since the last release',
      sortRows(slowerThanLast),
      [
        'What',
        'Browser',
        'Now',
        'Before, compared to React today',
        'Now, compared to React today',
      ]
    );
  }
  printTable(
    'What’s slower or larger than with React today',
    sortRows(slowerThanToday),
    ['What', 'Browser', 'Compared to React today']
  );
  printTable(
    'In each browser',
    BROWSERS.map(browser => {
      const {slower, faster, same, unclear: other} = counts[browser];
      return [browser, slower, faster, same, other];
    }),
    ['Browser', 'Slower', 'Faster', 'About the same', 'Unclear']
  );
  if (unclear.length > 0) {
    printTable(
      'Unclear, because the same build differed from itself as much',
      unclear,
      [
        'What',
        'Browser',
        'Compared to React today',
        'React today compared to itself',
      ]
    );
  }
  if (allowed.size > 0) {
    printTable(
      'Not measured, with a reason',
      [...allowed],
      ['Why', 'How many numbers']
    );
  }
  if (withoutCopy > 0) {
    console.log(
      `\n${withoutCopy} numbers have no second run of React today, so a difference ` +
        `of more than ${MIN_NOISE * 100}% counts there.`
    );
  }
  if (old.length > 0) {
    printTable('Measured with another version', old, [
      'What',
      'Browser',
      'Version',
    ]);
  }
  if (missing.length > 0) {
    printTable('Not measured', missing, ['What', 'Browser']);
  }
  console.log(
    missing.length + old.length > 0
      ? `\n${missing.length} numbers are missing, and ${old.length} are from another version.`
      : '\nEvery number is from this release.'
  );
  process.exitCode = missing.length + old.length > 0 ? 1 : 0;
}

main();

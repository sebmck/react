'use strict';

// Measures how far React is from the least that's needed, and writes the section about it in
// BRANCH_PERFORMANCE.md, for each release:
//
//   node floor-report.js names <folder> <commit of React today> <commit of this branch>
//   node floor-report.js measure <folder> <build of React today> <build of this branch>
//   node floor-report.js write <folder> --label "release 20" --commit e3aeae89e4
//
// `names` needs both commits, and `measure` doesn't, so it can run on another machine. That
// needs Linux, `perf`, builds with SERVER=1, and an hour with nothing else on it. If it's stopped, it goes on with
// what's missing. `write` changes the text between the comments in the guide, and makes the
// files for the pictures in <folder>/shots. The charts that draw them aren't public. CHARTS is
// the name of their package.
//
//   ROUNDS=15        For each time. The first click runs twice as often, because it differs more.
//   PROFILES=4       Browsers for each profile.

const {execFileSync} = require('child_process');
const fs = require('fs');
const path = require('path');
const {getParts} = require('./profile-apps/names');

const ROUNDS = Number(process.env.ROUNDS || 15);
const PROFILES = process.env.PROFILES || '4';
const BY_HAND = path.join(__dirname, 'by-hand');
const CHARTS = process.env.CHARTS || 'charts';
const GUIDE = path.join(__dirname, '../../BRANCH_PERFORMANCE.md');
const BROWSERS = {
  chromium: 'Chromium',
  firefox: 'Firefox',
  webkit: "Safari's engine",
};
// Fewer than this share of the rounds that agree could be chance.
const CLEAR_SHARE = 0.8;

const CASES = [
  {
    name: '40 nested components, after many updates',
    file: 'small',
    key: '40 components inside of each other, after 40,000 times',
    unit: 'µs',
  },
  {
    name: 'One element, its first 500 updates',
    file: 'small',
    key: 'one element, flushSync, the first 500 times',
    unit: 'µs',
  },
  {
    name: 'One element, after many updates',
    file: 'small',
    key: 'one element, flushSync, after 40,000 times',
    unit: 'µs',
  },
  {
    name: 'First click while a page opens',
    file: 'click',
    key: 'First click while a page opens, done',
    unit: 'ms',
  },
  {
    name: 'Create 1,000 rows, until React is done',
    file: 'rows',
    key: 'create 1,000 rows, until React is done',
    unit: 'ms',
  },
  {
    name: 'Create 1,000 rows, until the page is laid out',
    file: 'rows',
    key: 'create 1,000 rows, until the page is laid out',
    unit: 'ms',
  },
];

const PICTURES = [
  {
    file: 'floor-first-click',
    title: 'The first click while a page opens',
    subtitle: 'Chromium, bundled with Vite 8’s bundler, until React is done',
    detail: 'Chromium',
    browser: 'chromium',
    profile: 'first click',
    timed: 3,
    times: 1,
  },
  {
    file: 'floor-40-nested-firefox',
    title: 'Updating 40 nested components 1,000 times',
    subtitle: 'Firefox, after 40,000 updates',
    detail: 'Firefox',
    browser: 'firefox',
    profile: '40 nested components',
    timed: 0,
    times: 1000,
  },
  {
    file: 'floor-one-element',
    title: 'Changing one element 1,000 times',
    subtitle: 'Chromium, after 40,000 updates',
    detail: 'Chromium',
    browser: 'chromium',
    profile: 'one element',
    timed: 2,
    times: 1000,
  },
  {
    file: 'floor-1000-rows',
    title: 'Creating 1,000 rows',
    subtitle: 'Chromium, until the page is laid out',
    detail: 'Chromium, with the layout',
    browser: 'chromium',
    profile: 'create 1,000 rows',
    timed: 5,
    times: 1,
  },
];

const read = (folder, name) =>
  JSON.parse(fs.readFileSync(path.join(folder, `${name}.json`), 'utf8'));

function getMedian(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function measure(folder, today, ours) {
  const names = [today, ours].map(build => path.basename(build));
  fs.writeFileSync(
    path.join(folder, 'builds.json'),
    JSON.stringify({names, rounds: ROUNDS})
  );
  const run = (name, script, args, env) => {
    const file = path.resolve(folder, `${name}.json`);
    if (fs.existsSync(file)) {
      return;
    }
    console.log(`${new Date().toISOString().slice(11, 19)} ${name}`);
    // Some write their file after each case, so a new one isn't complete.
    const unfinished = `${file}.part`;
    fs.writeFileSync(
      path.resolve(folder, `${name}.txt`),
      execFileSync(process.execPath, [path.join(__dirname, script), ...args], {
        encoding: 'utf8',
        env: {...process.env, ROUNDS: String(ROUNDS), ...env, JSON: unfinished},
        maxBuffer: 2 ** 28,
      })
    );
    fs.renameSync(unfinished, file);
  };
  const builds = [today, ours, BY_HAND];
  for (const browser of Object.keys(BROWSERS)) {
    const env = {BROWSER: browser};
    const only = [
      '--only',
      'one element, flushSync',
      '40 components inside of each other, after',
    ];
    run(`${browser}-small`, 'small.js', [...builds, ...only], env);
    run(
      `${browser}-rows`,
      'list-operations.js',
      [...builds, '--only', 'create 1,000 rows'],
      env
    );
    run(
      `${browser}-click`,
      'scenarios.js',
      [...builds, '--only', 'first-click'],
      {...env, ROUNDS: String(2 * ROUNDS)}
    );
  }
  run('trace', 'trace-start.js', builds, {});
  run('features', 'compiled-features.js', [today, ours], {
    PARTS: path.resolve(folder, 'files.json'),
  });
  for (const browser of ['chromium', 'firefox']) {
    const cases = PICTURES.filter(it => it.browser === browser).map(
      ({profile}) => profile
    );
    run(`${browser}-profile`, 'floor.js', [...builds, '--only', ...cases], {
      BROWSER: browser,
      ROUNDS: PROFILES,
      PARTS: path.resolve(folder, 'parts.json'),
      OUTPUT: path.resolve(folder, 'raw'),
    });
  }
}

// The times of a case in one browser, for each version.
function getTimes(folder, browser, {file, key}) {
  const [today, ours] = read(folder, 'builds').names;
  const all = read(folder, `${browser}-${file}`)[key];
  return {today: all[today], ours: all[ours], byHand: all['by-hand']};
}

// How ours is, next to React today. The rounds ran right after each other.
function compare({today, ours}) {
  const share = ours.filter((time, i) => time < today[i]).length / ours.length;
  const slower = ours.filter((time, i) => time > today[i]).length / ours.length;
  return share >= CLEAR_SHARE ? '🟢' : slower >= CLEAR_SHARE ? '🔴' : '⚪';
}

const format = value =>
  value >= 100
    ? value.toFixed(0)
    : value.toFixed(value >= 10 ? 1 : 2).replace(/\.?0+$/, '');
const formatRatio = ratio => `${ratio.toFixed(ratio >= 9.95 ? 0 : 1)}x`;

function getTable(folder) {
  const rows = CASES.map(it => {
    const cells = Object.keys(BROWSERS).map(browser => {
      const times = getTimes(folder, browser, it);
      const scale = it.unit === 'µs' ? 1000 : 1;
      const [byHand, ours, today] = [times.byHand, times.ours, times.today].map(
        list => getMedian(list) * scale
      );
      const ratio = ours / byHand;
      const mark = ratio > 1.05 ? '🔴' : '🟢';
      return {
        ratio,
        text:
          `${mark} **${formatRatio(ratio)}**: ${format(byHand)} → ${format(ours)} ${it.unit} ` +
          `(${compare(times)} ${format(today)})`,
      };
    });
    return {
      worst: Math.max(...cells.map(({ratio}) => ratio)),
      text: `| ${it.name} | ${cells.map(({text}) => text).join(' | ')} |`,
    };
  });
  return [
    `| | ${Object.values(BROWSERS).join(' | ')} |`,
    '| --- | --- | --- | --- |',
    ...rows.sort((a, b) => b.worst - a.worst).map(({text}) => text),
  ].join('\n');
}

// What trace-start.js calls it, in fewer words.
const STEPS = [
  ["Run code, React's and the app's", ['running code']],
  [
    'Wait for the script, which another thread reads',
    ['nothing on the main thread'],
  ],
  [
    "Compile functions when they're called",
    [
      'parsing with the script',
      'parsing functions when called',
      'bytecode',
      'around compiling a function',
      'taking over from other threads',
    ],
  ],
  ['Collect garbage', ['collecting garbage']],
  ['Make code faster that runs often', ['faster code']],
];

function getClick(folder) {
  const {runs} = read(folder, 'trace');
  const get = (version, names) =>
    getMedian(
      runs[version].map(run =>
        names.reduce((sum, name) => sum + (run[name] ?? 0), 0)
      )
    );
  const row = (label, names, isTotal) => {
    const [today, ours, byHand] = [0, 1, 2].map(i => get(i, names));
    const change = ours - today;
    const isSame = Math.abs(change) < 0.05;
    const mark = change > 0.5 ? '🔴' : change < -0.5 ? '🟢' : '⚪';
    const cells = [
      label,
      ...[byHand, ours, today].map(ms => `${ms.toFixed(1)} ms`),
      isSame
        ? '⚪ The same'
        : `${mark} ${change > 0 ? '+' : ''}${change.toFixed(1)} ms`,
    ];
    return `| ${cells.map(cell => (isTotal ? `**${cell}**` : cell)).join(' | ')} |`;
  };
  const counted = ['(functions compiled when called)'];
  const [today, ours, byHand] = [0, 1, 2].map(i => get(i, counted));
  return {
    today,
    ours,
    done: [0, 1].map(i => get(i, ['done'])),
    compiling: [0, 1].map(i => get(i, STEPS[2][1])),
    table: [
      '| | By hand | This branch | React today | |',
      '| --- | --- | --- | --- | --- |',
      ...STEPS.map(([label, names]) => row(label, names)),
      row('All of it', ['done'], true),
      `| Functions that are compiled | ${byHand} | ${ours} | ${today} | ` +
        `${ours > today ? '🔴 +' : '🟢 '}${ours - today} |`,
    ].join('\n'),
  };
}

function getFeatures(folder) {
  const {result} = read(folder, 'features');
  const isUsed = ({builds}) => builds.some(({count}) => count > 0);
  const ms = value => `${value.toFixed(1)} ms`;
  const row = (name, [today, ours]) => {
    const change = ours.compiling - today.compiling;
    const mark = change >= 0.1 ? '🔴 +' : change <= -0.1 ? '🟢 ' : '⚪ ';
    return (
      `| ${name} | ${ours.count}, ${ms(ours.compiling)} | ` +
      `${today.count === 0 ? '–' : `${today.count}, ${ms(today.compiling)}`} | ` +
      `${mark}${mark === '⚪ ' ? 'About the same' : ms(change)} |`
    );
  };
  const add = list =>
    [0, 1].map(i => ({
      count: list.reduce((sum, {builds}) => sum + builds[i].count, 0),
      compiling: list.reduce((sum, {builds}) => sum + builds[i].compiling, 0),
    }));
  const features = result.filter(it => isUsed(it) && it.name !== 'The app');
  return [
    '| | This branch | React today | |',
    '| --- | --- | --- | --- |',
    ...features.map(({name, builds}) => row(name, builds)),
    row('**All of React**', add(features)),
  ].join('\n');
}

// How long each kind of work in a case takes, as long in all as it was without a profiler.
function getStacks(folder, picture) {
  const {versions, results} = read(folder, `${picture.browser}-profile`);
  const [today, ours] = read(folder, 'builds').names;
  const times = getTimes(folder, picture.browser, CASES[picture.timed]);
  const trace = read(folder, 'trace').runs;
  return [
    [today, times.today],
    [ours, times.ours],
    ['by-hand', times.byHand],
  ].map(([name, list], i) => {
    const time = getMedian(list) * picture.times;
    // A profile of the main thread has nothing while that waits for the script.
    const waiting =
      picture.timed === 3
        ? (time *
            getMedian(trace[i].map(run => run['nothing on the main thread']))) /
          getMedian(trace[i].map(run => run.done))
        : 0;
    const {stacks} = results[picture.profile][versions.indexOf(name)];
    const total = Object.values(stacks).reduce((sum, value) => sum + value, 0);
    const kinds = new Map();
    const add = (kind, name_, value) => {
      const functions = kinds.get(kind) ?? new Map();
      kinds.set(kind, functions);
      functions.set(name_, (functions.get(name_) ?? 0) + value);
    };
    for (const [stack, value] of Object.entries(stacks)) {
      const names = stack.split(';');
      const kind = names.pop().slice(1, -1);
      add(
        kind,
        names.findLast(it => it !== '(anonymous)') ?? 'around it',
        (value / total) * (time - waiting)
      );
    }
    if (waiting > 0) {
      add('Waiting for the script', 'another thread reads it', waiting);
    }
    return {time, runs: list.map(ms => ms * picture.times), kinds};
  });
}

const sum = functions =>
  [...functions.values()].reduce((total, value) => total + value, 0);

// Two rows: the kinds of work, and the functions in them. Small ones are one bar.
function createProfiles(versions) {
  const large = new Set(
    versions.flatMap(({kinds, time}) =>
      [...kinds].flatMap(([kind, functions]) =>
        [...functions]
          .filter(([, value]) => value > time * 0.012)
          .map(([name]) => `${kind};${name}`)
      )
    )
  );
  return versions.map(({kinds, time}) => {
    const frames = [];
    let start = 0;
    for (const [kind, functions] of [...kinds].sort(
      (a, b) => sum(b[1]) - sum(a[1])
    )) {
      const total = sum(functions);
      if (total < time * 0.001) {
        continue;
      }
      const parent = frames.length;
      frames.push({
        fn: kind.replace('The browser: ', ''),
        start,
        end: start + total,
        depth: 0,
        parent: null,
      });
      let at = start;
      let rest = 0;
      for (const [fn, value] of [...functions].sort((a, b) => b[1] - a[1])) {
        if (large.has(`${kind};${fn}`)) {
          frames.push({fn, start: at, end: at + value, depth: 1, parent});
          at += value;
        } else {
          rest += value;
        }
      }
      if (rest > 0) {
        frames.push({
          fn: 'smaller ones',
          start: at,
          end: at + rest,
          depth: 1,
          parent,
        });
      }
      start += total;
    }
    return {frames};
  });
}

const BAR_PARTS = [
  [
    'React',
    'pink',
    /^(Creating elements|Scheduling|Events|Rendering|Comparing|Committing|React's|Calling)/,
  ],
  ["The app's components", 'blue', /^The app/],
  [
    'Compiling, slow code, garbage',
    'orange',
    /^(The engine|Compiling|Collecting)/,
  ],
  ['Waiting for the script', 'yellow', /^Waiting/],
  ['The browser', 'gray', /^The browser/],
];

function writePictures(folder) {
  const shots = path.resolve(folder, 'shots');
  fs.rmSync(shots, {recursive: true, force: true});
  fs.mkdirSync(shots, {recursive: true});
  const write = (file, data, code) => {
    fs.writeFileSync(path.join(shots, `${file}.json`), JSON.stringify(data));
    fs.writeFileSync(
      path.join(shots, `${file}.tsx`),
      `import {defineGraphShot} from "${CHARTS}/graph-shots/defineGraphShot.ts";\n` +
        `import raw from ${JSON.stringify(path.join(shots, `${file}.json`))};\n${code}`
    );
  };
  const text = JSON.stringify;
  const bars = [];
  for (const picture of PICTURES) {
    const [today, ours, byHand] = getStacks(folder, picture);
    const [before, after] = createProfiles([today, ours]);
    write(
      picture.file,
      {before, after, amounts: [today.runs, ours.runs]},
      `import {FlameGraph} from "${CHARTS}/flame-graph/FlameGraph.tsx";

export default defineGraphShot({
  color: "violet",
  measure: "time",
  title: ${text(picture.title)},
  subtitle: ${text(picture.subtitle)},
  runs: ["React today", "This branch"],
  format: (ms) => \`\${ms.toFixed(1)} ms\`,
  amounts: raw.amounts as never,
  comparison: <FlameGraph label=${text(picture.title)} profile={raw.after} previous={raw.before} initialIcicle />,
});
`
    );
    const versions = [byHand, today, ours];
    bars.push({
      name: picture.title,
      detail: picture.detail,
      amounts: versions.map(({time}) => time),
      parts: versions.map(({kinds}) =>
        BAR_PARTS.map(([, , pattern]) =>
          [...kinds]
            .filter(([kind]) => pattern.test(kind))
            .reduce((total, [, functions]) => total + sum(functions), 0)
        )
      ),
    });
  }
  write(
    'floor-parts',
    bars,
    `
export default defineGraphShot({
  measure: "time",
  title: "How far from the floor",
  subtitle: "At the right: this branch compared with the least that has to happen, written by hand",
  runs: ["By hand", "React today", "This branch"],
  format: (ms) => \`\${ms.toFixed(1)} ms\`,
  parts: ${text(BAR_PARTS.map(([name, color]) => ({name, color})))},
  results: raw as never,
});
`
  );
}

const showPicture = (file, alt) => `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/${file}-dark.png">
  <img alt="${alt}" src="branch-graphs/${file}-light.png">
</picture>`;

function describeChange(folder, picture) {
  const times = getTimes(folder, picture.browser, CASES[picture.timed]);
  const ratio = getMedian(times.ours) / getMedian(times.today);
  return compare(times) === '⚪'
    ? 'No clear difference to React today'
    : ratio > 1
      ? `This branch takes ${ratio.toFixed(2)} times as long as React today`
      : `This branch is ${(1 / ratio).toFixed(2)} times as fast as React today`;
}

function writeSection(folder, {label, commit}) {
  const guide = fs.readFileSync(GUIDE, 'utf8');
  const [start, end] = ['<!-- floor -->', '<!-- /floor -->'];
  if (!guide.includes(start) || !guide.includes(end)) {
    throw new Error(`The guide needs ${start} and ${end} around the section.`);
  }
  const click = getClick(folder);
  const {rounds} = read(folder, 'builds');
  const extra = click.done[1] - click.done[0];
  const compiling = click.compiling[1] - click.compiling[0];
  const share = Math.round((compiling / extra) * 100);
  const section = `## How far from the floor

Two versions of React only show which one is faster, and not how much is left. So we wrote by hand the least that has to happen: call the app's own components once, and make exactly the same changes to the page, without React. We call that the floor.

This is how much longer this branch takes than that, worst first. Each cell has the times by hand → this branch, and React today in parentheses:

${getTable(folder)}

The mark in front is about the floor. The one in the parentheses is about React today: 🟢 this branch is faster, 🔴 it's slower, and ⚪ is unclear, because fewer than ${CLEAR_SHARE * 100}% of the runs agree.

This is what the time goes into, with the case that people notice most on top. "Slower" at the right is this branch against the floor, not against React today:

${showPicture(
  'floor-parts',
  'Four cases, by hand, with React today and with this branch, split into React, the app, compiling, waiting and the browser'
)}

**What the floor is, and what it isn't**

- **It does the same.** It runs in the same benchmarks as both versions of React, and they check that the page ends up the same.
- **Nobody can reach it.** It knows in advance what will change. React has to find that out, and has to be able to stop, go on, and handle errors.
- **40 nested components are flattering.** By hand, it's a loop that only ever calls one component, and browsers make that much faster than anything that has to work for all components. So that line looks worse than it is.
- **For the first click, it still calls 762 components once,** because each could have read something else than on the server. It leaves out the 40 of the comments, which React also only starts after the click.

### Where the first click goes

From adding the script to the page until the click has changed it, in Chromium and with Vite 8's bundler. It has about 1,800 elements and comes from a server:

${click.table}

Each line is a median of its own, so they don't add up exactly. Recording also makes everything slower, so these times are longer than in the table above.${
    extra > 0.5 && compiling > 0
      ? ` **Compiling is about ${share}% of our extra time.** We call ${click.ours - click.today} more functions.`
      : ''
  }

**Which features those functions belong to,** with how many are compiled until the click is handled, and how long the browser needs for that:

**These are the most that a feature costs here, and not what an app would save without it.** Where the older parts take less than in React today, the new ones do their work. With one of those gone, that work would come back.

${getFeatures(folder)}

This only has what the browser says about each function. The work around that isn't in it, so it's less than in the table above. A function counts once, for the feature whose file it's in, also if others call it. What a feature costs to download isn't in here, and neither is reading the code of functions that never run.

<details>
<summary>The four cases as flame graphs, compared with React today</summary>

The first row is what kind of work it is, and the second which function it was for. Red takes longer than with React today, and blue less. Striped functions only exist in this branch, and that's most of them, because they have other names. So look at the first row first.

${PICTURES.map(picture =>
  showPicture(
    picture.file,
    `Flame graph: ${picture.title}, ${picture.detail}. ${describeChange(folder, picture)}`
  )
).join('\n\n')}

</details>

**How it's measured:** with ${label}, commit [\`${commit.slice(0, 7)}\`](https://github.com/sebmck/react/commit/${commit}), on Linux and not on the Mac that the other graphs are from. Each time is the median of ${rounds} runs, and of ${2 * rounds} for the first click. In the pictures, the length is that time, and how it's split comes from a profile. "Many updates" is after 40,000. Safari itself isn't measured, only its engine, and its clock only has whole milliseconds. \`floor-report.js\` writes this section, see [the README](fixtures/update-bench/README.md#how-far-it-is-from-the-floor).
`;
  fs.writeFileSync(
    GUIDE,
    guide.slice(0, guide.indexOf(start) + start.length) +
      `\n\n${section}\n` +
      guide.slice(guide.indexOf(end))
  );
}

function main() {
  const [command, folder, ...args] = process.argv.slice(2);
  if (folder === undefined) {
    console.error('Usage: node floor-report.js names|measure|write <folder> …');
    process.exit(2);
  }
  fs.mkdirSync(folder, {recursive: true});
  if (command === 'names') {
    const repository = path.join(__dirname, '../..');
    fs.writeFileSync(
      path.join(folder, 'parts.json'),
      JSON.stringify(args.map(commit => [...getParts(repository, [commit])]))
    );
    execFileSync(
      process.execPath,
      [path.join(__dirname, 'compiled-features.js')],
      {
        env: {
          ...process.env,
          COMMITS: args.join(),
          PARTS: path.resolve(folder, 'files.json'),
          PRINT_PARTS: '1',
        },
      }
    );
  } else if (command === 'measure') {
    measure(folder, ...args);
  } else {
    const get = name => args[args.indexOf(`--${name}`) + 1];
    writeSection(folder, {label: get('label'), commit: get('commit')});
    writePictures(folder);
  }
}

main();

'use strict';

// Makes random apps for as long as you want, with all of the searches or pages of a server, and
// saves what's wrong as small as possible.
//
//   node keep-searching.js <build> <folder for what it finds>
//
//   MINUTES=10            How long.
//   SEARCHES=moves,removals   Only these. The default is all of them.
//   SEARCHES=server       Pages of a server, like compare-server.js. RUNTIME=edge or browser
//                         uses other files than those for Node. The build needs them,
//                         with SERVER=all, and so does TODAY.
//   DEVELOPMENT=<build>   Also runs some apps with this development build: those that ran a
//                         part of React for the first time, and one of 20 others.
//   TODAY=<build>         Also compares these with React today.
//   JOBS=4                How many run at the same time.
//   STOP=1                Stops at the first thing that's wrong.
//   SEED=1                Other apps.
//   REPLAY=<file>         Runs a saved app again, and prints what's wrong with it. It
//                         exits with 3 if that's still the same. SHRINK=1 also makes
//                         it smaller once more.
//
// It looks for what's wrong without comparing two builds: a mistake in React's own tree, see
// src/check-tree.js, an error of React itself, an effect that isn't cleaned up, work that
// never ends, or what a search knows. Each kind is only reported once, also the next time with
// the same folder. To find out which commit it comes from:
//
//   node find-first-bad.js <file> <good commit>
//
// It also saves in never-ran.txt which parts of React no app needed. Varying the apps that ran
// something new didn't find a planted mistake sooner than only making new ones, so it doesn't.
//
// The build can be one that FAST=1 makes. It exits with 1 if it found something new.

const {fork} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {createRandom} = require('./src/compare-runs');
const {shrinkNumbers} = require('./src/random-numbers');
const {copyWithMarks} = require('./src/what-ran');

const MAX_SECONDS = 60;
// If it's already known that an app never ends.
const MAX_SECONDS_WHILE_SHRINKING = 5;
const MAX_NUMBERS = 3000;
const APPS_PER_PROCESS = 2000;
const NEVER_ENDS = 'It never ends';

// The same mistake has other names and numbers in another app.
const getKind = ({message}) =>
  message
    .split('\n')[0]
    .replace(/<[^>]*>/g, '<…>')
    .replace(/(effect|layout|insertion|ref|up:?|twice:) .*/, '$1 …')
    .replace(/(?<!#)\b\d+/g, 'N');

// Runs one app after the other in a process that's replaced if it hangs.
function createRunner(setup) {
  let child = null;
  let count = 0;
  const stop = () => {
    child?.removeAllListeners();
    child?.kill('SIGKILL');
    child = null;
  };
  const start = () =>
    new Promise((resolve, reject) => {
      count = 0;
      child = fork(path.join(__dirname, 'src/random-app-process.js'));
      child.once('message', () => {
        child.removeAllListeners();
        resolve();
      });
      child.once('exit', reject);
      child.send(setup);
    });
  return {
    stop,
    async run(task, maxSeconds = MAX_SECONDS) {
      if (count++ > APPS_PER_PROCESS) {
        stop();
      }
      if (child === null) {
        await start();
      }
      return new Promise(resolve => {
        // One timeout for all of it would also be over if both were paused for that long.
        let seconds = 0;
        const timer = setInterval(() => {
          if (++seconds > maxSeconds) {
            finish({wrong: [{step: 0, message: NEVER_ENDS}]});
            stop();
          }
        }, 1000);
        const finish = result => {
          clearInterval(timer);
          child?.removeAllListeners();
          resolve({numbers: task.app.numbers, found: [], ...result});
        };
        child.once('message', finish);
        child.once('exit', code => {
          child = null;
          finish({wrong: [{step: 0, message: `Node ended with ${code}`}]});
        });
        child.send(task);
      });
    },
  };
}

async function shrink(runner, task, kind) {
  const isKind = async numbers => {
    const {wrong} = await runner.run(
      {...task, app: {...task.app, numbers}},
      kind === NEVER_ENDS ? MAX_SECONDS_WHILE_SHRINKING : MAX_SECONDS
    );
    return wrong.some(entry => getKind(entry) === kind);
  };
  let {app} = task;
  // Not if it's only slow, or if something from an app before it was left.
  runner.stop();
  if (!(await isKind(app.numbers))) {
    return null;
  }
  const maxRuns = kind === NEVER_ENDS ? 200 : 3000;
  app = {
    ...app,
    numbers: await shrinkNumbers(app.numbers, isKind, maxRuns),
  };
  return {app, ...(await runner.run({...task, app, isVerbose: true}))};
}

function print({build, app, wrong, steps = [], details, isInToday}) {
  console.log(`${app.search}, ${build}: ${JSON.stringify(app)}`);
  if (isInToday) {
    console.log("  It's the same in React today.");
  }
  steps.forEach(({description, log}, i) => {
    console.log(`  ${i}. ${description}`);
    if (log.length > 0) {
      console.log(`       ${log.join(' | ')}`);
    }
  });
  wrong
    .slice(0, 5)
    .forEach(({step, message}) => console.log(`  Step ${step}: ${message}`));
  if (details) {
    console.log(details);
  }
}

function readApps(folder) {
  return fs
    .readdirSync(folder)
    .map(file => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')));
}

async function main(build, folder) {
  const {env} = process;
  const names =
    env.SEARCHES?.split(',') ??
    fs
      .readdirSync(path.join(__dirname, 'searches'))
      .filter(file => file.endsWith('.js') && file !== 'page.js')
      .map(file => path.basename(file, '.js'));
  const marked = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-searching-'));
  // Pages of a server. For another kind of server, it's another file of React.
  const isServer = names[0] === 'server';
  const runtime = env.RUNTIME || 'node';
  const points = copyWithMarks(
    path.resolve(build),
    marked,
    isServer
      ? [`react-dom-server.${runtime}`, 'react-dom-client']
      : ['react-dom-client']
  );
  const builds = {production: marked};
  for (const name of ['DEVELOPMENT', 'TODAY']) {
    if (env[name]) {
      builds[name.toLowerCase()] = path.resolve(env[name]);
    }
  }
  const setup = {builds, points, isServer};

  if (env.REPLAY) {
    const {
      app,
      build: which,
      isComparison,
      kind,
    } = JSON.parse(fs.readFileSync(env.REPLAY, 'utf8'));
    const runner = createRunner(setup);
    const task = {
      app,
      build: which,
      isComparison,
      isVerbose: true,
      maxRuns: 1000,
    };
    const result =
      (env.SHRINK === '1' &&
        (await shrink(runner, {...task, maxRuns: 60}, kind))) ||
      (await runner.run(task));
    runner.stop();
    if (env.SHRINK === '1') {
      const saved = {kind, build: which, isComparison, ...result};
      fs.writeFileSync(env.REPLAY, JSON.stringify({app, ...saved}));
    }
    fs.rmSync(marked, {recursive: true});
    print({...task, ...result});
    const isLeft = result.wrong.some(entry => getKind(entry) === kind);
    process.exitCode = isLeft ? 3 : 0;
    return;
  }

  const wrongFolder = path.join(folder, 'wrong');
  fs.mkdirSync(wrongFolder, {recursive: true});
  const known = new Set(readApps(wrongFolder).map(({kind}) => kind));
  const random = createRandom(Number(env.SEED || Date.now() % 1000000));
  const end = Date.now() + Number(env.MINUTES || 10) * 60000;
  const seen = new Set();
  let count = 0;
  let newKinds = 0;
  let isDone = false;

  const createApp = () => ({
    seed: 1 + random(1e9),
    app: {
      search: names[random(names.length)],
      isDocument: random(4) === 0,
      isStrict: random(8) === 0,
      numbers: [],
    },
  });

  const report = async (runner, task, result) => {
    let {numbers} = result;
    if (task.seed !== undefined && result.steps === undefined) {
      // It didn't get to tell which numbers it used.
      const next = createRandom(task.seed);
      const more = Array.from({length: MAX_NUMBERS}, () => next(2 ** 31));
      numbers = [...numbers, ...more];
    }
    for (const entry of result.wrong) {
      const kind = getKind(entry);
      if (known.has(kind)) {
        continue;
      }
      known.add(kind);
      const number = count;
      const smallest = await shrink(
        runner,
        {...task, seed: undefined, app: {...task.app, numbers}},
        kind
      );
      if (smallest === null) {
        // It could still be there in another app.
        known.delete(kind);
        fs.writeFileSync(
          path.join(folder, `only-once-${number}.json`),
          JSON.stringify({
            ...task,
            seed: undefined,
            app: {...task.app, numbers},
          })
        );
        console.log(`\nOnly once, after ${number} apps: ${entry.message}`);
        continue;
      }
      newKinds++;
      const {app, wrong, steps, details} = smallest;
      let isInToday = false;
      if (builds.today && !task.isComparison) {
        const today = await runner.run({app, build: 'today'});
        isInToday = today.wrong.some(other => getKind(other) === kind);
      }
      const saved = {...task, seed: undefined, kind, app, isInToday};
      fs.writeFileSync(
        path.join(
          wrongFolder,
          `${kind.replace(/\W+/g, '-').slice(0, 80)}.json`
        ),
        JSON.stringify({...saved, wrong, steps, details})
      );
      console.log(`\nNew, after ${number} apps: ${entry.message}`);
      print({...saved, wrong, steps, details});
      isDone ||= env.STOP === '1';
    }
  };

  const work = async () => {
    const runner = createRunner(setup);
    while (!isDone && Date.now() < end) {
      const task = {...createApp(), build: 'production'};
      const result = await runner.run(task);
      count++;
      const isNew = result.found.some(what => !seen.has(what));
      result.found.forEach(what => seen.add(what));
      await report(runner, task, result);
      if (result.wrong.length > 0) {
        // It may have left something in the document for the next one.
        runner.stop();
        continue;
      }
      if (!isNew && random(20) !== 0) {
        continue;
      }
      const app = {...task.app, numbers: result.numbers};
      for (const other of ['development', 'today']) {
        if (builds[other] && !isDone) {
          const isComparison = other === 'today';
          const again = {app, build: other, isComparison, maxRuns: 60};
          await report(runner, again, await runner.run(again));
        }
      }
    }
    runner.stop();
  };
  const jobs = Number(env.JOBS || os.availableParallelism());
  await Promise.all(Array.from({length: jobs}, work));
  fs.rmSync(marked, {recursive: true});
  console.log(
    `\n${count} apps, ${seen.size} of ${points.length} functions and branches, ` +
      `${newKinds} new.`
  );
  fs.writeFileSync(
    path.join(folder, 'never-ran.txt'),
    points
      .filter((_, i) => !seen.has(i))
      .map(
        ({file, name, line, isFunction}) =>
          `${file} ${name} ${line}${isFunction ? ' (all of it)' : ''}`
      )
      .join('\n')
  );
  process.exitCode = newKinds > 0 ? 1 : 0;
}

const [build, folder] = process.argv.slice(2);
if (folder === undefined) {
  console.error(
    'Usage: node keep-searching.js <build> <folder for what it finds>'
  );
  process.exit(2);
}
main(build, path.resolve(folder));

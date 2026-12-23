'use strict';

/**
 * Checks view transitions of several apps on one page, in real browsers. Only one can
 * run at a time, so the others have to wait for it.
 *
 *   node check-view-transitions.js <build> [more builds]
 *
 *   BROWSER=chromium,firefox,webkit  Which browsers to use. The default is
 *                                    Chromium only.
 *   ONLY=<text>                      Only runs the cases with this in their name.
 *   VERBOSE=1                        Prints when each view transition started and ended.
 *
 * Every app has to show its last update soon, without errors, skipped animations or
 * long waits. The tests of React replace view transitions with a mock, so they can't
 * see if a browser waits forever. It exits with 1 if the last build fails.
 */

const http = require('http');
const playwright = require('playwright');
const {findBuilds, bundleWithBuild} = require('./builds');

const ANIMATION = 200;
const SLOW_FILE = 250;
const GIVE_UP = 8000;
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

// These run in the page. `expected` is what each app has to show in the end. No view
// transition may take longer to update the page than `update` ms, unless it's expected, and
// nobody may see the last content later than `total` ms after the start.
const cases = [
  {
    name: '5 apps at once',
    expected: [1, 1, 1, 1, 1],
    total: 5 * ANIMATION,
    run({mount, update}) {
      mount(5);
      for (let i = 0; i < 5; i++) {
        update(i, {count: 1});
      }
    },
  },
  {
    name: '5 apps, again and again',
    expected: [4, 4, 4, 4, 4],
    total: 12 * ANIMATION,
    async run({mount, update}) {
      mount(5);
      for (let count = 1; count <= 4; count++) {
        for (let i = 0; i < 5; i++) {
          update(i, {count});
          await wait(40);
        }
      }
    },
  },
  {
    name: 'slow images',
    expected: [1, 1, 1, 1],
    total: 4 * (ANIMATION + SLOW_FILE),
    async run({mount, update}) {
      mount(4);
      for (let i = 0; i < 4; i++) {
        update(i, {count: 1, image: true});
        await wait(60);
      }
    },
  },
  {
    name: 'slow stylesheets',
    expected: [1, 1, 1, 1],
    total: 4 * (ANIMATION + SLOW_FILE),
    async run({mount, update}) {
      mount(4);
      for (let i = 0; i < 4; i++) {
        update(i, {count: 1, stylesheet: true});
        await wait(60);
      }
    },
  },
  {
    name: 'waits for an image while another app starts',
    expected: [1, 1, 1],
    total: 3 * ANIMATION + SLOW_FILE,
    async run({mount, update}) {
      mount(3);
      update(0, {count: 1});
      await wait(50);
      update(1, {count: 1, image: true});
      await wait(50);
      update(2, {count: 1});
    },
  },
  {
    name: 'one app loads data while others animate',
    expected: [1, 1, 1],
    total: 1000 + 2 * ANIMATION,
    async run({mount, update}) {
      mount(3);
      update(0, {count: 1, data: wait(1000)});
      // By then the browser shows that something is loading.
      await wait(300);
      update(1, {count: 1});
      update(2, {count: 1});
    },
  },
  {
    name: 'one app loads the next page while it animates',
    expected: [2],
    total: 1000 + 2 * ANIMATION,
    async run({mount, update}) {
      mount(1);
      const data = wait(600);
      update(0, {count: 1, data});
      await wait(300);
      document.querySelector('.box').onclick = () =>
        update(0, {count: 2, data: wait(500)});
      await data;
      await wait(100);
      document.querySelector('.box').click();
    },
  },
  {
    name: 'a router navigates',
    expected: [1],
    total: 200 + ANIMATION,
    async run({mount, navigate, errors}) {
      mount(1);
      // The browser restores the scroll position then, which the animation has to show.
      window.navigation?.addEventListener('navigatesuccess', () => {
        if (window.records[0]?.updated) {
          errors.push("it didn't wait for the navigation");
        }
      });
      navigate(0, {count: 1}, 150);
    },
  },
  {
    // The view transition waits for the navigation, and that waits for a commit that
    // waits for the view transition. It's the same in React today: the browser gives up
    // after a few seconds and says so.
    name: 'a router navigates while another app animates',
    expected: [1, 1],
    expectedError: 'time(d )?out',
    total: 15000,
    async run({mount, navigate, update}) {
      mount(2);
      navigate(0, {count: 1, data: wait(200)}, 0);
      await wait(50);
      update(1, {count: 1});
    },
  },
  {
    name: 'a gesture while other apps animate',
    expected: [0, 1, 1],
    total: 400 + 3 * ANIMATION,
    async run({mount, update, startGesture}) {
      mount(3);
      const stop = startGesture(0, {count: 3});
      await wait(50);
      update(1, {count: 1});
      update(2, {count: 1});
      await wait(300);
      stop();
    },
  },
  {
    name: 'one app never stops updating',
    expected: [null, 1],
    total: 4 * ANIMATION,
    async run({mount, update, read}) {
      mount(2);
      let count = 0;
      const timer = setInterval(() => update(0, {count: ++count % 5}), 30);
      await wait(200);
      update(1, {count: 1});
      const start = performance.now();
      while (read()[1] !== 1 && performance.now() - start < 8000) {
        await wait(10);
      }
      clearInterval(timer);
    },
  },
  {
    name: 'unmounts while it waits',
    expected: [1, 1],
    total: 3 * ANIMATION,
    async run({mount, update, roots}) {
      mount(3);
      for (let i = 0; i < 3; i++) {
        update(i, {count: 1});
      }
      // Before that, anything that isn't a transition skips it.
      await isAnimating(0);
      roots[1].unmount();
    },
  },
  {
    name: 'flushSync while it waits',
    expected: [1, 2, 2],
    total: 3 * ANIMATION,
    async run({mount, update, updateSync}) {
      mount(3);
      for (let i = 0; i < 3; i++) {
        update(i, {count: 1});
      }
      await isAnimating(0);
      updateSync(1, {count: 2});
      updateSync(2, {count: 2});
    },
  },
];

// Runs before the app. It records what the browser does with each view transition.
function record() {
  window.wait = time => new Promise(resolve => setTimeout(resolve, time));
  window.records = [];
  window.isAnimating = async index => {
    while (!window.records[index]?.isAnimating) {
      await window.wait(5);
    }
  };
  const start = document.startViewTransition;
  if (!start) {
    return;
  }
  document.startViewTransition = function (options) {
    const entry = {start: performance.now()};
    window.records.push(entry);
    const transition = start.call(this, options);
    transition.updateCallbackDone.then(
      () => (entry.updated = performance.now()),
      () => {}
    );
    transition.ready.then(
      () => (entry.isAnimating = true),
      error => (entry.error = error.message)
    );
    transition.finished.then(
      () => (entry.finished = performance.now()),
      () => {}
    );
    return transition;
  };
}

async function runCase(
  {expected, expectedError, total, update = 400},
  runInPage
) {
  const isDone = () =>
    window.app
      .read()
      .every((count, i) => expected[i] === null || count === expected[i]);
  const start = performance.now();
  await runInPage(window.app);
  while (
    !isDone() &&
    performance.now() - start < Math.max(window.giveUp, total)
  ) {
    await window.wait(10);
  }
  const time = performance.now() - start;
  const texts = window.app.read();
  const isRight = isDone();
  // The last animation.
  await window.wait(500);
  const problems = [];
  if (!isRight) {
    problems.push(`shows ${texts}, not ${expected}`);
  } else if (time > total * window.slowness) {
    problems.push('took too long');
  }
  for (const [index, entry] of window.records.entries()) {
    const name = `view transition ${index + 1}`;
    if (entry.error) {
      problems.push(`${name}: ${entry.error}`);
    } else if (
      // One that has just started isn't done yet.
      (entry.updated ?? performance.now()) - entry.start >=
      update * window.slowness
    ) {
      problems.push(`${name} froze the page`);
    }
  }
  const allProblems = [...problems, ...new Set(window.app.errors)];
  return {
    time,
    problems: expectedError
      ? allProblems.filter(
          problem =>
            !new RegExp(expectedError).test(problem) &&
            !problem.endsWith('froze the page')
        )
      : allProblems,
    records: window.records.map(entry => ({
      start: Math.round(entry.start - start),
      updated: Math.round(entry.updated - start),
      finished: Math.round(entry.finished - start),
    })),
  };
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error(
      'Usage: node check-view-transitions.js <build> [more builds]'
    );
    process.exit(2);
  }
  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/slow')) {
      const isImage = request.url.startsWith('/slow.png');
      response.setHeader('Content-Type', isImage ? 'image/png' : 'text/css');
      setTimeout(() => response.end(isImage ? PIXEL : ''), SLOW_FILE);
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(
      '<!DOCTYPE html><style>.box { height: 20px; background: tomato }' +
        `::view-transition-group(*) { animation-duration: ${ANIMATION}ms }` +
        '</style><body></body>'
    );
  });
  await new Promise(resolve => server.listen(0, resolve));
  const url = `http://localhost:${server.address().port}/`;
  const selected = cases.filter(({name}) =>
    name.includes(process.env.ONLY || '')
  );

  let didLastFail = false;
  for (const browserName of (process.env.BROWSER || 'chromium').split(',')) {
    const browser = await playwright[browserName].launch();
    console.log(browserName);
    for (const build of builds) {
      const client = await bundleWithBuild(
        build,
        'src/view-transitions-app.js'
      );
      console.log(`  ${build.name}`);
      let failed = 0;
      for (const {run, ...options} of selected) {
        const page = await browser.newPage();
        const thrown = [];
        page.on('pageerror', error => thrown.push(error.message));
        await page.goto(url);
        // Other programs on the same computer shouldn't make this fail.
        await page.addScriptTag({
          content: `window.giveUp = ${GIVE_UP}; window.slowness = 2; (${record})();`,
        });
        await page.addScriptTag({content: client.text});
        const result = await page.evaluate(
          `(${runCase})(${JSON.stringify(options)}, ({${run}}).run)`
        );
        const problems = [
          ...result.problems,
          ...thrown.map(message => `uncaught: ${message}`),
        ];
        console.log(
          `    ${options.name}: ` +
            (problems.length === 0
              ? `right after ${Math.round(result.time)} ms`
              : `WRONG after ${Math.round(result.time)} ms, ${problems.join(', ')}`)
        );
        if (process.env.VERBOSE) {
          console.log(`      ${JSON.stringify(result.records)}`);
        }
        failed += problems.length > 0 ? 1 : 0;
        await page.close();
      }
      didLastFail = failed > 0;
    }
    await browser.close();
  }
  server.close();
  process.exit(didLastFail ? 1 : 0);
}

main();

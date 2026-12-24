'use strict';

/**
 * Checks what happens to form fields that the browser fills in again, after someone
 * goes back or forward, or reloads. Duplicating a tab can't be done from here, but
 * browsers do the same then.
 *
 *   SERVER=<build with react-dom/server> node check-restored-fields.js <build> [more]
 *
 *   BROWSER=chromium|firefox|webkit  Which browser. The default is Chromium.
 *   ONLY=server/early               Only pages with this in their name, like in the output.
 *   VERBOSE=1                        Print what was different.
 *
 * The fields have to show the state, the app has to have what was restored, and each
 * onChange has to be called once at most. It exits with 1 if that's not the case for
 * the last build.
 */

const http = require('http');
const playwright = require('playwright');
const {bundleWithBuild, findBuilds} = require('./builds');

const browserName = process.env.BROWSER || 'chromium';

// When React starts: before the page has loaded, or after it. And what's on the page.
const pages = [];
for (const root of ['client', 'server']) {
  for (const when of ['early', 'late']) {
    for (const kind of ['plain', 'rejected', 'portal', 'late']) {
      // What the server renders has to be the same on the client.
      if (root === 'client' ? kind !== 'late' : kind !== 'portal') {
        pages.push(`${root}/${when}/${kind}`);
      }
    }
  }
}

const readFields = page =>
  page.evaluate(() => {
    const get = id => document.getElementById(id);
    const read = id => get(id)?.value ?? '';
    return {
      text: read('text'),
      textarea: read('textarea'),
      checkbox: get('checkbox').checked,
      radio: ['a', 'b', 'c'].filter(it => get(`radio-${it}`).checked).join(),
      select: read('select'),
      multiple: Array.from(
        get('multiple').selectedOptions,
        option => option.value
      ),
      portal: read('portal-text'),
    };
  });

async function fill(page, kind) {
  await page.fill('#text', 'typed');
  await page.fill('#uncontrolled', 'typed');
  await page.fill('#textarea', 'typed');
  await page.click('#checkbox');
  await page.click('#radio-b');
  await page.selectOption('#select', 'b');
  await page.selectOption('#multiple', ['b', 'c']);
  if (kind === 'portal') {
    await page.fill('#portal-text', 'typed');
  }
  await page.waitForTimeout(100);
}

const isReady = page =>
  page.waitForFunction(
    () =>
      window.state !== undefined &&
      document.getElementById('checkbox') !== null &&
      document.readyState === 'complete'
  );

// Playwright waits for a load event, which a page from the page cache doesn't have.
async function go(page, steps) {
  if (browserName !== 'chromium') {
    await (steps < 0 ? page.goBack() : page.goForward());
    return;
  }
  await page.evaluate(it => setTimeout(() => history.go(it)), steps);
  await page.waitForTimeout(1500);
}

const navigations = {
  async back(page, base) {
    await page.goto(`${base}/other`);
    await go(page, -1);
  },
  async forward(page) {
    await go(page, -1);
    await go(page, 1);
  },
  async reload(page) {
    await page.reload();
  },
  async 'back twice'(page, base) {
    await page.goto(`${base}/other`);
    await go(page, -1);
    await page.goto(`${base}/other`);
    await go(page, -1);
  },
  // What a page from the page cache gets, because only Chromium has one here.
  async 'shown again'(page) {
    await page.evaluate(() => {
      window.calls = [];
      dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
    });
  },
};

async function startServer(builds, serverBuild) {
  const {text} = await bundleWithBuild(
    serverBuild,
    'src/restored-fields-server.js',
    {platform: 'node', format: 'cjs'}
  );
  const serverModule = {exports: {}};
  new Function('module', 'exports', 'require', text)(
    serverModule,
    serverModule.exports,
    require
  );
  const html = await serverModule.exports.render();
  const scripts = [];
  for (const build of builds) {
    scripts.push(
      (await bundleWithBuild(build, 'src/restored-fields-app.js')).text
    );
  }
  const server = http.createServer((request, response) => {
    const [, root, when, , index] = request.url.split('/');
    if (root === 'image') {
      // Pages often wait for an image after React has started.
      setTimeout(() => response.end(), 300);
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (when === undefined) {
      response.end('<!doctype html><p>another page</p>');
      return;
    }
    response.end(`<!doctype html><body>
<div id="root">${root === 'server' ? html : ''}</div><div id="portal"></div>
<script>
  window.calls = [];
  window.shows = [];
  addEventListener('pageshow', event => shows.push(event.persisted));
</script>
<img src="/image/${Math.random()}">
<script>${scripts[index].replaceAll('</script', '<\\/script')}</script></body>`);
  });
  await new Promise(resolve => server.listen(0, resolve));
  return server;
}

async function check(browser, base, url, name, build) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`${base}/other`);
    await page.goto(`${base}/${url}`);
    await isReady(page);
    await page.waitForTimeout(800);
    const [, , kind] = url.split('/');
    await fill(page, kind);
    if (kind === 'rejected' && name !== 'shown again') {
      // The browser can only restore something else than the state if it was there. So
      // this writes it like another script would, right before leaving.
      await page.evaluate(() => {
        const set = (id, key, value) => {
          const field = document.getElementById(id);
          Object.getOwnPropertyDescriptor(
            field.constructor.prototype,
            key
          ).set.call(field, value);
        };
        set('text', 'value', 'typed');
        set('textarea', 'value', 'typed');
        set('checkbox', 'checked', true);
        set('radio-b', 'checked', true);
        set('select', 'value', 'b');
      });
    }
    const before = await readFields(page);
    await navigations[name](page, base);
    await isReady(page);
    await page.waitForTimeout(1200);
    const [fields, state, calls, shows] = [
      await readFields(page),
      await page.evaluate(() => window.state),
      await page.evaluate(() => window.calls),
      await page.evaluate(() => window.shows),
    ];
    const problems = [...errors];
    const isCached = shows.includes(true);
    if (isCached && name === 'shown again' && calls.length > 0) {
      problems.push(`nothing changed, but these were called: ${calls}`);
    }
    for (const key in fields) {
      if (JSON.stringify(fields[key]) !== JSON.stringify(state[key])) {
        problems.push(
          `${key} shows ${JSON.stringify(fields[key])}, but the state is ` +
            JSON.stringify(state[key])
        );
      }
    }
    if (!isCached) {
      new Set(calls).forEach(key => {
        const count = calls.filter(it => it === key).length;
        if (count > 1) {
          problems.push(`onChange of ${key} was called ${count} times`);
        }
      });
    }
    const count = Object.keys(fields).filter(
      key => JSON.stringify(fields[key]) === JSON.stringify(before[key])
    ).length;
    return {problems, isCached, count, calls};
  } finally {
    await context.close();
  }
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0 || process.env.SERVER === undefined) {
    console.error(
      'Usage: SERVER=<build> node check-restored-fields.js <build> [more builds]'
    );
    process.exit(2);
  }
  const server = await startServer(builds, findBuilds([process.env.SERVER])[0]);
  const base = `http://localhost:${server.address().port}`;
  // Playwright turns off the page cache, and only the full Chromium has one.
  const browser = await playwright[browserName].launch(
    browserName === 'chromium' ? {channel: 'chromium'} : {}
  );
  const browserWithCache =
    browserName === 'chromium'
      ? await playwright.chromium.launch({
          channel: 'chromium',
          ignoreDefaultArgs: ['--disable-back-forward-cache'],
        })
      : null;
  console.log(`${browserName} ${browser.version()}`);
  console.log(
    'page, how, cache'.padEnd(46) +
      builds.map(build => build.name.padEnd(28)).join('')
  );
  const only = process.env.ONLY ?? '';
  for (const url of pages.filter(it => it.includes(only))) {
    for (const name in navigations) {
      for (const cache of ['cached', 'not cached']) {
        const runIn = cache === 'cached' ? browserWithCache : browser;
        if (runIn === null) {
          continue;
        }
        const results = await Promise.all(
          builds.map((build, i) =>
            check(runIn, base, `${url}/${i}`, name, build).catch(error => ({
              problems: [String(error).split('\n')[0]],
              count: 0,
            }))
          )
        );
        console.log(
          `${url} ${name} ${cache}`.padEnd(46) +
            results
              .map(it =>
                (
                  (it.problems.length === 0
                    ? 'right'
                    : `${it.problems.length} wrong`) +
                  `, ${it.count} restored${it.isCached ? ', kept' : ''}`
                ).padEnd(28)
              )
              .join('')
        );
        if (process.env.VERBOSE) {
          results.forEach((it, i) => {
            it.problems.forEach(problem =>
              console.log(`    ${builds[i].name}: ${problem}`)
            );
          });
        }
        if (results[results.length - 1].problems.length > 0) {
          process.exitCode = 1;
        }
      }
    }
  }
  await browser.close();
  await browserWithCache?.close();
  server.close();
}

module.exports = {pages, navigations};

// scorecard-checks.js only wants to know how many there are.
if (require.main === module) {
  main();
}

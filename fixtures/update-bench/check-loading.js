'use strict';

/**
 * Checks pages that hydrate before all of their HTML has arrived, in real browsers.
 *
 *   node check-loading.js <build> [more builds]
 *
 *   BROWSER=chromium,firefox,webkit  Which browsers to use. The default is
 *                                    Chromium only.
 *   SERVER=<build>                   A build with react-dom/server. The default is
 *                                    the first one.
 *   CUTS=60                          In how many places the HTML stops.
 *
 * A server sends the beginning of a page, waits until React has started, and then
 * sends the rest. The first part ends in another place each time. Nothing on these
 * pages is different on the client, so React has to keep every element. A few more
 * pages have something that the server didn't render. That has to be reported, and
 * this prints how long it takes. It exits with 1 if the last build fails.
 */

const http = require('http');
const vm = require('vm');
const playwright = require('playwright');
const {findBuilds, bundleWithBuild} = require('./builds');

const CUTS = Number(process.env.CUTS || 60);
const PAGES_AT_ONCE = 8;
const LATER = 1500;
const wait = time => new Promise(resolve => setTimeout(resolve, time));

async function loadServer(build) {
  const file = await bundleWithBuild(build, 'src/loading-server.js', {
    format: 'cjs',
    platform: 'node',
  });
  const module = {exports: {}};
  vm.runInThisContext(`(function (module, exports, require) {${file.text}\n})`)(
    module,
    module.exports,
    require
  );
  return module.exports.render;
}

async function getHTML(render, options) {
  let parts = await render(
    {isDocument: options.isDocument},
    options.hasScript ? '0' : undefined
  );
  // What React creates on the client doesn't have this.
  parts = parts.map(part =>
    part.replace(/<(h1|p|b|button)\b/g, '<$1 data-server')
  );
  const start =
    `<script>window.options = ${JSON.stringify(options)}</script>` +
    // Browsers wait for the first few KB.
    `<!--${' '.repeat(4000)}-->`;
  if (options.isDocument) {
    parts[0] = parts[0].replace('<head>', '<head>' + start);
  } else {
    parts[0] =
      `<!DOCTYPE html><html><head>${start}<script async src="/client.js">` +
      `</script></head><body><div id="root">${parts[0]}`;
    parts[1] += '</div></body></html>';
  }
  return parts;
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: node check-loading.js <build> [more builds]');
    process.exit(2);
  }
  const render = await loadServer(
    process.env.SERVER ? findBuilds([process.env.SERVER])[0] : builds[0]
  );

  const cases = [];
  for (const isDocument of [false, true]) {
    for (const isTransition of [false, true]) {
      const options = {isDocument, isTransition, hasScript: true};
      const [first, second] = await getHTML(render, options);
      const begin = first.indexOf('-->') + 3;
      for (let i = 0; i < CUTS; i++) {
        const cut = begin + Math.floor(((first.length - begin) * i) / CUTS);
        cases.push({
          name: 'same',
          options,
          chunks: [first.slice(0, cut), first.slice(cut), second],
          delays: [150, 50],
        });
      }
      for (const hasScript of [false, true]) {
        const missing = {...options, missing: true, hasScript};
        const parts = await getHTML(render, missing);
        cases.push({
          name: hasScript ? 'missing, script after it' : 'missing at the end',
          options: missing,
          chunks: parts,
          delays: [LATER],
        });
      }
    }
  }

  let client;
  // Resolved when a page has received the client.
  const clientLoads = [];
  const server = http.createServer(async (request, response) => {
    if (request.url === '/client.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.setHeader('Cache-Control', 'no-store');
      const index = Number(new URL(request.headers.referer).pathname.slice(1));
      response.end(client, () => clientLoads[index].resolve());
      return;
    }
    const index = Number(request.url.slice(1));
    const {chunks, delays} = cases[index] ?? {};
    if (chunks === undefined) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.socket.setNoDelay(true);
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0) {
        // Some browsers load scripts late.
        await Promise.race([clientLoads[index].promise, wait(5000)]);
        await wait(delays[i - 1]);
      }
      response.write(chunks[i] || ' ');
    }
    response.end();
  });
  await new Promise(resolve => server.listen(0, resolve));
  const url = `http://localhost:${server.address().port}/`;

  let didLastFail = false;
  for (const browserName of (process.env.BROWSER || 'chromium').split(',')) {
    const browser = await playwright[browserName].launch();
    console.log(browserName);
    for (const build of builds) {
      client = Buffer.from(
        (await bundleWithBuild(build, 'src/loading-client.js')).contents
      );
      const results = [];
      cases.forEach((_, i) => (clientLoads[i] = Promise.withResolvers()));
      let next = 0;
      const run = async () => {
        const context = await browser.newContext();
        while (next < cases.length) {
          const index = next++;
          const page = await context.newPage();
          const thrown = [];
          page.on('pageerror', error => thrown.push(error.message));
          await page.goto(url + index, {waitUntil: 'load'});
          const until = condition =>
            page
              .waitForFunction(condition, null, {timeout: 5000})
              .catch(() => {});
          await until(() => window.log?.length === 3);
          await page.evaluate(() => document.getElementById('last').click());
          await until(() => document.body.innerText.includes('last 1'));
          results.push({
            ...cases[index],
            thrown,
            ...(await page.evaluate(() => ({
              startedAt: window.startedAt,
              errors: window.errors,
              log: window.log,
              text: document.body.innerText,
              created: document.querySelectorAll(
                ':is(h1, p, b, button):not([data-server])'
              ).length,
            }))),
          });
          await page.close();
        }
        await context.close();
      };
      await Promise.all(Array.from({length: PAGES_AT_ONCE}, run));

      const same = results.filter(({name}) => name === 'same');
      const early = same.filter(({startedAt}) => startedAt === 'loading');
      const failed = same.filter(
        ({errors, thrown, created, log, text}) =>
          errors.length + thrown.length + created > 0 ||
          log.join() !== 'effect first,effect last,effect slow' ||
          !text.includes('last 1') ||
          !text.includes('slow 0')
      );
      console.log(
        `  ${build.name}: ${failed.length} of ${same.length} pages were wrong, ` +
          `${early.length} hydrated while they loaded`
      );
      const kinds = new Map();
      for (const {errors, thrown, created, log} of failed) {
        const kind = JSON.stringify({
          errors: errors.map(error => error.message),
          thrown,
          recreated: created > 0,
          log,
        });
        kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      }
      kinds.forEach((count, kind) => console.log(`    ${count}x ${kind}`));
      const missing = results.filter(({name}) => name !== 'same');
      for (const {name, options, errors, text} of missing) {
        const isReported =
          errors.length === 1 && text.includes('only on the client');
        console.log(
          `    ${name}${options.isDocument ? ', document' : ''}` +
            `${options.isTransition ? ', transition' : ''}: ` +
            (isReported
              ? `reported after ${Math.round(errors[0].time)} ms`
              : `WRONG ${JSON.stringify(errors)}`)
        );
        if (!isReported) {
          failed.push(name);
        }
      }
      didLastFail = failed.length > 0;
    }
    await browser.close();
  }
  server.close();
  process.exit(didLastFail ? 1 : 0);
}

main();

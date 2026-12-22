'use strict';

// Compares what a browser shows while a page that was ready before it's sent
// arrives. It sends the page in steps and looks at it after each one, so the
// result is a number of bytes and not a time, and doesn't depend on the machine.
//
//   node whole-page.js <build> [more builds]
//
//   BROWSER=firefox  Or webkit.
//   ONLY=article     Only this page.
//   NO_IMAGE_PRELOADS=1  Without the preload links for images.

const http = require('http');
const path = require('path');
const zlib = require('zlib');
const playwright = require('playwright');
const {findBuilds, bundleWithBuild} = require('./builds');

const STEP = 4096;
// The script that shows boundaries waits for up to 300 ms.
const SETTLE_MS = 350;
const gzip = data => zlib.gzipSync(data).length;
const kb = bytes => (bytes === undefined ? '-' : (bytes / 1000).toFixed(1));

async function loadServer(build) {
  const {text} = await bundleWithBuild(build, 'src/whole-page-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  new Function('module', 'exports', 'require', text)(
    module,
    module.exports,
    require
  );
  return module.exports;
}

async function look(page) {
  return page.evaluate(() => {
    const isVisible = node => node.getClientRects().length > 0;
    const list = name =>
      [...document.querySelectorAll(`[data-${name}]`)]
        .filter(isVisible)
        .map(node => node.dataset[name]);
    const end = {};
    for (const node of document.querySelectorAll('[data-region]')) {
      if (isVisible(node)) {
        end[node.dataset.region] = node.textContent.length;
      }
    }
    return {
      painted: performance.getEntriesByType('paint').length > 0,
      fallbacks: list('fallback'),
      lengths: end,
      shift: window.shift || 0,
    };
  });
}

async function send(browser, html, clientScript, name) {
  let response;
  let sentBytes = 0;
  const imageRequests = [];
  const server = http.createServer((request, res) => {
    if (request.url !== '/') {
      if (request.url.startsWith('/images/')) {
        imageRequests.push(sentBytes);
      }
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
    response = res;
  });
  await new Promise(resolve => server.listen(0, resolve));
  const page = await browser.newPage({viewport: {width: 1000, height: 800}});
  await page.addInitScript(() => {
    try {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          window.shift = (window.shift || 0) + entry.value;
        }
      }).observe({type: 'layout-shift', buffered: true});
    } catch (error) {}
  });
  page.goto(`http://localhost:${server.address().port}/`).catch(() => {});
  while (response === undefined) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const states = [];
  for (let sent = 0; sent < html.length; sent += STEP) {
    sentBytes = Math.min(sent + STEP, html.length);
    response.write(html.subarray(sent, sent + STEP));
    if (sent === 0) {
      await page.waitForURL(/localhost/, {waitUntil: 'commit'});
    }
    await page.waitForTimeout(SETTLE_MS);
    const bytes = Math.min(sent + STEP, html.length);
    states.push({
      bytes,
      gzip: gzip(html.subarray(0, bytes)),
      ...(await look(page)),
    });
  }
  response.end();
  await page.waitForTimeout(SETTLE_MS * 2);
  const last = await look(page);
  states.push({...states[states.length - 1], ...last});

  await page.evaluate(() => {
    window.before = [...document.querySelectorAll('[data-region]')];
  });
  await page.addScriptTag({content: clientScript});
  await page.evaluate(name => window.hydrate(name), name);
  await page.waitForTimeout(500);
  const hydration = await page.evaluate(() => ({
    errors: window.hydrationErrors,
    kept: window.before.every(node => node.isConnected),
  }));
  await page.close();
  server.close();

  const first = predicate => states.find(predicate)?.gzip;
  const full = last.lengths;
  const starts = {};
  const ends = {};
  for (const id of Object.keys(full)) {
    starts[id] = first(state => state.painted && id in state.lengths);
    ends[id] = first(state => state.painted && state.lengths[id] === full[id]);
  }
  return {
    paint: first(state => state.painted),
    starts,
    ends,
    loading: states.filter(state => state.painted && state.fallbacks.length > 0)
      .length,
    shift: last.shift,
    images: imageRequests.sort((a, b) => a - b),
    hydration,
  };
}

async function readWithoutScripts(browser, html) {
  const context = await browser.newContext({javaScriptEnabled: false});
  const page = await context.newPage();
  await page.setContent(html.toString('utf8'));
  const text = await page.locator('body').innerText();
  await context.close();
  return text;
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  const browser = await playwright[process.env.BROWSER || 'chromium'].launch();
  await Promise.all(
    builds.map(async build => {
      const server = await loadServer(build);
      const client = (await bundleWithBuild(build, 'src/whole-page-client.js'))
        .text;
      const names = server.names.filter(
        name => !process.env.ONLY || process.env.ONLY === name
      );
      await Promise.all(
        names.map(async name => {
          let html = await server.render(name, 'onAllReady');
          if (process.env.NO_IMAGE_PRELOADS) {
            html = Buffer.from(
              html
                .toString('utf8')
                .replace(/<link rel="preload" as="image"[^>]*>/g, '')
            );
          }
          const result = await send(browser, html, client, name);
          const text = await readWithoutScripts(browser, html);
          const ids = Object.keys(result.starts);
          const shown =
            ids.length > 8 ? [ids[1], ids[20], ids[ids.length - 1]] : ids;
          console.log(
            [
              `${build.name} | ${name}`,
              `size ${kb(html.length)} kB, ${kb(gzip(html))} compressed`,
              `first paint ${kb(result.paint)}`,
              ...shown.map(
                id => `${id} ${kb(result.starts[id])} to ${kb(result.ends[id])}`
              ),
              `steps with a fallback ${result.loading}`,
              `shift ${result.shift.toFixed(3)}`,
              `without scripts ${text.length} characters, ${(text.match(/Loading/g) || []).length} fallbacks`,
              result.images.length > 0 &&
                `images requested at ${result.images.map(kb).join(' ')}`,
              `hydration errors ${result.hydration.errors.length}, kept ${result.hydration.kept}`,
            ]
              .filter(Boolean)
              .join(' | ')
          );
        })
      );
    })
  );
  await browser.close();
}

main();

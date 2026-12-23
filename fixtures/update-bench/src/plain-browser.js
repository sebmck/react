'use strict';

// Runs a page in a browser without a debugger. Playwright attaches one, and then V8
// captures the whole stack of each error, and not only 10 frames. React creates many
// errors in development.

const {spawn} = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {chromium} = require('playwright');
const {launchBrowser} = require('../builds');

// Chromium, or with BROWSER=chrome Google's own chrome-headless-shell in CHROME. The Chrome
// that's installed would show up in the Dock of a Mac each time that it starts.
function findBrowser() {
  if (process.env.BROWSER === 'chrome') {
    return process.env.CHROME;
  }
  // Playwright only says where the browser with a window is, but it may only have
  // installed the one without.
  const [, folder, version] = chromium
    .executablePath()
    .match(/^(.*)chromium-(\d+)/);
  const shellFolder = `${folder}chromium_headless_shell-${version}`;
  const name = fs
    .readdirSync(shellFolder)
    .find(file => file.startsWith('chrome-headless-shell'));
  return path.join(shellFolder, name, 'chrome-headless-shell');
}

async function waitFor(getValue) {
  while (true) {
    const value = await getValue();
    if (value) {
      return value;
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

// Those two have no option for a slower processor. Playwright isn't in the way there.
const isOtherBrowser = ['firefox', 'webkit'].includes(process.env.BROWSER);

// Makes the processor of the page this many times slower, and then opens its URL.
// Returns the version of the browser.
async function openSlowedDown(folder, url, slowdown) {
  const portFile = path.join(folder, 'DevToolsActivePort');
  const port = await waitFor(
    () =>
      fs.existsSync(portFile) &&
      fs.readFileSync(portFile, 'utf8').split('\n')[0]
  );
  const target = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    return (await response.json()).find(({type}) => type === 'page');
  });
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("Can't reach the browser."));
  });
  // These don't turn the debugger on. It stays slow until the connection closes.
  const commands = [
    ['Emulation.setCPUThrottlingRate', {rate: slowdown}],
    ['Page.navigate', {url}],
  ];
  commands.forEach(([method, params], id) =>
    socket.send(JSON.stringify({id, method, params}))
  );
  const response = await fetch(`http://127.0.0.1:${port}/json/version`);
  return (await response.json()).Browser;
}

// `files` has the content for each path. The page at `/` sends its result as JSON to
// `/`, or `{error}`. Each call starts a new browser, and adds its version as `browser`.
async function runInPlainBrowser(files, {slowdown = 1, flags = []} = {}) {
  if (isOtherBrowser && slowdown !== 1) {
    throw new Error('Only Chromium can have a slower processor.');
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'react-browser-'));
  let browser;
  let otherBrowser;
  let version;
  const server = http.createServer();
  try {
    const result = await new Promise((resolve, reject) => {
      server.on('request', (request, response) => {
        if (request.method === 'POST') {
          let body = '';
          request.setEncoding('utf8');
          request.on('data', chunk => (body += chunk));
          request.on('end', () => {
            response.end();
            const {error, ...result} = JSON.parse(body);
            error ? reject(new Error(error)) : resolve(result);
          });
          return;
        }
        response.setHeader(
          'Content-Type',
          request.url.endsWith('.js')
            ? 'text/javascript; charset=utf-8'
            : 'text/html; charset=utf-8'
        );
        // With these, the clock of the page has steps of 0.005 ms and not 0.1 ms.
        response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        // A script can be used after it was fetched, without another request.
        response.setHeader('Cache-Control', 'max-age=3600');
        response.end(files[request.url] ?? '');
      });
      server.listen(0, '127.0.0.1', () => {
        const url = `http://127.0.0.1:${server.address().port}`;
        if (isOtherBrowser) {
          version = launchBrowser().then(async launched => {
            if (launched === null) {
              throw new Error(`There's no ${process.env.BROWSER}.`);
            }
            otherBrowser = launched;
            const page = await launched.newPage();
            await page.goto(`${url}/`);
            return launched.version();
          });
          version.catch(reject);
          return;
        }
        browser = spawn(
          findBrowser(),
          [
            '--headless',
            '--no-first-run',
            '--disable-background-networking',
            '--disable-extensions',
            '--remote-debugging-port=0',
            `--user-data-dir=${folder}`,
            ...flags,
            `${url}/empty`,
          ],
          {stdio: 'ignore'}
        );
        browser.on('error', reject);
        browser.on('exit', () => reject(new Error('The browser stopped.')));
        version = openSlowedDown(folder, `${url}/`, slowdown);
        version.catch(reject);
      });
    });
    return {...result, browser: await version};
  } finally {
    await otherBrowser?.close();
    server.closeAllConnections();
    server.close();
    if (browser !== undefined && browser.exitCode === null) {
      const didExit = new Promise(resolve => browser.once('exit', resolve));
      browser.kill();
      await didExit;
    }
    fs.rmSync(folder, {recursive: true, force: true, maxRetries: 5});
  }
}

module.exports = {runInPlainBrowser};

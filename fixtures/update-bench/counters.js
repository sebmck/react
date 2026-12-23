'use strict';

// Counts the instructions that the process of a page takes, for instructions.js,
// library-apps.js and devtools-updates.js.

const {spawn} = require('child_process');
const path = require('path');
const readline = require('readline');

// V8 decides when to compile and to collect garbage on other threads, which is
// different each time. Like this, it does the same in each run.
const JS_FLAGS = '--single-threaded --random-seed=1 --hash-seed=1';

// With 'all', each answer also has the time, cycles and energy. Only on a Mac.
function startCounters(what) {
  const child = spawn(
    'python3',
    [path.join(__dirname, 'process-counters.py'), ...(what ? [what] : [])],
    {
      stdio: ['pipe', 'pipe', 'inherit'],
    }
  );
  const lines = readline.createInterface({input: child.stdout});
  const iterator = lines[Symbol.asyncIterator]();
  return {
    async read(processId) {
      child.stdin.write(`${processId}\n`);
      const {value, done} = await iterator.next();
      if (done) {
        throw new Error('The counters of a process could not be read.');
      }
      return JSON.parse(value);
    },
    stop: () => child.stdin.end(),
  };
}

async function findRendererProcess(browser) {
  const session = await browser.newBrowserCDPSession();
  const {processInfo} = await session.send('SystemInfo.getProcessInfo');
  const renderers = processInfo.filter(({type}) => type === 'renderer');
  if (renderers.length !== 1) {
    throw new Error(`Expected one page, but there are ${renderers.length}.`);
  }
  return renderers[0].id;
}

module.exports = {JS_FLAGS, startCounters, findRendererProcess};

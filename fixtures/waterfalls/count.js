'use strict';

/**
 * Counts how often components render during a refresh, as the app grows.
 *
 *   node fixtures/waterfalls/count.js <build> [<build> ...]
 *
 * `chain n`: n components inside of each other, each with a request.
 * `rows n`: n parents with a request each, next to each other. Each has ten
 * children that read the context that changed. Only the parents' requests are
 * slow, and they finish one after another.
 */

const path = require('path');
const {createRequire} = require('module');
const {loadBuild, evaluate} = require('./measure');
const requireFromCheckout = createRequire(path.resolve('package.json'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run(code, shape, n, order) {
  const {JSDOM} = requireFromCheckout('jsdom');
  const {window} = new JSDOM('<!doctype html><div id="root"></div>');
  const {React, ReactDOMClient} = evaluate(code, window);
  const h = React.createElement;
  const Version = React.createContext(0);
  const pending = new Map();
  let renders = 0;
  let requests = 0;
  function read(id) {
    const key = id + ':' + React.use(Version);
    let entry = pending.get(key);
    if (entry === undefined) {
      requests++;
      let resolve;
      const promise = new Promise(r => (resolve = r));
      entry = {promise, resolve};
      pending.set(key, entry);
    }
    return React.use(entry.promise);
  }
  function Chain({i}) {
    renders++;
    read('c' + i);
    return i + 1 < n ? h(Chain, {i: i + 1}) : null;
  }
  const Leaf = React.memo(function Leaf() {
    renders++;
    return React.use(Version);
  });
  const leaves = Array.from({length: 10}, (_, i) => i);
  function Row({i}) {
    renders++;
    read('r' + i);
    return leaves.map(leaf => h(Leaf, {key: leaf}));
  }
  const app = version =>
    h(
      Version,
      {value: version},
      h(
        React.Suspense,
        {fallback: null},
        shape === 'chain'
          ? h(Chain, {i: 0})
          : Array.from({length: n}, (_, i) => h(Row, {key: i, i}))
      )
    );
  const container = window.document.getElementById('root');
  const root = ReactDOMClient.createRoot(container);
  // Resolves all n requests, one at a time. In between, React gets the time to
  // render what it can.
  const settle = async version => {
    const done = new Set();
    while (done.size < n) {
      await wait(6);
      const keys = [...pending.keys()].filter(
        key => key.endsWith(':' + version) && !done.has(key)
      );
      if (keys.length === 0) {
        continue;
      }
      const key = order === 'last first' ? keys.pop() : keys[0];
      done.add(key);
      pending.get(key).resolve(key);
    }
  };
  root.render(app(0));
  await settle(0);
  await wait(320);
  renders = requests = 0;
  React.startTransition(() => root.render(app(1)));
  await settle(1);
  await wait(20);
  const result = {renders, requests};
  root.unmount();
  return result;
}

(async () => {
  const builds = [];
  for (const directory of process.argv.slice(2)) {
    builds.push([path.basename(directory), await loadBuild(directory)]);
  }
  for (const shape of ['chain', 'rows']) {
    for (const order of ['first first', 'last first']) {
      for (const n of [10, 20, 40]) {
        const results = [];
        for (const [name, code] of builds) {
          const {renders, requests} = await run(code, shape, n, order);
          results.push(`${name} ${renders} renders, ${requests} requests`);
        }
        console.log(`${shape} ${n}, ${order}:`.padEnd(24), results.join(' | '));
      }
    }
  }
  process.exit();
})();

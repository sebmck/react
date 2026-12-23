'use strict';

// Lets each call of the DOM fail once, and checks that React still works on the rest of the
// page after that:
//
//   node check-failed-calls.js <React today> <build>
//
// An extension or a script can replace a function of the DOM, or remove a node, so any of them
// can throw. The root that it happens in is lost then, unless it has an error boundary. But
// React must not be stuck: another root has to render as if nothing happened. That goes wrong
// if something throws where a commit doesn't expect it, because then React never leaves it.
//
// It runs each app once for each call, in jsdom. It also does that for each value that throws
// when React reads it. It prints after which calls React was stuck, and exits with 1 if that's
// after one where the first build isn't.
//
// React today is stuck if it can't empty the container of a new root. So are we.
//
//   SERVER=<build>   A build that has react-dom/server, for hydration. The default is the
//                    first one. If it has none, nothing hydrates.
//   DEV=1            Development builds.
//   APP=lists        Only this app.

const fs = require('fs');
const path = require('path');
const {checkChannels} = require('./builds');
const {JSDOM, VirtualConsole} = require('jsdom');
const {loadVersion, installGlobals} = require('./src/compare-runs');

const IS_DEVELOPMENT = process.env.DEV === '1';

// By the class that has them. For a property, it's when it's set.
const CALLS = {
  EventTarget: ['addEventListener'],
  Node: [
    ...['appendChild', 'insertBefore', 'removeChild', 'replaceChild'],
    ...['nodeValue', 'textContent'],
  ],
  Document: ['createElement', 'createTextNode'],
  Element: ['setAttribute', 'removeAttribute', 'innerHTML', 'className'],
  CharacterData: ['data'],
  HTMLElement: ['focus', 'blur', 'hidden', 'title'],
  HTMLInputElement: ['value', 'checked', 'defaultValue'],
  CSSStyleDeclaration: ['setProperty'],
};

// Each returns what to render, one after the other. `read` throws if it's its turn.
const APPS = {
  lists: ({h}) =>
    [[1, 2, 3], [1, 2, 3, 4], [4, 3, 2, 1], [2, 4], [], [5, 6]].map((keys, i) =>
      h(
        'ul',
        {className: `list${i}`},
        keys.map(key =>
          h('li', {key, title: `${key}${i % 2}`}, h('b', null, key), ' ', i)
        )
      )
    ),
  'elements in elements': ({h}) =>
    [0, 1, 2, 3].map(i =>
      h(
        'div',
        null,
        h(
          'section',
          {title: i},
          h('p', {style: {color: i % 2 ? 'red' : 'blue'}}, 'text', i),
          i % 2 ? h('i', null, 'odd') : null,
          h('p', {dangerouslySetInnerHTML: {__html: `<b>${i}</b>`}})
        )
      )
    ),
  'effects and refs': ({h, React}) => {
    function Field({name}) {
      const ref = React.useRef(null);
      React.useLayoutEffect(() => () => {}, [name]);
      React.useEffect(() => () => {}, [name]);
      return h('input', {ref, defaultValue: name, autoFocus: true, name});
    }
    class Text extends React.Component {
      componentDidUpdate() {}
      componentWillUnmount() {}
      render() {
        return h('p', {ref() {}}, this.props.text);
      }
    }
    return [0, 1, 2, 3].map(i =>
      h(
        'div',
        null,
        h(Field, {name: i}),
        i < 2 ? h(Text, {text: i}) : null,
        h(Field, {key: `field${i}`, name: i})
      )
    );
  },
  portal: ({h, ReactDOM, document}) => {
    const container = document.createElement('div');
    return [0, 1, 2].map(i =>
      h(
        'div',
        null,
        h('p', null, i),
        i < 2
          ? ReactDOM.createPortal(h('p', {title: i}, 'text', i), container)
          : null
      )
    );
  },
  'something that waits': ({h, React}) => {
    let resolve;
    const promise = new Promise(callback => (resolve = callback));
    const Waits = ({isLast}) => {
      if (isLast) {
        resolve();
      }
      return h('i', null, React.use(promise));
    };
    return [0, 1, 2, 3].map(i =>
      h(
        React.Suspense,
        {fallback: h('b', null, 'waits')},
        h('p', null, i),
        i > 0 ? h(Waits) : null,
        i === 3 ? h(Resolves, {resolve}) : null
      )
    );
    function Resolves() {
      React.useEffect(() => resolve(), []);
      return null;
    }
  },
  'error boundary': ({h, React}) => {
    class Boundary extends React.Component {
      state = {hasFailed: false};
      static getDerivedStateFromError() {
        return {hasFailed: true};
      }
      render() {
        return this.state.hasFailed
          ? h('p', null, 'failed')
          : this.props.children;
      }
    }
    return [0, 1, 2].map(i =>
      h(
        Boundary,
        null,
        h('p', {hidden: i === 1}, i),
        h(
          'ul',
          null,
          [1, 2, 3].slice(i).map(key => h('li', {key}, key))
        )
      )
    );
  },
  'values that throw': ({h, read}) =>
    [0, 1, 2].map(i => {
      const value = {
        toString() {
          read('toString');
          return `${i}`;
        },
      };
      const style = {
        get color() {
          read('a style');
          return i % 2 ? 'red' : 'blue';
        },
      };
      return h('div', {style, title: value}, h('p', {'data-value': value}, i));
    }),
};

const wait = () => new Promise(resolve => setTimeout(resolve, 0));

function createContainer(document, html = '') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  container.innerHTML = html;
  return container;
}

// Lets one call throw, or none if it's 0. Returns how many there were, the name of that one, and
// whether React was stuck.
async function run(version, createSteps, hydrates, failingCall) {
  const {window} = new JSDOM('<!doctype html><body></body>', {
    pretendToBeVisual: true,
    // It would print the errors.
    virtualConsole: new VirtualConsole(),
  });
  const {document} = window;
  let count = 0;
  let isActive = false;
  let failed = null;
  const read = name => {
    if (isActive && ++count === failingCall) {
      failed = name;
      throw new Error(`${name} failed`);
    }
  };
  for (const className in CALLS) {
    const {prototype} = window[className];
    for (const name of CALLS[className]) {
      const property = Object.getOwnPropertyDescriptor(prototype, name);
      const key = property.value === undefined ? 'set' : 'value';
      const original = property[key];
      property[key] = function () {
        read(key === 'set' ? `setting ${name}` : name);
        return original.apply(this, arguments);
      };
      Object.defineProperty(prototype, name, property);
    }
  }

  const ignore = () => {};
  const restoreGlobals = installGlobals({
    window,
    document,
    navigator: window.navigator,
    Node: window.Node,
    HTMLElement: window.HTMLElement,
    HTMLIFrameElement: window.HTMLIFrameElement,
    reportError: ignore,
  });
  const {error, warn} = console;
  console.error = console.warn = ignore;
  try {
    const {React, ReactDOM, ReactDOMClient, Scheduler} = version.createReact();
    const h = React.createElement;
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await wait();
        try {
          Scheduler.unstable_flushAllWithoutAsserting();
        } catch {
          // It's reported to nobody then.
        }
      }
    };
    const steps = createSteps({h, React, ReactDOM, document, read});
    const options = {
      onUncaughtError: ignore,
      onCaughtError: ignore,
      onRecoverableError: ignore,
    };
    let root = null;
    if (hydrates !== null) {
      const {renderToString} = hydrates.server;
      const html = renderToString(
        createSteps({...hydrates, document, read: ignore})[
          hydrates.isDifferent ? 1 : 0
        ]
      );
      const container = createContainer(document, html);
      isActive = true;
      try {
        root = ReactDOMClient.hydrateRoot(container, steps[0], options);
      } catch {}
      await settle();
    } else {
      root = ReactDOMClient.createRoot(createContainer(document), options);
      isActive = true;
    }
    for (let i = 0; i < steps.length && root !== null; i++) {
      try {
        if (i % 2 === 1) {
          React.startTransition(() => root.render(steps[i]));
        } else {
          ReactDOM.flushSync(() => root.render(steps[i]));
        }
      } catch {}
      await settle();
    }
    isActive = false;

    // This is what it's about.
    const other = createContainer(document);
    let isStuck = false;
    try {
      const otherRoot = ReactDOMClient.createRoot(other);
      ReactDOM.flushSync(() => otherRoot.render(h('p', null, 'one')));
      isStuck = other.innerHTML !== '<p>one</p>';
      otherRoot.render(h('p', null, 'two'));
      await settle();
      isStuck ||= other.innerHTML !== '<p>two</p>';
    } catch {
      isStuck = true;
    }
    return {count, failed, isStuck};
  } finally {
    restoreGlobals();
    Object.assign(console, {error, warn});
    window.close();
  }
}

// Returns how often it was stuck after each kind of call.
async function runAll(version, server) {
  const stuck = new Map();
  let total = 0;
  for (const name in APPS) {
    if (process.env.APP !== undefined && process.env.APP !== name) {
      continue;
    }
    const ways = [[name, null]];
    // Portals can't render on the server.
    if (server !== null && name !== 'portal') {
      ways.push(
        [`${name}, hydrated`, {...server, isDifferent: false}],
        [`${name}, hydrated with other HTML`, {...server, isDifferent: true}]
      );
    }
    for (const [label, hydrates] of ways) {
      const {count} = await run(version, APPS[name], hydrates, 0);
      total += count;
      for (let call = 1; call <= count; call++) {
        const {failed, isStuck} = await run(
          version,
          APPS[name],
          hydrates,
          call
        );
        if (isStuck) {
          const key = `${label}: ${failed}`;
          stuck.set(key, (stuck.get(key) || 0) + 1);
        }
      }
    }
  }
  return {stuck, total};
}

async function main() {
  const folders = process.argv.slice(2).map(folder => path.resolve(folder));
  if (folders.length !== 2) {
    console.error('Usage: node check-failed-calls.js <React today> <build>');
    process.exit(1);
  }
  const serverFolder = path.resolve(process.env.SERVER || folders[0]);
  let server = null;
  if (
    fs.existsSync(
      path.join(
        serverFolder,
        'react-dom/cjs/react-dom-server.node.production.js'
      )
    )
  ) {
    process.env.NODE_ENV = 'production';
    const requireServer = createRequireFromBuild(serverFolder);
    const React = requireServer('react');
    server = {
      React,
      ReactDOM: requireServer('react-dom'),
      h: React.createElement,
      server: requireServer('react-dom/server.node'),
    };
  } else {
    console.log('Nothing hydrates, because SERVER has no react-dom/server.');
  }

  // An error that nobody catches is one of those that this is for.
  process.on('uncaughtException', () => {});
  checkChannels(folders);
  const results = [];
  for (const folder of folders) {
    const name = path.basename(folder);
    const version = await loadVersion(name, folder, IS_DEVELOPMENT);
    const result = await runAll(version, server);
    results.push(result);
    const count = [...result.stuck.values()].reduce((sum, n) => sum + n, 0);
    console.log(`${name}: ${result.total} calls failed, stuck after ${count}`);
    for (const [key, times] of result.stuck) {
      console.log(`  ${key}${times > 1 ? ` (${times} times)` : ''}`);
    }
  }
  const [today, build] = results;
  const added = [...build.stuck.keys()].filter(key => !today.stuck.has(key));
  if (added.length > 0) {
    console.log(
      `\nOnly the second one is stuck after:\n  ${added.join('\n  ')}`
    );
  }
  // Timers of jsdom would keep this running.
  process.exit(added.length > 0 ? 1 : 0);
}

// The server's files find `react` next to them, but not in node_modules.
function createRequireFromBuild(folder) {
  const Module = require('module');
  const original = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    return /^(react|react-dom|scheduler)(\/|$)/.test(request)
      ? original.call(this, path.join(folder, request), ...rest)
      : original.call(this, request, ...rest);
  };
  return request => require(request);
}

main();

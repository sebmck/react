'use strict';

// Whether React stays right if the stack is full at any place while it compares:
//
//   node every-call.js <build>
//
// In a real page, the engine decides which call has no room anymore. So this lets every call
// that React makes while comparing throw, one after the other, each time in a new app. With
// more than one in a row, there's also no room for what handles the first.
//
//   IN_A_ROW=1,2          How many calls throw, one row for each.
//
// An error that React reports isn't a mistake, and the page may stay as it was until the next
// update. What it still finds:
// - A few calls that put the namespace of an added element on the stack, or take it off, leave
//   the wrong one.
// - Two calls that take new updates into the state lose one. React today does at more of them.

const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');
const {JSDOM} = require('jsdom');

const IN_A_ROW = (process.env.IN_A_ROW || '1,2,3,5,8,20')
  .split(',')
  .map(Number);
const build = path.resolve(process.argv[2]);

const calls = {
  // How many functions that compare are running.
  depth: 0,
  count: 0,
  failAt: 0,
  inARow: 1,
  failed: null,
  enter(name) {
    if (calls.depth === 0) {
      return;
    }
    const index = ++calls.count;
    if (
      calls.failAt > 0 &&
      index >= calls.failAt &&
      index < calls.failAt + calls.inARow
    ) {
      calls.failed ??= name;
      throw new RangeError('Maximum call stack size exceeded');
    }
  },
};
globalThis.$calls = calls;

// React today doesn't compare, so there it's every call while it renders.
const COMPARING = ['compareNode', 'updateInside'];
const RENDERING = ['renderRootSync'];
const found = new Set();
let failing = COMPARING;
const failCalls = ({types, template}) => ({
  visitor: {
    Function: {
      exit({node, parent}) {
        const name = node.id?.name ?? parent.id?.name ?? 'without a name';
        const enter = template.statement.ast(
          `$calls.enter(${JSON.stringify(name)});`
        );
        if (!types.isBlockStatement(node.body)) {
          node.body = types.blockStatement([types.returnStatement(node.body)]);
        }
        if (failing.includes(name)) {
          found.add(name);
          node.body.body = [
            enter,
            template.statement(
              'try { $calls.depth++; BODY } finally { $calls.depth--; }'
            )({BODY: node.body.body}),
          ];
        } else {
          node.body.body.unshift(enter);
        }
      },
    },
  },
});

const files = {
  react: 'react/cjs/react.production.js',
  scheduler: 'scheduler/cjs/scheduler.production.js',
  'react-dom': 'react-dom/cjs/react-dom.production.js',
  'react-dom/client': 'react-dom/cjs/react-dom-client.production.js',
};
const codeOf = {};
for (const [id, file] of Object.entries(files)) {
  codeOf[id] = fs.readFileSync(path.join(build, file), 'utf8');
}
if (!codeOf['react-dom/client'].includes('function compareNode(')) {
  failing = RENDERING;
}
codeOf['react-dom/client'] = babel.transformSync(codeOf['react-dom/client'], {
  configFile: false,
  babelrc: false,
  compact: false,
  plugins: [failCalls],
}).code;
if (found.size !== failing.length) {
  throw new Error(`${build} doesn't have ${failing.join(' and ')}.`);
}

let modules;
function load(id) {
  if (modules[id] === undefined) {
    const code = codeOf[id];
    modules[id] = {exports: {}};
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', 'require', code)(
      modules[id],
      modules[id].exports,
      load
    );
  }
  return modules[id].exports;
}
let React, createRoot, createPortal, flushSync, h;
// Also after each mistake, so that it can't lead to others.
function loadReact() {
  // A new document too, because React listens to it, which would keep every copy in memory.
  globalThis.window?.close();
  const {window} = new JSDOM('<!doctype html><body></body>');
  globalThis.window = window;
  globalThis.document = window.document;
  for (const name of ['HTMLElement', 'HTMLIFrameElement', 'Node', 'Event']) {
    globalThis[name] = window[name];
  }
  modules = {};
  React = load('react');
  ({createRoot} = load('react-dom/client'));
  ({createPortal, flushSync} = load('react-dom'));
  h = React.createElement;
}

// Providers of the same context and of others inside of each other, with everything around them
// that React compares in its own way. Each reader knows what it has to show.
function mountApp() {
  const A = React.createContext('none');
  const B = React.createContext('none');
  const set = {};
  const log = [];
  const Reader = React.memo(({expected}) =>
    h('i', {title: expected}, `${React.useContext(A)} ${React.useContext(B)}`)
  );
  const Local = ({name, children}) => {
    const [count, setCount] = React.useState(0);
    set[name] = setCount;
    React.useEffect(() => {
      log.push(`${name} ${count}`);
      return () => log.push(`${name} ${count} ends`);
    }, [name, count]);
    return h('p', {title: count}, 'local ' + count, children);
  };
  const Unchanged = React.memo(() =>
    h(
      A,
      {value: 'same'},
      h(Local, {name: 'unchanged'}, h(Reader, {expected: 'same none'}))
    )
  );
  class ClassProvider extends React.Component {
    state = {count: 0};
    render() {
      set.class = count => this.setState({count});
      const value = `class${this.state.count}-${this.props.count}`;
      return h(
        B,
        {value},
        h(Reader, {expected: `a${this.props.count} ${value}`}),
        this.props.children
      );
    }
  }
  class Boundary extends React.Component {
    state = {hasFailed: false};
    static getDerivedStateFromError() {
      return {hasFailed: true};
    }
    render() {
      return this.state.hasFailed ? 'failed' : this.props.children;
    }
  }
  const portal = document.createElement('div');
  const App = () => {
    const [n, setCount] = React.useState(0);
    set.app = setCount;
    const read = expected => h(Reader, {expected});
    return h(
      'main',
      null,
      h(
        A,
        {value: `a${n}`},
        read(`a${n} none`),
        h(
          'div',
          null,
          h(
            B,
            {value: `b${n}`},
            h(A, {value: `c${n}`}, h('span', null, read(`c${n} b${n}`))),
            read(`a${n} b${n}`),
            h(
              Boundary,
              null,
              h(
                A,
                {value: `d${n}`},
                h(Local, {name: 'deep'}, read(`d${n} b${n}`)),
                read(`d${n} b${n}`)
              )
            )
          )
        ),
        h(ClassProvider, {count: n}, h(Local, {name: 'inClass'}, `x${n}`)),
        h('svg', null, h('g', null, n === 0 ? null : h('title', null, n))),
        createPortal(h(A, {value: `p${n}`}, read(`p${n} none`)), portal),
        h(
          'ul',
          null,
          [0, 1, 2].map(row =>
            h(
              'li',
              {key: row},
              h(B, {value: `row${row}-${n}`}, read(`a${n} row${row}-${n}`))
            )
          )
        )
      ),
      h(Unchanged),
      read('none none'),
      // What an update adds.
      n === 0
        ? null
        : h(
            A,
            {key: n, value: `new${n}`},
            h(
              'svg',
              null,
              h(B, {value: `in${n}`}, h('g', null, read(`new${n} in${n}`))),
              // Outside of an svg, React would put it into the head.
              h('g', null, h('title', null, n)),
              h(
                'foreignObject',
                null,
                h(Boundary, null, h(A, {value: 'inner'}, read('inner none')))
              )
            ),
            createPortal(h('b', null, read(`new${n} none`)), portal),
            h('u', null, read(`new${n} none`))
          )
    );
  };
  const container = document.createElement('div');
  const otherContainer = document.createElement('div');
  const reported = [];
  const report = error => {
    // It says what happened, and then renders again or removes the app.
    if ((error.cause ?? error) instanceof RangeError) {
      didReport = true;
    } else {
      reported.push(error.message);
    }
  };
  let didReport = false;
  const root = createRoot(container, {
    onUncaughtError: report,
    onCaughtError: report,
    onRecoverableError: report,
  });
  const otherRoot = createRoot(otherContainer, {onUncaughtError: report});
  flushSync(() => root.render(h(App)));
  let renders = 0;
  return {
    set,
    getMistakes(count) {
      const mistakes = [];
      const readers = [container, portal].flatMap(node =>
        Array.from(node.querySelectorAll('i'))
      );
      for (const reader of readers) {
        const {textContent} = reader;
        const title = reader.getAttribute('title');
        if (textContent !== title) {
          mistakes.push(`shows "${textContent}" instead of "${title}"`);
        }
      }
      if (
        !didReport &&
        (readers.length !== (count === 0 ? 12 : 16) ||
          readers[0].getAttribute('title') !== `a${count} none`)
      ) {
        mistakes.push("didn't update");
      }
      for (const node of container.querySelectorAll('*')) {
        const isSVG = /^(svg|g|clipPath|foreignObject)$/.test(node.localName);
        const isInG = /^(g|clipPath)$/.test(node.parentNode.localName);
        if (node.namespaceURI.endsWith('svg') !== (isSVG || isInG)) {
          mistakes.push(`<${node.localName}> has the wrong namespace`);
        }
      }
      flushSync(() =>
        otherRoot.render(h(Reader, {key: ++renders, expected: 'none none'}))
      );
      if (otherContainer.textContent !== 'none none') {
        mistakes.push(`another root shows "${otherContainer.textContent}"`);
      }
      if (document.head.firstChild !== null) {
        mistakes.push('a title is in the head');
      }
      if (new Set(log).size !== log.length) {
        mistakes.push('an effect ran twice');
      }
      return mistakes.concat(reported.splice(0).map(text => 'reports ' + text));
    },
    unmount() {
      flushSync(() => {
        root.unmount();
        otherRoot.unmount();
      });
    },
  };
}

// Those that don't update the app itself leave its count as it is.
const updates = {
  'the whole app': (set, n) => set.app(n),
  'the app and components in it': (set, n) => {
    set.deep(n);
    set.unchanged(n);
    set.class(n);
    set.app(n);
  },
  'a component far below': (set, n) => set.deep(n),
  'several far below': (set, n) => {
    set.deep(n);
    set.unchanged(n);
    set.inClass(n);
  },
};

async function main() {
  let wrong = 0;
  for (const [name, update] of Object.entries(updates)) {
    for (const inARow of IN_A_ROW) {
      const mistakes = {};
      let count = 0;
      loadReact();
      let wrongHere = 0;
      while (true) {
        const app = mountApp();
        const all = app.getMistakes(0);
        if (all.length > 0) {
          throw new Error('Already wrong before the update: ' + all);
        }
        const run = n => {
          try {
            flushSync(() => update(app.set, n));
          } catch (error) {
            all.push('throws ' + error.message);
          }
          // Not in what checks it.
          calls.failAt = 0;
          all.push(
            ...app
              .getMistakes(name.includes('app') ? n : 0)
              .map(text => (n === 1 ? text : 'at the next update: ' + text))
          );
        };
        Object.assign(calls, {
          count: 0,
          failAt: count + 1,
          inARow,
          failed: null,
        });
        run(1);
        const {failed} = calls;
        run(2);
        if (all.length === 0) {
          app.unmount();
        } else {
          loadReact();
        }
        // What React has scheduled keeps the app in memory until it ran.
        await new Promise(resolve => setImmediate(resolve));
        if (failed === null) {
          break;
        }
        count++;
        if (all.length > 0) {
          wrongHere++;
          for (const mistake of new Set(all.map(text => text.slice(0, 90)))) {
            (mistakes[mistake] ??= []).push(`${failed} (${count})`);
          }
        }
      }
      wrong += wrongHere;
      console.log(
        `${name}, ${inARow} in a row: ${count} calls, ${wrongHere} wrong`
      );
      for (const [mistake, places] of Object.entries(mistakes)) {
        console.log(`  ${places.length} ${mistake}, at ${places.slice(0, 5)}`);
      }
    }
  }
  console.log(`${wrong} calls lead to a mistake`);
  process.exit(wrong > 0 ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

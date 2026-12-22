'use strict';

/**
 * Shows when each request of a small app starts, for every kind of waterfall.
 *
 *   node fixtures/waterfalls/measure.js <build> [<build> ...]
 *
 * A build is a directory with react, react-dom and scheduler in it. Run it from
 * the root of a checkout, because it uses esbuild and jsdom from there. Every
 * request takes 100 ms, so a request that starts at about 100 waited for
 * another one, and one that starts at about 0 didn't.
 *
 * `unneeded` lists the requests that the page that's shown at the end didn't
 * read, and `done` is when that page was complete.
 */

const path = require('path');
const vm = require('vm');
const {createRequire} = require('module');
const requireFromCheckout = createRequire(path.resolve('package.json'));

const REQUEST_TIME = 100;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function loadBuild(directory) {
  const esbuild = requireFromCheckout('esbuild');
  const dir = path.resolve(directory);
  const result = await esbuild.build({
    stdin: {
      contents: `module.exports = {
        React: require('react'),
        ReactDOM: require('react-dom'),
        ReactDOMClient: require('react-dom/client'),
      };`,
      resolveDir: dir,
    },
    alias: {
      react: path.join(dir, 'react'),
      'react-dom': path.join(dir, 'react-dom'),
      scheduler: path.join(dir, 'scheduler'),
    },
    define: {'process.env.NODE_ENV': '"production"'},
    bundle: true,
    write: false,
    format: 'cjs',
    logLevel: 'error',
  });
  return result.outputFiles[0].text;
}

function evaluate(code, window) {
  const module_ = {exports: {}};
  vm.runInThisContext(
    `(function (module, exports, window, document, navigator) {${code}\n})`
  )(module_, module_.exports, window, window.document, window.navigator);
  return module_.exports;
}

// Every kind returns what to render first, and how to update it.
const kinds = {
  'siblings, new page': ({h, Boundary, Data}) => ({
    mount: h(Boundary, null, h(Data, {id: 'a'}), h(Data, {id: 'b'})),
  }),
  'siblings, transition': ({h, Boundary, Data}) => ({
    mount: h(Boundary, null, 'old'),
    update: h(Boundary, null, h(Data, {id: 'a'}), h(Data, {id: 'b'})),
  }),
  'boundaries next to each other': ({h, Boundary, Data}) => ({
    mount: [
      h(Boundary, {key: 1}, h(Data, {id: 'a'})),
      h(Boundary, {key: 2}, h(Data, {id: 'b'})),
    ],
  }),
  'parent creates child, new page': ({h, Boundary, Data, read}) => {
    function Parent() {
      return [read('parent'), h(Data, {key: 1, id: 'child'})];
    }
    return {mount: h(Boundary, null, h(Parent))};
  },
  'parent gets child as prop, new page': ({h, Boundary, Data}) => ({
    mount: h(Boundary, null, h(Data, {id: 'parent'}, h(Data, {id: 'child'}))),
  }),
  'gate that turns out closed, new page': ({h, Boundary, Data, read}) => {
    function Gate({children}) {
      return read('user') === 'user:0' ? 'sign in' : children;
    }
    return {mount: h(Boundary, null, h(Gate, null, h(Data, {id: 'secret'})))};
  },
  'provider with data around a child, new page': ({
    h,
    React,
    Boundary,
    read,
  }) => {
    const User = React.createContext(null);
    function Provider({children}) {
      return h(User, {value: read('user')}, children);
    }
    function Posts() {
      return read('posts-of-' + React.use(User));
    }
    return {mount: h(Boundary, null, h(Provider, null, h(Posts)))};
  },
  'parent creates child, refresh': ({h, Boundary, Data, read, Version}) => {
    function Parent() {
      return [read('parent'), h(Data, {key: 1, id: 'child'})];
    }
    const app = version =>
      h(Version, {value: version}, h(Boundary, null, h(Parent)));
    return {mount: app(0), update: app(1)};
  },
  'child needs parent, new page': ({h, Boundary, Data, read}) => {
    function Parent() {
      return h(Data, {id: 'child-of-' + read('parent')});
    }
    return {mount: h(Boundary, null, h(Parent))};
  },
  'child needs parent, refresh, same answer': ({
    h,
    Boundary,
    Data,
    read,
    Version,
  }) => {
    function Parent() {
      return h(Data, {id: 'child-of-' + read('parent').split(':')[0]});
    }
    const app = version =>
      h(Version, {value: version}, h(Boundary, null, h(Parent)));
    return {mount: app(0), update: app(1)};
  },
  'child needs parent, refresh, other answer': ({
    h,
    Boundary,
    Data,
    read,
    Version,
  }) => {
    function Parent() {
      return h(Data, {id: 'child-of-' + read('parent')});
    }
    const app = version =>
      h(Version, {value: version}, h(Boundary, null, h(Parent)));
    return {mount: app(0), update: app(1)};
  },
  'three levels, refresh': ({h, Boundary, read, Version}) => {
    function Level({n}) {
      const text = read('level' + n);
      return [text, n < 3 ? h(Level, {key: 1, n: n + 1}) : null];
    }
    const app = version =>
      h(Version, {value: version}, h(Boundary, null, h(Level, {n: 1})));
    return {mount: app(0), update: app(1)};
  },
  'child removed by the refresh': ({h, Boundary, Data, read, Version}) => {
    function Parent() {
      return read('parent') === 'parent:0' ? h(Data, {id: 'child'}) : 'empty';
    }
    const app = version =>
      h(Version, {value: version}, h(Boundary, null, h(Parent)));
    return {mount: app(0), update: app(1)};
  },
  'route in context, navigation': ({h, Boundary, read, React}) => {
    const Route = React.createContext(null);
    function Page() {
      return [read('page' + React.use(Route)), h(Comments, {key: 1})];
    }
    function Comments() {
      return read('comments' + React.use(Route));
    }
    const app = id => h(Route, {value: id}, h(Boundary, null, h(Page)));
    return {mount: app(1), update: app(2)};
  },
  'route in props, navigation': ({h, Boundary, Data}) => {
    function Page({id}) {
      return h(Data, {id: 'page' + id}, h(Data, {id: 'comments' + id}));
    }
    const app = id => h(Boundary, null, h(Page, {id}));
    return {mount: app(1), update: app(2)};
  },
  'two use() in one component': ({h, Boundary, read}) => {
    function Both() {
      return read('a') + read('b');
    }
    return {mount: h(Boundary, null, h(Both))};
  },
  'two use(), both started before': ({h, Boundary, React, load, read}) => {
    function Both() {
      const a = load('a');
      const b = load('b');
      return [React.use(a), React.use(b), read('a'), read('b')];
    }
    return {mount: h(Boundary, null, h(Both))};
  },
  'lazy, then its data': ({h, Boundary, React, Data, load}) => {
    const Lazy = React.lazy(() =>
      load('code').then(() => ({default: () => h(Data, {id: 'data'})}))
    );
    return {mount: h(Boundary, null, h(Lazy))};
  },
  'lazy layout around a page': ({h, Boundary, React, Data, load}) => {
    const Lazy = React.lazy(() =>
      load('code').then(() => ({default: ({children}) => children}))
    );
    return {mount: h(Boundary, null, h(Lazy, null, h(Data, {id: 'data'})))};
  },
};

async function run(code, kind) {
  const {JSDOM} = requireFromCheckout('jsdom');
  const {window} = new JSDOM('<!doctype html><div id="root"></div>', {
    pretendToBeVisual: true,
  });
  const errors = [];
  const {React, ReactDOMClient} = evaluate(code, window);
  const h = React.createElement;
  let log = [];
  let start = 0;
  let cache = new Map();
  const onPage = new Set();
  const Version = React.createContext(0);

  function load(id, version = 0) {
    const key = id + ':' + version;
    let promise = cache.get(key);
    if (promise === undefined) {
      log.push({key: id, version, at: performance.now() - start});
      promise = wait(REQUEST_TIME).then(() => key);
      cache.set(key, promise);
    }
    return promise;
  }
  function read(id) {
    const version = React.use(Version);
    const text = React.use(load(id, version));
    React.useLayoutEffect(() => {
      onPage.add(text);
      return () => onPage.delete(text);
    }, [text]);
    return text;
  }
  function Data({id, children}) {
    return [read(id), h(React.Fragment, {key: 1}, children)];
  }
  function Boundary({children}) {
    return h(React.Suspense, {fallback: '...'}, children);
  }

  const {mount, update} = kinds[kind]({
    h,
    React,
    Boundary,
    Data,
    Version,
    load,
    read,
  });
  const container = window.document.getElementById('root');
  const root = ReactDOMClient.createRoot(container, {
    onUncaughtError: error => errors.push(String(error)),
    onRecoverableError: error => errors.push(String(error)),
  });
  let html = '';
  let done = 0;
  const observer = new window.MutationObserver(() => {
    html = container.innerHTML;
    done = performance.now() - start;
  });
  observer.observe(container, {
    childList: true,
    characterData: true,
    attributes: true,
    subtree: true,
  });
  start = performance.now();
  root.render(mount);
  await wait(REQUEST_TIME * 5);
  if (update !== undefined) {
    log = [];
    start = performance.now();
    React.startTransition(() => root.render(update));
    await wait(REQUEST_TIME * 5);
  }
  html = container.innerHTML;
  const unneeded = log
    .filter(e => e.key !== 'code' && !onPage.has(e.key + ':' + e.version))
    .map(e => e.key);
  root.unmount();
  return {log, unneeded, done, html, errors};
}

async function main() {
  const builds = process.argv.slice(2);
  const only = process.env.ONLY;
  for (const kind of Object.keys(kinds)) {
    if (only && !kind.includes(only)) {
      continue;
    }
    console.log(kind);
    const pages = new Set();
    for (const build of builds) {
      const {log, unneeded, done, html, errors} = await run(
        await loadBuild(build),
        kind
      );
      pages.add(html);
      console.log(
        '  ' +
          path.basename(build).padEnd(10) +
          log.map(e => `${e.key} ${Math.round(e.at)}`).join(', ') +
          ` | done ${Math.round(done)}` +
          (unneeded.length ? ` | unneeded ${unneeded.join(', ')}` : '') +
          (errors.length ? ` | errors ${errors.join('; ')}` : '')
      );
    }
    if (pages.size > 1) {
      console.log('  DIFFERENT PAGES', [...pages]);
      process.exitCode = 1;
    }
  }
  process.exit();
}

module.exports = {loadBuild, evaluate};
if (require.main === module) {
  main();
}

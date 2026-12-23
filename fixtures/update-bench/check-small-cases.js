'use strict';

/**
 * Runs all combinations of what a few small apps can have in React today and in a build, and
 * fails if a page shows something else, or its effects don't run in the same order.
 *
 *   node check-small-cases.js <React today> <build> [more builds]
 *   node check-small-cases.js --mistakes <React today>
 *
 *   ONLY=fallbacks    Only this group: deferred, fallbacks or hydrating.
 *   SHOW=10           Print the first 10 differences of each group, instead of 3.
 *   DEV=1             Development builds. STRICT=1 also puts StrictMode around each app.
 *   SERVER=<build>    A build with react-dom/server, see build.js. Without it, no page is
 *                     hydrated, and it says so.
 *
 * Random apps hardly ever have only one feature, and what's next to it can hide a bug: any
 * later update brings a lost value back. Each time that random apps found nothing, but there
 * was a bug, one of these had it. They take a few minutes.
 *
 * `--mistakes` checks that each group still finds something. It builds the current commit with
 * each patch in small-case-mistakes/, and fails if the group doesn't notice it. If one doesn't
 * apply anymore, that code changed, and it needs a new mistake.
 *
 * It exits with 1 if anything is different. How often something renders may be different, and is
 * only printed.
 */

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {createRandom, loadVersion} = require('./src/compare-runs');
const {loadServer} = require('./src/render-page');
const {runApp} = require('./searches/page');

const IS_DEVELOPMENT = process.env.DEV === '1';
const never = new Promise(() => {});

// All combinations of the values, as objects with the same keys.
function combine(values) {
  return Object.entries(values).reduce(
    (cases, [key, options]) =>
      cases.flatMap(given =>
        options.map(option => ({...given, [key]: option}))
      ),
    [{}]
  );
}

function getVisibleText(node) {
  if (node.nodeType === 3) {
    return node.data;
  }
  return node.style?.display === 'none'
    ? ''
    : Array.from(node.childNodes, getVisibleText).join('');
}

// A boundary that's waiting because of an old or initial deferred value. The page has to go on
// without it. `around` is what's between the component with that value and the one that waits.
const deferred = {
  cases: combine({
    waitsWith: ['old value', 'initial value'],
    around: ['nothing', 'component', 'element', 'memo', 'class', 'two values'],
    isNew: [true, false],
    context: ['none', 'read', 'read and changed'],
    priority: ['urgent', 'default', 'transition'],
    nextTo: ['nothing', 'text', 'data', 'something that waits'],
  }).filter(
    // There's no old value if it's new.
    ({waitsWith, isNew}) => waitsWith !== 'old value' || !isNew
  ),
  async run(page, {waitsWith, around, isNew, context, priority, nextTo}) {
    const {React} = page;
    const {createElement: h, useDeferredValue} = React;
    const Context = React.createContext(0);
    const Need = ({value, bad}) => {
      page.countRender();
      return h('b', null, value === bad ? React.use(never) : value);
    };
    const MemoNeed = React.memo(Need);
    class ClassNeed extends React.Component {
      render() {
        return h(Need, this.props);
      }
    }
    const Tab = ({tab}) => {
      page.countRender();
      if (context !== 'none') {
        React.useContext(Context);
      }
      const hasInitial = waitsWith === 'initial value';
      const value = useDeferredValue(tab, hasInitial ? 'initial' : undefined);
      const second = useDeferredValue(tab, 'initial');
      const bad = hasInitial ? 'initial' : value === tab ? null : value;
      const props = {value, bad};
      switch (around) {
        case 'nothing':
          return value === bad ? React.use(never) : value;
        case 'component':
          return h(Need, props);
        case 'element':
          return h('section', null, h('p', null, h(Need, props)));
        case 'memo':
          return h(MemoNeed, props);
        case 'class':
          return h(ClassNeed, props);
        default:
          return [
            h(Need, {key: 1, ...props}),
            h(Need, {key: 2, value: second, bad: 'initial'}),
          ];
      }
    };
    const Other = ({tab}) => {
      if (tab === 'b' && nextTo === 'data') {
        React.use(page.load('other'));
      } else if (tab === 'b' && nextTo === 'something that waits') {
        React.use(never);
      }
      return 'other ';
    };
    let setTab;
    let setContext;
    const Page = () => {
      const [tab, _setTab] = React.useState('a');
      setTab = _setTab;
      return h(
        'main',
        null,
        tab,
        ': ',
        h(
          React.Suspense,
          {fallback: 'waiting'},
          nextTo === 'nothing' ? null : h(Other, {tab}),
          isNew && tab === 'a' ? 'home' : h(Tab, {tab})
        )
      );
    };
    const element = h(Page);
    const App = () => {
      const [value, _setContext] = React.useState(0);
      setContext = _setContext;
      return h(Context.Provider, {value}, element);
    };
    const {container, render} = page.createRoot(page.createContainer());
    page.update('urgent', () => render(h(App)));
    await page.settle();
    page.see('opens', container);
    page.update(priority, () => setTab('b'));
    await page.tasks();
    await page.tasks();
    page.see('shows the other tab', container);
    if (context === 'read and changed') {
      page.update('urgent', () => setContext(1));
      await page.tasks();
      page.see('another context', container);
    }
    page.resolveName('other');
    await page.tasks();
    page.see('data arrives', container);
    page.letTimePass(400);
    await page.tasks();
    page.see('after 400 ms', container);
    await page.settle();
    page.see('at rest', container);
  },
};

// An urgent update makes one or two boundaries wait, next to everything that has effects or
// state of its own.
const CONTENTS = [
  'data',
  'new row, data',
  'data, new row',
  'row, data',
  'changed row, data',
  'context, data',
  'boundary',
  'portal, data',
  'deferred, data',
  'class, data',
  'data, data',
  'memo, data',
  'store, data',
  'activity, data',
];
const fallbacks = {
  cases: combine({
    first: CONTENTS,
    second: ['nothing', 'same', 'data', 'new row', 'text'],
    isReversed: [false, true],
    then: [
      'data arrives',
      'updates while it waits',
      'is removed',
      'goes back',
      'a context changes',
      'data arrives with an update',
    ],
  }),
  async run(page, {first, second, isReversed, then}) {
    const {React, ReactDOM} = page;
    const {createElement: h} = React;
    const Context = React.createContext('context 0');
    const own = new Map();
    const store = {value: 0, listeners: new Set()};
    const names = new Set();
    const setStore = value => {
      store.value = value;
      store.listeners.forEach(listener => listener());
    };

    const Data = ({name}) => {
      page.countRender();
      if (name !== null) {
        names.add(name);
        React.use(page.load(name));
      }
      return h('b', null, name ?? 'ready');
    };
    const Row = ({name, children}) => {
      page.countRender();
      const [state, setState] = React.useState(0);
      own.set(name, setState);
      React.useInsertionEffect(() => page.effect(`insertion ${name}`), [name]);
      React.useLayoutEffect(() => page.effect(`layout ${name}`), [name]);
      React.useEffect(() => page.effect(`effect ${name}`), [name]);
      const ref = React.useCallback(
        element => {
          page.log(`${element === null ? 'clears ' : ''}ref ${name}`);
        },
        [name]
      );
      return h('i', {ref}, name, state, children);
    };
    const ContextReader = () => {
      page.countRender();
      return h('em', null, React.useContext(Context));
    };
    const Deferred = ({value}) =>
      h('s', null, value, '.', React.useDeferredValue(value, 'initial'));
    const subscribe = listener => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    };
    const Store = () =>
      h(
        'q',
        null,
        React.useSyncExternalStore(subscribe, () => store.value)
      );
    class Class extends React.Component {
      componentDidMount() {
        page.log('did mount');
      }
      componentDidUpdate(prevProps) {
        page.log(`did update ${prevProps.value} to ${this.props.value}`);
      }
      componentWillUnmount() {
        page.log('will unmount');
      }
      render() {
        return h('u', null, this.props.value);
      }
    }
    const Memo = React.memo(({value}) => h('small', null, value));

    // With an odd step, it needs data.
    const getContent = (kind, id, step) => {
      const waits = step % 2 === 1;
      const data = waits
        ? h(Data, {key: 'data', name: `${id}${step}`})
        : h('b', {key: 'old'}, 'old');
      const newRow = waits ? h(Row, {key: 'new', name: `${id} new`}) : null;
      const row = (name, children) => h(Row, {key: 'row', name}, children);
      switch (kind) {
        case 'data':
          return data;
        case 'new row, data':
          return [newRow, data];
        case 'data, new row':
          return [data, newRow];
        case 'row, data':
          return [row(`${id} row`), data];
        case 'changed row, data':
          return [row(`${id} row ${step}`), data];
        case 'context, data':
          return [
            waits ? h(ContextReader, {key: 'new'}) : null,
            data,
            h(ContextReader, {key: 'reader'}),
          ];
        case 'boundary':
          return [
            row(`${id} outside`),
            h(
              React.Suspense,
              {key: 'boundary', fallback: 'waiting inside'},
              row(`${id} inside`),
              data
            ),
          ];
        case 'portal, data':
          return [
            ReactDOM.createPortal(row(`${id} portal`), other, 'portal'),
            data,
          ];
        case 'deferred, data':
          return [h(Deferred, {key: 'deferred', value: step}), data];
        case 'class, data':
          return [h(Class, {key: 'class', value: step}), data];
        case 'data, data':
          return [
            data,
            waits ? h(Data, {key: 'data 2', name: `${id}${step} 2`}) : null,
          ];
        case 'memo, data':
          return [h(Memo, {key: 'memo', value: step}), data];
        case 'store, data':
          return [h(Store, {key: 'store'}), data];
        case 'activity, data':
          return [
            h(
              React.Activity,
              {key: 'activity', mode: 'visible'},
              row(`${id} activity`)
            ),
            data,
          ];
        case 'new row':
          return newRow;
        default:
          return `text ${step}`;
      }
    };
    const getPart = (kind, id, step) => {
      if (kind === 'nothing') {
        return null;
      }
      const content = getContent(kind, id, step);
      if (kind === 'new row' || kind === 'text') {
        return h('div', {key: id}, content);
      }
      const fallback = h(Row, {name: `${id} fallback`});
      return h(React.Suspense, {key: id, fallback}, content);
    };

    let setStep;
    let setContext;
    const Page = () => {
      const [step, _setStep] = React.useState(0);
      setStep = _setStep;
      if (step === -1) {
        return 'removed';
      }
      const parts = [
        getPart(first, 'A', step),
        getPart(second === 'same' ? first : second, 'B', step),
      ];
      return h('main', null, isReversed ? parts.reverse() : parts);
    };
    const element = h(Page);
    const App = () => {
      const [value, _setContext] = React.useState('context 0');
      setContext = _setContext;
      return h(Context.Provider, {value}, element);
    };

    const other = page.createContainer();
    const {container, render} = page.createRoot(page.createContainer());
    const see = description => page.see(description, container, other);
    const letAllArrive = () => names.forEach(name => page.resolveName(name));
    const update = callback => page.update('urgent', callback);

    update(() => render(h(App)));
    await page.settle();
    see('opens');
    update(() => setStep(1));
    see('waits');
    await page.settle();
    see('at rest');
    switch (then) {
      case 'data arrives':
        letAllArrive();
        break;
      case 'updates while it waits':
        update(() => setStep(3));
        see('waits for something else');
        update(() => own.get('A row')?.(7));
        await page.settle();
        letAllArrive();
        break;
      case 'is removed':
        update(() => setStep(-1));
        break;
      case 'goes back':
        update(() => setStep(2));
        break;
      case 'a context changes':
        update(() => setContext('context 1'));
        see('another context');
        update(() => setStore(5));
        await page.settle();
        letAllArrive();
        break;
      default:
        letAllArrive();
        update(() => setStep(5));
        see('arrives, and waits again');
    }
    see('after that');
    for (let i = 0; i < 3; i++) {
      await page.settle();
      letAllArrive();
    }
    await page.settle();
    see('at the end');
  },
};

// The server doesn't render what's hidden, and React renders that last. People can use the page
// before.
const hydrating = {
  needsServer: true,
  cases: combine({
    when: ['before it hydrates', 'before the rest renders', 'after that'],
    priority: ['urgent', 'default', 'transition'],
    content: ['element', 'component', 'two'],
    waits: [false, true],
    mode: ['visible', 'hidden'],
  }),
  async run(page, {when, priority, content, waits, mode}, server) {
    const createApp = ({React}, isServer) => {
      const {createElement: h} = React;
      const Part = () => {
        if (waits && !isServer) {
          React.use(never);
        }
        if (!isServer) {
          page.countRender();
        }
        return h('p', null, 'part');
      };
      const children =
        content === 'element'
          ? h('p', null, 'part')
          : content === 'component'
            ? h(Part)
            : [h('i', {key: 1}, 'first'), h(Part, {key: 2})];
      return function App() {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return h(
          'main',
          null,
          h('b', null, count),
          h(React.Activity, {mode}, children)
        );
      };
    };
    let setCount = null;
    const container = page.createContainer();
    container.innerHTML = server.ReactDOMServer.renderToString(
      server.React.createElement(createApp(server, true))
    );
    setCount = null;
    page.hydrateRoot(container, page.React.createElement(createApp(page)));
    const renderUntilCommit = async () => {
      await page.microtasks();
      page.Scheduler.unstable_flushUntilNextPaint();
      await page.microtasks();
    };
    if (when === 'after that') {
      await page.settle();
    } else {
      for (let i = 0; setCount === null; i++) {
        if (i === 100) {
          throw new Error("It doesn't hydrate");
        }
        await renderUntilCommit();
      }
      if (when === 'before the rest renders') {
        await renderUntilCommit();
      }
    }
    page.update(priority, () => setCount(count => count + 1));
    await page.settle();
    page.see('at rest', container);
    // With comments and what's hidden.
    page.log(container.innerHTML.replace(/<!--.*?-->/g, ''));
  },
};

const GROUPS = {deferred, fallbacks, hydrating};

// Returns what the page showed and which effects ran, or what went wrong.
async function runCase(group, version, given, server, isToday) {
  const lines = [];
  let renders = 0;
  const search = {
    async run(page) {
      const log = [];
      const smallPage = {
        ...page,
        log: text => log.push(text),
        effect(name) {
          log.push(name);
          return () => log.push(`cleans up ${name}`);
        },
        countRender: () => renders++,
        see(description, ...containers) {
          const text = containers.map(getVisibleText).join(' / ');
          lines.push(`${description}: "${text}" ${log.splice(0).join(', ')}`);
        },
      };
      await group.run(smallPage, given, server);
      lines.push(...log);
    },
  };
  const {wrong, steps} = await runApp(search, version, createRandom(1), {
    isDocument: false,
    hasWrapper: false,
    isDevelopment: IS_DEVELOPMENT,
    isStrict: process.env.STRICT === '1',
  });
  if (!isToday) {
    // React today renders some of these again and again. That's no reason to do so too.
    wrong.forEach(({message}) =>
      lines.push(`wrong: ${message.split('\n')[0]}`)
    );
  }
  // What React reported.
  steps.forEach(({log, errors}) =>
    [...log, ...errors]
      .filter(line => /^(caught|uncaught|recovered|thrown|reported)/.test(line))
      .forEach(line => lines.push(line))
  );
  return {lines, renders};
}

function print(name, given, today, lines) {
  const values = Object.entries(given).map(
    ([key, value]) => `${key}: ${value}`
  );
  console.log(`\n${name}, ${values.join(', ')}`);
  for (let i = 0; i < Math.max(today.length, lines.length); i++) {
    if (today[i] !== lines[i]) {
      console.log(`  - ${today[i] ?? 'nothing'}`);
      console.log(`  + ${lines[i] ?? 'nothing'}`);
    } else {
      console.log(`    ${today[i]}`);
    }
  }
}

// Runs a group in all builds. Returns what's different in each of them.
async function compareGroup(group, today, builds, server) {
  const results = builds.map(() => ({different: [], renders: 0}));
  let rendersToday = 0;
  for (const given of group.cases) {
    const expected = await runCase(group, today, given, server, true);
    rendersToday += expected.renders;
    for (let i = 0; i < builds.length; i++) {
      const {lines, renders} = await runCase(
        group,
        builds[i],
        given,
        server,
        false
      );
      results[i].renders += renders;
      if (lines.join('\n') !== expected.lines.join('\n')) {
        results[i].different.push([given, expected.lines, lines]);
      }
    }
  }
  return {rendersToday, results};
}

async function compareBuilds(folders) {
  const [today, ...builds] = await Promise.all(
    folders.map((folder, i) => loadVersion(String(i), folder, IS_DEVELOPMENT))
  );
  const {ONLY, SERVER, SHOW} = process.env;
  const server = SERVER ? await loadServer(path.resolve(SERVER)) : null;
  let hasFailed = false;
  for (const [name, group] of Object.entries(GROUPS)) {
    if (ONLY && ONLY !== name) {
      continue;
    }
    if (group.needsServer && server === null) {
      console.log(`${name}: left out, because there's no SERVER`);
      continue;
    }
    const {rendersToday, results} = await compareGroup(
      group,
      today,
      builds,
      server
    );
    results.forEach(({different, renders}, i) => {
      hasFailed ||= different.length > 0;
      console.log(
        `${name}, ${path.basename(folders[i + 1])}: ${different.length} of ` +
          `${group.cases.length} are different. ` +
          `Components rendered: ${rendersToday} today, ${renders} now.`
      );
      different
        .slice(0, Number(SHOW || 3))
        .forEach(details => print(name, ...details));
    });
  }
  return hasFailed;
}

async function checkMistakes(todayFolder) {
  const today = await loadVersion('today', todayFolder);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'small-cases-'));
  const build = (name, patch) => {
    const target = path.join(folder, name);
    execFileSync(
      process.execPath,
      [path.join(__dirname, 'build.js'), target, 'HEAD'],
      {
        stdio: ['ignore', 'ignore', 'inherit'],
        env: {
          ...process.env,
          CHANNEL: 'experimental',
          FAST: '1',
          SERVER: '1',
          PATCHES: patch,
        },
      }
    );
    return target;
  };
  let hasFailed = false;
  try {
    const server = await loadServer(build('right', ''));
    for (const [name, group] of Object.entries(GROUPS)) {
      const patches = path.join(__dirname, 'small-case-mistakes', name);
      for (const file of fs.readdirSync(patches)) {
        const mistake = path.basename(file, '.patch');
        let count = 0;
        try {
          const wrong = build(mistake, path.join(patches, file));
          const version = await loadVersion(mistake, wrong);
          const {results} = await compareGroup(group, today, [version], server);
          count = results[0].different.length;
        } catch (error) {
          console.log(`${mistake} doesn't apply or build: ${error.message}`);
        }
        hasFailed ||= count === 0;
        console.log(
          `${name}: ${count === 0 ? "didn't find" : 'found'} ${mistake} ` +
            `(${count} of ${group.cases.length} cases)`
        );
      }
    }
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
  return hasFailed;
}

async function main() {
  const args = process.argv.slice(2);
  const isForMistakes = args[0] === '--mistakes';
  const folders = args
    .slice(isForMistakes ? 1 : 0)
    .map(folder => path.resolve(folder));
  if (folders.length < (isForMistakes ? 1 : 2)) {
    console.error(
      'Usage: node check-small-cases.js <React today> <build> [more builds]\n' +
        '       node check-small-cases.js --mistakes <React today>'
    );
    process.exit(2);
  }
  const hasFailed = isForMistakes
    ? await checkMistakes(folders[0])
    : await compareBuilds(folders);
  process.exit(hasFailed ? 1 : 0);
}

main();

'use strict';

/**
 * Checks what random pages show once they come to rest while some of their data is missing.
 *
 *   node check-resting-pages.js <React today> <build>
 *
 *   SEED=812         Only this page, or the first of COUNT.
 *   COUNT=5000       How many pages. The default is 2400.
 *   SHOW=10          Print the first 10 that are wrong, instead of 3.
 *   DEV=1            Development builds. STRICT=1 also puts StrictMode around each page.
 *   SERVER=<build>   Every other page comes from the server of this build, see build.js.
 *
 * The pages are larger than those of the searches, and a deferred value is next to nearly
 * everything that waits. A page is wrong if
 *
 * - React never comes to rest, although nothing happens,
 * - it isn't like a new root with the same state once all data has arrived,
 * - it shows less than React today does with the same steps and the same data.
 *
 * The last one has four exceptions, which React today and ours share. Which of them shows the
 * component then depends on the order of their renders, so it's only counted, in both
 * directions:
 *
 * - "initial": the data for the initial version of a deferred value arrived, but the final
 *   version still waits. Once a deferred render has shown the fallback, React only tries the
 *   final version again.
 * - "held": the final version is ready, but something else that people see waits for its own.
 *   Both render together, and that one may not hide what it shows.
 * - "older": it shows a value from before the last update, which one of them rendered in time,
 *   and the other one already waits for the newest.
 * - "ahead": in the rest right before, it already showed the final value of a deferred one, and
 *   the other one still the initial one. The next transition then waits for new data in the
 *   first, because a deferred value can't go back to its initial one. The other one can go on.
 *
 * In the first two, a fallback stays although there's something to show. Small versions of them
 * are the same in React today and ours. If one of them is fixed, take out its exception here.
 *
 * A page only uses what both builds export. React today has no SuspenseList in stable, so then
 * a div takes its place in both, and experimental builds check more. It prints what only one of
 * them has.
 *
 * All promises say that they are resolved, like those of most libraries for data. Otherwise a
 * component that uses one for the first time in an urgent update shows a fallback. That can
 * happen one commit later than in React today for a page from a server, because ours keeps the
 * HTML in more cases, and then the page looks different for as long as other data is missing.
 *
 *   node check-resting-pages.js --mistakes <React today> [mistakes]
 *
 * This builds the current commit with each patch in resting-page-mistakes/, and fails if one
 * isn't found. forgets-the-value-of-a-kept-component is only in 1 of the first 2,400 pages, so
 * don't use fewer. search.js finds the same mistake more often, as
 * first-fallbacks/forgets-a-deferred-value-behind-two-fallbacks. The other one is also in
 * its `waiting`.
 *
 * It also counts pages in which both show the same components, but one of them still with values
 * that aren't final, and those where each shows something that the other one doesn't.
 *
 * It exits with 1 if a page is wrong, if React today fails, or if there was too little to compare.
 * If React today crashes outside of the page's code, that's only counted.
 */

const {execFileSync, fork} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {createRandom, loadVersion} = require('./src/compare-runs');
const {loadServer} = require('./src/render-page');

const IS_DEVELOPMENT = process.env.DEV === '1';

// How many tasks a page may take until nothing is left to do. Most take less than 50.
const MAX_TASKS = 2000;

// It's about half of all rests. If it's far fewer, this checks nearly nothing.
const MIN_COMPARED_SHARE = 0.25;
const MIN_PAGES_FOR_SHARE = 200;
const NEVER_RESTS = 'It never comes to rest';
const UNLIKE_NEW_ROOT = "It isn't like a new root";
const IS_DONE = 'This page is done';

// The data that a component needs, or null. `old` and `initial` are its deferred values, without
// and with an initial one. The initial one is "initial" or -1.
const NEEDS = {
  nothing: () => null,
  value: ({value}) => `value ${value}`,
  'old value': ({old}) => `value ${old}`,
  'initial value': ({initial}) => `initial ${initial}`,
  context: ({first}) => (first % 2 ? null : `context ${first}`),
  'deferred context': ({oldFirst}) => `context ${oldFirst}`,
  'some contexts': ({second}) => (second % 2 ? `second ${second}` : null),
  'only while deferring': ({value, old}) =>
    old === value ? null : `preview ${value}`,
  'only at first': ({value, initial}) =>
    value === 0 || initial !== value ? 'first' : null,
  // Its final version is ready right away. If its deferred render is lost, it never shows.
  'until it is final': ({value, initial}) =>
    initial !== value ? 'never' : null,
  'own state': ({own}) => (own % 2 ? null : `own ${own}`),
  always: () => 'always',
};
const KINDS = Object.keys(NEEDS);
const CONTAINERS = [
  'boundary',
  'boundary',
  'boundary',
  'boundary',
  'deferred context',
  'context',
  'deferred value',
  'list',
  'activity',
  'conditional',
  'element',
];
// What the small pages are made of: something that appears or is shown again, and waits next to a
// deferred value.
const SMALL_KINDS = [
  'nothing',
  'value',
  'old value',
  'initial value',
  'until it is final',
  'until it is final',
];
const SMALL_CONTAINERS = [
  'boundary',
  'conditional',
  'conditional',
  'activity',
  'element',
];
const ORDERS = ['forwards', 'backwards', 'together'];
const TAILS = ['visible', 'collapsed', 'hidden'];
const STATE_COUNT = 3;

// Half of the pages are small. In large ones, so much is missing at once that something that's
// lost can look like it waits for something else.
function createTree(random, isSmall) {
  let nextId = 0;
  let nodesLeft = isSmall ? 2 + random(4) : Infinity;
  const pick = list => list[random(list.length)];
  function createNode(depth) {
    const id = nextId++;
    nodesLeft--;
    // Which of the three states of the page it uses.
    const state = random(STATE_COUNT);
    if (random(15) < 5 || depth > 4 || nodesLeft <= 0) {
      return {
        kind: 'component',
        id,
        state,
        needs: pick(isSmall ? SMALL_KINDS : KINDS),
        // Several components can need the same.
        isShared: random(8) === 0,
        hasNumber: random(2) === 0,
        isMemo: random(4) === 0,
        // Whether it gives its values to another component, which waits for the data.
        hasChild: random(2) === 0,
        isSlow: random(4) === 0,
      };
    }
    const children = Array.from({length: 1 + random(3)}, () =>
      createNode(depth + 1)
    );
    return {
      kind: pick(isSmall ? SMALL_CONTAINERS : CONTAINERS),
      id,
      state,
      children,
      isSecond: random(2) === 0,
      hasInitial: random(2) === 0,
      hasFallbackComponent: random(4) === 0,
      order: pick(ORDERS),
      tail: pick(TAILS),
      rowsInBoundaries: random(3),
    };
  }
  return isSmall
    ? [createNode(0), ...(nodesLeft > 0 ? [createNode(3)] : [])]
    : [createNode(1), createNode(0), createNode(0)];
}

// Something appears that has a deferred value, and a component in it waits, at most next to one
// other. Random trees hardly ever have that by itself.
function createTreeThatAppears(random) {
  let nextId = 0;
  const pick = list => list[random(list.length)];
  const createComponent = kinds => ({
    kind: 'component',
    id: nextId++,
    state: random(STATE_COUNT),
    needs: pick(kinds),
    isShared: false,
    hasNumber: random(2) === 0,
    isMemo: random(4) === 0,
    hasChild: random(4) > 0,
    isSlow: random(4) === 0,
  });
  const wrap = (kind, state, children) => ({
    kind,
    id: nextId++,
    state,
    children,
    isSecond: false,
  });
  const state = random(STATE_COUNT);
  let node = createComponent(['until it is final', 'initial value']);
  for (let i = random(3); i > 0; i--) {
    node = wrap(pick(['boundary', 'element', 'context']), state, [node]);
  }
  // Data next to it, which arrives while its final version is ready.
  const children =
    random(4) > 0 ? [node] : [createComponent(['value', 'old value']), node];
  // Both show nothing at first, and something once their state has changed.
  const tree = [wrap(pick(['conditional', 'activity']), state, children)];
  if (random(2) === 0) {
    tree.push(createComponent(SMALL_KINDS));
  }
  return tree;
}

// What React exports in both versions. A page can only use that, or it would be another page in
// one of them: a list holds back its rows, and React today only has lists in experimental builds.
let sharedExports = null;

const getShared = React =>
  Object.fromEntries(sharedExports.map(name => [name, React[name]]));

// What a page has instead if it can't use an export is a div.
const hasNeeded = (React, kind) =>
  kind === 'list'
    ? Boolean(React.SuspenseList || React.unstable_SuspenseList)
    : kind === 'activity'
      ? Boolean(React.Activity)
      : true;

const hasKind = (nodes, isKind) =>
  nodes.some(
    ({kind, children}) => isKind(kind) || hasKind(children ?? [], isKind)
  );

// The server has its own React, so this makes the same page for each of them.
function createPage({React, Scheduler, tree, isServer, use, controls}) {
  const {createElement: h, Suspense, useDeferredValue} = React;
  const SuspenseList = React.SuspenseList || React.unstable_SuspenseList;
  const First = React.createContext(0);
  const Second = React.createContext(0);

  function Component({node, states, isFallback}) {
    const {id, state, needs, isShared, hasNumber, isSlow} = node;
    const first = React.useContext(First);
    const second = React.useContext(Second);
    const [own, setOwn] = React.useState(0);
    React.useLayoutEffect(() => {
      controls.own.set(id, setOwn);
      return () => controls.own.delete(id);
    }, [id]);
    const value = states[state];
    const old = useDeferredValue(value);
    const initial = useDeferredValue(value, hasNumber ? -1 : 'initial');
    const oldFirst = useDeferredValue(first);
    const all = {value, old, initial, first, second, oldFirst, own};
    if (isSlow && !isServer) {
      Scheduler.unstable_advanceTime(3);
    }
    const name = isFallback ? null : NEEDS[needs](all);
    const dataName =
      name === null ? null : isShared ? `shared ${name}` : `${id} ${name}`;
    if (dataName !== null && !node.hasChild) {
      use(React, dataName);
    }
    return h(
      'i',
      {'data-id': isFallback ? `fallback ${id}` : id},
      [value, old, initial, first, second, own].join(' '),
      dataName !== null && node.hasChild ? h(Child, {name: dataName}) : null
    );
  }
  function Child({name}) {
    use(React, name);
    return null;
  }
  const MemoComponent = React.memo(Component);

  function DeferredContext({Context, value, hasInitial, children}) {
    const deferred = useDeferredValue(value, hasInitial ? -2 : undefined);
    return h(Context.Provider, {value: deferred}, children);
  }
  // Its children get the deferred value instead of the newest one.
  function DeferredValue({node, states}) {
    const {state, hasInitial, children} = node;
    const deferred = useDeferredValue(
      states[state],
      hasInitial ? 0 : undefined
    );
    const next = states.map((value, i) => (i === state ? deferred : value));
    return h(
      'u',
      null,
      children.map(child => render(child, next))
    );
  }

  function render(node, states) {
    const {kind, id: key, state} = node;
    if (kind === 'component') {
      return h(node.isMemo ? MemoComponent : Component, {key, node, states});
    }
    const value = states[state];
    const Context = node.isSecond ? Second : First;
    const renderChild = child => render(child, states);
    const all = node.children.map(renderChild);
    // Most apps don't give a single child as an array.
    const children = all.length === 1 ? all[0] : all;
    switch (kind) {
      case 'boundary': {
        const fallback = node.hasFallbackComponent
          ? h(Component, {node, states, isFallback: true})
          : 'waiting';
        return h(Suspense, {key, fallback}, children);
      }
      case 'deferred context':
        return h(
          DeferredContext,
          {key, Context, value, hasInitial: node.hasInitial},
          children
        );
      case 'context':
        return h(Context.Provider, {key, value}, children);
      case 'deferred value':
        return h(DeferredValue, {key, node, states});
      case 'list': {
        // Its first row is there once more at the end.
        const rows = [...node.children, node.children[0]].map((child, i) =>
          node.rowsInBoundaries > i % 2
            ? h(Suspense, {key: i, fallback: 'waiting'}, renderChild(child))
            : h('section', {key: i}, renderChild(child))
        );
        if (!hasNeeded(React, 'list')) {
          return h('div', {key}, rows);
        }
        const {order: revealOrder, tail} = node;
        return h(
          SuspenseList,
          {key, revealOrder, ...(revealOrder === 'together' ? null : {tail})},
          rows
        );
      }
      case 'activity': {
        const mode =
          value % 2 === (node.isSecond ? 1 : 0) ? 'hidden' : 'visible';
        return hasNeeded(React, 'activity')
          ? h(React.Activity, {key, mode}, children)
          : h('div', {key}, children);
      }
      case 'conditional':
        return value % 3 === (node.isSecond ? 1 : 0)
          ? h('b', {key}, 'gone')
          : h('div', {key}, children);
      default:
        return h('div', {key}, children);
    }
  }

  // It has nothing to do with the rest of the page.
  function Unrelated() {
    const [count, setCount] = React.useState(0);
    controls.updateUnrelated = () => setCount(previous => previous + 1);
    return h('s', null, count);
  }
  return function Page({initialStates}) {
    const [states, setStates] = React.useState(initialStates);
    controls.setStates = setStates;
    return h(
      'main',
      null,
      h(Unrelated),
      tree.map((node, i) =>
        h(Suspense, {key: i, fallback: 'waiting'}, render(node, states))
      )
    );
  };
}

const createControls = () => ({
  own: new Map(),
  setStates: null,
  updateUnrelated: null,
});

// The HTML, and which data the server had for it.
function renderOnServer({React, ReactDOMServer}, tree, random) {
  const available = new Set();
  const render = () => {
    const missing = new Set();
    const use = (_, name) => {
      if (!available.has(name)) {
        missing.add(name);
        // Then the client renders the boundary around it.
        throw new Error('The server does not have it');
      }
    };
    const Page = createPage({
      React: getShared(React),
      tree,
      isServer: true,
      use,
      controls: createControls(),
    });
    const element = React.createElement(Page, {initialStates: [0, 0, 0]});
    const html = ReactDOMServer.renderToString(element);
    return {html, missing};
  };
  const howOften = random(3);
  for (let i = 0; i < 20 && howOften > 0; i++) {
    render().missing.forEach(name => {
      if (random(3) >= howOften - 1) {
        available.add(name);
      }
    });
  }
  return {html: render().html, available: [...available]};
}

function getHTML(container) {
  const copy = container.cloneNode(true);
  copy
    .querySelectorAll('template, script, s')
    .forEach(element => element.remove());
  return copy.innerHTML.replace(/<!--.*?-->/g, '').replace(/ style=""/g, '');
}

// The components that people see, without fallbacks. A page can have one more than once.
const getVisible = container =>
  Array.from(container.querySelectorAll('i'))
    .filter(
      element =>
        !element.closest('[style*="none"]') &&
        !element.dataset.id.startsWith('fallback')
    )
    .map(element => element.dataset.id);

function subtract(all, others) {
  const rest = [...all];
  others.forEach(id => {
    const index = rest.indexOf(id);
    if (index !== -1) {
      rest.splice(index, 1);
    }
  });
  return rest;
}

// Runs a page. The first run writes down which data arrives in each step, and the next one gets
// the same, because it can need something else.
async function runPage(version, server, seed, previousRun) {
  // It needs jsdom, which only the processes that run pages have to load.
  const {runApp} = require('./searches/page');
  let tree = null;
  const rests = [];
  const arrivals = [];
  const steps = [];
  const search = {
    // Reading hidden content can fail in the page itself.
    async run(page, random) {
      const {React, Scheduler} = page;
      const isSmall = random(2) === 0;
      tree =
        isSmall && random(2) === 0
          ? createTreeThatAppears(random)
          : createTree(random, isSmall);
      const stepCount = isSmall ? 1 + random(6) : 14;
      const controls = createControls();
      let states = [0, 0, 0];
      const requested = new Map();
      const load = name => {
        let entry = requested.get(name);
        if (entry === undefined) {
          entry = {promise: page.load(name), hasArrived: false};
          requested.set(name, entry);
        }
        return entry;
      };
      const letArrive = name => {
        const entry = load(name);
        entry.hasArrived = true;
        entry.promise.status = 'fulfilled';
        entry.promise.value = name;
        page.resolveName(name);
      };
      // React today never comes to rest on some pages, so this needs a limit.
      let taskCount = 0;
      const finishWork = async () => {
        await page.microtasks();
        while (Scheduler.unstable_hasPendingWork()) {
          if (taskCount++ === MAX_TASKS) {
            throw new Error(NEVER_RESTS);
          }
          Scheduler.unstable_flushUntilNextPaint();
          await page.microtasks();
        }
      };
      const settle = async () => {
        taskCount = 0;
        for (let i = 0; i < 5; i++) {
          await finishWork();
          page.letTimePass(1000);
        }
      };
      const getMissing = () =>
        [...requested]
          .filter(([, {hasArrived}]) => !hasArrived)
          .map(([name]) => name)
          .sort();
      const use = ({use: useReact}, name) => useReact(load(name).promise);
      const Page = createPage({
        React,
        Scheduler,
        tree,
        isServer: false,
        use,
        controls,
      });
      const element = React.createElement(Page, {initialStates: states});

      const container = page.createContainer();
      if (server !== null && seed % 2 === 1) {
        const {html, available} = renderOnServer(server, tree, random);
        container.innerHTML = html;
        available.forEach(letArrive);
        page.hydrateRoot(container, element);
      } else {
        const root = page.createRoot(container);
        page.update('default', () => root.render(element));
      }

      // Writes down what it shows at rest, and whether an update of something else changes that.
      const rest = async () => {
        await settle();
        const html = getHTML(container);
        const visible = getVisible(container);
        page.update('urgent', controls.updateUnrelated);
        await settle();
        rests.push({
          step: steps.length,
          html,
          states,
          visible,
          missing: getMissing(),
          hasChanged: getHTML(container) !== html,
        });
      };
      const renderUntilCommit = async () => {
        await page.microtasks();
        Scheduler.unstable_flushUntilNextPaint();
      };

      if (random(2) === 0) {
        await rest();
      } else {
        for (let i = 0; controls.updateUnrelated === null; i++) {
          if (i === MAX_TASKS) {
            throw new Error('It never shows anything');
          }
          await renderUntilCommit();
        }
      }
      for (let i = 0; i < stepCount; i++) {
        const kind = random(12);
        const state = random(STATE_COUNT);
        const number = random(100);
        const priority =
          kind < 3 || kind > 9 ? 'urgent' : kind < 5 ? 'transition' : 'default';
        if (kind < 6) {
          states = states.map((value, j) =>
            j === state ? value + 1 + (number % 2) : value
          );
          const next = states;
          page.update(priority, () => controls.setStates(next));
          steps.push(`${priority}: the states are ${next.join(', ')}`);
        } else if (kind < 9) {
          const missing = getMissing();
          const names =
            previousRun?.arrivals[i] ??
            missing.filter((_, j) => j % 3 === number % 3).slice(0, 3);
          names.forEach(letArrive);
          arrivals[i] = names;
          steps.push(`arrives: ${names.join(', ') || 'nothing'}`);
        } else if (kind === 9) {
          // Those that both have, whether they are shown or not.
          const id = number % 40;
          page.update(number % 2 ? 'urgent' : 'transition', () =>
            controls.own.get(id)?.(previous => previous + 1)
          );
          steps.push(`${id} updates itself`);
        } else if (kind === 10) {
          page.letTimePass(400);
          steps.push('400 ms pass');
        } else {
          page.update('urgent', controls.updateUnrelated);
          steps.push('something else updates');
        }
        const then = random(5);
        if (then < 2) {
          await rest();
        } else if (then < 4) {
          for (let j = random(4); j >= 0; j--) {
            await renderUntilCommit();
          }
        }
      }
      await rest();

      for (let i = 0; i < 14 && getMissing().length > 0; i++) {
        getMissing().forEach(letArrive);
        await settle();
      }
      const expectedControls = createControls();
      const ExpectedPage = createPage({
        React,
        Scheduler,
        tree,
        isServer: false,
        use,
        controls: expectedControls,
      });
      const expected = page.createContainer();
      const expectedRoot = page.createRoot(expected);
      expectedRoot.render(
        React.createElement(ExpectedPage, {initialStates: states})
      );
      for (let i = 0; i < 14; i++) {
        getMissing().forEach(letArrive);
        await settle();
      }
      // Without the last number, which is a state that the new root doesn't have.
      const withoutOwn = html => html.replace(/ \d+<\/i>/g, '</i>');
      const isDone = getMissing().length === 0;
      // What only a state of a component needs can be missing in one of them.
      if (
        isDone &&
        controls.own.size > 0 &&
        withoutOwn(getHTML(container)) !== withoutOwn(getHTML(expected)) &&
        !steps.some(step => step.endsWith('updates itself'))
      ) {
        page.fail(
          `${UNLIKE_NEW_ROOT}:\n${getHTML(container)}\n${getHTML(expected)}`
        );
      }
      expectedRoot.unmount();
      // Without what each search does with its page after that, because it has no limit.
      throw new Error(IS_DONE);
    },
  };
  const {wrong} = await runApp(search, version, createRandom(seed), {
    isDocument: false,
    hasWrapper: false,
    exportNames: sharedExports,
    isDevelopment: IS_DEVELOPMENT,
    isStrict: process.env.STRICT === '1',
  });
  return {
    tree,
    rests,
    arrivals,
    steps,
    wrong: wrong
      .map(({message}) => message)
      .filter(message => !message.includes(IS_DONE)),
  };
}

const getComponents = nodes =>
  nodes.flatMap(node =>
    node.kind === 'component' ? [node] : getComponents(node.children ?? [])
  );

// What a component needs once its deferred values are the newest ones, and whether they are.
function getFinalNeed(node, text) {
  const [value, old, initial, first, second, own] = text
    .split(' ')
    .map(part => (part === 'initial' ? part : Number(part)));
  const need = NEEDS[node.needs]({
    value,
    old: value,
    initial: value,
    first,
    second,
    oldFirst: first,
    own,
  });
  return {
    value,
    isFinal: old === value && initial === value,
    name:
      need === null
        ? null
        : node.isShared
          ? `shared ${need}`
          : `${node.id} ${need}`,
  };
}

function readComponents(tree, html) {
  const nodes = new Map(
    getComponents(tree).map(node => [String(node.id), node])
  );
  return [...html.matchAll(/<i data-id="(\d+)"([^>]*)>([^<]*)</g)]
    .filter(([, , style]) => !style.includes('none'))
    .map(([, id, , text]) => ({id, ...getFinalNeed(nodes.get(id), text)}));
}

// The components that only `other` shows at rest, although both have the same data. Says for
// each of them which of the three exceptions it is, or null.
function findMissing(tree, own, other) {
  const nodes = new Map(
    getComponents(tree).map(node => [String(node.id), node])
  );
  const read = html => readComponents(tree, html);
  const isMissing = name => name !== null && own.missing.includes(name);
  const holdsOthers = read(own.html).some(
    ({isFinal, name}) => !isFinal && isMissing(name)
  );
  const shown = read(other.html);
  // Whether the other one still shows the page from before an update that this one has shown.
  const values = new Map(read(own.html).map(({id, value}) => [id, value]));
  const isOlder = shown.some(
    ({id, value}) =>
      values.has(id) &&
      values.get(id) !== value &&
      values.get(id) === own.states[nodes.get(id).state]
  );
  return [...new Set(subtract(other.visible, own.visible))].map(id => {
    const {value, isFinal, name} = shown.find(component => component.id === id);
    let reason = null;
    if (isOlder || value !== other.states[nodes.get(id).state]) {
      reason = 'older';
    } else if (!isFinal && isMissing(name)) {
      reason = 'initial';
    } else if (isFinal && holdsOthers) {
      reason = 'held';
    }
    return {id, reason};
  });
}

// The components that both show, but only `other` with the final values.
function findBehind(tree, own, other) {
  // A list shows its first row twice, so this compares the first one with the first one.
  const readInOrder = html => {
    const counts = new Map();
    return readComponents(tree, html).map(component => {
      const count = counts.get(component.id) ?? 0;
      counts.set(component.id, count + 1);
      return {...component, place: `${component.id} ${count}`};
    });
  };
  const final = new Map(
    readInOrder(other.html)
      .filter(({isFinal}) => isFinal)
      .map(({place, value}) => [place, value])
  );
  return readInOrder(own.html).filter(
    ({place, value, isFinal}) => !isFinal && final.get(place) === value
  );
}

// Compares each rest, until one of them has asked for other data.
function compareRests(run, today) {
  const wrong = [];
  const counts = {ours: new Set(), today: new Set()};
  let comparedCount = 0;
  // Whether it showed final values in the rest right before, and the other one didn't yet.
  let wasAhead = {ours: false, today: false};
  for (let i = 0; i < run.rests.length; i++) {
    const own = run.rests[i];
    const other = today.rests[i];
    if (other === undefined || own.missing.join() !== other.missing.join()) {
      break;
    }
    comparedCount++;
    const less = findMissing(run.tree, own, other);
    const more = findMissing(run.tree, other, own);
    if (less.length > 0 && more.length > 0) {
      // They aren't at the same point, so this can't say which one is right.
      counts.ours.add('unclear');
    } else if (less.length > 0) {
      less.forEach(({reason}) =>
        counts.ours.add(reason ?? (wasAhead.ours ? 'ahead' : null))
      );
      const unexplained = less.filter(({reason}) => reason === null);
      if (unexplained.length > 0 && !wasAhead.ours) {
        wrong.push(
          `After ${own.step} steps, React today also shows ` +
            `${unexplained.map(({id}) => id).join(', ')}. ` +
            `Missing data: ${own.missing.join(', ')}\n${own.html}\n${other.html}`
        );
      }
    } else {
      more.forEach(({reason}) =>
        counts.today.add(reason ?? (wasAhead.today ? 'ahead' : 'other'))
      );
    }
    wasAhead = {
      ours: findBehind(run.tree, other, own).length > 0,
      today: findBehind(run.tree, own, other).length > 0,
    };
    if (wasAhead.today) {
      counts.ours.add('behind');
    }
    if (wasAhead.ours) {
      counts.today.add('behind');
    }
  }
  return {
    wrong,
    comparedCount,
    restCount: run.rests.length,
    ours: [...counts.ours],
    today: [...counts.today],
  };
}

// Sends each result to the process that started this one.
async function checkPages({folders, serverFolder, seeds, exportNames}) {
  sharedExports = exportNames;
  const [today, build] = await Promise.all(
    folders.map((folder, i) =>
      loadVersion(i === 0 ? 'today' : 'build', folder, IS_DEVELOPMENT)
    )
  );
  const server = serverFolder ? await loadServer(serverFolder) : null;
  const shared = getShared(build.createReact().React);
  for (const seed of seeds) {
    process.send({seed, runs: 'build'});
    const run = await runPage(build, server, seed, null);
    const {wrong, steps} = run;
    const changes = run.rests.some(({hasChanged}) => hasChanged);
    const hasOther = hasKind(run.tree, kind => !hasNeeded(shared, kind));
    const result = {
      seed,
      wrong,
      changes,
      steps,
      hasOther,
      isEndlessToday: false,
    };
    // If React today never stops, that's the result.
    process.send({seed, runs: 'today', result});
    const runToday = await runPage(today, server, seed, run);
    const compared = compareRests(run, runToday);
    wrong.push(...compared.wrong);
    const isEndlessToday = runToday.wrong.some(message =>
      message.includes(NEVER_RESTS)
    );
    const isWrongToday = runToday.wrong.some(message =>
      message.includes(UNLIKE_NEW_ROOT)
    );
    // Anything else would mean that there's nothing right to compare with.
    if (!isEndlessToday && !isWrongToday && runToday.wrong.length > 0) {
      wrong.push(`React today failed: ${runToday.wrong[0]}`);
    }
    process.send({
      seed,
      result: {
        ...result,
        wrong,
        isEndlessToday,
        isWrongToday,
        compared,
      },
    });
  }
}

const PAGES_PER_PART = 20;
// Most pages take less than a second.
const MAX_SECONDS_PER_PAGE = 30;

// Resolves with the results, and with the pages that are left if it had to stop because of one.
function runInProcess(part) {
  return new Promise((resolve, reject) => {
    const child = fork(__filename, ['--part'], {stdio: 'inherit'});
    const results = [];
    let timer;
    let current = null;
    let isStopped = false;
    child.on('message', message => {
      clearTimeout(timer);
      if (message.runs === undefined) {
        results.push(message.result);
        return;
      }
      current = message;
      timer = setTimeout(() => {
        isStopped = true;
        child.kill('SIGKILL');
      }, MAX_SECONDS_PER_PAGE * 1000);
    });
    child.once('exit', code => {
      clearTimeout(timer);
      const left = part.seeds.slice(results.length + (isStopped ? 1 : 0));
      if (isStopped) {
        const {seed, runs, result} = current;
        results.push(
          runs === 'today'
            ? {...result, isEndlessToday: true}
            : {seed, wrong: [NEVER_RESTS], steps: []}
        );
      } else if (code !== 0 && current !== null && current.seed !== left[0]) {
        // It was done with this page, and React today is the last one that ran.
        results.at(-1).isCrashedToday = true;
      } else if (left.length > 0 && current !== null) {
        // An error outside of the page's code ended the process. React today has some of those.
        const {seed, runs, result} = current;
        results.push(
          runs === 'today'
            ? {...result, isCrashedToday: true}
            : {seed, wrong: [`It crashed with ${code}`], steps: []}
        );
        left.shift();
      } else if (left.length > 0) {
        reject(new Error(`A part ended with ${code} before its first page`));
        return;
      }
      resolve({results, left});
    });
    child.send(part);
  });
}

// What both versions of React export, and what only one of them does.
async function compareExports(folders) {
  const [today, build] = await Promise.all(
    folders.map(async folder => {
      const version = await loadVersion('exports', folder, IS_DEVELOPMENT);
      return version.createReact().React;
    })
  );
  // Published files also name what older versions had, for bundlers, but it's undefined.
  const [namesToday, names] = [today, build].map(React =>
    Object.keys(React).filter(name => React[name] !== undefined)
  );
  const without = (all, others) => all.filter(name => !others.includes(name));
  return {
    shared: names.filter(name => namesToday.includes(name)),
    onlyToday: without(namesToday, names),
    onlyBuild: without(names, namesToday),
    channels: [today, build].map(({version}) =>
      version.includes('experimental') ? 'experimental' : 'stable'
    ),
  };
}

async function runPages(folders, server, exportNames) {
  const {SEED, COUNT, CORES} = process.env;
  const first = Number(SEED || 1);
  const pageCount = Number(COUNT || (SEED ? 1 : 2400));
  const waiting = [];
  for (let seed = first; seed < first + pageCount; seed += PAGES_PER_PART) {
    const length = Math.min(PAGES_PER_PART, first + pageCount - seed);
    waiting.push({
      folders,
      serverFolder: server ? path.resolve(server) : null,
      exportNames,
      seeds: Array.from({length}, (_, i) => seed + i),
    });
  }
  const results = [];
  await Promise.all(
    Array.from(
      {length: Number(CORES || os.availableParallelism())},
      async () => {
        while (waiting.length > 0) {
          const part = waiting.shift();
          const {results: some, left} = await runInProcess(part);
          results.push(...some);
          if (left.length > 0) {
            waiting.push({...part, seeds: left});
          }
        }
      }
    )
  );
  return results.sort((a, b) => a.seed - b.seed);
}

async function compareBuilds(folders) {
  const {SERVER, SHOW} = process.env;
  const {shared, onlyToday, onlyBuild, channels} =
    await compareExports(folders);
  console.log(
    `React today is ${channels[0]}, and the build is ${channels[1]}.`
  );
  const results = await runPages(folders, SERVER, shared);
  const wrong = results
    .filter(result => result.wrong.length > 0)
    .sort((a, b) => a.seed - b.seed);
  const count = key => results.filter(result => result[key]).length;
  console.log(
    `${results.length} pages, ${wrong.length} wrong. An update of something else changes ` +
      `${count('changes')}. React today never comes to rest in ${count('isEndlessToday')}, ` +
      `crashes in ${count('isCrashedToday')}, and isn't like a new root in ` +
      `${count('isWrongToday')}.`
  );
  if (onlyToday.length + onlyBuild.length > 0) {
    console.log(
      `Pages only use what both export. ${count('hasOther')} have a div instead of something ` +
        `else because of that. Only React today has: ${onlyToday.join(', ') || 'nothing'}. ` +
        `Only the build has: ${onlyBuild.join(', ') || 'nothing'}.`
    );
  }
  const sum = key =>
    results.reduce((total, {compared}) => total + (compared?.[key] ?? 0), 0);
  const isComparedEnough =
    results.length < MIN_PAGES_FOR_SHARE ||
    sum('comparedCount') >= MIN_COMPARED_SHARE * sum('restCount');
  console.log(
    `They had the same data in ${sum('comparedCount')} of ${sum('restCount')} rests. ` +
      `${results.filter(({compared}) => !compared?.comparedCount).length} pages never did.` +
      (isComparedEnough ? '' : " That's too few to say anything.")
  );
  for (const [who, key] of [
    ['Ours', 'ours'],
    ['React today', 'today'],
  ]) {
    const countReason = reason =>
      results.filter(({compared}) => compared?.[key].includes(reason)).length;
    const reasons = ['initial', 'held', 'older', 'ahead'].map(
      reason => `"${reason}" in ${countReason(reason)}`
    );
    const others = countReason(key === 'ours' ? null : 'other');
    console.log(
      `${who} shows less: ${reasons.join(', ')}, and something else in ${others}. ` +
        `It shows the same with values that aren't final yet in ${countReason('behind')}.`
    );
  }
  const unclear = results.filter(({compared}) =>
    compared?.ours.includes('unclear')
  ).length;
  console.log(`Each shows something that the other one doesn't in ${unclear}.`);
  if (!SERVER) {
    console.log("None of them comes from a server, because there's no SERVER.");
  }
  wrong
    .slice(0, Number(SHOW || 3))
    .forEach(({seed, steps, wrong: messages}) => {
      console.log(`\nSeed ${seed}: ${steps.join('; ')}`);
      messages.slice(0, 3).forEach(message => console.log(`  ${message}`));
    });
  return wrong.length > 0 || !isComparedEnough;
}

async function checkMistakes(today, names) {
  const patches = path.join(__dirname, 'resting-page-mistakes');
  const mistakes =
    names.length > 0
      ? names
      : fs.readdirSync(patches).map(file => path.basename(file, '.patch'));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resting-pages-'));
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
  const findWrong = async target =>
    (
      await runPages(
        [today, target],
        right,
        (await compareExports([today, target])).shared
      )
    )
      .filter(({wrong}) => wrong.length > 0)
      .map(({seed}) => seed);
  let right;
  let hasFailed = false;
  try {
    right = build('right', '');
    const wrongAnyway = await findWrong(right);
    if (wrongAnyway.length > 0) {
      console.log(
        `Can't say if it finds anything, because these are wrong without a mistake too: ` +
          wrongAnyway.join(', ')
      );
      return true;
    }
    for (const mistake of mistakes) {
      let found;
      try {
        found = await findWrong(
          build(mistake, path.join(patches, `${mistake}.patch`))
        );
      } catch (error) {
        hasFailed = true;
        console.log(`${mistake} doesn't apply or build: ${error.message}`);
        continue;
      }
      hasFailed ||= found.length === 0;
      console.log(
        `${found.length > 0 ? 'Found' : "Didn't find"} ${mistake} (${found.length} pages` +
          `${found.length > 0 ? `, like ${found[0]}` : ''})`
      );
    }
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
  return hasFailed;
}

async function main() {
  const args = process.argv.slice(2);
  const isForMistakes = args[0] === '--mistakes';
  if (isForMistakes ? args.length < 2 : args.length !== 2) {
    console.error(
      'Usage: node check-resting-pages.js <React today> <build>\n' +
        '       node check-resting-pages.js --mistakes <React today> [mistakes]'
    );
    process.exit(2);
  }
  const hasFailed = isForMistakes
    ? await checkMistakes(path.resolve(args[1]), args.slice(2))
    : await compareBuilds(args.map(folder => path.resolve(folder)));
  process.exit(hasFailed ? 1 : 0);
}

if (process.argv[2] === '--part') {
  process.once('message', async part => {
    await checkPages(part);
    // Timers of jsdom would keep this running.
    process.disconnect();
    process.exit(0);
  });
} else {
  main();
}

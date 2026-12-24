'use strict';

// Pages whose data comes in parts, and some of it never. What waits is next to components with
// contexts, deferred values, actions, optimistic values and stores, in boundaries, lists and
// Activities, which can be hidden from the start. With SERVER=<build>, every other page comes
// from a server. That needs a build with react-dom/server, and can be any version.
//
// It knows by itself what's right: once everything has arrived, the page has to be like in a
// new root with the same state. Only what waits with an old or initial deferred value never
// gets its data, because the page has to be right without it.
//
// Each bug that this found needed something that no app of the other searches had:
// - A third of the apps only load. An update renders everything again, and that brings back a
//   value that was lost.
// - Something with one child gets it as an element, like in most apps, and not as an array.
// - Pages are used before what's hidden in them has rendered.
// - An action finishes after the data next to it arrived, but before that is shown. Half of the
//   apps are small for this, because in others something else often hides that an update was
//   lost.
//
// Two versions are only compared at the end, because until then one can show something earlier.

const path = require('path');
const {loadServer} = require('../src/render-page');

const COMPONENTS = [
  'context',
  'two contexts',
  'consumer',
  'class',
  'deferred',
  'deferred',
  'deferred context',
  'waits with the old value',
  'waits with the initial value',
  'store',
  'action',
  'action',
  'optimistic',
  'state of an action',
  'state of an action',
  'transition',
  'data',
  'data',
  'data for a context',
];
const CONTAINERS = [
  'boundary',
  'boundary',
  'activity',
  'element',
  'section',
  'provider',
];
const COMPONENTS_WITH_ACTIONS = ['action', 'optimistic', 'state of an action'];
const ORDERS = ['forwards', 'backwards', 'together'];
const PRIORITIES = ['urgent', 'default', 'transition', 'transition'];
// The kinds of steps for this, which are too rare by chance: once its data is on the page, a
// context and a value change, so that the content waits again. Something in it updates itself
// behind the fallback, the data arrives, and only then its action finishes. Another action can
// have started before.
const DATA = 10;
const ACTION = 11;
// Data for a context waits again if only that changes, and other data needs a new value.
const getStepsBehindFallback = (random, tree) => {
  const hasDataForContext = getNodes(tree).some(
    ({kind}) => kind === 'data for a context'
  );
  return [
    DATA,
    ...(random(4) === 0 ? [4] : []),
    hasDataForContext && random(2) === 0 ? 0 : 3,
    4,
    DATA,
    ACTION,
  ];
};
const never = new Promise(() => {});

function createTree(random) {
  let nodesLeft = 3 + random(6);
  let nextId = 0;
  function createNode(depth, isInList) {
    nodesLeft--;
    const id = nextId++;
    if (nodesLeft < 0 || depth > 3 || random(9) < 5) {
      const component = COMPONENTS[random(COMPONENTS.length)];
      // A list can keep a fallback if something in it waits with an old value, with React
      // today too.
      const canWait = !isInList || !component.startsWith('waits');
      return {kind: canWait ? component : 'deferred', id};
    }
    const kind =
      random(8) === 0 ? 'list' : CONTAINERS[random(CONTAINERS.length)];
    return {
      kind,
      id,
      order: ORDERS[random(ORDERS.length)],
      isHiddenAtFirst: random(2) === 0,
      children: Array.from({length: 1 + random(3)}, () =>
        createNode(depth + 1, isInList || kind === 'list')
      ),
    };
  }
  return [createNode(0, false), createNode(0, false)];
}

// Something that updates itself, next to data. Random trees hardly ever have that in one
// boundary with nothing else, and then something else often hides that an update was lost.
function createSmallTree(random) {
  const pick = kinds => kinds[random(kinds.length)];
  let nextId = 0;
  let node = {kind: pick(COMPONENTS_WITH_ACTIONS), id: nextId++};
  for (let i = random(3); i > 0; i--) {
    const kind = pick(CONTAINERS);
    const isHiddenAtFirst = random(2) === 0;
    node = {kind, id: nextId++, isHiddenAtFirst, children: [node]};
  }
  const data = {kind: pick(['data', 'data for a context']), id: nextId++};
  const children = random(2) === 0 ? [node, data] : [data, node];
  return [{kind: pick(['element', 'section']), id: nextId++, children}];
}

const getNodes = nodes =>
  nodes.flatMap(node => [node, ...getNodes(node.children ?? [])]);

// The server has its own React, so this makes the same app for each of them.
function createApp({React, load, tree, isServer, controls, onRender}) {
  const {createElement: h, Suspense} = React;
  const SuspenseList = React.SuspenseList || React.unstable_SuspenseList;
  const First = React.createContext(0);
  const Second = React.createContext(0);
  const {store} = controls;

  // `own` is a state that a new root doesn't have, so it's compared with what was set last.
  const show = (id, values, own) =>
    h(
      'i',
      {'data-id': id, 'data-own': own},
      values.flatMap(value => [value, ' '])
    );
  const Child = ({value, waitsWith}) =>
    value === waitsWith ? React.use(never) : value;
  const subscribe = listener => {
    store.listeners.add(listener);
    return () => store.listeners.delete(listener);
  };

  // Something that never mounted has no state to update. This also runs in what's hidden.
  const useOwnUpdate = (id, update) =>
    React.useInsertionEffect(() => {
      controls.own.set(id, update);
    }, []);

  class ContextReader extends React.Component {
    static contextType = First;
    render() {
      onRender?.();
      return show(this.props.id, [this.context]);
    }
  }
  const components = {
    context: ({id}) => show(id, [React.useContext(First)]),
    'two contexts': ({id}) =>
      show(id, [React.useContext(First), React.useContext(Second)]),
    consumer: ({id}) => h(First.Consumer, null, value => show(id, [value])),
    class: ContextReader,
    deferred({id, value}) {
      const context = React.useContext(First);
      const deferred = React.useDeferredValue(value, 'initial');
      return show(id, [context, value, deferred]);
    },
    'deferred context'({id}) {
      const context = React.useContext(First);
      return show(id, [context, React.useDeferredValue(context)]);
    },
    'waits with the old value'({id, value}) {
      const deferred = React.useDeferredValue(value);
      const waitsWith = deferred === value ? null : deferred;
      return show(id, [
        value,
        h(Child, {key: 'child', value: deferred, waitsWith}),
      ]);
    },
    'waits with the initial value'({id, value}) {
      const deferred = React.useDeferredValue(value, 'initial');
      const child = h(Child, {key: 1, value: deferred, waitsWith: 'initial'});
      return h('i', {'data-id': id}, value, ' ', child, ' ');
    },
    store({id}) {
      const context = React.useContext(First);
      const getValue = () => store.value;
      const value = React.useSyncExternalStore(subscribe, getValue, () => 0);
      return show(id, [context, value]);
    },
    action({id}) {
      const context = React.useContext(First);
      const [state, run, isPending] = React.useActionState(async (_, next) => {
        await load(`action ${next}`);
        return next;
      }, 0);
      useOwnUpdate(id, next =>
        React.startTransition(() => {
          controls.lastState.set(id, next);
          run(next);
        })
      );
      return show(id, [context, isPending ? 'pending' : 'done'], state);
    },
    optimistic({id}) {
      const context = React.useContext(First);
      const [state, setState] = React.useState(0);
      const [shown, setShown] = React.useOptimistic(state);
      useOwnUpdate(id, next =>
        React.startTransition(async () => {
          setShown(next);
          await load(`action ${next}`);
          controls.lastState.set(id, next);
          React.startTransition(() => setState(next));
        })
      );
      return show(id, [context, shown === state ? 'done' : 'pending'], state);
    },
    // It reads nothing, so a render can have nothing to do for it until the action is done.
    'state of an action'({id, value}) {
      const [state, setState] = React.useState(0);
      useOwnUpdate(id, next =>
        React.startTransition(async () => {
          controls.lastState.set(id, next);
          setState(next);
          await load(`action ${next}`);
        })
      );
      return show(id, [value], state);
    },
    transition({id}) {
      const context = React.useContext(Second);
      const [state, setState] = React.useState(0);
      const [isPending, startTransition] = React.useTransition();
      useOwnUpdate(id, next =>
        startTransition(() => {
          controls.lastState.set(id, next);
          setState(next);
        })
      );
      return show(id, [context, isPending ? 'pending' : 'done'], state);
    },
    data({id, value}) {
      React.use(load(`${id}: ${value}`));
      return show(id, [value]);
    },
    'data for a context'({id}) {
      const context = React.useContext(First);
      React.use(load(`${id}: ${context}`));
      return show(id, [context]);
    },
  };

  function Provider({children}) {
    const context = React.useContext(First);
    return h(Second.Provider, {value: context * 10}, children);
  }
  // It renders again without what's in it.
  function Section({children}) {
    onRender?.();
    return h('div', {title: React.useContext(First)}, children);
  }
  // The server doesn't render what's hidden.
  function Page({isHiddenAtFirst, children}) {
    const [isHidden, setHidden] = React.useState(isHiddenAtFirst);
    if (!isServer) {
      controls.setHidden.add(setHidden);
    }
    const mode = isHidden && !controls.showsAll ? 'hidden' : 'visible';
    return React.Activity ? h(React.Activity, {mode}, children) : children;
  }
  // Renders can pause at each of them.
  const withPauses = Object.fromEntries(
    Object.entries(components).map(([kind, component]) => {
      if (component === ContextReader) {
        return [kind, component];
      }
      const Component = props => {
        onRender?.();
        if (props.id % 2 === 0) {
          // They run again if what they are in is hidden and shown.
          React.useLayoutEffect(() => {});
          React.useEffect(() => {});
        }
        return component(props);
      };
      return [kind, Component];
    })
  );
  function render(node, value) {
    const {kind, id: key, order, isHiddenAtFirst} = node;
    if (node.children === undefined) {
      return h(withPauses[kind], {key, id: key, value});
    }
    const children = node.children.map(child => render(child, value));
    const content = children.length === 1 ? children[0] : children;
    switch (kind) {
      case 'boundary':
        return h(Suspense, {key, fallback: 'waiting '}, content);
      case 'activity':
        return h(Page, {key, isHiddenAtFirst}, content);
      case 'section':
        return h(Section, {key}, content);
      case 'provider':
        return h(Provider, {key}, content);
      case 'list':
        return SuspenseList && !isServer
          ? h(
              SuspenseList,
              {key, revealOrder: order},
              children.map((child, i) =>
                h(Suspense, {key: i, fallback: 'waiting '}, child)
              )
            )
          : h(React.Fragment, {key}, content);
      default:
        return h('div', {key}, content);
    }
  }

  const Content = React.memo(({value}) =>
    h(
      Suspense,
      {fallback: 'waiting '},
      tree.map(node => render(node, value))
    )
  );
  return function App({initialState}) {
    const [state, setState] = React.useState(initialState);
    React.useLayoutEffect(() => {
      controls.setState = setState;
    }, []);
    return h(
      First.Provider,
      {value: state.first},
      h(
        Second.Provider,
        {value: state.second},
        h(Content, {value: state.value})
      )
    );
  };
}

const createControls = () => ({
  own: new Map(),
  lastState: new Map(),
  setHidden: new Set(),
  setState: null,
  showsAll: false,
  store: {value: 0, listeners: new Set()},
});

let server = null;

async function getServerHTML(tree, initialState) {
  server ??= loadServer(path.resolve(process.env.SERVER));
  const {React, ReactDOMServer} = await server;
  const App = createApp({
    React,
    load: () => never,
    tree,
    isServer: true,
    controls: createControls(),
  });
  // What waits gets its fallback right away, and the client renders it.
  return ReactDOMServer.renderToString(
    React.createElement(App, {initialState})
  );
}

const getShown = container =>
  new Map(
    Array.from(container.querySelectorAll('i'), ({dataset, textContent}) => [
      dataset.id,
      textContent.trim(),
    ])
  );

module.exports = {
  description: 'pages that get their data in parts, and some of it never',
  count: 4000,
  // `canCommitsFail` is for failed-commits.
  async run(page, random, canCommitsFail = false) {
    const {React} = page;
    const isSmall = random(2) === 0;
    const tree = isSmall ? createSmallTree(random) : createTree(random);
    const nodes = getNodes(tree);
    // SuspenseList is never in the HTML of a server here, so its rows would be another tree.
    const isFromServer =
      random(2) === 0 &&
      Boolean(process.env.SERVER) &&
      !nodes.some(({kind}) => kind === 'list');
    const onlyLoads = !isSmall && random(3) === 0;
    const controls = createControls();
    const initialState = {first: 0, second: 0, value: 0};
    const load = page.load;
    // It isn't in the log, because another version can render more or less often.
    const onRender = () => page.Scheduler.log('render');
    const App = createApp({
      React,
      load,
      tree,
      isServer: false,
      controls,
      onRender,
    });
    const element = React.createElement(App, {initialState});

    let container;
    if (isFromServer) {
      container = page.createContainer();
      container.innerHTML = await getServerHTML(tree, initialState);
      page.hydrateRoot(container, element);
    } else {
      const root = page.createRoot();
      container = root.container;
      page.update(PRIORITIES[random(3)], () => root.render(element));
    }
    if (random(2) === 0) {
      await page.renderUntilCommit();
    } else {
      await page.renderUntil(1 + random(8) + 0.5);
    }
    page.checkTrees();

    // Data arrives for what the page needs now, and not for what React asked for, because
    // another version can ask for something else.
    let changes = 0;
    const steps = [isFromServer ? 'hydrates' : 'mounts'];
    // People use a page from a server before all of it has rendered.
    let planned = isFromServer && !onlyLoads ? [random(4)] : [];
    const arrived = new Set();
    const now = {...initialState};
    const getMissing = () => {
      const names = nodes.flatMap(({kind, id}) => {
        if (kind === 'data') {
          return [`${id}: ${now.value}`];
        }
        return kind === 'data for a context' ? [`${id}: ${now.first}`] : [];
      });
      for (let i = 1; i <= changes; i++) {
        names.push(`action ${i}`);
      }
      return names.filter(name => !arrived.has(name));
    };
    const {store} = controls;
    for (let i = 3 + random(9); i > 0; i--) {
      if (!onlyLoads && planned.length === 0 && random(isSmall ? 2 : 5) === 0) {
        planned = getStepsBehindFallback(random, tree);
      }
      const isPlanned = planned.length > 0;
      const kind = planned.shift() ?? (onlyLoads ? 8 + random(5) : random(13));
      // A transition doesn't show a fallback instead of what's there.
      const priority =
        isPlanned && kind < 4
          ? PRIORITIES[random(2)]
          : PRIORITIES[random(PRIORITIES.length)];
      const number = random(100);
      if (canCommitsFail && controls.setState !== null && random(3) === 0) {
        // Often until the next time. Then only React can stop trying.
        page.failCommits(container, [0, 1, 2, Infinity, Infinity][random(5)]);
      }
      let description;
      if (kind < 4) {
        const names = [['first'], ['second'], ['value'], ['first', 'value']];
        if (controls.setState !== null) {
          names[kind].forEach(name => now[name]++);
          const next = {...now};
          page.update(priority, () => controls.setState(next));
        }
        description = `${priority}: another ${names[kind].join(' and ')}`;
      } else if (kind < 7) {
        const own = Array.from(controls.own.values());
        const next = ++changes;
        page.update(priority, () => own[number % own.length]?.(next));
        description = `${priority}: a component updates itself`;
      } else if (kind === 7) {
        const setters = Array.from(controls.setHidden);
        page.update(priority, () => {
          if (setters.length > 0) {
            setters[number % setters.length](isHidden => !isHidden);
          } else {
            store.value++;
            store.listeners.forEach(listener => listener());
          }
        });
        description = `${priority}: hides, shows or changes the store`;
      } else if (kind < 12) {
        // Often only one of them, so that the others still wait.
        const isAction = name => name.startsWith('action');
        const names = getMissing().filter(
          name => kind < DATA || isAction(name) === (kind === ACTION)
        );
        const count = random(3) === 0 ? names.length : 1;
        const first = number % (names.length || 1);
        names.slice(first, first + count).forEach(name => {
          arrived.add(name);
          page.resolveName(name);
        });
        description = 'some data arrives';
      } else {
        page.letTimePass([50, 400][random(2)]);
        description = 'some time passes';
      }
      if (!isPlanned && random(5) === 0) {
        await page.settle();
      } else if (!isPlanned && random(3) === 0) {
        await page.renderUntil(random(6) + random(2) / 2);
      } else if (random(2) === 0) {
        // Without letting time pass, so what has to wait 300 ms to be shown still waits.
        await page.tasks();
      } else {
        await page.renderUntilCommit();
      }
      page.checkTrees();
      steps.push(description);
      if (isSmall && isPlanned && planned.length === 0 && random(3) > 0) {
        // Nobody does anything else. Another update would bring back what was lost.
        break;
      }
    }

    // What arrives can be what asks for more.
    const letDataArrive = async () => {
      for (let i = 0; i < 10; i++) {
        await page.settle();
        page.resolve();
      }
      await page.settle();
    };
    await letDataArrive();
    if (canCommitsFail) {
      page.failCommits(container, 0);
      // What couldn't commit waits for the next update.
      page.update('default', () => controls.setState({...now}));
      await letDataArrive();
    }
    // The pages of two versions are only compared from here on. Until then, one can show
    // something earlier than the other.
    page.step(`${steps.join(', ')}, everything arrives`);
    // What waits with an initial value while it's hidden only goes on once it's shown.
    page.update('default', () =>
      controls.setHidden.forEach(setHidden => setHidden(false))
    );
    await letDataArrive();
    page.step('all of it is shown');

    if (container.textContent.includes('waiting')) {
      page.fail('a fallback is left');
    }
    const expectedControls = createControls();
    expectedControls.store.value = store.value;
    expectedControls.showsAll = true;
    const ExpectedApp = createApp({
      React,
      load,
      tree,
      isServer: false,
      controls: expectedControls,
    });
    const expectedRoot = page.createRoot(page.createContainer());
    expectedRoot.render(React.createElement(ExpectedApp, {initialState: now}));
    await letDataArrive();
    const shown = getShown(container);
    getShown(expectedRoot.container).forEach((text, id) => {
      if (shown.get(id) !== text) {
        page.fail(`${id} shows ${shown.get(id)}, and should show ${text}`);
      }
    });
    container.querySelectorAll('i[data-own]').forEach(({dataset}) => {
      const {id, own} = dataset;
      const expected = controls.lastState.get(Number(id)) ?? 0;
      if (own !== String(expected)) {
        page.fail(`${id} has the state ${own}, and should have ${expected}`);
      }
    });
    expectedRoot.unmount();
    page.step('compared with a new root');
  },
};

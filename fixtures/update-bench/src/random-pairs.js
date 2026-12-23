'use strict';

// Small apps about two features of React, for the searches called `pairs` and
// `pairs-hydrated`. A plan says which two, and how they're placed.

const CONTEXTS = ['one context', 'several contexts', 'first read later'];
const DEFERRED = [
  'deferred value',
  'deferred with initial',
  // The data for the initial value never comes, only that for the real one.
  'initial value waits forever',
];
const HOOKS = [
  ...CONTEXTS,
  ...DEFERRED,
  'store',
  'state',
  'optimistic or action',
  'useTransition',
  'passive effect',
  'insertion effect',
  'useId',
];
// A class can have these too.
const IN_COMPONENTS = [
  'layout effect',
  'ref',
  'waits for data',
  'throws',
  'iterable',
  'added later',
];
const KINDS = ['memo', 'memo with compare', 'class', 'forwardRef', 'lazy'];
const AROUND = [
  'provider',
  'portal',
  'Suspense',
  'Activity',
  'SuspenseList',
  'ViewTransition',
  'error boundary',
];
// Only for apps that hydrate. People can use these before React is there.
const FIELDS = ['text field', 'controlled field', 'checkbox', 'select'];
const FAILURES = ['mismatch', 'fails on the server'];
const COMPONENT_FEATURES = [...HOOKS, ...IN_COMPONENTS, ...KINDS];
const LAYOUTS = ['same', 'siblings', 'first around', 'second around'];

const never = new Promise(() => {});

function isPossible(a, b, layout) {
  const has = names => names.includes(a) || names.includes(b);
  if (layout === 'same') {
    const isBoth = names => names.includes(a) && names.includes(b);
    return !(
      a === b ||
      has(AROUND) ||
      isBoth(CONTEXTS) ||
      isBoth(['memo', 'memo with compare']) ||
      isBoth(['class', 'forwardRef']) ||
      isBoth(FIELDS) ||
      (has(['class']) &&
        has([
          'controlled field',
          ...HOOKS.filter(name => name !== 'state' && name !== 'one context'),
        ]))
    );
  }
  // Something that isn't a component is around the other one.
  return layout !== 'siblings' || !has(AROUND);
}

// Every two of these features, in each situation. `inApps` are those that the whole app has.
function createPlans(features, inApps, situations) {
  const plans = [];
  const all = [...features, ...inApps];
  all.forEach((a, i) =>
    all.slice(i).forEach(b =>
      LAYOUTS.forEach(layout => {
        const isInApp = inApps.includes(a) || inApps.includes(b);
        if (isInApp ? layout === 'same' : isPossible(a, b, layout)) {
          situations.forEach(situation =>
            plans.push({a, b, layout, situation})
          );
        }
      })
    )
  );
  if (plans.length % 2 === 0) {
    // The seed also says if an app is a whole document, and more. With an even number, each
    // situation would always have the same kind of page.
    plans.push(plans[0]);
  }
  return plans;
}

// Neighbors in the list have nothing in common, so a part of it is about everything.
const STEP = 7919;
const pickPlan = (plans, random) =>
  plans[
    random.seed === undefined
      ? // keep-searching.js brings its own numbers.
        random(plans.length)
      : (random.seed * STEP) % plans.length
  ];

function createPairApp({
  page,
  random,
  plan,
  inApps,
  firstWaitingValue,
  // Something that goes wrong in a component next to the two.
  failure = null,
}) {
  const {situation} = plan;
  const isAbout = name => plan.a === name || plan.b === name;
  let nextId = 0;
  let store = 0;
  const listeners = new Set();

  // What's in the app, without any React. The server and both versions make the same of it.
  const createCell = features => ({
    type: 'cell',
    id: nextId++,
    features: new Set(features),
    children: [],
    period: 1 + random(2),
    // Then it only renders again for itself, if it's in memo.
    hasSameProps:
      random(2) === 0 && !features.includes('initial value waits forever'),
    // It mounts again for each value, like a page with a key. An initial value is only for that.
    hasKeyOfValue:
      random(5) === 0 || features.includes('initial value waits forever'),
    isInElement: random(2) === 0,
    // Like in most apps, also where that isn't one of the two features.
    isInMemo: random(2) === 0,
    readsWhileIterating: features.includes('one context') || random(2) === 0,
    isAlsoFirst: random(2) === 0,
  });
  const createPart = feature =>
    AROUND.includes(feature)
      ? {
          type: feature,
          id: nextId++,
          children: [],
          isHiddenFirst: random(2) === 0,
        }
      : createCell(inApps.includes(feature) ? [] : [feature]);
  function createParts() {
    const {a, b, layout} = plan;
    if (layout === 'same') {
      const names = [a, b].filter(name => !inApps.includes(name));
      const cell = createCell(names.filter(name => !AROUND.includes(name)));
      return [
        names
          .filter(name => AROUND.includes(name))
          .reduce((inner, name) => {
            const part = createPart(name);
            part.children.push(inner);
            return part;
          }, cell),
      ];
    }
    const [first, second] = [createPart(a), createPart(b)];
    if (layout === 'siblings') {
      return [first, second];
    }
    const [outer, inner] =
      layout === 'first around' ? [first, second] : [second, first];
    outer.children.push(inner);
    if (inner.type !== 'cell') {
      inner.children.push(createCell(random(2) === 0 ? ['state'] : []));
    }
    return [outer];
  }
  const parts = createParts();
  // Something else that's close, so that more than two meet too.
  if (random(3) === 0) {
    const name = COMPONENT_FEATURES[random(COMPONENT_FEATURES.length)];
    parts.splice(random(2), 0, createPart(name));
  }
  if (failure !== null) {
    parts.splice(random(2), 0, createPart(failure));
  }
  // Then the parent of what changes isn't a boundary, and waits as well.
  const isInElement = random(2) === 0;
  // Without one, a transition waits for the data, and what rendered before it is kept.
  const hasPageBoundary =
    random(2) === 0 ||
    // The server has no HTML at all if something fails outside of a boundary.
    failure !== null ||
    isAbout('fails on the server') ||
    isAbout('throws');
  const hasOwnBoundary = random(3) === 0;
  const isDataFirst = random(2) === 0;
  const isHiddenAtFirst = situation === 'hidden' && random(2) === 0;
  const fillerCount = 2 + random(5);
  const isInMemo = random(2) === 0;

  // Setters of components that are always there.
  const controls = {};

  function createApp({
    React,
    ReactDOM,
    portals,
    load = page.load,
    isServer = false,
  }) {
    const h = React.createElement;
    const {log, rendered} = isServer ? {log() {}, rendered() {}} : page;
    const contexts = [React.createContext('none'), React.createContext('no')];
    const getStore = () => store;
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };

    class Boundary extends React.Component {
      state = {message: null, value: this.props.value};
      static getDerivedStateFromError(error) {
        return {message: error.message};
      }
      static getDerivedStateFromProps({value}, state) {
        return value === state.value ? null : {message: null, value};
      }
      render() {
        const {message} = this.state;
        return message !== null ? h('em', null, message) : this.props.children;
      }
    }
    function Fallback({id}) {
      rendered(`fallback ${id}`);
      return h('s', null, `loading ${id}`);
    }

    const loaded = new Set();
    const Never = () => React.use(never);
    const components = new Map();
    function getComponent(part) {
      let component = components.get(part.id);
      if (component === undefined) {
        component = createComponent(part);
        components.set(part.id, component);
      }
      return component;
    }

    function createComponent({
      id,
      features,
      period,
      isAlsoFirst,
      isInMemo,
      readsWhileIterating,
    }) {
      const has = name => features.has(name);
      const readData = (value, own) => {
        if (has('waits for data') && value + own >= firstWaitingValue) {
          const name = `cell ${id} ${value}`;
          if (!has('class')) {
            return React.use(load(name)) ?? 'loaded';
          }
          // Classes can't call `use`.
          if (!loaded.has(name)) {
            throw load(name).then(() => loaded.add(name));
          }
          return 'loaded';
        }
        return '';
      };
      const throwAt = value => {
        // On the server, that could be all of the page. 'fails on the server' is for that.
        if (!isServer && has('throws') && value % 3 === firstWaitingValue * 2) {
          throw new Error(`from ${id}`);
        }
      };
      const failOnServer = () => {
        if (isServer && has('fails on the server')) {
          throw new Error(`the server can't render ${id}`);
        }
      };
      const createField = (value, text, setText) => {
        const props = {key: 'field', id: `field ${id}`};
        if (has('text field')) {
          return h('input', {...props, defaultValue: `default ${value}`});
        }
        if (has('controlled field')) {
          const onChange = event => {
            log(`change ${id} ${event.target.value}`);
            setText(event.target.value);
          };
          return h('input', {...props, value: text, onChange});
        }
        if (has('checkbox')) {
          return h('input', {...props, type: 'checkbox', defaultChecked: true});
        }
        if (has('select')) {
          return h(
            'select',
            {...props, defaultValue: 'b'},
            ['a', 'b', 'c'].map(name => h('option', {key: name}, name))
          );
        }
        return null;
      };
      const show = (
        ref,
        texts,
        children,
        field = createField(texts[1]),
        props = null
      ) => {
        const onClick = () => log(`click ${id}`);
        const onFocus = () => log(`focus ${id}`);
        if (has('mismatch')) {
          texts.push(isServer ? 'server' : 'client');
        }
        const all = [
          field,
          h(
            'b',
            {key: 'text', ref, onClick, onFocus, ...props},
            texts.join(' ')
          ),
          ...React.Children.toArray(children),
          h('u', {key: 'end'}),
        ];
        if (!has('iterable')) {
          return h('p', {title: texts[1]}, ...all);
        }
        if (readsWhileIterating && !has('class')) {
          // React goes through this after the component is done.
          const items = {
            *[Symbol.iterator]() {
              yield* all;
              yield h('s', {key: 'context'}, React.use(contexts[0]));
            },
          };
          // React today only gets this right if no other component rendered before it.
          return isAlsoFirst || page.isForToday
            ? items
            : h('p', null, h(Filler, {id}), h('span', null, items));
        }
        // Either what the component returns, or the children of an element.
        return isAlsoFirst ? new Set(all) : h('p', null, new Set(all));
      };
      const observe = (kind, text) => page.effect(`${kind} ${id} ${text}`);
      const wrap = Component => {
        let wrapped = Component;
        if (has('memo') || (isInMemo && !has('memo with compare'))) {
          wrapped = React.memo(wrapped);
        }
        if (has('memo with compare')) {
          wrapped = React.memo(
            wrapped,
            (a, b) => a.value === b.value && a.children === b.children
          );
        }
        if (has('lazy')) {
          const Loaded = wrapped;
          wrapped = React.lazy(async () => {
            await load(`code ${id}`);
            return {default: Loaded};
          });
        }
        return wrapped;
      };

      if (has('class')) {
        class Cell extends React.Component {
          state = {own: 0};
          ref = has('ref') ? node => log(`ref ${id} ${!!node}`) : null;
          render() {
            rendered(`cell ${id}`);
            const {value, children} = this.props;
            const {own} = this.state;
            const texts = [id, value, own, readData(value, own)];
            if (has('one context')) {
              texts.push(this.context);
            }
            throwAt(value);
            failOnServer();
            return show(this.ref, texts, children);
          }
        }
        if (has('one context')) {
          Cell.contextType = contexts[0];
        }
        if (has('layout effect')) {
          Cell.prototype.componentDidMount = function () {
            this.cleanUp = observe('did mount', '');
          };
          Cell.prototype.componentDidUpdate = function () {
            log(`did update ${id} ${this.props.value} ${this.state.own}`);
          };
          Cell.prototype.componentWillUnmount = function () {
            this.cleanUp();
          };
        }
        return wrap(Cell);
      }

      function Cell({value, children}, forwardedRef) {
        rendered(`cell ${id}`);
        const texts = [id, value];
        // What it got, and what it shows. Once nothing is left to do, that has to be the same.
        const deferred = {};
        const defer = (real, shown) => {
          deferred['data-real'] = `${deferred['data-real'] ?? ''} ${real}`;
          deferred['data-shown'] = `${deferred['data-shown'] ?? ''} ${shown}`;
          texts.push(shown);
        };
        let own = 0;
        if (has('state') || has('first read later')) {
          [own] = React.useState(0);
          texts.push(own);
        }
        if (has('one context')) {
          texts.push(React.useContext(contexts[0]));
        }
        if (has('several contexts')) {
          texts.push(React.useContext(contexts[1]));
          texts.push(React.use(contexts[0]));
        }
        if (has('first read later') && own > 0) {
          texts.push(React.use(contexts[own % 2]));
        }
        if (has('deferred value')) {
          defer(value + own, React.useDeferredValue(value + own));
        }
        if (has('deferred with initial')) {
          const real = `now ${value + own}`;
          defer(real, React.useDeferredValue(real, 'first'));
        }
        let shownChildren = children;
        if (has('initial value waits forever')) {
          const real = `then ${value + own}`;
          const shown = React.useDeferredValue(real, 'nothing');
          defer(real, shown);
          if (shown !== 'nothing') {
            React.use(load(`cell ${id} ${value}`));
          } else if (isAlsoFirst) {
            React.use(never);
          } else {
            // Then the component itself is done, and only what's in it waits.
            shownChildren = h(Never);
          }
        }
        if (has('store')) {
          texts.push(React.useSyncExternalStore(subscribe, getStore, getStore));
        }
        if (has('optimistic or action')) {
          const [shown, setShown] = React.useOptimistic(value);
          const [result, run, isRunning] = React.useActionState(async count => {
            setShown(`soon ${value}`);
            await load(`action ${id} ${count}`);
            return count + 1;
          }, 0);
          texts.push(shown, result, isRunning);
          React.useInsertionEffect(() => {
            controls.run = run;
          }, [run]);
        }
        if (has('useTransition')) {
          const [isPending, start] = React.useTransition();
          const [count, setCount] = React.useState(0);
          texts.push(isPending, count);
          React.useInsertionEffect(() => {
            controls.start = () => start(() => setCount(it => it + 1));
          }, [start]);
        }
        texts.push(readData(value, own));
        throwAt(value);
        const text = texts.join(' ');
        if (has('useId')) {
          // Not in the effects. It says how many components mounted before.
          texts.push(React.useId());
        }
        // Some depend on what's shown, and others stay.
        const deps = isAlsoFirst ? [text] : [];
        if (has('insertion effect')) {
          React.useInsertionEffect(() => observe('insertion', text), deps);
        }
        if (has('layout effect')) {
          React.useLayoutEffect(() => observe('layout', text), deps);
        }
        if (has('passive effect')) {
          React.useEffect(() => observe('effect', text), deps);
        }
        let typed = null;
        let setTyped = null;
        if (has('controlled field')) {
          [typed, setTyped] = React.useState('');
        }
        failOnServer();
        const version = Math.floor(value / period);
        const ref = React.useMemo(
          () => (has('ref') ? () => observe('ref', version) : null),
          [version]
        );
        return show(
          ref ?? forwardedRef,
          texts,
          shownChildren,
          createField(value, typed, setTyped),
          deferred
        );
      }
      return wrap(has('forwardRef') ? React.forwardRef(Cell) : Cell);
    }

    const forwardedRef = node => log(`forwarded ref ${!!node}`);

    // The server can't render them, so they come right after the page has hydrated.
    const subscribeToNothing = () => () => {};
    function Portal({id, children}) {
      const isClient = React.useSyncExternalStore(
        subscribeToNothing,
        () => true,
        () => false
      );
      return isClient ? ReactDOM.createPortal(children, portals[id % 2]) : null;
    }

    function renderPart(part, pageValue) {
      const value = part.hasSameProps ? 0 : pageValue;
      const {type, id} = part;
      const key = `part ${id}`;
      const all = part.children.map(child => renderPart(child, value));
      // Like JSX does. React often takes another way for a single element.
      const children = all.length === 1 ? all[0] : all;
      switch (type) {
        case 'provider':
          return h(contexts[0], {key, value: `inner ${value}`}, children);
        case 'portal':
          return h(Portal, {key, id}, children);
        case 'Suspense':
          return h(
            React.Suspense,
            {key, fallback: h(Fallback, {id})},
            children
          );
        case 'Activity':
          return h(
            React.Activity,
            {
              key,
              mode:
                (value + (part.isHiddenFirst ? 1 : 0)) % 3 === 1
                  ? 'hidden'
                  : 'visible',
            },
            children
          );
        case 'SuspenseList':
          return h(
            React.unstable_SuspenseList ?? React.Fragment,
            {
              key,
              ...(React.unstable_SuspenseList && {
                revealOrder: ['forwards', 'backwards', 'together'][id % 3],
                ...(id % 3 < 2 && {tail: 'visible'}),
              }),
            },
            h(
              React.Suspense,
              {key: 'first', fallback: h(Fallback, {id: `${id} first`})},
              children
            ),
            h(
              React.Suspense,
              {key: 'second', fallback: h(Fallback, {id: `${id} second`})},
              h(Data, {name: 'row', value})
            )
          );
        case 'ViewTransition':
          return h(React.ViewTransition ?? React.Fragment, {key}, children);
        case 'error boundary':
          return h(Boundary, {key, value}, children);
        default: {
          const isShown =
            !part.features.has('added later') || pageValue % 2 === 1;
          if (part.isInElement) {
            // The element stays, and what changes is inside of it.
            return h('div', {key}, isShown ? renderCell(part, value) : null);
          }
          return isShown ? renderCell(part, value) : null;
        }
      }
    }
    function renderCell(part, value) {
      const key = `part ${part.id}${part.hasKeyOfValue ? ` ${value}` : ''}`;
      const children = part.children.map(child => renderPart(child, value));
      const cell = h(
        getComponent(part),
        {
          key,
          value,
          ...(part.features.has('forwardRef') && {ref: forwardedRef}),
        },
        ...children
      );
      // Otherwise an error replaces the whole page.
      return part.features.has('throws') && part.isAlsoFirst
        ? h(Boundary, {key, value}, cell)
        : cell;
    }

    function Data({name, value}) {
      rendered(`${name} data`);
      if (value >= firstWaitingValue) {
        React.use(load(`${name} ${value}`));
      }
      return h('q', null, `${name} ${value}`);
    }
    function Filler({id, value}) {
      rendered(`filler ${id}`);
      return h('i', null, value);
    }

    function Page() {
      const [value, setValue] = React.useState(0);
      React.useLayoutEffect(() => {
        controls.setValue = setValue;
      }, []);
      rendered(`page ${value}`);
      const data = h(Data, {key: 'data', name: 'page', value});
      const content = parts.map(part => renderPart(part, value));
      const inBoundary = hasOwnBoundary
        ? [
            h(
              React.Suspense,
              {key: 'own', fallback: h(Fallback, {id: 'own'})},
              ...content,
              // It can have its own data, which comes before or after that of the page.
              h(Data, {key: 'row', name: 'row', value})
            ),
          ]
        : content;
      // Next to the data, and not in an array of its own.
      const shown = isDataFirst ? [data, ...inBoundary] : [...inBoundary, data];
      const inside = isInElement ? h('div', null, ...shown) : shown;
      return h(
        'main',
        null,
        hasPageBoundary
          ? h(React.Suspense, {fallback: h(Fallback, {id: 'page'})}, inside)
          : inside,
        Array.from({length: fillerCount}, (_, id) =>
          h(Filler, {key: id, id, value})
        )
      );
    }
    const element = h(isInMemo ? React.memo(Page) : Page);
    function App() {
      const [state, setState] = React.useState({
        first: 'a',
        second: 'b',
        isHidden: isHiddenAtFirst,
      });
      React.useLayoutEffect(() => {
        controls.change = change =>
          setState(current => ({...current, ...change(current)}));
      }, []);
      const app = h(
        contexts[0],
        {value: state.first},
        h(contexts[1], {value: state.second}, element)
      );
      return situation === 'hidden'
        ? h(React.Activity, {mode: state.isHidden ? 'hidden' : 'visible'}, app)
        : app;
    }
    const app = h(Boundary, {value: 0}, h(App));
    return isAbout('StrictMode') ? h(React.StrictMode, null, app) : app;
  }

  return {
    createApp,
    controls,
    isAbout,
    // The parts of the app have the ids from 0 to one less than this.
    partCount: nextId,
    updateStore() {
      store++;
      [...listeners].forEach(listener => listener());
    },
  };
}

function isVisible(element) {
  for (let node = element; node !== null; node = node.parentElement) {
    if (node.hidden || node.style?.display === 'none') {
      return false;
    }
  }
  return true;
}

// Only for when nothing is left to do. While another update waits for its data, everything else
// can wait with it.
function checkAtTheEnd(page) {
  if (page.isDataMissing()) {
    return;
  }
  page.document.querySelectorAll('s').forEach(element => {
    const {textContent} = element;
    // Inside of something hidden, React can wait with that until it's shown.
    if (textContent.startsWith('loading') && isVisible(element)) {
      page.fail(`"${textContent}" stays, although all data is there`);
    }
  });
  page.document.querySelectorAll('[data-real]').forEach(element => {
    const {dataset} = element;
    if (dataset.real !== dataset.shown && isVisible(element)) {
      page.fail(`a deferred value stays${dataset.shown}, not${dataset.real}`);
    }
  });
}

module.exports = {
  checkAtTheEnd,
  AROUND,
  COMPONENT_FEATURES,
  FAILURES,
  FIELDS,
  createPairApp,
  createPlans,
  isPossible,
  isVisible,
  pickPlan,
};

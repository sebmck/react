'use strict';

// Transitions of two roots pause, and before they go on, something in there changes, mounts
// or is removed. The roots share elements, contexts and components. In the end, each has to
// look as if it had started with its latest state, and no effect may be left or missing.

// How many values the state of a root has. Any part of it can depend on any of them.
const STATE_SIZE = 5;

module.exports = {
  description:
    'two roots with paused renders, and what changes until they go on',
  count: 700,
  async run(page, random) {
    const {React, ReactDOM, document} = page;
    const h = React.createElement;
    const canThrow = random(3) === 0;
    const canWait = random(2) === 0;
    const hasStore = random(3) === 0;
    const valueCount = 2 + random(3);
    const contexts = [React.createContext('none'), React.createContext('no')];

    // While this is set, the same app renders with the state that it should have by now.
    let expected = null;
    let mounted = 0;
    const effect = name => {
      if (expected !== null) {
        return undefined;
      }
      mounted++;
      const cleanUp = page.effect(name);
      return () => {
        mounted--;
        cleanUp();
      };
    };
    const rendered = name => {
      if (expected === null) {
        page.rendered(name);
      }
    };

    let storeValue = 0;
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const useStore = isUsed =>
      React.useSyncExternalStore(subscribe, () => (isUsed ? storeValue : ''));

    function Leaf({id, context, value, waits, throws}) {
      const contextValue = React.useContext(contexts[context]);
      rendered(`leaf ${id}`);
      const uniqueId = React.useId();
      const text = React.useMemo(
        () => `${id} ${contextValue} ${value}`,
        [id, contextValue, value]
      );
      const fromStore = useStore(hasStore && id % 2 === 1);
      if (throws && value === 1) {
        throw new Error(`from ${id}`);
      }
      if (waits && expected === null) {
        React.use(page.load(`${id} ${value}`));
      }
      React.useLayoutEffect(() => effect(`layout ${id}`), [id]);
      React.useEffect(() => effect(`effect ${id}`), [id, text]);
      const ref = React.useCallback(() => effect(`ref ${id}`), [id]);
      return h('i', {'data-id': uniqueId, ref}, text, fromStore);
    }
    class ClassLeaf extends React.Component {
      componentDidMount() {
        const {id} = this.props;
        this.cleanUps = ['did mount', 'class', 'other'].map(name =>
          effect(`${name} ${id}`)
        );
      }
      componentWillUnmount() {
        this.cleanUps.forEach(cleanUp => cleanUp?.());
      }
      render() {
        rendered(`class ${this.props.id}`);
        return h('i', null, this.props.id, this.props.value);
      }
    }
    class Catches extends React.Component {
      state = {error: null, version: this.props.version};
      static getDerivedStateFromError(error) {
        return {error};
      }
      static getDerivedStateFromProps({version}, state) {
        return version === state.version ? null : {error: null, version};
      }
      render() {
        const {error} = this.state;
        return error === null
          ? this.props.children
          : h('em', null, error.message);
      }
    }
    const Wrapper = ({id, children}) => {
      rendered(`wrapper ${id}`);
      return children;
    };
    const InMemo = React.memo(function InMemo({id, state, render}) {
      rendered(`memo ${id}`);
      return render(state);
    });

    // These have state of their own. It's written down, for what's expected.
    const toggles = new Map();
    const shown = new Map();
    const useToggle = id => {
      const [isShown, setShown] = React.useState(
        () => expected !== null && expected.shown.get(id) === true
      );
      React.useLayoutEffect(() => {
        if (expected !== null) {
          return undefined;
        }
        toggles.set(id, () => setShown(value => !value));
        shown.set(id, isShown);
        return () => {
          toggles.delete(id);
          shown.delete(id);
        };
      }, [id, isShown]);
      return isShown;
    };
    function Toggle({id, layout, state, render}) {
      rendered(`toggle ${id}`);
      const isShown = useToggle(id);
      switch (layout) {
        case 0:
          return h('div', null, isShown ? render(state) : null);
        case 1:
          return isShown ? render(state) : h('b');
        case 2:
          return h(
            'ul',
            null,
            h('li', {key: 'first'}),
            isShown ? h('li', {key: 'second'}, render(state)) : null
          );
        default:
          return h('span', null, h('b', null, isShown), render(state));
      }
    }

    // Outside of all components, so both roots have the same ones.
    const sharedElements = Array.from({length: 4}, (_, i) =>
      h(i === 2 ? ClassLeaf : Leaf, {id: 900 + i, context: i % 2, value: 9})
    );

    const toggleIds = [];
    const waitingIds = [];
    let nextId = 0;
    const createParts = depth =>
      Array.from({length: 1 + random(4)}, () => createPart(depth + 1));

    // Returns a function that renders this part of the app with a state.
    function createPart(depth) {
      const key = `part ${nextId}`;
      const render = createRandomPart(depth);
      return page.has(key) ? render : () => null;
    }
    function createRandomPart(depth) {
      const id = nextId++;
      const key = `part ${id}`;
      const index = random(STATE_SIZE);
      const context = random(2);
      switch (random(depth > 4 ? 3 : 15)) {
        case 0: {
          const element = sharedElements[random(4)];
          return () => element;
        }
        case 1:
        case 2: {
          const waits = canWait && random(5) === 0;
          if (waits) {
            waitingIds.push(id);
          }
          const throws = canThrow && random(5) === 0;
          const isClass = !waits && !throws && random(6) === 0;
          const leafKey = random(3) === 0 ? key : undefined;
          return state =>
            h(isClass ? ClassLeaf : Leaf, {
              key: leafKey,
              id,
              context,
              value: state[index],
              waits,
              throws,
            });
        }
        case 3:
        case 4: {
          const parts = createParts(depth);
          return state =>
            h('div', {key}, ...parts.map(render => render(state)));
        }
        case 5: {
          const parts = createParts(depth);
          return state =>
            h(Wrapper, {key, id}, ...parts.map(render => render(state)));
        }
        case 6: {
          const parts = createParts(depth);
          return state =>
            h(
              contexts[context],
              {key, value: `from ${id} ${state[index]}`},
              ...parts.map(render => render(state))
            );
        }
        case 7:
        case 8: {
          const render = createPart(depth + 1);
          const renderOther =
            random(3) > 0 ? () => null : createPart(depth + 1);
          const value = random(valueCount);
          return state =>
            state[index] === value ? render(state) : renderOther(state);
        }
        case 9: {
          const parts = Array.from({length: 3 + random(3)}, () =>
            createPart(depth + 1)
          );
          return state =>
            h(
              'ul',
              {key},
              parts
                .map((render, i) =>
                  h(
                    'li',
                    {key: (i + state[index]) % parts.length},
                    render(state)
                  )
                )
                .filter((_, i) => (i + state[index]) % 4 !== 1)
            );
        }
        case 10: {
          const render = createPart(depth + 1);
          return state => h(InMemo, {key, id, state, render});
        }
        case 11: {
          const parts = createParts(depth);
          return state =>
            h(
              Catches,
              {key, version: state.join()},
              h('span', null, ...parts.map(render => render(state)))
            );
        }
        case 12: {
          const parts = createParts(depth);
          return state =>
            h(
              React.Suspense,
              {key, fallback: h('u', null, 'waits')},
              ...parts.map(render => render(state))
            );
        }
        default: {
          const render = createPart(depth + 1);
          const layout = random(4);
          toggleIds.push(id);
          return state => h(Toggle, {key, id, layout, state, render});
        }
      }
    }

    const apps = ['one', 'two'].map(name => {
      const parts = Array.from({length: 3}, () => createPart(0));
      const app = {
        name,
        state: Array(STATE_SIZE).fill(0),
        setState: null,
        App() {
          const [state, setState] = React.useState(() => app.state);
          if (expected === null) {
            app.setState = setState;
          }
          return h(
            Catches,
            {version: state.join()},
            ...parts.map(render => h('main', null, render(state)))
          );
        },
      };
      app.root = page.createRoot(undefined, {identifierPrefix: name});
      app.root.render(h(app.App));
      return app;
    });
    const settle = async () => {
      // What finished loading can show something else that loads.
      for (let i = 0; i < 10; i++) {
        page.resolve();
        await page.settle();
      }
    };
    await settle();
    page.step('mount');

    for (let i = 6 + random(20); i > 0; i--) {
      const app = apps[random(2)];
      const index = random(STATE_SIZE);
      const value = random(valueCount);
      const change = () => {
        app.state = app.state.with(index, value);
        app.setState(state => state.with(index, value));
      };
      const kind = random(14);
      if (kind < 5) {
        page.update('transition', change);
      } else if (kind < 7) {
        page.update('urgent', change);
      } else if (kind < 11) {
        // Sorted, because they're in the order in which their effects ran. That can be
        // different in two builds, and then the same number would choose another one.
        const ids = page.isForToday
          ? toggleIds
          : Array.from(toggles.keys()).sort((a, b) => a - b);
        for (let j = 0; j < 2 && ids.length > 0; j++) {
          const id = ids[random(ids.length)];
          page.update(random(4) > 0 ? 'urgent' : 'transition', () =>
            toggles.get(id)?.()
          );
        }
      } else if (kind === 11 && hasStore) {
        storeValue++;
        page.update('urgent', () => listeners.forEach(listener => listener()));
      } else {
        if (page.isForToday) {
          const id = waitingIds[random(Math.max(1, waitingIds.length))];
          page.resolveName(`${id} ${random(valueCount)}`);
        } else {
          page.resolve(random(1000));
        }
      }
      if (random(6) > 0) {
        await page.renderUntil(1 + random(9));
      }
      page.step(`${i} left, kind ${kind}`);
    }
    await settle();
    page.step('everything finished');

    const getHTML = container =>
      container.innerHTML
        .replace(/ data-id="[^"]*"/g, '')
        .replace(/ style=""/g, '');
    const ids = new Set();
    let expectedEffects = 0;
    for (const {name, root} of apps) {
      for (const leaf of root.container.querySelectorAll('i')) {
        const id = leaf.dataset.id;
        expectedEffects += 3;
        if (id !== undefined) {
          if (!id.includes(name)) {
            page.fail(`${name} has the id of another root: ${id}`);
          }
          if (ids.has(id)) {
            page.fail(`the same id twice: ${id}`);
          }
          ids.add(id);
        }
      }
    }
    // Those in a fallback's place are still there, but nothing waits anymore.
    if (mounted !== expectedEffects) {
      page.fail(`${mounted} effects are active instead of ${expectedEffects}`);
    }

    // If several components throw, it depends on the order which error is caught.
    if (!canThrow) {
      expected = {shown: new Map(shown)};
      for (const {name, App, root} of apps) {
        const newRoot = page.createRoot(document.createElement('div'));
        ReactDOM.flushSync(() => newRoot.render(h(App)));
        const html = getHTML(root.container);
        const expectedHTML = getHTML(newRoot.container);
        if (html !== expectedHTML) {
          let start = 0;
          while (html[start] === expectedHTML[start]) {
            start++;
          }
          start = Math.max(0, start - 80);
          page.fail(
            `${name} is ${html.slice(start, start + 200)}\n` +
              `    instead of ${expectedHTML.slice(start, start + 200)}`
          );
        }
        ReactDOM.flushSync(() => newRoot.unmount());
      }
      expected = null;
    }
  },
};

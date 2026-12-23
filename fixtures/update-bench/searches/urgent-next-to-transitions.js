'use strict';

// While a transition renders, something urgent changes, often in the same component. The urgent
// update has to show without the transition. How far the transition is by then doesn't matter:
// it may have finished before, but then the page has shown that before. So each state says how
// it was set. If a component was visible, nothing from a transition may appear in it in the
// commit of an urgent update.

const kinds = [
  ...['function', 'function', 'memo', 'memo', 'class', 'pure class'],
  ...['waits', 'waits', 'boundary', 'context', 'store', 'deferred'],
];
const layouts = ['list', 'list', 'reversed', 'every other', 'element', 'none'];

module.exports = {
  description: 'urgent updates that show a part of a transition',
  count: 900,
  async run(page, random) {
    const {React, ReactDOM} = page;
    const h = React.createElement;
    const Context = React.createContext('start');
    let store = 'start';
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };

    // What's on the page now, by the id of its component. An update of something that isn't
    // there yet does nothing.
    const setters = new Map();
    const mount = (id, setState) => {
      setters.set(id, setState);
      const cleanUp = page.effect(`layout ${id}`);
      return () => {
        cleanUp();
        if (setters.get(id) === setState) {
          setters.delete(id);
        }
      };
    };

    const ids = [];
    function createNode(depth) {
      const id = `c${ids.length}`;
      ids.push(id);
      return {
        id,
        kind: kinds[random(kinds.length)],
        layout: layouts[random(layouts.length)],
        // The others keep their props, so only their own updates render them.
        hasVersion: random(4) > 0,
        changesKeys: random(6) === 0,
        nodes:
          depth < 3
            ? Array.from({length: random(3) + (depth === 0 ? 1 : 0)}, () =>
                createNode(depth + 1)
              )
            : [],
      };
    }

    // A state is a number and how it was set, like "urgent 3". The page shows it as it is.
    const getNumber = state => Number(state.split(' ')[1] ?? 0);
    const Fallback = ({id}) => h('u', null, `${id} waits`);
    function show(node, version, state, value) {
      const number = getNumber(state) + getNumber(version);
      const children = node.nodes
        .filter((_, i) => node.layout !== 'every other' || (i + number) % 2 > 0)
        .map((inner, i) =>
          h(types[inner.kind], {
            key: node.changesKeys ? `${inner.id} ${number % 2}` : inner.id,
            node: inner,
            version: inner.hasVersion ? version : 'start',
          })
        );
      if (node.layout === 'reversed' && number % 2 > 0) {
        children.reverse();
      }
      const text = h('i', {'data-id': node.id}, [version, state, value].join());
      const content =
        node.layout === 'element' ? h('p', null, children) : children;
      return node.layout === 'none'
        ? [h(React.Fragment, {key: 'text'}, text), ...children]
        : h('div', {title: number}, text, content);
    }
    function Component({node, version}) {
      const [state, setState] = React.useState('start');
      page.rendered(node.id);
      const deferred = React.useDeferredValue(version);
      const stored = React.useSyncExternalStore(subscribe, () =>
        node.kind === 'store' ? store : ''
      );
      React.useLayoutEffect(() => mount(node.id, setState), [node.id]);
      React.useEffect(() => page.effect(`effect ${node.id}`), [node.id]);
      if (node.kind === 'waits') {
        const number = getNumber(state) + getNumber(version);
        if (number > 0) {
          React.use(page.load(`${node.id} ${number % 3}`));
        }
      }
      const value =
        node.kind === 'context'
          ? React.use(Context)
          : node.kind === 'store'
            ? stored
            : '';
      // A deferred value may come with any later update.
      const later = node.kind === 'deferred' ? h('s', null, deferred) : null;
      const content = show(node, version, state, value);
      return later === null ? content : h('div', null, later, content);
    }
    const createClass = Base =>
      class extends Base {
        state = {state: 'start'};
        componentDidMount() {
          this.cleanUp = mount(this.props.node.id, state =>
            this.setState({state})
          );
        }
        componentWillUnmount() {
          this.cleanUp();
        }
        render() {
          const {node, version} = this.props;
          page.rendered(node.id);
          return show(node, version, this.state.state, '');
        }
      };
    const types = {
      function: Component,
      memo: React.memo(Component),
      class: createClass(React.Component),
      'pure class': createClass(React.PureComponent),
      context: Component,
      store: Component,
      deferred: Component,
      waits: Component,
      boundary: ({node, version}) =>
        h(
          React.Suspense,
          {fallback: h(Fallback, {id: node.id})},
          h(Component, {node, version})
        ),
    };

    const nodes = [createNode(0), createNode(0)];
    let setVersion;
    let setValue;
    function App() {
      const [version, _setVersion] = React.useState('start');
      const [value, _setValue] = React.useState('start');
      setVersion = _setVersion;
      setValue = _setValue;
      return h(
        Context.Provider,
        {value},
        h(
          React.Suspense,
          {fallback: h(Fallback, {id: 'app'})},
          h('b', {'data-id': 'app'}, [version, value].join()),
          nodes.map(node => h(types[node.kind], {key: node.id, node, version}))
        )
      );
    }

    const root = page.createRoot();
    // What each component shows. Behind a fallback, a transition can finish without that being
    // on the page, and any update can show it then. So that isn't in here.
    const getVisible = () => {
      const visible = new Map();
      root.container.querySelectorAll('[data-id]').forEach(node => {
        if (node.closest('[style*="none"]') === null) {
          visible.set(node.dataset.id, node.textContent.split(','));
        }
      });
      return visible;
    };
    const checkUrgentUpdate = before => {
      // Something can show the version or context that others have shown before.
      const known = new Set(Array.from(before.values()).flat());
      getVisible().forEach((states, id) => {
        for (const state of states) {
          if (
            state.startsWith('transition') &&
            before.has(id) &&
            !known.has(state)
          ) {
            page.fail(`an urgent update of ${id} also shows "${state}"`);
          }
        }
      });
    };

    ReactDOM.flushSync(() => root.render(h(App)));
    await page.settle();
    page.step('mount');

    let updateCount = 0;
    const change = priority => {
      const state = `${priority} ${++updateCount}`;
      const kind = random(8);
      const id = ids[random(ids.length)];
      page.update(priority, () => {
        if (kind < 3) {
          setVersion(state);
        } else if (kind < 7) {
          setters.get(id)?.(state);
        } else {
          setValue(state);
        }
      });
    };
    for (let i = 5 + random(10); i > 0; i--) {
      if (random(4) > 0) {
        change('transition');
        if (random(3) === 0) {
          change('transition');
        }
        await page.renderUntil(random(8));
      }
      page.step(`${i} left, before the urgent update`);
      const before = getVisible();
      if (random(8) === 0) {
        store = `urgent ${++updateCount}`;
        page.update('urgent', () => listeners.forEach(listener => listener()));
      } else {
        change('urgent');
      }
      checkUrgentUpdate(before);
      page.step(`${i} left, after the urgent update`);
      const next = random(4);
      if (next === 0) {
        page.resolveName(`${ids[random(ids.length)]} ${random(3)}`);
        await page.renderUntil(1 + random(5));
        // The comparison with React today knows one pause for each step.
        page.step(`${i} left, data arrived`);
      } else if (next === 1) {
        page.letTimePass(400);
        await page.tasks();
      } else if (next === 2) {
        page.resolve();
        await page.settle();
      }
    }
  },
};

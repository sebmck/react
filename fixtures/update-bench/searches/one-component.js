'use strict';

// One component updates at a time, which is most of what happens in an app. It can have
// anything around it and inside of it.

module.exports = {
  description:
    'updates of a single component, with anything around and inside of it',
  count: 600,
  async run(page, random) {
    const {React, ReactDOM, log, load} = page;
    const h = React.createElement;
    const dialogs = page.createContainer();
    const SomeContext = React.createContext('default');
    const OtherContext = React.createContext('other default');
    const setters = {};
    const ids = [];
    const listeners = new Set();
    let storeValue = 0;
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };

    function ReadsContexts({id}) {
      const value = React.useContext(SomeContext);
      const otherValue = React.useContext(OtherContext);
      React.useLayoutEffect(
        () => page.effect(`layout ${id} ${value} ${otherValue}`),
        [id, value, otherValue]
      );
      return h('s', null, value, ' ', otherValue);
    }
    const Waits = ({name}) => h('b', null, React.use(load(name)) || 'loaded');

    function useAllEffects(id, value) {
      React.useInsertionEffect(
        () => page.effect(`insertion ${id} ${value}`),
        [id, value]
      );
      React.useLayoutEffect(
        () => page.effect(`layout ${id} ${value}`),
        [id, value]
      );
      React.useEffect(() => page.effect(`effect ${id} ${value}`), [id, value]);
    }

    const renderLeaves = (id, value) => [
      h('b', {key: 'text', title: value}, id, value),
      value % 3 === 1
        ? h('i', {key: 'new', ref: node => log(`ref ${id} ${!!node}`)}, 'new')
        : null,
      h(ReadsContexts, {key: 'reads', id: `${id} reads`}),
      h('u', {key: 'odd'}, value % 2 ? 'odd' : null),
    ];

    // Each of these gets `around`, which puts the other components next to what it renders.
    const createKinds = (id, around) => {
      const useValue = (initial = 0) => {
        const [value, setValue] = React.useState(initial);
        setters[id] = setValue;
        return value;
      };
      return [
        function WithEffects() {
          const value = useValue();
          useAllEffects(id, value);
          return around(value, renderLeaves(id, value));
        },
        function Provides() {
          const value = useValue();
          return h(
            SomeContext,
            {value: `${id} ${value}`},
            around(value, h(ReadsContexts, {id}))
          );
        },
        class IsClass extends React.Component {
          state = {value: 0, error: null};
          static getDerivedStateFromError(error) {
            return {error};
          }
          componentDidCatch(error) {
            log(`did catch ${id} ${error.message}`);
          }
          getSnapshotBeforeUpdate() {
            log(`snapshot ${id}`);
            return 'snapshot';
          }
          componentDidMount() {
            setters[id] = change =>
              this.setState(
                ({value}) => ({value: change(value), error: null}),
                () => log(`callback ${id}`)
              );
            log(`did mount ${id}`);
          }
          componentDidUpdate(prevProps, prevState, snapshot) {
            const {value} = this.state;
            log(`did update ${id} ${prevState.value} ${value} ${snapshot}`);
          }
          componentWillUnmount() {
            log(`will unmount ${id}`);
          }
          render() {
            const {value, error} = this.state;
            return error !== null
              ? h('em', null, error.message)
              : around(value, renderLeaves(id, value));
          }
        },
        function Suspends() {
          const value = useValue();
          return h(
            React.Suspense,
            {fallback: h('q', null, 'loading')},
            around(
              value,
              value % 4 === 2
                ? h(Waits, {name: `${id} ${value}`})
                : h('b', null, value)
            )
          );
        },
        function Throws() {
          const value = useValue();
          if (value % 3 === 2) {
            throw new Error(`from ${id}`);
          }
          return around(value, h('b', null, value));
        },
        function UpdatesItselfInRender() {
          const value = useValue();
          const [double, setDouble] = React.useState(0);
          if (double !== value * 2) {
            setDouble(value * 2);
          }
          useAllEffects(id, double);
          return around(value, h('b', null, double));
        },
        function UpdatesItselfInEffect() {
          const value = useValue();
          const [shown, setShown] = React.useState(0);
          React.useLayoutEffect(() => setShown(value), [value]);
          return around(shown, h('b', null, value, ' ', shown));
        },
        function WithPortal() {
          const value = useValue();
          const dialog = h(
            'p',
            {title: value},
            around(value, value % 2 ? h('b', null, 'added') : null)
          );
          return h(
            'div',
            {title: value},
            ReactDOM.createPortal(dialog, dialogs, id),
            value
          );
        },
        React.memo(function WithReducer() {
          const [value, change] = React.useReducer((a, b) => b(a), 0);
          setters[id] = change;
          useAllEffects(id, value >> 1);
          const ref = () => page.effect(`ref ${id}`);
          return around(value >> 1, h('b', {ref: value % 2 ? ref : null}));
        }),
        function WithField() {
          const value = useValue();
          return around(value, h('input', {value, onChange() {}}));
        },
        function Defers() {
          const value = useValue();
          const deferred = React.useDeferredValue(value);
          return around(deferred, h('b', null, value, ' ', deferred));
        },
        function WithList() {
          const value = useValue();
          const rows = Array.from({length: value % 5}, (_, i) =>
            h('li', {key: (i * value) % 7}, i)
          );
          return around(value, rows);
        },
        function ReadsAndProvides() {
          const value = useValue();
          const outerValue = React.useContext(SomeContext);
          return h(
            OtherContext,
            {value: outerValue + value},
            around(value, h(ReadsContexts, {id}))
          );
        },
        function ReadsStore() {
          const value = useValue();
          const fromStore = React.useSyncExternalStore(
            subscribe,
            () => storeValue
          );
          React.useEffect(() => {
            if (value % 4 === 3) {
              setters[id](count => count + 1);
            }
          }, [value]);
          return around(value, h('b', null, value, ' ', fromStore));
        },
      ];
    };

    function createTree(depth) {
      const id = `c${ids.length}`;
      ids.push(id);
      const children = [];
      if (depth > 0) {
        for (let i = random(2); i >= 0; i--) {
          children.push(createTree(depth - 1));
        }
      }
      const layout = random(4);
      const around = (value, content) => {
        const parts = [
          ...children,
          h(React.Fragment, {key: 'content'}, content),
        ];
        switch (layout) {
          case 0:
            return h('div', {title: value}, parts);
          case 1:
            return h(
              'svg',
              null,
              h('g', {fill: value}, value % 2 ? h('circle', {r: value}) : null),
              h('foreignObject', null, parts)
            );
          case 2:
            // It becomes another element.
            return h(value % 2 ? 'section' : 'div', null, parts);
          default:
            return h(React.Fragment, null, parts);
        }
      };
      const kinds = createKinds(id, around);
      return h(kinds[random(kinds.length)], {key: id});
    }

    class CatchesEverything extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        const {error} = this.state;
        return error !== null
          ? h('h1', null, error.message)
          : this.props.children;
      }
    }
    page
      .createRoot()
      .render(
        h(
          CatchesEverything,
          null,
          h(SomeContext, {value: 'outside'}, createTree(3))
        )
      );
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 14; i++) {
      const id = ids[random(ids.length)];
      const otherId = ids[random(ids.length)];
      const update = target => () => setters[target]?.(count => count + 1);
      const kind = random(9);
      if (kind < 3) {
        page.update('urgent', update(id));
        page.step(`${i}: update ${id}, right after it`);
      } else if (kind < 5) {
        page.update(kind === 3 ? 'default' : 'transition', update(id));
      } else if (kind === 5) {
        page.update('default', update(id));
        page.update('urgent', update(otherId));
        page.step(`${i}: update ${id} and ${otherId}, right after it`);
      } else if (kind === 6) {
        page.resolve();
      } else if (kind === 7) {
        storeValue++;
        listeners.forEach(listener => listener());
      } else {
        page.update('transition', update(id));
        page.update('urgent', update(id));
        page.step(`${i}: update ${id} twice, right after it`);
      }
      await page.settle();
      page.step(`${i}: kind ${kind}, ${id}`);
    }
  },
};

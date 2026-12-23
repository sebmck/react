'use strict';

// Something changes in a transition while something next to it waits for data, without a
// boundary of its own. Once the data is there, all of it shows. What happens after that is
// what counts here: a context changes, or the content is hidden, shown again or removed. This
// knows what has to be on the page then, and that nothing in a hidden tree has an effect.
// While the data is missing, some components begin to read the context in an urgent update.

module.exports = {
  description: 'what changed next to data that was missing, later',
  count: 1500,
  async run(page, random) {
    const {React, load} = page;
    const h = React.createElement;
    const SomeContext = React.createContext('none');

    // Layout effects and refs that are there now.
    let visibleCount = 0;
    const visible = name => () => {
      visibleCount++;
      const cleanUp = page.effect(name);
      return () => {
        visibleCount--;
        cleanUp();
      };
    };
    const reads = id => value => h('b', {key: 'b', 'data-reader': id}, value);

    // Each of them does something in some versions, and nothing in others.
    const toggles = new Map();
    const kinds = [
      React.memo(function UsesAfterUpdate({id}) {
        const [isReading, setReading] = React.useState(false);
        toggles.set(id, () => setReading(is => !is));
        return isReading
          ? reads(id)(React.use(SomeContext))
          : h('b', {key: 'b'});
      }),
      function Uses({id, isOn}) {
        return isOn ? reads(id)(React.use(SomeContext)) : h('b', {key: 'b'});
      },
      function Iterates({id, isOn}) {
        // React goes through this when it compares the children of the element.
        const items = {
          *[Symbol.iterator]() {
            yield isOn ? reads(id)(React.use(SomeContext)) : h('b', {key: 'b'});
          },
        };
        return h('p', null, h(Other), h('span', null, items));
      },
      function Consumes({id, isOn}) {
        return isOn ? h(SomeContext.Consumer, null, reads(id)) : null;
      },
      function Adds({id, isOn}) {
        return isOn ? h(AddedReader, {id}) : null;
      },
      function AddsClass({id, isOn}) {
        return h('p', null, isOn ? h(AddedClass, {id}) : null);
      },
      function AddsEffect({id, isOn}) {
        return isOn ? h(WithEffect, {id}) : null;
      },
      function AddsLayoutEffect({id, isOn}) {
        return h('p', null, isOn ? h(WithLayoutEffect, {id}) : null);
      },
      function AddsStore({id, isOn}) {
        return isOn ? h(WithStore, {id}) : h('s');
      },
      function HasRef({id, isOn}) {
        const ref = React.useMemo(() => visible(`ref ${id}`), [id]);
        return h('u', {ref: isOn ? ref : null});
      },
    ];
    const Other = () => h('s');
    function AddedReader({id}) {
      return reads(id)(React.useContext(SomeContext));
    }
    class AddedClass extends React.Component {
      static contextType = SomeContext;
      render() {
        return reads(this.props.id)(this.context);
      }
    }
    function WithEffect({id}) {
      React.useEffect(() => page.effect(`effect ${id}`), [id]);
      return h('i');
    }
    function WithLayoutEffect({id}) {
      React.useLayoutEffect(visible(`layout ${id}`), [id]);
      return h('i');
    }
    function WithStore({id}) {
      const subscribe = React.useCallback(
        () => page.effect(`store ${id}`),
        [id]
      );
      return React.useSyncExternalStore(subscribe, () => 'store');
    }
    function Waits({name}) {
      page.rendered(`waits for ${name}`);
      React.use(load(name));
      return null;
    }

    const wrappers = [
      children => h('div', null, children),
      children => h('section', null, h('div', null, children)),
      children => h(Wrapper, null, children),
      children => h(React.Fragment, null, children),
    ];
    function Wrapper({children}) {
      return h('article', null, children);
    }

    let id = 0;
    function createNode(depth) {
      const children =
        depth < 3
          ? Array.from({length: 1 + random(3)}, () => createNode(depth + 1))
          : [];
      return {
        id: id++,
        kind: random(3) === 0 ? null : kinds[random(kinds.length)],
        // It's on in every second version, or it changes less often.
        period: 1 + random(3),
        wrap: wrappers[random(wrappers.length)],
        waits: random(6) === 0,
        waitsFirst: random(3) === 0,
        hasBoundary: random(12) === 0,
        children,
      };
    }
    const isOn = (node, version) => Math.floor(version / node.period) % 2 === 1;
    function show(node, version) {
      const waits =
        node.waits && version > 0
          ? h(Waits, {key: 'waits', name: `data ${node.id} ${version}`})
          : null;
      const content = node.wrap([
        node.waitsFirst ? waits : null,
        node.kind === null
          ? null
          : h(node.kind, {
              key: 'kind',
              id: node.id,
              isOn: isOn(node, version),
            }),
        ...node.children.map(child =>
          h(React.Fragment, {key: child.id}, show(child, version))
        ),
        node.waitsFirst ? null : waits,
      ]);
      return node.hasBoundary
        ? h(React.Suspense, {fallback: 'loading'}, content)
        : content;
    }

    const tree = createNode(0);
    let version = 0;
    let setVersion;
    let setApp;
    function Content() {
      const [state, setState] = React.useState(0);
      setVersion = setState;
      page.rendered(`content ${state}`);
      return h('main', {title: state}, show(tree, state));
    }
    // It doesn't render again when the context changes.
    const content = h(Content);
    const state = {value: 'none', isHidden: false, isThere: true};
    function App() {
      const [current, setCurrent] = React.useState(state);
      setApp = setCurrent;
      return h(
        SomeContext,
        {value: current.value},
        h(
          React.Activity,
          {mode: current.isHidden ? 'hidden' : 'visible'},
          current.isThere ? content : null
        )
      );
    }

    const root = page.createRoot();
    page.update('urgent', () => root.render(h(App)));
    await page.settle();
    page.step('mount');

    const check = name => {
      root.container.querySelectorAll('[data-reader]').forEach(reader => {
        if (reader.textContent !== state.value) {
          page.fail(
            `${name}: reader ${reader.getAttribute('data-reader')} shows ` +
              `"${reader.textContent}", not "${state.value}"`
          );
        }
      });
      if ((state.isHidden || !state.isThere) && visibleCount !== 0) {
        page.fail(`${name}: ${visibleCount} layout effects or refs are left`);
      }
      page.step(name);
    };
    const changeApp = (name, change) => {
      Object.assign(state, change);
      page.update('urgent', () => setApp({...state}));
      check(name);
    };

    for (let i = 0; i < 4; i++) {
      const next = ++version;
      page.update(random(5) === 0 ? 'default' : 'transition', () =>
        setVersion(next)
      );
      if (random(3) === 0) {
        await page.renderUntil(1 + random(6));
      }
      await page.settle();
      page.step(`version ${next}, without its data`);
      const toggle = [...toggles.keys()].sort()[random(4)];
      if (toggle !== undefined) {
        page.update('urgent', toggles.get(toggle));
        page.step(`toggle ${toggle}`);
      }
      if (random(4) === 0) {
        page.resolve(random(20));
        await page.settle();
      }
      page.resolve();
      await page.settle();
      check(`version ${next}`);

      changeApp('other value', {value: `value ${i}`});
      await page.settle();
      check('other value, later');
      if (random(3) === 0) {
        changeApp('hide', {isHidden: true});
        await page.settle();
        check('hidden');
        changeApp('show', {isHidden: false, value: `shown ${i}`});
        await page.settle();
        check('shown');
      }
    }
    if (random(2) === 0) {
      changeApp('remove', {isThere: false});
      await page.settle();
      check('removed');
    }
  },
};

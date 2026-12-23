'use strict';

// Someone clicks, and new content has to wait for data. React then shows the fallback without
// starting over with fibers, but only if nothing else is going on. So the page comes to rest
// before each click, with all data there. After it, the data arrives at once, later, in
// another order or never, and something else happens in between.

module.exports = {
  description:
    'the first fallback after a click, and what happens until its data is there',
  count: 600,
  async run(page, random) {
    const {React, ReactDOM, load} = page;
    const h = React.createElement;
    const dialogs = page.createContainer();
    const SomeContext = React.createContext('none');
    const oneOf = list => list[random(list.length)];

    function Effects({id, value}) {
      page.rendered(`render ${id}`);
      React.useLayoutEffect(
        () => page.effect(`layout ${id} ${value}`),
        [id, value]
      );
      React.useEffect(() => page.effect(`effect ${id}`), [id]);
      const ref = React.useCallback(() => page.effect(`ref ${id}`), [id]);
      return h('i', {ref}, value);
    }
    class WithLifecycles extends React.Component {
      componentDidMount() {
        this.cleanUp = page.effect(`mounted ${this.props.id}`);
      }
      componentDidUpdate(prevProps) {
        page.log(`updated ${prevProps.value} to ${this.props.value}`);
      }
      componentWillUnmount() {
        this.cleanUp();
      }
      render() {
        return h('u', null, this.props.value);
      }
    }
    const Reads = React.memo(function ReadsContext({id}) {
      page.rendered(`render ${id}`);
      return h('q', null, React.use(SomeContext));
    });
    function Waits({name}) {
      page.rendered(`wait ${name}`);
      React.use(load(name));
      return h('b', null, name);
    }
    // Only its first value waits, and nothing ever comes for that.
    function Previews({value}) {
      const text = React.useDeferredValue(value, 'preview');
      return h(
        'em',
        null,
        text === 'preview' ? h(Waits, {name: 'never'}) : text
      );
    }
    const setters = new Map();
    function WithState({id}) {
      const [count, setCount] = React.useState(0);
      setters.set(id, () => setCount(previous => previous + 1));
      return h('u', {title: count}, count);
    }

    const parts = {
      effects: (id, value) => h(Effects, {id, value}),
      sameEffects: id => h(Effects, {id, value: 'same'}),
      lifecycles: (id, value) => h(WithLifecycles, {id, value}),
      context: id => h('p', null, h(Reads, {id})),
      ownState: id => h(WithState, {id}),
      field: () => h('input', {defaultValue: 'typed'}),
      portal: (id, value) =>
        h(
          'p',
          null,
          ReactDOM.createPortal(
            h(Effects, {id: `${id} portal`, value}),
            dialogs
          )
        ),
      // React needs fibers for a new one, so it's only in some versions.
      activity: (id, value) =>
        value % 4 === 1 &&
        h(
          React.Activity,
          {mode: value % 8 === 5 ? 'hidden' : 'visible'},
          h(Effects, {id: `${id} activity`, value})
        ),
      boundary: (id, value) =>
        h(
          React.Suspense,
          {fallback: 'inside'},
          h(Effects, {id: `${id} inside`, value})
        ),
      provider: (id, value) =>
        h(SomeContext, {value: `from ${value}`}, h(Reads, {id})),
      plain: (id, value) => h('p', {title: value}, 'text'),
    };
    const fallbacks = {
      text: () => 'loading',
      effects: (id, value) => h(Effects, {id: `${id} fallback`, value}),
      context: id => h('p', null, h(Reads, {id: `${id} fallback`})),
      list: (id, value) => [
        h('s', {key: 1}, 'loading'),
        value % 2 === 0 ? h('s', {key: 2}, value) : null,
        'text',
      ],
      nothing: () => null,
      portal: () => ReactDOM.createPortal('loading', dialogs),
      // Then the boundary around it has to show its own.
      waits: (id, value) => h(Waits, {name: `${id} fallback ${value}`}),
    };

    function createBoundary(id) {
      return {
        id,
        fallback: oneOf(Object.keys(fallbacks).slice(0, -1)),
        // In some versions, the fallback waits as well.
        fallbackWaits: random(3) === 0 ? random(4) : -1,
        // With another key, all of the content is new. Otherwise only some of it.
        isKeyed: random(2) === 0,
        parts: Array.from({length: 1 + random(4)}, () => ({
          kind: oneOf(Object.keys(parts)),
          isShown: oneOf([() => true, v => v % 2 === 0, v => v % 2 === 1]),
        })),
        waitsAt: random(4),
        isDeep: random(3) === 0,
        // The version that begins with a deferred value. React needs fibers for that.
        previewsFrom: random(4) === 0 ? 2 + random(6) : Infinity,
      };
    }
    const first = createBoundary('a');
    const second = createBoundary('b');
    // Where the second boundary is.
    const place = oneOf(['nowhere', 'next', 'before', 'inside', 'inside']);
    // Not every version of React has it, but each has to get the same app.
    const {unstable_SuspenseList: SuspenseList} = React;
    const listFrom = random(3) === 0 ? 3 + random(6) : Infinity;
    const around = {
      activity: random(4) === 0,
      portal: random(8) === 0,
      provider: random(3) === 0,
      // The value only changes with some clicks, because then React needs fibers.
      changesEvery: 2 + random(4),
    };

    const isInList = version =>
      SuspenseList !== undefined && version >= listFrom;

    function renderBoundary(boundary, state) {
      const {id} = boundary;
      const {version, waiting} = state;
      const content = boundary.parts.map(({kind, isShown}, i) =>
        isShown(version)
          ? h(
              React.Fragment,
              {key: `${i} ${kind}`},
              parts[kind](`${id}${i}`, version)
            )
          : null
      );
      if (waiting.includes(id)) {
        content.splice(
          Math.min(boundary.waitsAt, content.length),
          0,
          h(Waits, {key: 'waits', name: `${id} ${version}`})
        );
      }
      if (version >= boundary.previewsFrom && !isInList(version)) {
        content.push(h(Previews, {key: 'previews', value: version}));
      }
      if (boundary === first && place === 'inside') {
        content.push(renderBoundary(second, state));
      }
      const key = boundary.isKeyed ? version : 'same';
      return h(
        React.Suspense,
        {
          key: `${id} ${state.moved}`,
          fallback: fallbacks[
            version % 4 === boundary.fallbackWaits ? 'waits' : boundary.fallback
          ](id, version),
        },
        boundary.isDeep
          ? h('section', {key}, h('div', null, content))
          : boundary.isKeyed
            ? h(React.Fragment, {key}, content)
            : content
      );
    }

    let current = {
      version: 0,
      waiting: [],
      isRemoved: false,
      isHidden: false,
      moved: 0,
    };
    let setPage;
    function Page() {
      const [state, setState] = React.useState(current);
      setPage = setState;
      let children = [
        place === 'before' && renderBoundary(second, state),
        state.isRemoved ? null : renderBoundary(first, state),
        place === 'next' && renderBoundary(second, state),
      ].filter(Boolean);
      if (isInList(state.version)) {
        children = h(
          SuspenseList,
          {revealOrder: 'forwards', tail: 'visible'},
          children
        );
      }
      if (around.provider) {
        const value = Math.floor(state.version / around.changesEvery);
        children = h(SomeContext, {value: `outer ${value}`}, children);
      }
      children = h('article', {title: state.version}, children);
      if (around.portal) {
        children = h('p', null, ReactDOM.createPortal(children, dialogs));
      }
      return around.activity
        ? h(
            React.Activity,
            {mode: state.isHidden ? 'hidden' : 'visible'},
            children
          )
        : children;
    }
    let setCount;
    function Counter() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return h('span', null, count);
    }
    page
      .createRoot()
      .render(
        h(
          'main',
          null,
          h(Counter),
          h(React.Suspense, {fallback: 'whole page'}, h(Page))
        )
      );
    await page.settle();
    page.step('mount');

    const update = (priority, change) => {
      current = {...current, ...change};
      const next = current;
      page.update(priority, () => setPage(next));
    };
    // Everything that any version can wait for, and not what this one asked for.
    const getNames = version =>
      ['a', 'b'].flatMap(id => [
        `${id} ${version}`,
        `${id} fallback ${version}`,
      ]);

    for (let round = 0; round < 6; round++) {
      // All data is there, and React has nothing to do.
      for (let version = 0; version <= current.version; version++) {
        getNames(version).forEach(page.resolveName);
      }
      if (current.isHidden || current.isRemoved || random(4) === 0) {
        update('urgent', {isHidden: false, isRemoved: false, waiting: []});
      }
      page.letTimePass(1000);
      await page.settle();
      // Before the small updates, because those can show the content after all.
      if (/loading|whole page|fallback/.test(page.document.body.textContent)) {
        page.fail('a fallback is left, although all data is there');
      }
      // After something was added or removed, the next update uses fibers. A page usually has
      // a few small updates before someone clicks.
      for (let i = oneOf([2, 2, 2, 2, 0]); i > 0; i--) {
        update('urgent', {});
        await page.settle();
      }
      page.step(`round ${round}`);

      const version = current.version + 1;
      const waiting = oneOf([['a'], ['a'], ['b'], ['a', 'b']]);
      const priority = oneOf([
        ...['urgent', 'urgent', 'urgent', 'urgent', 'urgent', 'urgent'],
        ...['default', 'transition'],
      ]);
      update(priority, {version, waiting});
      const names = getNames(version);
      const arrival = oneOf([
        'at once',
        'soon',
        'later',
        'in another order',
        'never',
      ]);
      if (arrival === 'at once') {
        names.forEach(page.resolveName);
      }
      if (priority !== 'urgent') {
        await page.tasks();
      }
      page.step(
        `${priority}: version ${version} waits in ${waiting}, data ${arrival}`
      );

      // The retry may be in the middle of its render then.
      await page.renderUntil(oneOf([0, 1, 2, 3, Infinity]));
      const event = oneOf([
        'nothing',
        'nothing',
        'another component',
        'state in the content',
        'removed',
        'another key',
        'next version',
        'back without data',
        'hidden',
      ]);
      const eventPriority = oneOf([
        'urgent',
        'urgent',
        'default',
        'transition',
      ]);
      if (event === 'another component') {
        page.update(eventPriority, () => setCount(previous => previous + 1));
      } else if (event === 'state in the content') {
        page.update(eventPriority, () => setters.forEach(set => set()));
      } else if (event === 'removed') {
        update(eventPriority, {isRemoved: true});
      } else if (event === 'another key') {
        update(eventPriority, {moved: current.moved + 1});
      } else if (event === 'next version') {
        update(eventPriority, {version: version + 1});
      } else if (event === 'back without data') {
        update(eventPriority, {version: version + 1, waiting: []});
      } else if (event === 'hidden') {
        update(eventPriority, {isHidden: true});
      }
      await page.tasks();
      page.step(`${eventPriority}: ${event}`);

      if (arrival === 'later') {
        page.letTimePass(1000);
        await page.tasks();
        page.step('time passes');
      }
      if (arrival === 'soon' || arrival === 'later') {
        names.forEach(page.resolveName);
      } else if (arrival === 'in another order') {
        for (const name of names.reverse()) {
          page.resolveName(name);
          await page.tasks();
          page.letTimePass(100);
          await page.tasks();
        }
      }
      await page.settle();
      page.step(`data ${arrival}`);
    }
  },
};

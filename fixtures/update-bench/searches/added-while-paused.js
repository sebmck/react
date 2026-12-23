'use strict';

// Rows that a transition adds, while it's paused after it rendered them. Then what they are
// changes: a row gets another key, moves, goes away or comes back, or a context or store is
// different. What the transition has of a row is only right if it would still be the same one.
// A row that's taken for another one looks right at first, and loses its state later. So in
// the end, each row gets a state of its own, and has to keep it when everything renders again.

const kinds = [
  ...['memo', 'memo', 'pure class', 'pure class'],
  ...['function', 'class', 'forwardRef', 'element'],
];
const reads = ['nothing', 'nothing', 'context', 'store', 'deferred'];
const wrappers = [
  ...Array(12).fill('none'),
  ...['element', 'element', 'fragment', 'provider', 'provider'],
  ...['consumer', 'consumer', 'boundary', 'activity', 'portal'],
];
const placeKinds = [
  ...['element', 'element', 'two elements', 'two elements'],
  ...['next to others', 'next to others', 'only rows'],
];

module.exports = {
  description: 'rows that a paused render has added, and that change meanwhile',
  count: 1500,
  async run(page, random) {
    const {React, ReactDOM} = page;
    const h = React.createElement;
    const Context = React.createContext(0);
    const Other = React.createContext(0);
    let store = 0;
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const subscribeToNothing = () => () => {};

    let nextId = 0;
    function createRow(depth) {
      const wrapper = wrappers[random(wrappers.length)];
      return {
        id: `row${nextId++}`,
        kind: kinds[random(kinds.length)],
        reads: reads[random(reads.length)],
        wrapper,
        container: wrapper === 'portal' ? page.createContainer() : null,
        // Most have the same props each time.
        hasVersion: random(4) === 0,
        changesKey: random(3) > 0,
        // Most are only there in every second version.
        isAlwaysThere: random(5) === 0,
        offset: random(2),
        rows:
          depth < 2 && random(3) === 0
            ? Array.from({length: 1 + random(2)}, () => createRow(depth + 1))
            : [],
      };
    }
    const createPlace = () => ({
      id: `place${nextId++}`,
      kind: placeKinds[random(placeKinds.length)],
      rows: Array.from({length: 1 + random(3)}, () => createRow(0)),
      state: {key: 0, isReversed: false, offset: 0},
    });

    // What's on the page now, by the id of its row or place.
    const setCounts = new Map();
    const setPlaces = new Map();
    const mount = (id, setCount) => {
      setCounts.set(id, setCount);
      const cleanUp = page.effect(`layout ${id}`);
      return () => {
        cleanUp();
        // With another key, the new one can be there already.
        if (setCounts.get(id) === setCount) {
          setCounts.delete(id);
        }
      };
    };

    const describe = (row, version, count) =>
      `${row.id}${row.hasVersion ? ` of version ${version}` : ''}, ${count}`;
    const getValue = ({reads}, {context, stored, deferred}) =>
      ({nothing: 0, context, store: stored, deferred})[reads];
    const showRow = (row, version, count, values) =>
      h(
        'i',
        {
          title: `${describe(row, version, count)}, ${row.reads} ${getValue(row, values)}`,
        },
        row.rows.map(inner => showInPlace(inner, version, 0))
      );
    function Row({row, version}) {
      const [count, setCount] = React.useState(0);
      page.rendered(row.id);
      const deferred = React.useDeferredValue(version ?? 0);
      const stored = React.useSyncExternalStore(
        row.reads === 'store' ? subscribe : subscribeToNothing,
        () => (row.reads === 'store' ? store : 0)
      );
      React.useLayoutEffect(() => mount(row.id, setCount), []);
      React.useEffect(() => page.effect(`effect ${row.id}`), []);
      const context = row.reads === 'context' ? React.use(Context) : 0;
      return showRow(row, version, count, {context, stored, deferred});
    }
    const createClass = Base =>
      class extends Base {
        static contextType = Context;
        state = {count: 0, store};
        componentDidMount() {
          const update = () => this.setState({store});
          this.cleanUp = mount(this.props.row.id, count =>
            this.setState({count})
          );
          this.unsubscribe = subscribe(update);
          update();
        }
        componentWillUnmount() {
          this.cleanUp();
          this.unsubscribe();
        }
        render() {
          const {row, version} = this.props;
          page.rendered(row.id);
          return showRow(row, version, this.state.count, {
            context: this.context,
            stored: this.state.store,
            deferred: version ?? 0,
          });
        }
      };
    const types = {
      function: Row,
      element: Row,
      memo: React.memo(Row),
      forwardRef: React.forwardRef(Row),
      class: createClass(React.Component),
      'pure class': createClass(React.PureComponent),
    };

    function showInPlace(row, version, keyVersion) {
      const key = row.changesKey ? `${row.id} ${keyVersion}` : row.id;
      const element = h(types[row.kind], {
        key,
        row,
        version: row.hasVersion ? version : null,
      });
      switch (row.wrapper) {
        case 'element':
          return h('div', {key}, element);
        case 'fragment':
          return h(React.Fragment, {key}, element);
        case 'provider':
          return h(Other, {key, value: version}, element);
        case 'consumer':
          return h(Context.Consumer, {key}, value =>
            h('b', {title: value}, element)
          );
        case 'boundary':
          return h(React.Suspense, {key}, element);
        case 'activity':
          return h(React.Activity, {key}, element);
        case 'portal':
          return ReactDOM.createPortal(element, row.container, key);
        default:
          return row.kind === 'element' ? h('div', {key}, element) : element;
      }
    }
    const getRows = (place, version, state) => {
      const rows = place.rows.filter(
        row =>
          row.isAlwaysThere || (version + row.offset + state.offset) % 2 === 1
      );
      return state.isReversed ? rows.reverse() : rows;
    };
    function Place({place, version}) {
      const [state, setState] = React.useState(place.state);
      React.useLayoutEffect(() => {
        setPlaces.set(place.id, setState);
      }, []);
      page.rendered(place.id);
      const rows = getRows(place, version, state).map(row =>
        showInPlace(row, version, state.key)
      );
      switch (place.kind) {
        case 'two elements':
          return h('section', {title: state.key}, h('ul', null, rows));
        case 'next to others':
          return h('section', null, h('p', null, version), h('ul', null, rows));
        case 'only rows':
          return rows;
        default:
          return h('ul', null, rows);
      }
    }
    // Something to do after the places, so that a render can pause there.
    function Rest({version}) {
      page.rendered('rest');
      return h('hr', {title: version});
    }
    function Waits({version}) {
      page.rendered('waits');
      if (version > 0) {
        React.use(page.load(`version ${version}`));
      }
      return null;
    }

    const places = Array.from({length: 1 + random(2)}, createPlace);
    const restCount = 5;
    const waits = random(4) === 0;
    let version = 0;
    let context = 0;
    let setVersion;
    let setContext;
    let renderAgain;
    function Content() {
      const [current, setCurrent] = React.useState(0);
      const [, setAgain] = React.useState(0);
      setVersion = setCurrent;
      renderAgain = () => setAgain(previous => previous + 1);
      page.rendered('content');
      return h(
        'main',
        null,
        places.map(place => h(Place, {key: place.id, place, version: current})),
        Array.from({length: restCount}, (_, i) =>
          h(Rest, {key: i, version: current})
        ),
        waits ? h(Waits, {version: current}) : null
      );
    }
    // Only what reads the context renders again if it changes.
    const content = h(Content);
    function App() {
      const [value, setValue] = React.useState(0);
      setContext = setValue;
      return h(Context, {value}, content);
    }

    const root = page.createRoot();
    page.update('urgent', () => root.render(h(App)));
    await page.settle();
    page.step('mount');

    // What has to be on the page, in each container.
    const getExpected = getCount => {
      const expected = new Map([[root.container, []]]);
      const add = (row, rowVersion, container) => {
        const target = row.container ?? container;
        const shown = row.hasVersion ? rowVersion : null;
        const value = getValue(row, {
          context,
          stored: store,
          deferred: shown ?? 0,
        });
        if (!expected.has(target)) {
          expected.set(target, []);
        }
        expected
          .get(target)
          .push(
            `${describe(row, shown, getCount(row.id))}, ${row.reads} ${value}`
          );
        row.rows.forEach(inner => add(inner, shown, target));
      };
      places.forEach(place =>
        getRows(place, version, place.state).forEach(row =>
          add(row, version, root.container)
        )
      );
      return expected;
    };
    // The counts are only known once each row got one.
    const check = (name, counts) => {
      const withoutCount = text => text.replace(/, \d+,/, ', ?,');
      getExpected(id => counts?.get(id) ?? 0).forEach((expected, target) => {
        const found = Array.from(target.querySelectorAll('i'), i => i.title);
        const [a, b] = [found, expected].map(texts =>
          (counts === null ? texts.map(withoutCount) : texts).join('; ')
        );
        if (a !== b) {
          page.fail(`${name}: the page has "${a}", not "${b}"`);
        }
      });
      page.document.querySelectorAll('b').forEach(({title}) => {
        if (title !== String(context)) {
          page.fail(`${name}: a consumer has context ${title}, not ${context}`);
        }
      });
      page.step(name);
    };

    const changePlace = change => {
      const place = places[random(places.length)];
      place.state = {...place.state, ...change(place.state)};
      setPlaces.get(place.id)(place.state);
    };
    const changeKey = () => changePlace(({key}) => ({key: key + 1}));
    const reverse = () =>
      changePlace(({isReversed}) => ({isReversed: !isReversed}));
    const comeOrGo = () => changePlace(({offset}) => ({offset: 1 - offset}));
    const changeContext = () => setContext(++context);
    const changeStore = () => {
      store++;
      listeners.forEach(listener => listener());
    };
    const nextVersion = () => setVersion(++version);
    const changes = [
      ...[changeKey, changeKey, changeKey, reverse, comeOrGo],
      ...[changeContext, changeStore],
    ];

    let nextCount = 1;
    for (let i = 0; i < 5; i++) {
      page.update('transition', nextVersion);
      for (let j = 1 + random(3); j > 0; j--) {
        // Most often after what's in the places, and before the rest.
        await page.renderUntil(3 + random(8));
        page.update('urgent', changes[random(changes.length)]);
        if (random(4) === 0) {
          // Before the first one is done.
          page.update(
            'transition',
            random(2) === 0 ? nextVersion : changeContext
          );
        }
      }
      await page.settle();
      page.resolve();
      await page.settle();
      check('a transition, and other updates while it was paused', null);

      const counts = new Map();
      page.update('urgent', () =>
        // Not in the order in which they mounted, because that can be different.
        [...setCounts.keys()].sort().forEach(id => {
          counts.set(id, nextCount);
          setCounts.get(id)(nextCount++);
        })
      );
      check('each row gets a state', counts);
      if (random(2) === 0) {
        page.update('urgent', reverse);
      }
      // After rows moved, the next render doesn't try to do without fibers. So this is also
      // for the next transition.
      page.update('urgent', renderAgain);
      check('everything renders again', counts);
      await page.settle();
    }
  },
};

'use strict';

// Lists whose rows move, come and go while a transition is paused that already worked on some
// of them. What it has of a row is from before, also where the row was. When it continues, the
// rows have to stay where they are now, and so do their effects.

const listKinds = [
  ...['list', 'list', 'list', 'fragment', 'provider'],
  ...['boundary', 'activity', 'portal'],
  // Their rows have no element around them.
  ...['only rows', 'rows in a boundary', 'rows in an activity'],
];
const rowKinds = [
  ...['row', 'row', 'row', 'row with a ref', 'row with a boundary'],
  ...[
    'element',
    'row that is replaced',
    'row that loads',
    'two',
    'rows',
    'rows',
  ],
];

module.exports = {
  description: 'rows that move, come and go while a render is paused',
  count: 1500,
  async run(page, random) {
    const {React, ReactDOM, document} = page;
    const h = React.createElement;
    const Context = React.createContext(null);

    let nextId = 0;
    // By the id of the row.
    const setCounts = new Map();
    const setLoads = new Map();
    // Everything that rows can wait for.
    const names = [];
    const setLists = new Map();
    const setHidden = new Map();

    function createRow(depth) {
      const kind = rowKinds[random(rowKinds.length - (depth < 2 ? 0 : 2))];
      return {
        id: `row${nextId++}`,
        kind,
        list: kind === 'rows' ? createList(depth + 1) : null,
      };
    }
    function createList(depth) {
      const kind = listKinds[random(listKinds.length)];
      return {
        id: `list${nextId++}`,
        kind,
        container: kind === 'portal' ? page.createContainer() : null,
        depth,
        rows: Array.from({length: random(depth === 0 ? 7 : 5)}, () =>
          createRow(depth)
        ),
      };
    }

    const Inner = ({id}) => {
      page.rendered(`in ${id}`);
      return null;
    };
    const Row = React.memo(function Row({id, kind, list}) {
      const [count, setCount] = React.useState(0);
      const [loads, setLoad] = React.useState(0);
      React.useLayoutEffect(() => {
        setCounts.set(id, setCount);
        setLoads.set(id, setLoad);
      }, []);
      page.rendered(id);
      if (loads > 0) {
        React.use(page.load(`${id} ${loads}`));
      }
      React.useInsertionEffect(() => page.effect(`insertion ${id}`), [count]);
      React.useLayoutEffect(() => page.effect(`layout ${id}`), [count]);
      React.useEffect(() => page.effect(`effect ${id}`), [count]);
      const ref = React.useCallback(() => page.effect(`ref ${id}`), [count]);
      switch (kind) {
        case 'row with a ref':
          return h('li', {id}, h('i', {ref}), count);
        case 'row with a boundary':
          return h(React.Suspense, null, h('li', {id}, count));
        case 'row that is replaced':
          return h(
            'li',
            {id, key: count},
            h('i', {key: count}),
            h(Inner, {id})
          );
        case 'two':
          return [h('li', {key: 1, id}, count), h('li', {key: 2}, loads)];
        case 'rows':
          return h('li', {id}, count, h(List, list));
        case 'inside':
          return [count, h(Inner, {key: 1, id})];
        default:
          return h('li', {id}, count, h(Inner, {id}));
      }
    });
    const List = React.memo(function List({
      id,
      kind,
      container,
      rows: firstRows,
    }) {
      const [rows, setRows] = React.useState(firstRows);
      const [isHidden, setIsHidden] = React.useState(false);
      React.useLayoutEffect(() => {
        setLists.set(id, setRows);
        setHidden.set(id, setIsHidden);
      }, []);
      page.rendered(id);
      const children = rows.map(row =>
        row.kind === 'element'
          ? h(
              'li',
              {key: row.id, id: row.id},
              h(Row, {id: `${row.id}-in`, kind: 'inside'})
            )
          : h(Row, {...row, key: row.id})
      );
      switch (kind) {
        case 'fragment':
          return h(
            'ul',
            null,
            h('li', null),
            h(React.Fragment, null, children)
          );
        case 'boundary':
          return h(React.Suspense, null, h('ul', null, children));
        case 'activity':
          return h(
            React.Activity,
            {mode: isHidden ? 'hidden' : 'visible'},
            h('ul', null, children)
          );
        case 'only rows':
          return children;
        case 'rows in a boundary':
          return h(React.Suspense, null, children);
        case 'rows in an activity':
          return h(
            React.Activity,
            {mode: isHidden ? 'hidden' : 'visible'},
            children
          );
        case 'portal':
          return ReactDOM.createPortal(children, container);
        case 'provider':
          return h('ul', null, h(Context.Provider, {value: null}, children));
        default:
          return h('ul', null, children);
      }
    });

    const app = createList(0);
    page.createRoot().render(h(List, app));
    await page.settle();
    page.step('mount');

    const getLists = () => {
      const lists = [];
      const add = list => {
        lists.push(list);
        list.rows.forEach(row => row.list !== null && add(row.list));
      };
      add(app);
      return lists;
    };
    const getRows = () => getLists().flatMap(list => list.rows);
    const getComponent = ({id, kind}) => (kind === 'element' ? `${id}-in` : id);

    const move = (rows, times) => {
      for (let i = 0; i < times && rows.length > 0; i++) {
        const [row] = rows.splice(random(rows.length), 1);
        rows.splice(random(rows.length + 1), 0, row);
      }
    };
    const changeList = () => {
      const lists = getLists();
      const list = lists[random(2) === 0 ? 0 : random(lists.length)];
      const setRows = setLists.get(list.id);
      if (setRows === undefined) {
        // It isn't on the page yet, so it would start with these instead.
        return;
      }
      const rows = list.rows.slice();
      switch (random(5)) {
        case 0:
          rows.splice(random(rows.length + 1), random(3));
          break;
        case 1:
          rows.splice(random(rows.length + 1), 0, createRow(list.depth));
          break;
        case 2:
          rows.splice(random(rows.length + 1), random(3));
          rows.splice(random(rows.length + 1), 0, createRow(list.depth));
          move(rows, random(3));
          break;
        case 3:
          rows.reverse();
          break;
        default:
          move(rows, 1 + random(3));
      }
      list.rows = rows;
      setRows(rows);
    };
    const load = row => {
      const id = getComponent(row);
      row.loads = (row.loads ?? 0) + 1;
      names.push(`${id} ${row.loads}`);
      setLoads.get(id)?.(previous => previous + 1);
    };
    const count = () => {
      const rows = getRows();
      if (rows.length > 0) {
        const row = rows[random(rows.length)];
        if (row.kind === 'row that loads' && random(2) === 0) {
          load(row);
        } else {
          setCounts.get(getComponent(row))?.(previous => previous + 1);
        }
      }
    };

    const hideOrShow = () => {
      const lists = getLists().filter(({kind}) => kind.includes('activity'));
      if (lists.length > 0) {
        const {id} = lists[random(lists.length)];
        setHidden.get(id)?.(isHidden => !isHidden);
      }
    };
    // All rows of a boundary make place for its fallback until this has loaded.
    const showFallback = () => {
      const getRowsInside = (list, isInside) =>
        list.rows.flatMap(row => [
          ...(isInside ? [row] : []),
          ...(row.list !== null
            ? getRowsInside(
                row.list,
                isInside || row.list.kind.includes('boundary')
              )
            : []),
        ]);
      const rows = getRowsInside(app, app.kind.includes('boundary'));
      if (rows.length > 0) {
        const row = rows[random(rows.length)];
        load(row);
      }
    };

    // What's in a row comes before it.
    const getEffects = list =>
      list.rows.flatMap(row => [
        ...(row.list !== null ? getEffects(row.list) : []),
        getComponent(row),
      ]);
    const getElements = list =>
      list.rows.flatMap(row => [
        row.id,
        ...(row.list !== null && row.list.container === null
          ? getElements(row.list)
          : []),
      ]);
    const getRowsOnPage = container =>
      Array.from(container.querySelectorAll('li[id]'), ({id}) => id);
    const expectSame = (what, found, expected) => {
      if (found.join() !== expected.join()) {
        page.fail(`${what} ${found} instead of ${expected}`);
      }
    };

    for (let i = 0; i < 4; i++) {
      page.update('transition', () => {
        for (let j = 1 + random(4); j > 0; j--) {
          count();
        }
        if (random(5) === 0) {
          changeList();
        }
      });
      for (let j = 1 + random(3); j > 0; j--) {
        await page.renderUntil(1 + random(6));
        page.update(
          'urgent',
          [changeList, changeList, changeList, count, hideOrShow, showFallback][
            random(6)
          ]
        );
        if (random(4) === 0) {
          page.update('transition', count);
        }
        if (random(4) === 0) {
          page.resolveName(names[random(Math.max(1, names.length))]);
        }
      }
      await page.settle();
      page.update('urgent', () => setHidden.forEach(set => set(false)));
      // A row can ask for more once it has what it waited for.
      for (let j = 0; j < 3; j++) {
        page.resolve();
        await page.settle();
      }
      page.step('a transition, and other updates while it was paused');
      const portals = getLists().filter(list => list.container !== null);
      const onPage = getRowsOnPage(document);
      for (const list of portals) {
        const inPortal = getRowsOnPage(list.container);
        expectSame(`portal ${list.id} has`, inPortal, getElements(list));
        inPortal.forEach(id => onPage.splice(onPage.indexOf(id), 1));
      }
      if (app.container === null) {
        expectSame(`the page with ${app.kind} has`, onPage, getElements(app));
      }

      page.update('urgent', () =>
        setCounts.forEach(setCount => setCount(previous => previous + 1))
      );
      await page.settle();
      page.step('all rows change');
      const {log} = page.steps[page.steps.length - 1];
      for (const kind of ['insertion', 'layout', 'effect']) {
        expectSame(
          `the order of ${kind} effects is`,
          log
            .filter(name => name.startsWith(`${kind} `))
            .map(name => name.slice(kind.length + 1)),
          getEffects(app)
        );
      }
    }
  },
};

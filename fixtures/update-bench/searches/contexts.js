'use strict';

// Rows with their own provider around the same element. What React finished is used again
// after a pause, an interruption or a fallback, and then it has to be for the right row and
// the newest value. This knows what each row has to show without another version.

module.exports = {
  description:
    'the values of contexts after pauses, interruptions and fallbacks',
  count: 900,
  async run(page, random) {
    const {React, load} = page;
    const h = React.createElement;
    // The value is often the same as without a provider.
    const values = ['none', 'one', 'two'];
    const SomeContext = React.createContext(values[0]);
    const setters = {};

    const readers = [
      function Reads() {
        page.rendered('reader');
        return React.useContext(SomeContext);
      },
      React.memo(function ReadsInMemo() {
        page.rendered('reader');
        return h('b', null, React.use(SomeContext));
      }),
      class ReadsInClass extends React.Component {
        static contextType = SomeContext;
        render() {
          page.rendered('reader');
          return this.context;
        }
      },
      () => h(SomeContext.Consumer, null, value => value),
      function ReadsAfterMemo() {
        const value = React.useContext(SomeContext);
        return React.useMemo(() => ({value}), [value]).value;
      },
    ];
    // An app has these if it creates an element once, outside of its components.
    const sameElements = readers.map(Reader => h(Reader));
    const Waits = React.memo(function Waits({name}) {
      page.rendered('waits');
      React.use(load(name));
      return null;
    });
    const neverKept = random(2) === 0;

    const read = (kind, value, isSame) =>
      h('i', {title: value}, isSame ? sameElements[kind] : h(readers[kind]));

    function Row({row}) {
      const {value, layout, waitsFor} = row;
      const extra =
        layout.extra === 1
          ? h(React.Activity, {mode: 'hidden'}, h('u', null, sameElements[0]))
          : waitsFor !== null
            ? h(
                layout.extra === 2 ? React.Suspense : React.Fragment,
                layout.extra === 2 ? {fallback: 'loading'} : null,
                h(Waits, {name: waitsFor})
              )
            : null;
      const content = [
        layout.isExtraFirst ? h('s', {key: 'extra'}, extra) : null,
        h('p', {key: 'first'}, read(layout.first, value, true)),
        layout.isExtraFirst ? null : h('s', {key: 'extra'}, extra),
        h('p', {key: 'second'}, read(layout.second, value, layout.isSame)),
      ];
      const provider = h(SomeContext, {value}, content);
      return layout.hasBoundary
        ? h(React.Suspense, {fallback: 'loading'}, provider)
        : provider;
    }

    function List({name}) {
      const [state, setState] = React.useState({rows: [], count: 0});
      setters[name] = setState;
      page.rendered(`list ${name}`);
      return h(
        'ul',
        {title: state.count},
        state.rows.map(row => h(Row, {key: row.id, row}))
      );
    }
    const lists = ['first', 'second', 'third'];
    const elements = [
      h(List, {key: 0, name: lists[0]}),
      h(List, {key: 1, name: lists[1]}),
      h('section', {key: 2}, h(List, {name: lists[2]})),
    ];
    function App() {
      const [value, setValue] = React.useState(values[0]);
      setters.app = setValue;
      const content = h('main', {title: value}, read(0, value, true), elements);
      return h(
        SomeContext,
        {value},
        neverKept ? content : h(React.Suspense, {fallback: 'loading'}, content)
      );
    }

    const layouts = Array.from({length: 6}, () => ({
      first: random(readers.length),
      second: random(readers.length),
      isSame: random(2) === 0,
      extra: random(5),
      isExtraFirst: random(2) === 0,
      hasBoundary: random(2) === 0,
    }));
    let waitCount = 0;
    const createRows = () =>
      layouts
        .map((layout, id) => ({
          id,
          layout,
          // Each row has another one, or many have the same.
          value: random(2) ? `row ${id}` : values[random(3)],
          waitsFor: random(3) === 0 ? `data ${waitCount}` : null,
        }))
        .filter(() => random(2));

    function changeSomething(
      kind = random(5),
      name = lists[random(lists.length)]
    ) {
      const setList = setters[name];
      switch (kind) {
        case 0: {
          const value = values[random(3)];
          return () => setters.app(value);
        }
        case 1:
          return () => setList(({count}) => ({rows: [], count: count + 1}));
        case 2:
          return () =>
            setList(({rows, count}) => ({
              rows: rows.map(row => ({...row})),
              count: count + 1,
            }));
        case 3: {
          const value = values[random(3)];
          return () =>
            setList(({rows, count}) => ({
              rows: rows.map(row => ({...row, value})),
              count: count + 1,
            }));
        }
        default: {
          waitCount += random(2);
          const rows = createRows();
          return () => setList(({count}) => ({rows, count: count + 1}));
        }
      }
    }

    const root = page.createRoot();
    page.update('urgent', () => root.render(h(App)));
    const check = name => {
      root.container.querySelectorAll('i').forEach(({title, textContent}) => {
        if (title !== textContent) {
          page.fail(`${name}: a reader shows "${textContent}", not "${title}"`);
        }
      });
      page.step(name);
    };
    const priority = ['urgent', 'default', 'transition', 'transition'][
      random(4)
    ];
    // In some, a transition adds rows, and they all get another value while it's paused. Then
    // what it has rendered in the new ones is old, and nothing on the page knows about them.
    const changesNewRows = random(3) === 0;
    for (let i = 0; i < 9; i++) {
      if (changesNewRows) {
        const name = lists[random(lists.length)];
        page.update('transition', changeSomething(4, name));
        await page.renderUntil(2 + random(10));
        page.update('urgent', changeSomething(3, name));
        check(`step ${i}, new rows get another value`);
        await page.settle();
        check(`step ${i}, with the new rows`);
        continue;
      }
      const changes = Array.from({length: 1 + random(3)}, () =>
        changeSomething()
      );
      page.update(priority, () => changes.forEach(change => change()));
      if (priority === 'transition' && random(4) > 0) {
        for (let j = random(2); j >= 0; j--) {
          await page.renderUntil(1 + random(8));
          page.update('urgent', changeSomething());
          check(`step ${i}, interrupted`);
        }
      }
      if (random(4) > 0) {
        await page.settle();
      }
      if (random(5) === 0) {
        page.resolveName(`data ${random(waitCount + 1)}`);
        await page.settle();
      }
      check(`step ${i}`);
    }
    page.resolve();
    await page.settle();
    check('when everything is loaded');
  },
};

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

let React;
let ReactNoop;
let Scheduler;
let act;
let waitFor;
let startTransition;
let useState;
let optimisticKey;
let mountCount;

describe('optimisticKey', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({act, waitFor} = require('internal-test-utils'));
    ({startTransition, useState, optimisticKey} = React);
    mountCount = 0;
  });

  // Shows which of the mounts it is.
  function Item({name}) {
    const [mount] = useState(() => ++mountCount);
    return `${name}${mount} `;
  }

  // @gate enableOptimisticKey
  it('prefers a child that has the key, also if it becomes the only one', async () => {
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render([
        <Item key={optimisticKey} name="new" />,
        <Item key="a" name="a" />,
      ]),
    );
    expect(root).toMatchRenderedOutput('new1 a2 ');
    await act(() => root.render(<Item key="a" name="a" />));
    expect(root).toMatchRenderedOutput('a2 ');
  });

  // @gate enableOptimisticKey
  it('keeps the real key if the child renders again on its own', async () => {
    const data = Promise.resolve('data ');
    function Parent() {
      const [mount] = useState(() => ++mountCount);
      return 'mount' + mount;
    }
    const root = ReactNoop.createRoot();
    const render = (key, children) =>
      act(() =>
        startTransition(() =>
          root.render([
            <b key="first" />,
            <React.Fragment key={key}>
              {children}
              <Parent key="parent" />
            </React.Fragment>,
          ]),
        ),
      );
    await render(optimisticKey, null);
    // It suspends on its child, and begins again when that has loaded.
    await render('real', data);
    expect(root).toMatchRenderedOutput(
      <>
        <b />
        {'data '}
        {'mount1'}
      </>,
    );
    // So this is another one.
    await render('other', null);
    expect(root).toMatchRenderedOutput(
      <>
        <b />
        mount2
      </>,
    );
  });

  // @gate enableOptimisticKey
  it('forgets the key from a render that was dropped', async () => {
    const MemoItem = React.memo(Item);
    let setKey;
    let setOther;
    function Yield() {
      Scheduler.log('Yield');
      return null;
    }
    function Other() {
      const [other, _setOther] = useState(0);
      setOther = _setOther;
      return other;
    }
    function List() {
      const [key, _setKey] = useState(optimisticKey);
      setKey = _setKey;
      return (
        <div>
          <MemoItem key={key} name="item" />
          <Yield />
          <Yield />
          <Other />
        </div>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<List />));
    Scheduler.unstable_clearLog();
    await act(async () => {
      startTransition(() => setKey('a'));
      await waitFor(['Yield']);
      // It continues, but the key changed back.
      startTransition(() => {
        setKey(optimisticKey);
        setOther(1);
      });
    });
    await act(() => setKey('b'));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(<div>item1 1</div>);
  });

  // @gate enableOptimisticKey
  it('stays optimistic if it continues with a child that had no key', async () => {
    const MemoItem = React.memo(Item);
    function Yield() {
      Scheduler.log('Yield');
      return null;
    }
    const root = ReactNoop.createRoot();
    const render = key =>
      root.render(
        <div>
          {React.createElement(MemoItem, {key, name: 'item'})}
          <Yield />
          <Yield />
        </div>,
      );
    await act(async () => {
      startTransition(() => render(undefined));
      await waitFor(['Yield']);
      startTransition(() => render(optimisticKey));
    });
    Scheduler.unstable_clearLog();
    await act(() => render('real'));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(<div>item1 </div>);
  });

  // Rows get their real key while other things change, and renders are
  // interrupted. Nothing that stays may lose its state, and nothing may get the
  // state of another row.
  // @gate enableOptimisticKey
  it('keeps the state of rows in random lists', async () => {
    const seeds = +process.env.OPTIMISTIC_KEY_SEEDS || 20;
    for (let seed = 1; seed <= seeds; seed++) {
      let state = seed * 7919;
      const random = max => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return Math.floor((state / 2147483648) * max);
      };
      const states = new Map();
      let nextId = 0;
      // The real identity of a row is only for the test.
      const Row = ({id, extra}) => {
        const [first] = useState(id);
        Scheduler.log('Row');
        React.useEffect(() => {
          states.set(id, first);
        });
        return (
          <li>
            {id}:{first}:{extra}
          </li>
        );
      };
      const MemoRow = React.memo(Row);
      const create = isOptimistic => ({id: nextId++, isOptimistic});
      let rows = [create(false), create(false)];
      let setList;
      let setExtra;
      const useMemoRow = random(2) === 0;
      const App = () => {
        const [list, _setList] = useState(rows);
        const [extra, _setExtra] = useState(0);
        setList = _setList;
        setExtra = _setExtra;
        const Type = useMemoRow ? MemoRow : Row;
        return (
          <ul>
            {list.map(({id, isOptimistic}) => (
              <Type
                key={isOptimistic ? optimisticKey : 'row' + id}
                id={id}
                extra={extra}
              />
            ))}
          </ul>
        );
      };
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      Scheduler.unstable_clearLog();
      for (let step = 0; step < 12; step++) {
        const change = random(5);
        if (change === 0) {
          rows = [...rows, create(true)];
        } else if (change === 1) {
          // It gets its key where it is.
          rows = rows.map(row => ({...row, isOptimistic: false}));
        } else if (change === 2) {
          // Rows with real keys can be anywhere, as long as the others stay.
          const real = rows.filter(row => !row.isOptimistic).reverse();
          rows = rows.map(row => (row.isOptimistic ? row : real.pop()));
          const indexes = rows
            .map((row, i) => (row.isOptimistic ? -1 : i))
            .filter(i => i !== -1);
          if (indexes.length > 1) {
            rows = rows.slice();
            const a = indexes[random(indexes.length)];
            const b = indexes[random(indexes.length)];
            [rows[a], rows[b]] = [rows[b], rows[a]];
          }
        } else if (change === 3 && rows.length > 1) {
          rows = rows.slice(0, -1);
        } else {
          rows = [...rows, create(false)];
        }
        const next = rows;
        await act(async () => {
          if (random(2) === 0) {
            setList(next);
          } else {
            startTransition(() => setList(next));
            if (random(2) === 0) {
              await null;
              Scheduler.unstable_flushNumberOfYields(1 + random(3));
            }
            if (random(2) === 0) {
              ReactNoop.flushSync(() => setExtra(step + 1));
            }
          }
        });
        Scheduler.unstable_clearLog();
        const list = root.getChildrenAsJSX().props.children;
        const texts = (Array.isArray(list) ? list : [list]).map(
          li => li.props.children,
        );
        expect({seed, step, texts: texts.map(String)}).toEqual({
          seed,
          step,
          texts: next.map(({id}) =>
            expect.stringMatching(new RegExp(`^${id}[,:]+${id}[,:]`)),
          ),
        });
      }
      await act(() => root.render(null));
    }
  });
});

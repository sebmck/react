/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Components that wait for data which is there already. React hasn't seen their promises yet,
// so they're called again within the same render.
describe('use in an update', () => {
  let React;
  let ReactDOMClient;
  let act;
  let waitFor;
  let Scheduler;
  let container;
  let root;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    const testUtils = require('internal-test-utils');
    act = testUtils.act;
    waitFor = testUtils.waitFor;
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container);
  });

  function createCache() {
    const promises = new Map();
    return key => {
      if (!promises.has(key)) {
        promises.set(key, Promise.resolve(key));
      }
      return promises.get(key);
    };
  }

  // Shows it in a transition, and then what's on the page.
  async function show(Component, {isStrict = false} = {}) {
    let setIsShown;
    function App() {
      const [isShown, set] = React.useState(false);
      setIsShown = set;
      return <div>{isShown ? <Component /> : null}</div>;
    }
    const app = (
      <React.Suspense fallback="Loading">
        <App />
      </React.Suspense>
    );
    await act(() =>
      root.render(isStrict ? <React.StrictMode>{app}</React.StrictMode> : app),
    );
    expect(container.innerHTML).toBe('<div></div>');
    await act(() => React.startTransition(() => setIsShown(true)));
    return container.firstChild.innerHTML;
  }

  // It's there after React looked at it a few times, so also while React still renders.
  function createPromiseThatArrivesAfter(looks, value) {
    const listeners = [];
    return {
      value,
      get status() {
        return looks-- > 0 ? 'pending' : 'fulfilled';
      },
      set status(status) {},
      then(resolve) {
        listeners.push(resolve);
      },
      arrive() {
        looks = 0;
        listeners.splice(0).forEach(resolve => resolve(value));
      },
    };
  }

  [1, 2, 3, 4, 5, 6].forEach(looks => {
    it(`gets the right data if it updates itself, after ${looks} looks`, async () => {
      const first = createPromiseThatArrivesAfter(looks, 'first');
      const promises = [first, 'second', 'third'].map(it =>
        typeof it === 'string'
          ? {status: 'fulfilled', value: it, then() {}}
          : it,
      );
      function Data() {
        const [index, setIndex] = React.useState(0);
        if (index < 2) {
          setIndex(index + 1);
        }
        return `${index} ${React.use(promises[index])}`;
      }
      await show(Data);
      await act(() => first.arrive());
      expect(container.innerHTML).toBe('<div>2 third</div>');
    });
  });

  const HOOKS = {
    useState: () => React.useState('state')[0],
    useMemo: () => React.useMemo(() => 'memo', []),
    useRef: () => React.useRef('ref').current,
    useId: () => typeof React.useId(),
    useReducer: () => React.useReducer(x => x, 'reducer')[0],
    useActionState: () => React.useActionState(x => x, 'action')[0],
    useDeferredValue: () => React.useDeferredValue('deferred'),
    useSyncExternalStore: () =>
      React.useSyncExternalStore(
        () => () => {},
        () => 'store',
      ),
    useEffect: () => String(React.useEffect(() => {}, [])),
    useTransition: () => String(React.useTransition()[0]),
  };

  Object.keys(HOOKS).forEach(name => {
    [false, true].forEach(isStrict => {
      it(`can have ${name} before it${isStrict ? ' in Strict Mode' : ''}`, async () => {
        const load = createCache();
        let expected;
        function Data() {
          const value = HOOKS[name]();
          expected = value;
          const text = React.use(load('text'));
          const [after] = React.useState('after');
          return (
            <p>
              {value} {text} {after}
            </p>
          );
        }
        const html = await show(Data, {isStrict});
        expect(html).toBe(`<p>${expected} text after</p>`);
      });
    });
  });

  it('gets the right data if it waits several times', async () => {
    const load = createCache();
    function Data() {
      const [state] = React.useState('state');
      const a = React.use(load('a'));
      const memo = React.useMemo(() => a + '!', [a]);
      const b = React.use(load('b'));
      const c = React.use(load('c'));
      return <p>{[state, a, memo, b, c].join(' ')}</p>;
    }
    expect(await show(Data)).toBe('<p>state a a! b c</p>');
  });

  it('gets the right data without any hooks', async () => {
    const load = createCache();
    function Data() {
      return (
        <p>
          {React.use(load('a'))}
          {React.use(load('b'))}
          {React.use(load('c'))}
        </p>
      );
    }
    expect(await show(Data)).toBe('<p>abc</p>');
  });

  it('keeps what it memoized before it waited', async () => {
    const load = createCache();
    const memos = [];
    const states = [];
    function Data() {
      const memo = React.useMemo(() => {
        const object = {};
        memos.push(object);
        return object;
      }, []);
      const [state] = React.useState(() => {
        const object = {};
        states.push(object);
        return object;
      });
      const text = React.use(load('text'));
      const objects = React.useRef([memo, state]).current;
      return (
        <p>
          {text} {String(objects[0] === memo && objects[1] === state)}
        </p>
      );
    }
    expect(await show(Data)).toBe('<p>text true</p>');
    // Once for the call that waited, and at most once for one before that.
    expect(memos.length).toBeLessThanOrEqual(2);
    expect(states.length).toBeLessThanOrEqual(2);
  });

  it('still notices if a component calls more hooks later', async () => {
    let setCount;
    class Catches extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? this.state.error.message
          : this.props.children;
      }
    }
    function Counter() {
      const [count, set] = React.useState(0);
      setCount = set;
      if (count > 0) {
        React.useState(1);
      }
      return count;
    }
    await act(() =>
      root.render(
        <Catches>
          <Counter />
        </Catches>,
      ),
    );
    const error = console.error;
    console.error = () => {};
    try {
      await act(() => setCount(1));
    } finally {
      console.error = error;
    }
    expect(container.innerHTML).toContain('Rendered more hooks');
  });

  ['is new', 'was there before'].forEach(name => {
    [false, true].forEach(hasHook => {
      // Each value says which promise it's from, so a wrong one shows up.
      const testOrder = (title, arrive, waitTwice) =>
        it(`gets the right data if it ${name}${
          hasHook ? ', with a hook before it' : ''
        }, ${title}`, async () => {
          const wasThere = name === 'was there before';
          const requests = new Map();
          const load = key => {
            if (!requests.has(key)) {
              let resolve;
              const promise = new Promise(r => (resolve = r));
              requests.set(key, {promise, resolve: () => resolve(key)});
              if (key.endsWith('0') || arrive === null) {
                resolve(key);
              }
            }
            return requests.get(key).promise;
          };
          function Data({page}) {
            if (hasHook) {
              React.useState(0);
            }
            if (arrive !== null) {
              // All are requested at once.
              ['a', 'b', 'c'].forEach(key => load(key + page));
            }
            Scheduler.log('data ' + page);
            // The render pauses after this one.
            Scheduler.unstable_advanceTime(1000);
            const a = React.use(load('a' + page));
            const memo = hasHook
              ? React.useMemo(() => 'after ' + a, [a])
              : 'after ' + a;
            const b = React.use(load('b' + page));
            const c = React.use(load('c' + page));
            return <p>{[a, memo, b, c].join(' ')}</p>;
          }
          let setPage;
          function App() {
            const [page, set] = React.useState(0);
            setPage = set;
            return (
              <div>
                <b>{page}</b>
                {wasThere || page > 0 ? <Data page={page} /> : null}
              </div>
            );
          }
          await act(() =>
            root.render(
              <React.Suspense fallback="Loading">
                <App />
              </React.Suspense>,
            ),
          );
          Scheduler.unstable_clearLog();
          React.startTransition(() => setPage(1));
          await waitFor(['data 1']);
          const resolveNext = async key => {
            requests.get(key + '1').resolve();
            await null;
            await null;
          };
          if (arrive === null) {
            await null;
            await null;
          } else {
            await resolveNext(arrive[0]);
          }
          if (waitTwice) {
            await waitFor(['data 1']);
          }
          for (let i = 1; arrive !== null && i < 3; i++) {
            Scheduler.unstable_clearLog();
            await act(() => resolveNext(arrive[i]));
          }
          Scheduler.unstable_clearLog();
          await act(() => {});
          Scheduler.unstable_clearLog();
          expect(container.innerHTML).toBe(
            '<div><b>1</b><p>a1 after a1 b1 c1</p></div>',
          );
        });

      testOrder('one request after the other', null, false);
      testOrder('one request after the other, and a second pause', null, true);
      ['abc', 'acb', 'bac', 'bca', 'cab', 'cba'].forEach(order =>
        testOrder(`and it arrives as ${order}`, order, false),
      );
    });
  });
});

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// What the page shows while several async Actions are running, for each way
// that they can overlap.
describe('ReactDOMOverlappingActions', () => {
  let ErrorBoundary;
  let React;
  let ReactDOMClient;
  let act;
  let container;
  let requests;
  let startTransition;
  let useActionState;
  let useOptimistic;
  let useState;
  let useTransition;

  beforeEach(() => {
    jest.resetModules();
    global.IS_REACT_ACT_ENVIRONMENT = true;
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    ({startTransition, useActionState, useOptimistic, useState, useTransition} =
      React);
    requests = new Map();
    container = document.createElement('div');
    document.body.appendChild(container);

    ErrorBoundary = class extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error === null
          ? this.props.children
          : this.state.error.message;
      }
    };
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function request(name) {
    return new Promise((resolve, reject) => {
      requests.set(name, {resolve, reject});
    });
  }

  async function respond(name, value) {
    await act(() => requests.get(name).resolve(value));
  }

  async function fail(name) {
    await act(() => requests.get(name).reject(new Error(name + ' failed')));
  }

  async function click(id) {
    await act(() => document.getElementById(id).click());
  }

  function text(id) {
    return document.getElementById(id).textContent;
  }

  async function render(element) {
    const root = ReactDOMClient.createRoot(container, {
      onCaughtError() {},
    });
    await act(() => root.render(element));
  }

  // Saves when it's clicked. Every click is one request, named after the id and
  // the number of the click: a1, a2.
  function Save({id}) {
    const [value, setValue] = useState('old');
    const [optimisticValue, setOptimisticValue] = useOptimistic(value);
    const [isPending, start] = useTransition();
    const clicks = React.useRef(0);
    return (
      <button
        id={id}
        onClick={() =>
          start(async () => {
            const name = id + ++clicks.current;
            setOptimisticValue(name + '?');
            const saved = await request(name);
            start(() => setValue(saved));
          })
        }>
        {optimisticValue + (isPending ? ' (pending)' : '')}
      </button>
    );
  }

  function SaveItem({id}) {
    return (
      <p id={id + '-item'}>
        <ErrorBoundary>
          <Save id={id} />
        </ErrorBoundary>
      </p>
    );
  }

  function Tabs() {
    const [tab, setTab] = useState('Home');
    return (
      <>
        <button
          id="about"
          onClick={() => startTransition(() => setTab('About'))}
        />
        <b id="tab">{tab}</b>
      </>
    );
  }

  it('independent: the fast Action and the slow one', async () => {
    await render(
      <>
        <SaveItem id="slow" />
        <SaveItem id="fast" />
      </>,
    );
    await click('slow');
    await click('fast');
    expect(text('slow')).toBe('slow1? (pending)');
    expect(text('fast')).toBe('fast1? (pending)');

    await respond('fast1', 'saved');
    expect(text('slow')).toBe('slow1? (pending)');
    // It doesn't wait for the slow one.
    expect(text('fast')).toBe('saved');

    await respond('slow1', 'saved');
    expect(text('slow')).toBe('saved');
    expect(text('fast')).toBe('saved');
  });

  it('same state: the second save finishes first', async () => {
    await render(<SaveItem id="a" />);
    await click('a');
    await click('a');
    expect(text('a')).toBe('a2? (pending)');

    await respond('a2', 'second');
    expect(text('a')).toBe('a2? (pending)');

    // The updates are applied in the order in which the responses arrive, so
    // the page ends up with the older one.
    await respond('a1', 'first');
    expect(text('a')).toBe('first');
  });

  it('same state: a promise in state shows the newest save', async () => {
    function Search() {
      const [promise, setPromise] = useState(null);
      const [isPending, start] = useTransition();
      const clicks = React.useRef(0);
      return (
        <button
          id="search"
          onClick={() =>
            start(() => setPromise(request('s' + ++clicks.current)))
          }>
          {promise === null ? 'nothing' : React.use(promise)}
          {isPending ? ' (pending)' : ''}
        </button>
      );
    }
    await render(<Search />);
    await click('search');
    await click('search');
    await respond('s2', 'second');
    expect(text('search')).toBe('second');
    await respond('s1', 'first');
    expect(text('search')).toBe('second');
  });

  it('same state: useActionState runs one save after the other', async () => {
    function Counter() {
      const [total, add, isPending] = useActionState(
        async (prev, name) => prev + (await request(name)),
        '',
      );
      const clicks = React.useRef(0);
      return (
        <button
          id="counter"
          onClick={() => startTransition(() => add('c' + ++clicks.current))}>
          {total + (isPending ? ' (pending)' : '')}
        </button>
      );
    }
    await render(<Counter />);
    await click('counter');
    await click('counter');
    // The second one hasn't started.
    expect(Array.from(requests.keys())).toEqual(['c1']);

    await respond('c1', '1');
    expect(Array.from(requests.keys())).toEqual(['c1', 'c2']);
    expect(text('counter')).toBe(' (pending)');

    await respond('c2', '2');
    expect(text('counter')).toBe('12');
  });

  it('useActionState: a failure cancels the ones that are queued', async () => {
    function Counter() {
      const [total, add] = useActionState(
        async (prev, name) => prev + (await request(name)),
        '',
      );
      const clicks = React.useRef(0);
      return (
        <button
          id="counter"
          onClick={() => startTransition(() => add('c' + ++clicks.current))}>
          {total}
        </button>
      );
    }
    await render(
      <p id="item">
        <ErrorBoundary>
          <Counter />
        </ErrorBoundary>
      </p>,
    );
    await click('counter');
    await click('counter');
    await fail('c1');
    expect(text('item')).toBe('c1 failed');
    expect(Array.from(requests.keys())).toEqual(['c1']);
  });

  it('useActionState: two queues', async () => {
    function Counter({id}) {
      const [total, add, isPending] = useActionState(
        async (prev, name) => prev + (await request(name)),
        '',
      );
      const clicks = React.useRef(0);
      return (
        <button
          id={id}
          onClick={() => startTransition(() => add(id + ++clicks.current))}>
          {total + (isPending ? ' (pending)' : '')}
        </button>
      );
    }
    await render(
      <>
        <Counter id="a" />
        <Counter id="b" />
      </>,
    );
    await click('a');
    await click('b');
    await click('a');
    await respond('b1', '1');
    // It doesn't wait for the other queue.
    expect(text('b')).toBe('1');
    await respond('a1', '1');
    await respond('a2', '2');
    expect(text('a')).toBe('12');
    expect(text('b')).toBe('1');
  });

  it('the first Action fails', async () => {
    await render(
      <>
        <SaveItem id="a" />
        <SaveItem id="b" />
      </>,
    );
    await click('a');
    await click('b');
    await fail('a1');
    // The error doesn't wait for the other one.
    expect(text('a-item')).toBe('a1 failed');
    expect(text('b-item')).toBe('b1? (pending)');
    await respond('b1', 'saved');
    expect(text('a-item')).toBe('a1 failed');
    expect(text('b-item')).toBe('saved');
  });

  it('the second Action fails', async () => {
    await render(
      <>
        <SaveItem id="a" />
        <SaveItem id="b" />
      </>,
    );
    await click('a');
    await click('b');
    await fail('b1');
    expect(text('b-item')).toBe('b1 failed');
    await respond('a1', 'saved');
    expect(text('a-item')).toBe('saved');
    expect(text('b-item')).toBe('b1 failed');
  });

  it('same state: the first of two saves fails', async () => {
    await render(<SaveItem id="a" />);
    await click('a');
    await click('a');
    await fail('a1');
    expect(text('a-item')).toBe('a2? (pending)');
    // Only the result of the last call is kept, so the error is never shown.
    await respond('a2', 'second');
    expect(text('a-item')).toBe('second');
  });

  it('same state: the second of two saves fails', async () => {
    await render(<SaveItem id="a" />);
    await click('a');
    await click('a');
    await fail('a2');
    expect(text('a-item')).toBe('a2? (pending)');
    await respond('a1', 'first');
    expect(text('a-item')).toBe('a2 failed');
  });

  it('an Action fails after an update that follows an await', async () => {
    function App() {
      const [step, setStep] = useState(0);
      const [isPending, start] = useTransition();
      return (
        <button
          id="start"
          onClick={() =>
            start(async () => {
              await request('1');
              start(() => setStep(1));
              await request('2');
            })
          }>
          {step + (isPending ? ' (pending)' : '')}
        </button>
      );
    }
    await render(
      <p id="item">
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </p>,
    );
    await click('start');
    await respond('1');
    expect(text('item')).toBe('0 (pending)');
    await fail('2');
    expect(text('item')).toBe('2 failed');
  });

  it('optimistic items of several Actions in one list', async () => {
    function Add({id, setList, addOptimistic}) {
      const [isPending, start] = useTransition();
      return (
        <button
          id={id}
          onClick={() =>
            start(async () => {
              addOptimistic(id + '?');
              const saved = await request(id);
              start(() => setList(list => [...list, saved]));
            })
          }>
          {isPending ? 'pending' : 'idle'}
        </button>
      );
    }
    function App() {
      const [list, setList] = useState([]);
      const [optimisticList, addOptimistic] = useOptimistic(
        list,
        (prev, item) => [...prev, item],
      );
      const props = {setList, addOptimistic};
      return (
        <>
          <ErrorBoundary>
            <Add id="a" {...props} />
          </ErrorBoundary>
          <ErrorBoundary>
            <Add id="b" {...props} />
          </ErrorBoundary>
          <ErrorBoundary>
            <Add id="c" {...props} />
          </ErrorBoundary>
          <b id="list">{optimisticList.join(' ')}</b>
        </>
      );
    }
    await render(<App />);
    await click('a');
    await click('b');
    await click('c');
    expect(text('list')).toBe('a? b? c?');
    await respond('b', 'b');
    // Each item is replaced when its own Action finishes.
    expect(text('list')).toBe('b a? c?');
    expect(text('b')).toBe('idle');
    await fail('a');
    expect(text('list')).toBe('b c?');
    await respond('c', 'c');
    expect(text('list')).toBe('b c');
  });

  it('an Action that starts inside another one', async () => {
    function App() {
      const [a, setA] = useState('old');
      const [b, setB] = useState('old');
      const [isPendingA, startA] = useTransition();
      const [isPendingB, startB] = useTransition();
      return (
        <>
          <button
            id="start"
            onClick={() =>
              startA(async () => {
                startB(async () => {
                  const saved = await request('b');
                  startB(() => setB(saved));
                });
                const saved = await request('a');
                startA(() => setA(saved));
              })
            }
          />
          <b id="a">{a + (isPendingA ? ' (pending)' : '')}</b>
          <b id="b">{b + (isPendingB ? ' (pending)' : '')}</b>
        </>
      );
    }
    await render(<App />);
    await click('start');
    expect(text('a')).toBe('old (pending)');
    expect(text('b')).toBe('old (pending)');
    await respond('b', 'saved');
    expect(text('b')).toBe('old (pending)');
    await respond('a', 'saved');
    expect(text('a')).toBe('saved');
    expect(text('b')).toBe('saved');
  });

  it('updates after an await', async () => {
    let urgent;
    function App() {
      const [a, setA] = useState(0);
      const [b, setB] = useState(0);
      const [c, setC] = useState(0);
      const [isPending, start] = useTransition();
      urgent = setC;
      return (
        <button
          id="start"
          onClick={() =>
            start(async () => {
              await request('1');
              start(() => setA(1));
              await request('2');
              startTransition(() => setB(1));
              await request('3');
            })
          }>
          {`${a} ${b} ${c}${isPending ? ' (pending)' : ''}`}
        </button>
      );
    }
    await render(
      <>
        <App />
        <Tabs />
      </>,
    );
    await click('start');
    await respond('1');
    expect(text('start')).toBe('0 0 0 (pending)');
    // Without startTransition it's shown right away.
    await act(() => urgent(1));
    expect(text('start')).toBe('0 0 1 (pending)');
    await respond('2');
    expect(text('start')).toBe('0 0 1 (pending)');
    await respond('3');
    expect(text('start')).toBe('1 1 1');
  });

  it('updates after an await with React.startTransition', async () => {
    function GlobalSave({id}) {
      const [value, setValue] = useState('old');
      return (
        <button
          id={id}
          onClick={() =>
            startTransition(async () => {
              const saved = await request(id);
              startTransition(() => setValue(saved));
            })
          }>
          {value}
        </button>
      );
    }
    await render(
      <>
        <GlobalSave id="slow" />
        <GlobalSave id="fast" />
      </>,
    );
    await click('slow');
    await click('fast');
    await respond('fast', 'saved');
    expect(text('fast')).toBe('old');
    await respond('slow', 'saved');
    expect(text('fast')).toBe('saved');
  });

  it('updates after an await with the function from another useTransition', async () => {
    let navigate;
    function Router() {
      const [page, setPage] = useState('Home');
      const [isPending, start] = useTransition();
      navigate = (nextPage, load) =>
        start(async () => {
          await load;
          start(() => setPage(nextPage));
        });
      return <b id="page">{page + (isPending ? ' (pending)' : '')}</b>;
    }
    function SaveAndClose() {
      const [value, setValue] = useState('old');
      const [isPending, start] = useTransition();
      return (
        <button
          id="save"
          onClick={() =>
            start(async () => {
              const saved = await request('save');
              start(() => setValue(saved));
              navigate('List', null);
            })
          }>
          {value + (isPending ? ' (pending)' : '')}
        </button>
      );
    }
    await render(
      <>
        <SaveItem id="slow" />
        <Router />
        <SaveAndClose />
      </>,
    );
    await click('slow');
    await click('save');
    await respond('save', 'saved');
    // Nothing is running in the router, so we can't tell which Action this
    // navigation is part of. They all finish together. In particular, the saved
    // value isn't shown without the page that belongs to it.
    expect(text('save')).toBe('old (pending)');
    expect(text('page')).toBe('Home (pending)');
    await respond('slow1', 'saved');
    expect(text('save')).toBe('saved');
    expect(text('page')).toBe('List');
  });

  it('an Action that uses both functions after an await shows its updates at once', async () => {
    function App() {
      const [a, setA] = useState('old');
      const [b, setB] = useState('old');
      const [isPending, start] = useTransition();
      return (
        <button
          id="both"
          onClick={() =>
            start(async () => {
              await request('1');
              start(() => setA('new'));
              await request('2');
              startTransition(() => setB('new'));
            })
          }>
          {a + ' ' + b + (isPending ? ' (pending)' : '')}
        </button>
      );
    }
    await render(
      <>
        <SaveItem id="slow" />
        <App />
      </>,
    );
    await click('slow');
    await click('both');
    await respond('1');
    expect(text('both')).toBe('old old (pending)');
    // The second update could be part of the slow Action.
    await respond('2');
    expect(text('both')).toBe('old old (pending)');
    await respond('slow1', 'saved');
    expect(text('both')).toBe('new new');
  });

  it('shows an error of an urgent update while an Action is running', async () => {
    let crash;
    function Crash() {
      const [shouldCrash, setShouldCrash] = useState(false);
      crash = () => setShouldCrash(true);
      if (shouldCrash) {
        throw new Error('crashed');
      }
      return 'ok';
    }
    await render(
      <>
        <SaveItem id="slow" />
        <p id="item">
          <ErrorBoundary>
            <Crash />
          </ErrorBoundary>
        </p>
      </>,
    );
    await click('slow');
    await act(() => crash());
    expect(text('item')).toBe('crashed');
    expect(text('slow')).toBe('slow1? (pending)');
    await respond('slow1', 'saved');
    expect(text('slow')).toBe('saved');
  });

  it('does not render running Actions again when something else updates', async () => {
    let renders = [];
    function Item({id}) {
      const [value, setValue] = useState('old');
      const [isPending, start] = useTransition();
      renders.push(id);
      return (
        <button
          id={id}
          onClick={() =>
            start(async () => {
              const saved = await request(id);
              start(() => setValue(saved));
            })
          }>
          {value + (isPending ? ' (pending)' : '')}
        </button>
      );
    }
    let tick;
    function Clock() {
      const [time, setTime] = useState(0);
      tick = () => setTime(time + 1);
      return <b id="clock">{time}</b>;
    }
    const ids = ['a', 'b', 'c', 'd', 'e'];
    await render(
      <>
        {ids.map(id => (
          <Item key={id} id={id} />
        ))}
        <Clock />
      </>,
    );
    for (let i = 0; i < ids.length; i++) {
      await click(ids[i]);
    }
    renders = [];
    await act(() => tick());
    expect(text('clock')).toBe('1');
    expect(renders).toEqual([]);

    await respond('c', 'saved');
    expect(text('c')).toBe('saved');
    expect(new Set(renders)).toEqual(new Set(['c']));
  });

  it('shows an Action that was waiting for data that is not needed anymore', async () => {
    // Rendering this again asks for new data, even if its state is the same.
    let shouldLoad = false;
    let setSame;
    let remove;
    function Loader() {
      const [, setState] = useState(0);
      setSame = () => setState(prev => prev);
      return shouldLoad ? React.use(request('data')) : 'ready';
    }
    function App() {
      const [isRemoved, setIsRemoved] = useState(false);
      remove = () => setIsRemoved(true);
      return isRemoved ? 'removed' : <Loader />;
    }
    function Button() {
      const [value, setValue] = useState('old');
      return (
        <button
          id="save"
          onClick={() =>
            startTransition(async () => {
              shouldLoad = true;
              setSame();
              setValue('new');
              await request('save');
            })
          }>
          {value}
        </button>
      );
    }
    await render(
      <>
        <App />
        <Button />
      </>,
    );
    await click('save');
    await act(() => remove());
    expect(container.textContent).toBe('removedold');
    await respond('save');
    expect(container.textContent).toBe('removednew');
  });

  it('an Action that never finishes', async () => {
    await render(
      <>
        <SaveItem id="stuck" />
        <SaveItem id="other" />
        <Tabs />
      </>,
    );
    await click('stuck');
    await click('other');
    await respond('other1', 'saved');
    await click('about');
    expect(text('stuck')).toBe('stuck1? (pending)');
    // Everything else still works.
    expect(text('other')).toBe('saved');
    expect(text('tab')).toBe('About');
  });
});

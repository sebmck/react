/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// These tests start Actions and Transitions from React event handlers. React
// knows that such a Transition is not part of an Action that was already
// running. The behavior of Transitions that start anywhere else, where React
// can't tell, is covered by ReactAsyncActions-test.
describe('ReactDOMAsyncActions', () => {
  let act;
  let container;
  let React;
  let ReactDOMClient;
  let assertConsoleErrorDev;
  let flushSync;
  let startTransition;
  let useActionState;
  let useOptimistic;
  let useState;
  let useTransition;
  let pendingWork;

  beforeEach(() => {
    jest.resetModules();
    global.IS_REACT_ACT_ENVIRONMENT = true;
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    flushSync = require('react-dom').flushSync;
    act = require('internal-test-utils').act;
    assertConsoleErrorDev =
      require('internal-test-utils').assertConsoleErrorDev;
    startTransition = React.startTransition;
    useActionState = React.useActionState;
    useOptimistic = React.useOptimistic;
    useState = React.useState;
    useTransition = React.useTransition;
    pendingWork = new Map();
    container = document.createElement('div');
    document.body.appendChild(container);

    // The parts of the View Transition API that React needs, since JSDOM doesn't
    // implement it.
    global.CSS = {escape: name => name};
    document.fonts = {status: 'loaded'};
    document.documentElement.getAnimations = () => [];
    document.documentElement.animate = () => ({cancel() {}});
  });

  afterEach(() => {
    document.body.removeChild(container);
    delete global.CSS;
    delete document.fonts;
    delete document.documentElement.getAnimations;
    delete document.documentElement.animate;
  });

  // Returns a promise that resolves when the test calls `finish` with the
  // same name.
  function work(name) {
    return new Promise(resolve => {
      pendingWork.set(name, resolve);
    });
  }

  async function finish(name) {
    const resolve = pendingWork.get(name);
    pendingWork.delete(name);
    await act(() => resolve());
  }

  async function click(id) {
    await act(() => document.getElementById(id).click());
  }

  function text(id) {
    return document.getElementById(id).textContent;
  }

  async function render(element) {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(element));
    return root;
  }

  function SaveButton({id}) {
    const [saves, save, isPending] = useActionState(async count => {
      await work(id);
      return count + 1;
    }, 0);
    return (
      <button id={id} onClick={() => startTransition(() => save())}>
        {isPending ? 'saving' : `saved ${saves}`}
      </button>
    );
  }

  function Tabs() {
    const [tab, setTab] = useState('Home');
    return (
      <>
        <button
          id="home"
          onClick={() => startTransition(() => setTab('Home'))}
        />
        <button
          id="about"
          onClick={() => startTransition(() => setTab('About'))}
        />
        <b id="tab">{tab}</b>
      </>
    );
  }

  it('does not hold a Transition from another event until an Action finishes', async () => {
    await render(
      <>
        <SaveButton id="slow" />
        <Tabs />
      </>,
    );

    await click('slow');
    expect(text('slow')).toBe('saving');

    await click('about');
    expect(text('tab')).toBe('About');
    expect(text('slow')).toBe('saving');

    await finish('slow');
    expect(text('slow')).toBe('saved 1');
    expect(text('tab')).toBe('About');
  });

  it('shows the result of an Action without waiting for a slower one', async () => {
    await render(
      <>
        <SaveButton id="slow" />
        <SaveButton id="fast" />
      </>,
    );

    await click('slow');
    await click('fast');
    expect(text('slow')).toBe('saving');
    expect(text('fast')).toBe('saving');

    await finish('fast');
    expect(text('slow')).toBe('saving');
    expect(text('fast')).toBe('saved 1');

    await finish('slow');
    expect(text('slow')).toBe('saved 1');
    expect(text('fast')).toBe('saved 1');
  });

  it('does not hold a Transition when the running Action has not updated anything', async () => {
    function App() {
      return (
        <>
          <button
            id="log"
            onClick={() => startTransition(async () => work('log'))}
          />
          <Tabs />
        </>
      );
    }
    await render(<App />);

    await click('log');
    await click('about');
    expect(text('tab')).toBe('About');
    await finish('log');
  });

  it('tracks useTransition and useOptimistic separately for each Action', async () => {
    function Item({id}) {
      const [name, setName] = useState('old');
      const [optimisticName, setOptimisticName] = useOptimistic(name);
      const [isPending, start] = useTransition();
      return (
        <button
          id={id}
          onClick={() =>
            start(async () => {
              setOptimisticName('optimistic');
              setName('new');
              await work(id);
            })
          }>
          {optimisticName + (isPending ? ' (pending)' : '')}
        </button>
      );
    }
    await render(
      <>
        <Item id="slow" />
        <Item id="fast" />
      </>,
    );

    await click('slow');
    await click('fast');
    expect(text('slow')).toBe('optimistic (pending)');
    expect(text('fast')).toBe('optimistic (pending)');

    await finish('fast');
    expect(text('slow')).toBe('optimistic (pending)');
    expect(text('fast')).toBe('new');

    await finish('slow');
    expect(text('slow')).toBe('new');
  });

  // Regression test for #33545
  it('reverts optimistic state when its own Action finishes, not an unrelated one', async () => {
    function App() {
      const [optimisticCount, setOptimisticCount] = useOptimistic(0);
      return (
        <>
          <form
            action={async () => {
              setOptimisticCount(optimisticCount + 1);
              // This fails, so the count is not updated.
              await work('increment');
            }}>
            <button id="increment">{optimisticCount}</button>
          </form>
          <form action={async () => work('unrelated')}>
            <button id="unrelated" />
          </form>
        </>
      );
    }
    await render(<App />);

    await click('unrelated');
    await click('increment');
    expect(text('increment')).toBe('1');
    await finish('increment');
    expect(text('increment')).toBe('0');
    await finish('unrelated');
    expect(text('increment')).toBe('0');
  });

  it('replaces the optimistic items of each Action when that Action finishes', async () => {
    function AddForm({id, setCart, addOptimisticItem}) {
      return (
        <form
          action={async () => {
            addOptimisticItem(id + '?');
            await work(id);
            // Not a Transition, so this is shown right away.
            setCart(c => [...c, id]);
          }}>
          <button id={id} />
        </form>
      );
    }
    function App() {
      const [cart, setCart] = useState([]);
      const [optimisticCart, addOptimisticItem] = useOptimistic(
        cart,
        (state, item) => [...state, item],
      );
      const props = {setCart, addOptimisticItem};
      return (
        <>
          <AddForm id="a" {...props} />
          <AddForm id="b" {...props} />
          <AddForm id="c" {...props} />
          <b id="cart">{optimisticCart.join(' ')}</b>
        </>
      );
    }
    await render(<App />);

    await click('a');
    await click('b');
    await click('c');
    expect(text('cart')).toBe('a? b? c?');
    await finish('b');
    expect(text('cart')).toBe('b a? c?');
    await finish('a');
    expect(text('cart')).toBe('b a c?');
    await finish('c');
    expect(text('cart')).toBe('b a c');
  });

  it('stays pending until every overlapping Action of the same useTransition finishes', async () => {
    const names = ['first', 'second'];
    function App() {
      const [isPending, start] = useTransition();
      return (
        <button id="start" onClick={() => start(() => work(names.shift()))}>
          {isPending ? 'pending' : 'idle'}
        </button>
      );
    }
    await render(<App />);

    await click('start');
    await click('start');
    await finish('second');
    expect(text('start')).toBe('pending');
    await finish('first');
    expect(text('start')).toBe('idle');
  });

  it('runs form actions independently', async () => {
    function Form({id}) {
      const [saves, save, isPending] = useActionState(async count => {
        await work(id);
        return count + 1;
      }, 0);
      return (
        <form action={save}>
          <button id={id}>{isPending ? 'saving' : `saved ${saves}`}</button>
        </form>
      );
    }
    await render(
      <>
        <Form id="slow" />
        <Form id="fast" />
      </>,
    );

    await click('slow');
    await click('fast');
    expect(text('slow')).toBe('saving');
    expect(text('fast')).toBe('saving');

    await finish('fast');
    expect(text('slow')).toBe('saving');
    expect(text('fast')).toBe('saved 1');

    await finish('slow');
    expect(text('slow')).toBe('saved 1');
  });

  it('keeps everything that starts in one event together', async () => {
    function App() {
      const [count, setCount] = useState(0);
      const [optimisticCount, setOptimisticCount] = useOptimistic(count);
      return (
        <button
          id="both"
          onClick={() => {
            startTransition(async () => {
              setCount(1);
              await work('first');
            });
            startTransition(async () => {
              await work('second');
            });
            // Outside of an Action, but in the same event.
            setOptimisticCount('optimistic');
          }}>
          {optimisticCount}
        </button>
      );
    }
    await render(<App />);

    await click('both');
    expect(text('both')).toBe('optimistic');
    await finish('first');
    expect(text('both')).toBe('optimistic');
    await finish('second');
    expect(text('both')).toBe('1');
  });

  it('does not join a running Action when an event outside of it sets optimistic state', async () => {
    function App() {
      const [value, setValue] = useOptimistic('initial');
      return (
        <button id="optimistic" onClick={() => setValue('optimistic')}>
          {value}
        </button>
      );
    }
    await render(
      <>
        <SaveButton id="slow" />
        <App />
      </>,
    );

    await click('slow');
    await click('optimistic');
    assertConsoleErrorDev([
      'An optimistic state update occurred outside a transition or ' +
        'action. To fix, move the update to an action, or wrap ' +
        'with startTransition.\n' +
        '    in button (at **)\n' +
        '    in App (at **)',
    ]);
    expect(text('optimistic')).toBe('initial');
    await finish('slow');
  });

  function UpdateAfterAwaitButton({id, onSaved}) {
    const [isPending, start] = useTransition();
    return (
      <button
        id={id}
        onClick={() =>
          start(async () => {
            await work(id);
            startTransition(() => onSaved());
            await work(id + ' cleanup');
          })
        }>
        {isPending ? 'saving' : 'idle'}
      </button>
    );
  }

  it('holds an update after an await until its Action finishes', async () => {
    function App() {
      const [count, setCount] = useState(0);
      return (
        <>
          <UpdateAfterAwaitButton
            id="save"
            onSaved={() => setCount(c => c + 1)}
          />
          <b id="count">{count}</b>
          <Tabs />
        </>
      );
    }
    await render(<App />);

    await click('save');
    await finish('save');
    expect(text('count')).toBe('0');

    // This Transition is still independent.
    await click('about');
    expect(text('tab')).toBe('About');
    expect(text('count')).toBe('0');
    expect(text('save')).toBe('saving');

    await finish('save cleanup');
    expect(text('count')).toBe('1');
    expect(text('save')).toBe('idle');
  });

  it('holds an update that could belong to any of the running Actions until all of them finish', async () => {
    const commits = [];
    function Snapshot({count}) {
      React.useLayoutEffect(() => {
        commits.push([text('count'), text('slow'), text('fast')].join(', '));
      });
      return <b id="count">{count}</b>;
    }
    function App() {
      const [count, setCount] = useState(0);
      return (
        <>
          <UpdateAfterAwaitButton id="slow" onSaved={() => {}} />
          <UpdateAfterAwaitButton
            id="fast"
            onSaved={() => setCount(c => c + 1)}
          />
          <Snapshot count={count} />
          <Tabs />
        </>
      );
    }
    await render(<App />);

    await click('slow');
    await click('fast');
    // After an await React can't tell which Action is updating the count.
    await finish('fast');
    await finish('fast cleanup');
    expect(text('fast')).toBe('saving');
    expect(text('count')).toBe('0');

    // A Transition that is not part of either Action is still not held.
    await click('about');
    expect(text('tab')).toBe('About');

    commits.length = 0;
    await finish('slow');
    await finish('slow cleanup');
    expect(text('slow')).toBe('idle');
    expect(text('fast')).toBe('idle');
    expect(text('count')).toBe('1');
    // The update and both Actions are shown in the same commit.
    expect(commits).toEqual(['1, idle, idle']);
  });

  it('does not add a later Action to the ones that share an update', async () => {
    function App() {
      const [count, setCount] = useState(0);
      return (
        <>
          <UpdateAfterAwaitButton id="slow" onSaved={() => {}} />
          <UpdateAfterAwaitButton
            id="fast"
            onSaved={() => setCount(c => c + 1)}
          />
          <b id="count">{count}</b>
          <SaveButton id="later" />
        </>
      );
    }
    await render(<App />);

    await click('slow');
    await click('fast');
    await finish('fast');
    await click('later');
    expect(text('later')).toBe('saving');
    await finish('later');
    expect(text('later')).toBe('saved 1');
    expect(text('fast')).toBe('saving');
    expect(text('count')).toBe('0');

    await finish('fast cleanup');
    await finish('slow');
    await finish('slow cleanup');
    expect(text('count')).toBe('1');
  });

  it('keeps a queued useActionState action separate from other Actions', async () => {
    function App() {
      const [status, setStatus] = useState('none');
      const [saves, save, isPending] = useActionState(async count => {
        // This runs in the event for the first action, but for the second one
        // it runs when the first one has finished.
        startTransition(() => setStatus('saved ' + (count + 1)));
        await work('queued');
        return count + 1;
      }, 0);
      return (
        <>
          <button id="queued" onClick={() => startTransition(() => save())}>
            {isPending ? 'saving' : `saved ${saves}`}
          </button>
          <b id="status">{status}</b>
        </>
      );
    }
    await render(
      <>
        <SaveButton id="slow" />
        <App />
        <Tabs />
      </>,
    );

    await click('slow');
    await click('queued');
    await click('queued');
    expect(text('queued')).toBe('saving');

    await finish('queued');
    // The second action is running now.
    expect(text('queued')).toBe('saving');
    expect(text('status')).toBe('none');
    await click('about');
    expect(text('tab')).toBe('About');

    await finish('queued');
    expect(text('queued')).toBe('saved 2');
    expect(text('status')).toBe('saved 2');
    expect(text('slow')).toBe('saving');

    await finish('slow');
    expect(text('slow')).toBe('saved 1');
  });

  it('stays independent after more Transitions than there are lanes', async () => {
    await render(
      <>
        <SaveButton id="slow" />
        <Tabs />
      </>,
    );

    await click('slow');
    for (let i = 0; i < 15; i++) {
      await click('about');
      expect(text('tab')).toBe('About');
      await click('home');
      expect(text('tab')).toBe('Home');
      expect(text('slow')).toBe('saving');
    }

    await finish('slow');
    expect(text('slow')).toBe('saved 1');
  });

  it('finishes when there are more running Actions than there are lanes', async () => {
    const ids = [];
    for (let i = 0; i < 15; i++) {
      ids.push('save' + i);
    }
    await render(ids.map(id => <SaveButton key={id} id={id} />));

    for (let i = 0; i < ids.length; i++) {
      await click(ids[i]);
      expect(text(ids[i])).toBe('saving');
    }
    for (let i = 0; i < ids.length; i++) {
      await finish(ids[i]);
    }
    for (let i = 0; i < ids.length; i++) {
      expect(text(ids[i])).toBe('saved 1');
    }
  });

  it('applies updates to the same state in order', async () => {
    function App() {
      const [log, setLog] = useState('');
      return (
        <>
          <button
            id="action"
            onClick={() =>
              startTransition(async () => {
                setLog(l => l + 'A');
                await work('action');
              })
            }
          />
          <button
            id="transition"
            onClick={() => startTransition(() => setLog(l => l + 'B'))}
          />
          <b id="log">{log}</b>
        </>
      );
    }
    await render(<App />);

    await click('action');
    await click('transition');
    // B comes after A in the queue, so it can't be shown without it.
    expect(text('log')).toBe('');
    await finish('action');
    expect(text('log')).toBe('AB');
  });

  it('can leave the screen that started an Action', async () => {
    function App() {
      const [page, setPage] = useState('form');
      return (
        <>
          <button
            id="leave"
            onClick={() => startTransition(() => setPage('list'))}
          />
          <b id="page">{page}</b>
          {page === 'form' ? <SaveButton id="slow" /> : null}
        </>
      );
    }
    await render(<App />);

    await click('slow');
    await click('leave');
    expect(text('page')).toBe('list');
    expect(document.getElementById('slow')).toBe(null);
    await finish('slow');
    expect(text('page')).toBe('list');
  });

  it('reveals a hidden tree that several running Actions have updated', async () => {
    function App() {
      const [mode, setMode] = useState('visible');
      return (
        <>
          <button
            id="toggle"
            onClick={() =>
              flushSync(() =>
                setMode(m => (m === 'visible' ? 'hidden' : 'visible')),
              )
            }
          />
          <React.Suspense fallback={<i id="loading">Loading</i>}>
            <React.Activity mode={mode}>
              <SaveButton id="slow" />
              <SaveButton id="fast" />
            </React.Activity>
          </React.Suspense>
        </>
      );
    }
    await render(<App />);

    await click('slow');
    await click('fast');
    await click('toggle');
    await click('toggle');
    expect(document.getElementById('loading')).toBe(null);
    expect(text('slow')).toBe('saving');
    expect(text('fast')).toBe('saving');

    await finish('fast');
    expect(document.getElementById('loading')).toBe(null);
    expect(text('slow')).toBe('saving');
    expect(text('fast')).toBe('saved 1');

    await finish('slow');
    expect(text('slow')).toBe('saved 1');
  });

  it('shows the result of an Action while a Transition from another event is loading', async () => {
    const data = work('data');
    function Page({isLoading}) {
      return <b id="page">{isLoading ? React.use(data) || 'loaded' : 'old'}</b>;
    }
    function App() {
      const [isLoading, setIsLoading] = useState(false);
      return (
        <>
          <button
            id="load"
            onClick={() => startTransition(() => setIsLoading(true))}
          />
          <Page isLoading={isLoading} />
          <SaveButton id="before" />
          <SaveButton id="after" />
        </>
      );
    }
    await render(<App />);

    await click('before');
    await click('load');
    await click('after');
    expect(text('page')).toBe('old');

    await finish('before');
    expect(text('before')).toBe('saved 1');
    await finish('after');
    expect(text('after')).toBe('saved 1');
    expect(text('page')).toBe('old');

    await finish('data');
    expect(text('page')).toBe('loaded');
  });

  it('does not reuse the lane of an Action that has finished but is not shown yet', async () => {
    function Counter() {
      const [count, setCount] = useState(0);
      return (
        <button
          id="counter"
          onClick={() => startTransition(() => setCount(c => c + 1))}>
          {count}
        </button>
      );
    }
    await render(
      <>
        <SaveButton id="save" />
        <Counter />
      </>,
    );

    await click('save');
    await click('save');
    // The first save is not shown until the second one has finished, too.
    await finish('save');
    expect(text('save')).toBe('saving');

    for (let i = 1; i <= 14; i++) {
      await click('counter');
      expect(text('counter')).toBe(String(i));
    }
    await finish('save');
    expect(text('save')).toBe('saved 2');
  });

  it('shows all updates of an Action at once if it was hidden while running', async () => {
    const commits = [];
    function Counter() {
      const [count, setCount] = useState(0);
      React.useLayoutEffect(() => {
        commits.push(count);
      }, [count]);
      return (
        <button
          id="counter"
          onClick={() =>
            startTransition(async () => {
              setCount(c => c + 1);
              await work('counter');
              startTransition(() => setCount(c => c + 10));
            })
          }>
          {count}
        </button>
      );
    }
    let setMode;
    function App() {
      const [mode, _setMode] = useState('visible');
      setMode = _setMode;
      return (
        <React.Activity mode={mode}>
          <Counter />
        </React.Activity>
      );
    }
    await render(
      <>
        <UpdateAfterAwaitButton id="slow" onSaved={() => {}} />
        <App />
      </>,
    );

    await click('slow');
    await click('counter');
    await act(() => flushSync(() => setMode('hidden')));
    await finish('counter');
    await act(() => flushSync(() => setMode('visible')));
    expect(text('counter')).toBe('0');

    commits.length = 0;
    await finish('slow');
    await finish('slow cleanup');
    expect(text('counter')).toBe('11');
    expect(commits).toEqual([11]);
  });

  // Renders an Activity that contains the given element. Its button toggles it.
  function Toggle({children}) {
    const [mode, setMode] = useState('visible');
    return (
      <>
        <button
          id="toggle"
          onClick={() =>
            flushSync(() =>
              setMode(m => (m === 'visible' ? 'hidden' : 'visible')),
            )
          }
        />
        <React.Activity mode={mode}>{children}</React.Activity>
      </>
    );
  }

  function CounterWithLateUpdate() {
    const [count, setCount] = useState(0);
    const [isPending, start] = useTransition();
    return (
      <button
        id="counter"
        onClick={() =>
          start(async () => {
            setCount(c => c + 1);
            await work('counter');
            startTransition(() => setCount(c => c + 10));
            await work('counter cleanup');
          })
        }>
        {count + (isPending ? ' pending' : '')}
      </button>
    );
  }

  it('does not reveal part of an Action that has finished but is not shown yet', async () => {
    await render(
      <>
        <Toggle>
          <CounterWithLateUpdate />
        </Toggle>
        <SaveButton id="save" />
      </>,
    );
    await click('counter');
    await click('toggle');
    await click('save');
    // This update could belong to the save, so they are shown together.
    await finish('counter');
    // The second save has to wait for the first one, so now they all do.
    await click('save');
    await finish('save');
    await finish('counter cleanup');
    await click('toggle');
    expect(text('counter')).toBe('0 pending');
    await finish('save');
    expect(text('counter')).toBe('11');
    expect(text('save')).toBe('saved 2');
  });

  it('keeps updates to the same state in order when they are hidden and revealed', async () => {
    function Log() {
      const [log, setLog] = useState('');
      const append = id =>
        startTransition(async () => {
          setLog(l => l + id);
          await work(id);
        });
      return (
        <>
          <button id="a" onClick={() => append('A')} />
          <button id="b" onClick={() => append('B')} />
          <button
            id="c"
            onClick={() => startTransition(() => setLog(l => l + 'C'))}
          />
          <b id="log">{log}</b>
        </>
      );
    }
    await render(
      <Toggle>
        <Log />
      </Toggle>,
    );
    await click('a');
    await click('b');
    await click('toggle');
    await click('toggle');
    await finish('B');
    expect(text('log')).toBe('');
    // The same, but one of them finishes while the tree is hidden.
    await click('b');
    await click('toggle');
    await finish('B');
    await click('toggle');
    expect(text('log')).toBe('');
    // The same, but the update happens while the tree is hidden. It's not even
    // part of an Action.
    await click('toggle');
    await click('c');
    await click('toggle');
    expect(text('log')).toBe('');
    await finish('A');
    expect(text('log')).toBe('ABBC');
  });

  it('is not held by an Action that uses the lane of an earlier update', async () => {
    function Counter({id}) {
      const [count, setCount] = useState(0);
      return (
        <button
          id={id}
          onClick={() => startTransition(() => setCount(c => c + 1))}>
          {count}
        </button>
      );
    }
    class ClassCounter extends React.Component {
      state = {count: 0};
      render() {
        return (
          <button
            id="class counter"
            onClick={() =>
              startTransition(() =>
                this.setState(prev => ({count: prev.count + 1})),
              )
            }>
            {this.state.count}
          </button>
        );
      }
    }
    await render(
      <>
        <Counter id="counter" />
        <ClassCounter />
        <Counter id="other" />
        <SaveButton id="save" />
      </>,
    );
    // Try every number of Transitions, so that the save gets each of the lanes.
    let expected = 0;
    for (let i = 0; i < 11; i++) {
      await click('counter');
      await click('class counter');
      expected++;
      for (let j = 0; j < i; j++) {
        await click('other');
      }
      await click('save');
      await click('counter');
      await click('class counter');
      expected++;
      expect(text('counter')).toBe(String(expected));
      expect(text('class counter')).toBe(String(expected));
      await finish('save');
    }
  });

  // @gate enableGestureTransition
  it('is not held because of an earlier gesture', async () => {
    let startGesture;
    function Gesture() {
      const [value, setValue] = useOptimistic('initial');
      startGesture = () =>
        React.unstable_startGestureTransition({currentTime: 0}, () =>
          setValue('gesture'),
        );
      return value;
    }
    function Counter() {
      const [count, setCount] = useState(0);
      return (
        <button
          id="counter"
          onClick={() => startTransition(() => setCount(c => c + 1))}>
          {count}
        </button>
      );
    }
    await render(
      <>
        <Gesture />
        <Counter />
        <SaveButton id="save" />
      </>,
    );
    let expected = 0;
    for (let i = 0; i < 11; i++) {
      let cancelGesture;
      await act(() => {
        cancelGesture = startGesture();
      });
      await act(() => cancelGesture());
      for (let j = 0; j < i; j++) {
        await click('counter');
        expected++;
      }
      await click('save');
      for (let j = 0; j < 12; j++) {
        await click('counter');
        expected++;
        expect(text('counter')).toBe(String(expected));
      }
      await finish('save');
    }
  });

  it('shows Actions at once if an update in another root could belong to either of them', async () => {
    const commits = [];
    let setOther;
    function Other() {
      const [value, _setOther] = useState('initial');
      setOther = _setOther;
      return value;
    }
    function App() {
      const [a, setA] = useState(0);
      const [b, setB] = useState(0);
      React.useLayoutEffect(() => {
        commits.push(`a: ${a}, b: ${b}`);
      }, [a, b]);
      return (
        <>
          <button
            id="a"
            onClick={() =>
              startTransition(async () => {
                setA(1);
                await work('a');
              })
            }
          />
          <button
            id="b"
            onClick={() =>
              startTransition(async () => {
                setB(1);
                await work('b');
                startTransition(() => setOther('updated'));
              })
            }
          />
        </>
      );
    }
    await render(<App />);
    const otherContainer = document.createElement('div');
    const otherRoot = ReactDOMClient.createRoot(otherContainer);
    await act(() => otherRoot.render(<Other />));

    await click('a');
    await click('b');
    commits.length = 0;
    await finish('b');
    expect(commits).toEqual([]);
    expect(otherContainer.textContent).toBe('initial');
    await finish('a');
    expect(commits).toEqual(['a: 1, b: 1']);
    expect(otherContainer.textContent).toBe('updated');
  });

  describe('default Transition indicator', () => {
    let log;

    beforeEach(() => {
      log = [];
    });

    async function renderWithIndicator(element) {
      const root = ReactDOMClient.createRoot(container, {
        onDefaultTransitionIndicator() {
          log.push('start');
          return () => log.push('stop');
        },
      });
      await act(() => root.render(element));
      log.length = 0;
    }

    function SilentAction({id}) {
      return (
        <button id={id} onClick={() => startTransition(async () => work(id))} />
      );
    }

    // @gate enableDefaultTransitionIndicator
    it('keeps running when an unrelated Transition commits', async () => {
      await renderWithIndicator(
        <>
          <SilentAction id="silent" />
          <Tabs />
        </>,
      );
      await click('silent');
      expect(log).toEqual(['start']);
      await click('about');
      expect(text('tab')).toBe('About');
      expect(log).toEqual(['start']);
      await finish('silent');
      expect(log).toEqual(['start', 'stop']);
    });

    // @gate enableDefaultTransitionIndicator
    it('can start a Transition that is shown before the one it is for', async () => {
      const data = work('data');
      let setIsLoading;
      let setIndicator;
      function Page() {
        const [isLoading, _setIsLoading] = useState(false);
        setIsLoading = _setIsLoading;
        return <b id="page">{isLoading ? React.use(data) || 'new' : 'old'}</b>;
      }
      function Indicator() {
        const [isOn, setIsOn] = useState(false);
        setIndicator = setIsOn;
        return <b id="indicator">{isOn ? 'on' : 'off'}</b>;
      }
      const root = ReactDOMClient.createRoot(container, {
        onDefaultTransitionIndicator() {
          if (setIndicator === undefined) {
            return;
          }
          startTransition(() => setIndicator(true));
          return () => setIndicator(false);
        },
      });
      await act(() =>
        root.render(
          <>
            <Page />
            <Indicator />
          </>,
        ),
      );
      await act(() => startTransition(() => setIsLoading(true)));
      expect(text('page')).toBe('old');
      expect(text('indicator')).toBe('on');
      await finish('data');
      expect(text('page')).toBe('new');
      expect(text('indicator')).toBe('off');
    });

    // @gate enableDefaultTransitionIndicator
    it('stops when the Action that needs it finishes', async () => {
      await renderWithIndicator(
        <>
          <SaveButton id="slow" />
          <SilentAction id="silent" />
        </>,
      );
      // This shows its own pending state.
      await click('slow');
      expect(log).toEqual([]);
      await click('silent');
      expect(log).toEqual(['start']);
      await finish('silent');
      expect(log).toEqual(['start', 'stop']);
      expect(text('slow')).toBe('saving');
      await finish('slow');
      expect(log).toEqual(['start', 'stop']);
    });
  });

  it('starts an independent Action when an Action dispatches an event', async () => {
    function App() {
      const [count, setCount] = useState(0);
      return (
        <>
          <button
            id="outer"
            onClick={() =>
              startTransition(async () => {
                await work('outer');
                startTransition(() => setCount(1));
                document.getElementById('about').click();
                await work('outer cleanup');
              })
            }
          />
          <b id="count">{count}</b>
          <Tabs />
        </>
      );
    }
    await render(<App />);

    await click('outer');
    await finish('outer');
    expect(text('tab')).toBe('About');
    expect(text('count')).toBe('0');
    await finish('outer cleanup');
    expect(text('count')).toBe('1');
  });

  it('holds a Transition that starts outside of a React event', async () => {
    let navigate;
    function App() {
      const [url, setUrl] = useState('/');
      navigate = () => startTransition(() => setUrl('/about'));
      return <b id="url">{url}</b>;
    }
    await render(
      <>
        <SaveButton id="slow" />
        <App />
      </>,
    );

    await click('slow');
    // This could be code that runs after an await in the Action.
    await act(() => navigate());
    expect(text('url')).toBe('/');
    await finish('slow');
    expect(text('url')).toBe('/about');
  });

  describe('Transition types', () => {
    let viewTransitionTypes;

    beforeEach(() => {
      viewTransitionTypes = [];
      document.startViewTransition = ({update, types}) => {
        viewTransitionTypes.push(types);
        const ready = Promise.resolve().then(update);
        return {ready, finished: ready, skipTransition() {}};
      };
    });

    afterEach(() => {
      delete document.startViewTransition;
    });

    function Counter({id, type, afterAwait}) {
      const [count, setCount] = useState(0);
      return (
        <>
          <button
            id={id}
            onClick={() =>
              startTransition(async () => {
                React.addTransitionType(type);
                if (!afterAwait) {
                  setCount(c => c + 1);
                }
                await work(id);
                if (afterAwait) {
                  startTransition(() => setCount(c => c + 1));
                }
              })
            }
          />
          <React.ViewTransition>
            <b id={id + ' count'}>{count}</b>
          </React.ViewTransition>
        </>
      );
    }

    function Navigation() {
      const [url, setUrl] = useState('/');
      return (
        <>
          <button
            id="navigate"
            onClick={() =>
              startTransition(() => {
                React.addTransitionType('navigation');
                setUrl('/about');
              })
            }
          />
          <React.ViewTransition>
            <b id="url">{url}</b>
          </React.ViewTransition>
        </>
      );
    }

    it('only apply to the Transition that added them', async () => {
      await render(
        <>
          <Counter id="slow" type="slow save" />
          <Navigation />
        </>,
      );

      await click('slow');
      await click('navigate');
      expect(text('url')).toBe('/about');
      expect(viewTransitionTypes).toEqual([['navigation']]);

      await finish('slow');
      expect(text('slow count')).toBe('1');
      expect(viewTransitionTypes).toEqual([['navigation'], ['slow save']]);
    });

    it('apply to an update after an await', async () => {
      await render(
        <>
          <Counter id="slow" type="slow save" afterAwait={true} />
          <Navigation />
        </>,
      );

      await click('slow');
      await click('navigate');
      expect(viewTransitionTypes).toEqual([['navigation']]);

      await finish('slow');
      expect(text('slow count')).toBe('1');
      expect(viewTransitionTypes).toEqual([['navigation'], ['slow save']]);
    });

    function TypeAfterAwaitButton({onSaved}) {
      const [count, setCount] = useState(0);
      return (
        <>
          <button
            id="fast"
            onClick={() =>
              startTransition(async () => {
                setCount(1);
                await work('fast');
                if (onSaved) {
                  onSaved();
                }
                React.addTransitionType('saved');
              })
            }
          />
          <React.ViewTransition>
            <b id="fast count">{count}</b>
          </React.ViewTransition>
        </>
      );
    }

    it('apply once to Transitions that are shown together', async () => {
      const Scheduler = require('scheduler');
      const waitFor = require('internal-test-utils').waitFor;
      let go;
      function Page() {
        const [page, setPage] = useState('A');
        go = (nextPage, type) =>
          startTransition(() => {
            React.addTransitionType(type);
            setPage(nextPage);
          });
        Scheduler.log(page);
        return (
          <React.ViewTransition>
            <b id="page">{page}</b>
            <Rest page={page} />
          </React.ViewTransition>
        );
      }
      function Rest({page}) {
        Scheduler.log('Rest of ' + page);
        return null;
      }
      await render(<Page />);
      Scheduler.unstable_clearLog();

      await act(async () => {
        go('B', 'next');
        await waitFor(['B']);
        go('C', 'last');
      });
      Scheduler.unstable_clearLog();
      expect(text('page')).toBe('C');
      expect(viewTransitionTypes).toEqual([['next', 'last']]);
    });

    // Regression test for #37712
    it('are not used by content that loads before the Transition is shown', async () => {
      const {Suspense, ViewTransition, use} = React;
      function Text({data}) {
        return use(data);
      }
      function App() {
        const [page, setPage] = useState(null);
        const [widget, setWidget] = useState(null);
        return (
          <>
            <button
              id="next"
              onClick={() => {
                setWidget(work('widget'));
                startTransition(() => {
                  React.addTransitionType('forward');
                  setPage(work('page'));
                });
              }}
            />
            <Suspense key={widget === null ? 0 : 1} fallback="Loading">
              <ViewTransition>
                <p id="widget">{widget !== null && <Text data={widget} />}</p>
              </ViewTransition>
            </Suspense>
            <ViewTransition>
              <p id="page">{page !== null && <Text data={page} />}Page</p>
            </ViewTransition>
          </>
        );
      }
      await render(<App />);
      await click('next');
      await finish('widget');
      await finish('page');
      expect(viewTransitionTypes.pop()).toEqual(['forward']);
      expect(viewTransitionTypes.every(types => types === null)).toBe(true);
    });

    it('can be added after an await', async () => {
      await render(<TypeAfterAwaitButton />);
      await click('fast');
      await finish('fast');
      expect(text('fast count')).toBe('1');
      expect(viewTransitionTypes).toEqual([['saved']]);
    });

    it('can be added after an await while another Action is running', async () => {
      function App() {
        const [toast, setToast] = useState('');
        return (
          <>
            <button
              id="slow"
              onClick={() => startTransition(async () => work('slow'))}
            />
            <TypeAfterAwaitButton onSaved={() => setToast('Saved')} />
            {toast}
          </>
        );
      }
      await render(<App />);
      await click('slow');
      await click('fast');
      await finish('fast');
      await finish('slow');
      expect(text('fast count')).toBe('1');
      expect(viewTransitionTypes).toEqual([['saved']]);
    });

    it('are combined when Actions finish together', async () => {
      await render(
        <>
          <Counter id="first" type="first save" />
          <Counter id="second" type="second save" afterAwait={true} />
        </>,
      );

      await click('first');
      await click('second');
      // The update could be part of either Action.
      await finish('second');
      expect(viewTransitionTypes).toEqual([]);
      await finish('first');
      expect(text('first count')).toBe('1');
      expect(text('second count')).toBe('1');
      expect(viewTransitionTypes.length).toBe(1);
      expect(viewTransitionTypes[0].slice().sort()).toEqual([
        'first save',
        'second save',
      ]);
    });
  });

  // Its update waits for the action. A lane for taking it back is only needed once it has been
  // applied, so nothing is lost if none is scheduled until then.
  it('shows an optimistic state that waited while a transition committed, and takes it back', async () => {
    let resolve;
    let run;
    let setValue;
    const request = new Promise(_resolve => (resolve = _resolve));
    const Scheduler = require('scheduler');
    const Row = ({value}) => {
      Scheduler.log(value);
      return null;
    };
    function App() {
      const [value, _setValue] = React.useState('first');
      setValue = _setValue;
      const [shown, setShown] = React.useOptimistic(value);
      const [count, _run] = React.useActionState(async previous => {
        setShown('soon');
        await request;
        return previous + 1;
      }, 0);
      run = _run;
      return (
        <>
          {`${shown} ${count}`}
          <Row value={value} />
          <Row value={value} />
        </>
      );
    }
    const optimisticContainer = document.createElement('div');
    const optimisticRoot = ReactDOMClient.createRoot(optimisticContainer);
    await act(() => optimisticRoot.render(<App />));
    Scheduler.unstable_clearLog();
    await act(async () => {
      startTransition(() => setValue('second'));
      await null;
      await null;
      Scheduler.unstable_flushNumberOfYields(1);
      // Outside of a transition, so the component waits until the action is done.
      flushSync(() => run());
      Scheduler.unstable_clearLog();
    });
    Scheduler.unstable_clearLog();
    assertConsoleErrorDev([
      'An optimistic state update occurred outside a transition or action. ' +
        'To fix, move the update to an action, or wrap with startTransition.',
      'An async function with useActionState was called outside of a transition. ' +
        'This is likely not what you intended (for example, isPending will not update ' +
        'correctly). Either call the returned function inside startTransition, or pass it ' +
        'to an `action` or `formAction` prop.',
    ]);
    expect(optimisticContainer.textContent).toBe('second 0');
    await act(() => resolve());
    Scheduler.unstable_clearLog();
    expect(optimisticContainer.textContent).toBe('second 1');
  });
});

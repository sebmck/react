/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
let ReactDOMServer;
let Scheduler;
let Suspense;
let act;
let assertLog;
let waitFor;
let waitForAll;
let container;
let isClient;
let resolveContent;
let content;

const SERVER_ERROR = 'The server could not finish this Suspense boundary';

// The content of a boundary can fail on the server, or wait for a browser on purpose. Its
// fallback is in the HTML then. If the content has to wait on the client too, that fallback
// stays, so that its animations don't start over.
describe('ReactDOMHydratedFallback', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;
    ({act, assertLog, waitFor, waitForAll} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
    isClient = false;
    content = new Promise(resolve => {
      resolveContent = () => resolve('content');
    });
  });

  afterEach(() => {
    delete document.readyState;
    document.body.removeChild(container);
  });

  function Content() {
    if (!isClient) {
      throw new Error(SERVER_ERROR);
    }
    return <b>{React.use(content)}</b>;
  }

  function BrowserContent() {
    React.use(ReactDOM.browser());
    return <b>{React.use(content)}</b>;
  }

  function renderOnServer(element) {
    container.innerHTML = ReactDOMServer.renderToString(element);
    isClient = true;
  }

  function hydrate(element) {
    return ReactDOMClient.hydrateRoot(container, element, {
      onRecoverableError(error) {
        // In development, it's the error from the server.
        Scheduler.log(
          error.message.includes(SERVER_ERROR)
            ? 'error of the server'
            : 'recoverable: ' + error.message,
        );
      },
      onCaughtError(error) {
        Scheduler.log('caught: ' + error.message);
      },
    });
  }

  async function showContent() {
    await act(() => resolveContent());
  }

  it('keeps the fallback if the content failed on the server', async () => {
    const element = (
      <Suspense fallback={<p>loading</p>}>
        <Content />
      </Suspense>
    );
    renderOnServer(element);
    const fallback = container.querySelector('p');

    await act(() => hydrate(element));
    assertLog(['error of the server']);
    expect(container.querySelectorAll('p').length).toBe(1);
    expect(container.querySelector('p')).toBe(fallback);

    await showContent();
    expect(container.children.length).toBe(1);
    expect(container.innerHTML).toContain('<b>content</b>');
  });

  it('leaves no comments of the server behind if the content failed there', async () => {
    const getElement = ids => (
      <ul>
        {ids.map(id => (
          <Suspense key={id} fallback={<li>loading {id}</li>}>
            <Content />
          </Suspense>
        ))}
      </ul>
    );
    renderOnServer(getElement(['a', 'b']));
    const [a, b] = container.querySelectorAll('li');

    let root;
    await act(() => {
      root = hydrate(getElement(['a', 'b']));
    });
    assertLog(['error of the server', 'error of the server']);
    await act(() => root.render(getElement(['b', 'a'])));
    expect(container.querySelectorAll('li').length).toBe(2);
    expect(container.firstChild.firstElementChild).toBe(b);
    expect(container.firstChild.lastElementChild).toBe(a);

    await showContent();
    expect(container.innerHTML).toBe('<ul><b>content</b><b>content</b></ul>');
  });

  it('keeps the fallback if the HTML ends before the boundary does', async () => {
    const element = (
      <ul>
        <Suspense fallback={<li>loading</li>}>
          <Content />
        </Suspense>
      </ul>
    );
    renderOnServer(element);
    const list = container.firstChild;
    // For example because the connection broke.
    expect(list.lastChild.data).toBe('/$');
    list.lastChild.remove();
    const fallback = container.querySelector('li');

    await act(() => hydrate(element));
    assertLog(['error of the server']);
    expect(container.innerHTML).toBe('<ul><li>loading</li></ul>');
    expect(container.querySelector('li')).toBe(fallback);

    await showContent();
    assertLog([]);
    expect(container.innerHTML).toBe('<ul><b>content</b></ul>');
  });

  it.each(['Suspense', 'Activity'])(
    'reports the error of the server once if there is another %s in the content',
    async kind => {
      const element = (
        <Suspense fallback={<p>loading</p>}>
          {kind === 'Suspense' ? (
            <Suspense fallback={<i>loading more</i>}>
              <BrowserContent />
            </Suspense>
          ) : (
            <React.Activity>content</React.Activity>
          )}
          <Content />
        </Suspense>
      );
      renderOnServer(element);
      await act(() => hydrate(element));
      assertLog(['error of the server']);
      await showContent();
      assertLog([]);
      expect(container.textContent).toBe('contentcontent');
    },
  );

  it('reports the error of the server once if the fallback has to wait several times', async () => {
    let setCount;
    let resolveFallback;
    const fallbackData = new Promise(resolve => {
      resolveFallback = resolve;
    });
    function Fallback({count}) {
      if (isClient) {
        React.use(fallbackData);
      }
      return <p>loading {count}</p>;
    }
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <Suspense fallback={<h1>outside</h1>}>
          <Suspense fallback={<Fallback count={count} />}>
            <Content />
          </Suspense>
        </Suspense>
      );
    }
    renderOnServer(<App />);
    await act(() => hydrate(<App />));
    // Each of these tries again, finds out about the error, and is given up.
    for (let i = 1; i < 4; i++) {
      await act(() => {
        React.startTransition(() => setCount(i));
      });
    }
    assertLog([]);
    // Another root has nothing to do with it.
    const otherRoot = ReactDOMClient.createRoot(document.createElement('div'), {
      onRecoverableError() {
        Scheduler.log('error at the other root');
      },
    });
    await act(() => otherRoot.render(<b>other</b>));
    assertLog([]);
    await act(() => resolveFallback());
    assertLog(['error of the server']);
    expect(container.textContent).toBe('loading 3');
    await showContent();
    assertLog([]);
    expect(container.textContent).toBe('content');
  });

  // @gate enableSuspenseList
  it('reports the error of the server once if a SuspenseList begins again', async () => {
    let setCount;
    function Count() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return <u>{count}</u>;
    }
    const element = (
      <main>
        <Count />
        <React.SuspenseList revealOrder="forwards" tail="visible">
          <Suspense key="1" fallback={<p>loading 1</p>}>
            <Content />
          </Suspense>
          <Suspense key="2" fallback={<p>loading 2</p>}>
            <BrowserContent />
          </Suspense>
          <Suspense key="3" fallback={<p>loading 3</p>}>
            <b>server</b>
          </Suspense>
        </React.SuspenseList>
      </main>
    );
    renderOnServer(element);
    await act(() => {
      hydrate(element);
    });
    assertLog(['error of the server']);
    await act(() => setCount(1));
    assertLog([]);
    await showContent();
    assertLog([]);
    expect(container.textContent).toBe('1contentcontentserver');
  });

  it('keeps the fallback if the content waits for a browser', async () => {
    const element = (
      <Suspense fallback={<p>loading</p>}>
        <BrowserContent />
      </Suspense>
    );
    renderOnServer(element);
    const fallback = container.querySelector('p');

    await act(() => hydrate(element));
    expect(container.querySelector('p')).toBe(fallback);

    await showContent();
    expect(container.children.length).toBe(1);
    expect(container.innerHTML).toContain('<b>content</b>');
  });

  it('shows only the content if that is ready right away', async () => {
    function Fallback() {
      React.useEffect(() => Scheduler.log('effect of the fallback'));
      return <p>loading</p>;
    }
    const element = (
      <Suspense fallback={<Fallback />}>
        <BrowserContent />
      </Suspense>
    );
    renderOnServer(element);
    // React reads this instead of waiting for a microtask.
    content.status = 'fulfilled';
    content.value = 'content';
    await act(() => hydrate(element));
    assertLog([]);
    expect(container.children.length).toBe(1);
    expect(container.innerHTML).toContain('<b>content</b>');
  });

  it('keeps the parts of a fallback with several elements and text', async () => {
    const element = (
      <main>
        <h1>before</h1>
        <Suspense
          fallback={
            <>
              loading <i>1</i>
              {null}
              <i>2</i> of {2}
            </>
          }>
          <BrowserContent />
        </Suspense>
        <h1>after</h1>
      </main>
    );
    renderOnServer(element);
    const main = container.firstChild;
    const nodes = Array.from(main.querySelectorAll('i, h1'));
    const text = main.textContent;

    await act(() => hydrate(element));
    expect(Array.from(main.querySelectorAll('i, h1'))).toEqual(nodes);
    main.querySelectorAll('i, h1').forEach((node, i) => {
      expect(node).toBe(nodes[i]);
    });
    expect(main.textContent).toBe(text);

    await showContent();
    expect(main.textContent).toBe('beforecontentafter');
  });

  it('runs effects and sets refs of the fallback once', async () => {
    const ref = React.createRef();
    function Fallback() {
      React.useLayoutEffect(() => {
        Scheduler.log('layout effect, ref is set: ' + (ref.current !== null));
        return () => Scheduler.log('layout effect cleaned up');
      }, []);
      React.useEffect(() => {
        Scheduler.log('effect');
        return () => Scheduler.log('effect cleaned up');
      }, []);
      return <p ref={ref}>loading</p>;
    }
    const element = (
      <Suspense fallback={<Fallback />}>
        <BrowserContent />
      </Suspense>
    );
    renderOnServer(element);
    const fallback = container.querySelector('p');

    await act(() => hydrate(element));
    assertLog(['layout effect, ref is set: true', 'effect']);
    expect(ref.current).toBe(fallback);

    await showContent();
    assertLog(['layout effect cleaned up', 'effect cleaned up']);
    expect(ref.current).toBe(null);
  });

  it('handles clicks in and around the fallback', async () => {
    function Fallback() {
      const [count, setCount] = React.useState(0);
      return <button onClick={() => setCount(count + 1)}>{count}</button>;
    }
    const element = (
      <main onClick={() => Scheduler.log('main')}>
        <Suspense fallback={<Fallback />}>
          <BrowserContent />
        </Suspense>
      </main>
    );
    renderOnServer(element);
    const button = container.querySelector('button');

    await act(() => hydrate(element));
    await act(() => container.querySelector('button').click());
    assertLog(['main']);
    expect(container.querySelector('button')).toBe(button);
    expect(button.textContent).toBe('1');
  });

  it('keeps the ids of the server', async () => {
    function Field() {
      const id = React.useId();
      React.useEffect(() => Scheduler.log('id: ' + id), [id]);
      return (
        <label htmlFor={id}>
          <input id={id} />
        </label>
      );
    }
    const element = (
      <main>
        <Field />
        <Suspense fallback={[<Field key="1" />, <Field key="2" />]}>
          <BrowserContent />
        </Suspense>
      </main>
    );
    renderOnServer(element);
    const ids = Array.from(container.querySelectorAll('input'), x => x.id);
    expect(new Set(ids).size).toBe(3);

    await act(() => hydrate(element));
    assertLog(ids.map(id => 'id: ' + id));
    expect(
      Array.from(container.querySelectorAll('input'), input => input.id),
    ).toEqual(ids);
    container.querySelectorAll('label').forEach((label, i) => {
      expect(label.htmlFor).toBe(ids[i]);
    });
  });

  it('updates the fallback with new props and contexts', async () => {
    const Context = React.createContext('');
    function Fallback({text}) {
      return (
        <p className={text}>
          {text} {React.use(Context)}
        </p>
      );
    }
    function App({text, value}) {
      return (
        <Context value={value}>
          <Suspense fallback={<Fallback text={text} />}>
            <BrowserContent />
          </Suspense>
        </Context>
      );
    }
    renderOnServer(<App text="a" value="1" />);
    const fallback = container.querySelector('p');

    const root = await act(() => hydrate(<App text="a" value="1" />));
    await act(() => root.render(<App text="b" value="1" />));
    expect(fallback.textContent).toBe('b 1');
    expect(fallback.className).toBe('b');
    await act(() => root.render(<App text="b" value="2" />));
    expect(fallback.textContent).toBe('b 2');
    await act(() => {
      React.startTransition(() => root.render(<App text="c" value="3" />));
    });
    expect(fallback.textContent).toBe('c 3');
    expect(container.querySelector('p')).toBe(fallback);

    await showContent();
    expect(container.children.length).toBe(1);
    expect(container.innerHTML).toContain('<b>content</b>');
  });

  ['props', 'context'].forEach(change => {
    it(`shows a new ${change} that came before the content was tried`, async () => {
      const Context = React.createContext('old');
      let setValue;
      function Fallback({text}) {
        const value = React.use(Context);
        return <p className={text + value}>{text + value}</p>;
      }
      const boundary = (
        <Suspense fallback={<Fallback text="" />}>
          <BrowserContent />
        </Suspense>
      );
      function App() {
        const [value, set] = React.useState('old');
        setValue = set;
        return change === 'props' ? (
          <Suspense
            fallback={
              <Context value="">
                <Fallback text={value} />
              </Context>
            }>
            <BrowserContent />
          </Suspense>
        ) : (
          <Context value={value}>{boundary}</Context>
        );
      }
      renderOnServer(<App />);
      expect(container.textContent).toBe('old');

      await act(() => {
        // Only what's around the boundary hydrates here.
        ReactDOM.flushSync(() => hydrate(<App />));
        ReactDOM.flushSync(() => setValue('new'));
      });
      assertLog([]);
      const fallback = container.querySelector('p');
      expect(container.querySelectorAll('p').length).toBe(1);
      expect(fallback.textContent).toBe('new');
      expect(fallback.className).toBe('new');

      await showContent();
      expect(container.textContent).toBe('content');
    });
  });

  it('commits what is next to a fallback that waits', async () => {
    let resolveOther;
    const other = new Promise(resolve => {
      resolveOther = () => resolve('other');
    });
    function Other() {
      React.use(ReactDOM.browser());
      return <u>{React.use(other)}</u>;
    }
    function Ready() {
      React.use(ReactDOM.browser());
      return <b>ready</b>;
    }
    function App({text}) {
      return (
        <>
          <h1>{text}</h1>
          <Suspense fallback={<i>loading ready</i>}>
            <Ready />
          </Suspense>
          <Suspense fallback={<p>loading</p>}>
            <BrowserContent />
          </Suspense>
          <Suspense fallback={<i>loading other</i>}>
            <Other />
          </Suspense>
        </>
      );
    }
    renderOnServer(<App text="a" />);
    const fallback = container.querySelector('p');

    // React had this once, and held everything back that rendered together with it.
    const root = await act(() => hydrate(<App text="a" />));
    expect(container.textContent).toBe('areadyloadingloading other');
    await act(() => resolveOther());
    expect(container.textContent).toBe('areadyloadingother');
    await act(() => {
      React.startTransition(() => root.render(<App text="b" />));
    });
    expect(container.textContent).toBe('breadyloadingother');
    expect(container.querySelector('p')).toBe(fallback);
  });

  it('keeps the HTML while the fallback itself waits', async () => {
    let resolveFallback;
    const fallbackData = new Promise(resolve => {
      resolveFallback = () => resolve('loading');
    });
    function Fallback() {
      const text = isClient ? React.use(fallbackData) : 'loading';
      React.useEffect(() => {
        Scheduler.log('effect');
        return () => Scheduler.log('effect cleaned up');
      }, []);
      return <p>{text}</p>;
    }
    const element = (
      <Suspense fallback={<h1>outside</h1>}>
        <main>
          <Suspense fallback={<Fallback />}>
            <BrowserContent />
          </Suspense>
        </main>
      </Suspense>
    );
    renderOnServer(element);
    const fallback = container.querySelector('p');

    await act(() => hydrate(element));
    assertLog([]);
    expect(container.textContent).toBe('loading');
    expect(container.querySelector('p')).toBe(fallback);

    await act(() => resolveFallback());
    assertLog(['effect']);
    expect(container.querySelector('p')).toBe(fallback);

    await showContent();
    assertLog(['effect cleaned up']);
    expect(container.textContent).toBe('content');
  });

  it('shows the content if that is ready before a fallback that waits', async () => {
    const forever = new Promise(() => {});
    function Fallback() {
      return <p>{isClient ? React.use(forever) : 'loading'}</p>;
    }
    const element = (
      <main>
        <Suspense fallback={<Fallback />}>
          <BrowserContent />
        </Suspense>
      </main>
    );
    renderOnServer(element);
    const fallback = container.querySelector('p');
    await act(() => hydrate(element));
    expect(container.querySelector('p')).toBe(fallback);

    await showContent();
    expect(container.textContent).toBe('content');
  });

  it('gives an error in the fallback to the error boundary around it', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        const {error} = this.state;
        return error === null ? this.props.children : <h1>{error.message}</h1>;
      }
    }
    function Fallback() {
      if (isClient) {
        throw new Error('in the fallback');
      }
      return <p>loading</p>;
    }
    const element = (
      <main>
        <u>next to it</u>
        <ErrorBoundary>
          <Suspense fallback={<Fallback />}>
            <BrowserContent />
          </Suspense>
        </ErrorBoundary>
      </main>
    );
    renderOnServer(element);
    const nextToIt = container.querySelector('u');

    await act(() => hydrate(element));
    assertLog(['caught: in the fallback']);
    expect(container.textContent).toBe('next to itin the fallback');
    expect(container.querySelector('u')).toBe(nextToIt);
  });

  // The fallback on the client replaces the one of the server like before, and nobody is
  // told, because it's only there until the content is.
  [
    ['another element', <p>loading</p>, <i>loading</i>, '<i>loading</i>'],
    ['another text', <p>1:00</p>, <p>1:01</p>, '<p>1:01</p>'],
    [
      'more elements',
      <p>loading</p>,
      <>
        <p>loading</p>
        <i>more</i>
      </>,
      '<p>loading</p><i>more</i>',
    ],
    [
      'fewer elements',
      <>
        <p>loading</p>
        <i>more</i>
      </>,
      <p>loading</p>,
      '<p>loading</p>',
    ],
    ['nothing', <p>loading</p>, null, ''],
    ['something instead of nothing', null, <p>loading</p>, '<p>loading</p>'],
    [
      'another element further down',
      <p>
        <u>loading</u>
      </p>,
      <p>
        <i>loading</i>
      </p>,
      '<p><i>loading</i></p>',
    ],
  ].forEach(([name, server, client, html]) => {
    it(`silently replaces a fallback that has ${name}`, async () => {
      function Fallback() {
        React.useEffect(() => {
          Scheduler.log('effect');
          return () => Scheduler.log('effect cleaned up');
        }, []);
        return isClient ? client : server;
      }
      const element = (
        <main>
          <u>before</u>
          <Suspense fallback={<Fallback />}>
            <BrowserContent />
          </Suspense>
          <u>after</u>
        </main>
      );
      renderOnServer(element);
      const around = container.querySelectorAll('main > u');

      // A warning would fail this.
      await act(() => hydrate(element));
      assertLog(['effect']);
      const shown = container.innerHTML
        .replace(/<template.*?<\/template>/g, '')
        .replace(/<!--.*?-->/g, '');
      expect(shown).toBe(`<main><u>before</u>${html}<u>after</u></main>`);
      expect(container.querySelector('u')).toBe(around[0]);

      await showContent();
      assertLog(['effect cleaned up']);
      expect(container.textContent).toBe('beforecontentafter');
    });
  });

  [false, true].forEach(isSuppressed => {
    it(`keeps other attributes of the server ${
      isSuppressed ? 'silently with suppressHydrationWarning' : 'and warns'
    }`, async () => {
      if (__DEV__) {
        spyOnDev(console, 'error').mockImplementation(() => {});
      }
      let setTheme;
      function Fallback() {
        const [theme, set] = React.useState(isClient ? 'dark' : 'light');
        setTheme = set;
        return (
          <p className={theme} suppressHydrationWarning={isSuppressed}>
            loading
          </p>
        );
      }
      const element = (
        <Suspense fallback={<Fallback />}>
          <BrowserContent />
        </Suspense>
      );
      renderOnServer(element);
      const fallback = container.querySelector('p');

      await act(() => hydrate(element));
      // Nothing to recover from, like everywhere else in hydration.
      assertLog([]);
      if (__DEV__) {
        const messages = console.error.mock.calls.map(([message]) => message);
        console.error.mockRestore();
        expect(messages).toEqual(
          isSuppressed
            ? []
            : [
                expect.stringContaining(
                  "some attributes of the server rendered HTML didn't match",
                ),
              ],
        );
      }
      expect(container.querySelector('p')).toBe(fallback);
      expect(fallback.className).toBe('light');

      await act(() => setTheme('blue'));
      expect(fallback.className).toBe('blue');
    });
  });

  it('hydrates the fallback although something interrupts it all the time', async () => {
    let setFrame;
    function Animation() {
      const [frame, _setFrame] = React.useState(0);
      setFrame = _setFrame;
      return <u>{frame}</u>;
    }
    function Row({name}) {
      Scheduler.unstable_advanceTime(10);
      Scheduler.log(name);
      return <i>{name}</i>;
    }
    let resolveFallback;
    const fallbackData = new Promise(resolve => {
      resolveFallback = resolve;
    });
    function Fallback({names}) {
      if (isClient) {
        React.use(fallbackData);
      }
      React.useEffect(() => {
        Scheduler.log('effect ' + names);
      }, [names]);
      return (
        <p>
          {names.split('').map(name => (
            <Row key={name} name={name} />
          ))}
        </p>
      );
    }
    const element = (
      <main>
        <Animation />
        <Suspense fallback={<Fallback names="ABC" />}>
          <BrowserContent />
        </Suspense>
        <Suspense fallback={<Fallback names="DEF" />}>
          <BrowserContent />
        </Suspense>
      </main>
    );
    renderOnServer(element);
    Scheduler.unstable_clearLog();
    const nodes = Array.from(container.querySelectorAll('p, i'));
    expect(nodes.length).toBe(8);

    let frame = 0;
    const interrupt = () => ReactDOM.flushSync(() => setFrame(++frame));
    hydrate(element);
    // The first try can't be interrupted, but those after the fallback waited can.
    await waitForAll([]);
    resolveFallback();
    // In the middle of the first one. That starts over.
    await waitFor(['A', 'B']);
    interrupt();
    await waitFor(['A', 'B', 'C', 'D', 'E']);
    // In the second one. The first one is done, and doesn't start over.
    interrupt();
    await waitFor(['D', 'E']);
    interrupt();
    Scheduler.unstable_advanceTime(5000);
    // From now on, nothing interrupts it anymore.
    await waitFor(['D'], {additionalLogsAfterAttemptingToYield: ['E', 'F']});
    interrupt();
    assertLog(['effect ABC', 'effect DEF']);
    await waitForAll([]);

    const kept = container.querySelectorAll('p, i');
    expect(kept.length).toBe(8);
    kept.forEach((node, k) => expect(node).toBe(nodes[k]));
    expect(container.textContent).toBe(frame + 'ABCDEF');
    await showContent();
    expect(container.textContent).toBe(frame + 'contentcontent');
  });

  ['forwards', 'backwards', 'together'].forEach(revealOrder => {
    // @gate enableSuspenseList
    it(`keeps the fallbacks of a SuspenseList (${revealOrder})`, async () => {
      const resolves = {};
      const data = {};
      ['a', 'b', 'c'].forEach(name => {
        data[name] = new Promise(resolve => {
          resolves[name] = () => resolve(name);
        });
      });
      function Row({name}) {
        React.use(ReactDOM.browser());
        return <b>{React.use(data[name])}</b>;
      }
      const element = (
        <React.SuspenseList
          revealOrder={revealOrder}
          tail={revealOrder === 'together' ? undefined : 'visible'}>
          {['a', 'b', 'c'].map(name => (
            <Suspense key={name} fallback={<p>loading {name}</p>}>
              <Row name={name} />
            </Suspense>
          ))}
        </React.SuspenseList>
      );
      renderOnServer(element);
      const fallbacks = Array.from(container.querySelectorAll('p'));
      expect(fallbacks.length).toBe(3);
      const rowOrder = fallbacks.map(node => node.textContent.at(-1)).join('');

      await act(() => hydrate(element));
      const kept = container.querySelectorAll('p');
      expect(kept.length).toBe(3);
      kept.forEach((node, i) => expect(node).toBe(fallbacks[i]));

      const order = revealOrder === 'backwards' ? 'cba' : 'abc';
      for (let i = 0; i < order.length; i++) {
        await act(() => resolves[order[i]]());
      }
      expect(container.querySelectorAll('p').length).toBe(0);
      // The rows stay where they were.
      expect(container.textContent).toBe(rowOrder);
    });
  });

  ['right away', 'after it waited'].forEach(when => {
    it(`shows the error boundary if the content fails ${when}`, async () => {
      class ErrorBoundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          const {error} = this.state;
          return error === null ? (
            this.props.children
          ) : (
            <h1>{error.message}</h1>
          );
        }
      }
      let reject;
      const data = new Promise((_, rejectPromise) => {
        reject = () => rejectPromise(new Error('in the content'));
      });
      function Fails() {
        React.use(ReactDOM.browser());
        if (when === 'right away') {
          throw new Error('in the content');
        }
        return React.use(data);
      }
      function Fallback() {
        React.useEffect(() => {
          Scheduler.log('effect');
          return () => Scheduler.log('effect cleaned up');
        }, []);
        return <p>loading</p>;
      }
      const element = (
        <main>
          <u>next to it</u>
          <ErrorBoundary>
            <Suspense fallback={<Fallback />}>
              <Fails />
            </Suspense>
          </ErrorBoundary>
        </main>
      );
      renderOnServer(element);
      const fallback = container.querySelector('p');
      await act(() => hydrate(element));
      if (when === 'after it waited') {
        assertLog(['effect']);
        expect(container.querySelector('p')).toBe(fallback);
        await act(() => reject());
        assertLog(['caught: in the content', 'effect cleaned up']);
      } else {
        assertLog(['caught: in the content']);
      }
      expect(container.textContent).toBe('next to itin the content');
    });
  });

  it('hydrates boundaries in the fallback', async () => {
    let resolveInner;
    const inner = new Promise(resolve => {
      resolveInner = () => resolve('inner');
    });
    function Inner() {
      React.use(ReactDOM.browser());
      return <u>{React.use(inner)}</u>;
    }
    const element = (
      <Suspense
        fallback={
          <p>
            <Suspense fallback="unused">
              <button onClick={() => Scheduler.log('click')}>cancel</button>
            </Suspense>
            <Suspense fallback={<i>loading</i>}>
              <Inner />
            </Suspense>
          </p>
        }>
        <BrowserContent />
      </Suspense>
    );
    renderOnServer(element);
    const nodes = container.querySelectorAll('p, button, i');
    expect(nodes.length).toBe(3);

    await act(() => hydrate(element));
    const kept = container.querySelectorAll('p, button, i');
    expect(kept.length).toBe(3);
    kept.forEach((node, i) => expect(node).toBe(nodes[i]));
    await act(() => container.querySelector('button').click());
    assertLog(['click']);

    await act(() => resolveInner());
    expect(container.textContent).toBe('cancelinner');
    expect(container.querySelector('button')).toBe(nodes[1]);

    await showContent();
    expect(container.children.length).toBe(1);
    expect(container.innerHTML).toContain('<b>content</b>');
  });

  it('leaves nothing behind if it unmounts while the content waits', async () => {
    function Fallback() {
      React.useEffect(() => () => Scheduler.log('effect cleaned up'), []);
      return <p>loading</p>;
    }
    function App({isShown}) {
      return (
        <main>
          {isShown && (
            <Suspense fallback={<Fallback />}>
              <BrowserContent />
            </Suspense>
          )}
          <u>after</u>
        </main>
      );
    }
    renderOnServer(<App isShown={true} />);
    const root = await act(() => hydrate(<App isShown={true} />));
    await act(() => root.render(<App isShown={false} />));
    assertLog(['effect cleaned up']);
    // Comments of the server also stay for content that hydrated.
    expect(container.innerHTML.replace(/<!--.*?-->/g, '')).toBe(
      '<main><u>after</u></main>',
    );

    await showContent();
    // Comments of the server also stay for content that hydrated.
    expect(container.innerHTML.replace(/<!--.*?-->/g, '')).toBe(
      '<main><u>after</u></main>',
    );
  });

  it('replaces the fallback if the server did not say that the content failed', async () => {
    let sendContent = () => {
      // What the scripts in the HTML do if the content arrives after all.
      sendContent = () => {};
      const start = container.firstChild;
      const html = document.createElement('b');
      html.textContent = 'content';
      container.replaceChild(html, container.querySelector('p'));
      start.data = '$';
    };
    function Fallback() {
      if (isClient) {
        sendContent();
      }
      return <p>loading</p>;
    }
    const element = (
      <Suspense fallback={<Fallback />}>
        <BrowserContent />
      </Suspense>
    );
    renderOnServer(element);
    // The document has loaded, but the content is still pending.
    Object.defineProperty(document, 'readyState', {
      value: 'complete',
      configurable: true,
    });
    container.firstChild.data = '$?';
    if (container.querySelector('template')) {
      container.querySelector('template').remove();
    }

    await act(() => hydrate(element));
    assertLog(['error of the server']);
    expect(container.textContent).toBe('loading');
    await showContent();
    assertLog([]);
    expect(container.textContent).toBe('content');
  });

  it('waits again if the content needs something else', async () => {
    let resolveMore;
    const more = new Promise(resolve => {
      resolveMore = () => resolve(' and more');
    });
    function TwoSteps() {
      React.use(ReactDOM.browser());
      const first = React.use(content);
      return <b>{first + React.use(more)}</b>;
    }
    const element = (
      <Suspense fallback={<p>loading</p>}>
        <TwoSteps />
      </Suspense>
    );
    renderOnServer(element);
    const fallback = container.querySelector('p');
    await act(() => hydrate(element));
    await showContent();
    expect(container.querySelector('p')).toBe(fallback);

    await act(() => resolveMore());
    expect(container.textContent).toBe('content and more');
  });
});

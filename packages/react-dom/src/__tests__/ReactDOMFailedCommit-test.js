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
let act;
let container;
let root;
let otherContainer;
let otherRoot;
let events;

function throwError() {
  throw new Error('Not today');
}

describe('ReactDOMFailedCommit', () => {
  beforeEach(async () => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;

    container = document.createElement('div');
    otherContainer = document.createElement('div');
    document.body.append(container, otherContainer);
    root = ReactDOMClient.createRoot(container, {onUncaughtError() {}});
    otherRoot = ReactDOMClient.createRoot(otherContainer);
    events = [];
    await act(() =>
      otherRoot.render(
        <button onClick={() => events.push('click')}>
          <img onLoad={() => events.push('load')} />
        </button>,
      ),
    );
  });

  afterEach(() => {
    container.remove();
    otherContainer.remove();
  });

  async function expectThatThePageStillWorks() {
    // The click comes first. While events are off, a load event waits until they're on
    // again, so the test would hang.
    otherContainer.querySelector('button').click();
    expect(events).toEqual(['click']);
    otherContainer.querySelector('img').dispatchEvent(new Event('load'));
    expect(events).toEqual(['click', 'load']);
    await act(() =>
      ReactDOM.flushSync(() => otherRoot.render('Updated right away')),
    );
    expect(otherContainer.textContent).toBe('Updated right away');
    await act(() => otherRoot.render('Updated'));
    expect(otherContainer.textContent).toBe('Updated');
  }

  // Removing a child fails in any way that there is. Returns how often that was tried.
  function throwOnRemove(element) {
    let attempts = 0;
    const fail = () => {
      // Without an end, the test would hang.
      if (++attempts < 20) {
        throwError();
      }
    };
    element.removeChild = fail;
    element.childNodes.forEach(node => (node.remove = fail));
    return () => attempts;
  }

  // Elements lose the focus when they move, but JSDOM keeps it.
  async function loseFocusOnMove(callback) {
    const insertBefore = Node.prototype.insertBefore;
    const appendChild = Node.prototype.appendChild;
    const blur = node => {
      if (node.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    };
    Node.prototype.insertBefore = function (node, before) {
      blur(node);
      return insertBefore.call(this, node, before);
    };
    Node.prototype.appendChild = function (node) {
      blur(node);
      return appendChild.call(this, node);
    };
    try {
      await callback();
    } finally {
      Node.prototype.insertBefore = insertBefore;
      Node.prototype.appendChild = appendChild;
    }
  }

  it('keeps events working if a view transition throws before the page changes', async () => {
    // JSDOM has neither of them.
    expect(typeof CSS).toBe('undefined');
    document.startViewTransition = throwError;
    try {
      const ViewTransition = React.ViewTransition;
      await act(() =>
        root.render(<ViewTransition name="title">Before</ViewTransition>),
      );
      await act(() =>
        root.render(
          <ViewTransition name="title">
            <h1>Before</h1>
          </ViewTransition>,
        ),
      );
      await expect(
        act(() =>
          React.startTransition(() =>
            root.render(
              <ViewTransition name="title">
                <h1>After</h1>
              </ViewTransition>,
            ),
          ),
        ),
      ).rejects.toThrow('CSS is not defined');
    } finally {
      delete document.startViewTransition;
    }
    await expectThatThePageStillWorks();
  });

  it('keeps events working if focus() of an element throws', async () => {
    const renderList = keys =>
      root.render(
        keys.map(key =>
          key === 'input' ? <input key={key} /> : <p key={key}>{key}</p>,
        ),
      );
    await act(() => renderList(['input', 'a', 'b']));
    const input = container.querySelector('input');
    input.focus();
    input.focus = throwError;
    await loseFocusOnMove(() =>
      expect(act(() => renderList(['b', 'a', 'input']))).rejects.toThrow(
        'Not today',
      ),
    );
    await expectThatThePageStillWorks();
  });

  it('keeps rendering if focus() throws after an update of one component', async () => {
    let setKeys;
    function List() {
      const [keys, _setKeys] = React.useState(['input', 'a', 'b']);
      setKeys = _setKeys;
      return keys.map(key =>
        key === 'input' ? <input key={key} /> : <p key={key}>{key}</p>,
      );
    }
    await act(() => root.render(<List />));
    const input = container.querySelector('input');
    input.focus();
    input.focus = throwError;
    await loseFocusOnMove(() =>
      expect(act(() => setKeys(['b', 'a', 'input']))).rejects.toThrow(
        'Not today',
      ),
    );
    await expectThatThePageStillWorks();
  });

  it('keeps rendering if focus() throws after an urgent update', async () => {
    const renderList = keys =>
      root.render(
        keys.map(key =>
          key === 'input' ? <input key={key} /> : <p key={key}>{key}</p>,
        ),
      );
    await act(() => renderList(['input', 'a', 'b']));
    const input = container.querySelector('input');
    input.focus();
    input.focus = throwError;
    await loseFocusOnMove(() =>
      act(() => {
        expect(() =>
          ReactDOM.flushSync(() => renderList(['b', 'a', 'input'])),
        ).toThrow('Not today');
      }),
    );
    await expectThatThePageStillWorks();
  });

  it('keeps events working if the selection of a field throws', async () => {
    await act(() =>
      root.render(
        <div>
          <input />
          <p key="before">Before</p>
        </div>,
      ),
    );
    const input = container.querySelector('input');
    // This comes later, and React reads the selection for it.
    const didChangeSelection = new Promise(resolve =>
      document.addEventListener('selectionchange', resolve, {once: true}),
    );
    input.focus();
    await didChangeSelection;
    Object.defineProperty(input, 'selectionStart', {
      configurable: true,
      get: throwError,
    });
    await expect(
      act(() =>
        root.render(
          <div>
            <input />
            <p key="after">After</p>
          </div>,
        ),
      ),
    ).rejects.toThrow('Not today');
    // Otherwise React's onSelect throws as well.
    delete input.selectionStart;
    await expectThatThePageStillWorks();
  });

  it('tries an urgent update only once if its commit throws', async () => {
    let update;
    const promise = new Promise(() => {});
    function Late({version}) {
      return React.use(promise);
    }
    function App() {
      const [version, setVersion] = React.useState(0);
      update = () => setVersion(1);
      return (
        <main>
          <React.Suspense fallback="Waits">
            <Late version={version} />
          </React.Suspense>
        </main>
      );
    }
    const page = document.createElement('div');
    page.innerHTML = '<main><!--$-->Late<!--/$--></main>';
    await act(() => {
      ReactDOMClient.hydrateRoot(page, <App />);
    });
    const getAttempts = throwOnRemove(page.firstChild);
    await act(() => {
      // This needs the fallback, so what came from the server has to go.
      expect(() => ReactDOM.flushSync(update)).toThrow('Not today');
    });
    expect(getAttempts()).toBe(1);
    await expectThatThePageStillWorks();
  });

  it('stops trying if a boundary that has to hydrate first throws', async () => {
    let update;
    let isLoaded = false;
    const promise = new Promise(() => {});
    function Late({version}) {
      if (!isLoaded) {
        React.use(promise);
      }
      // This isn't what the server rendered.
      return <b>{version}</b>;
    }
    function App() {
      const [version, setVersion] = React.useState(0);
      update = () => setVersion(1);
      return (
        <main>
          <React.Suspense fallback="Waits">
            <Late version={version} />
          </React.Suspense>
        </main>
      );
    }
    const page = document.createElement('div');
    page.innerHTML = '<main><!--$--><i>Late</i><!--/$--></main>';
    await act(() => {
      ReactDOMClient.hydrateRoot(page, <App />, {onRecoverableError() {}});
    });
    const getAttempts = throwOnRemove(page.firstChild);
    isLoaded = true;
    await act(() => {
      expect(() => ReactDOM.flushSync(update)).toThrow('Not today');
    }).catch(error => expect(error.message).toBe('Not today'));
    // Once to hydrate, and once for the update.
    expect(getAttempts()).toBe(2);
    await expectThatThePageStillWorks();
  });

  it('still hydrates what is clicked if another boundary threw while it hydrated', async () => {
    const clicks = [];
    function Different() {
      // This isn't what the server rendered.
      return <b>Client</b>;
    }
    function Button() {
      return <button onClick={() => clicks.push('click')}>Click</button>;
    }
    function App() {
      return (
        <>
          <main>
            <React.Suspense fallback="Waits">
              <Different />
            </React.Suspense>
          </main>
          <React.Suspense fallback="Waits">
            <Button />
          </React.Suspense>
        </>
      );
    }
    const page = document.createElement('div');
    page.innerHTML =
      '<main><!--$--><i>Server</i><!--/$--></main><!--$--><button>Click</button><!--/$-->';
    const getAttempts = throwOnRemove(page.firstChild);
    await expect(
      act(() => {
        ReactDOMClient.hydrateRoot(page, <App />, {
          onRecoverableError() {},
        });
      }),
    ).rejects.toThrow('Not today');
    expect(getAttempts()).toBe(1);
    // The click counts as an update, so the other one is tried once more.
    await expect(
      act(() => page.querySelector('button').click()),
    ).rejects.toThrow('Not today');
    expect(clicks).toEqual(['click']);
    expect(getAttempts()).toBe(2);
  });

  ['ref', 'layout effect', 'element'].forEach(kind =>
    it(`tries an update only once if its ${kind} throws`, async () => {
      let attempts = 0;
      const fail = () => {
        attempts++;
        throwError();
      };
      function Child() {
        React.useLayoutEffect(() => {
          if (kind === 'layout effect') {
            fail();
          }
        });
        // It's called again with null, because the error removes everything.
        const ref = element => {
          if (kind === 'ref' && element !== null) {
            fail();
          }
        };
        return <p ref={ref} />;
      }
      const page = document.createElement('div');
      const errors = [];
      const onError = error => errors.push(error.message);
      const pageRoot = ReactDOMClient.createRoot(page, {
        onUncaughtError: onError,
        onRecoverableError: onError,
      });
      await act(() =>
        pageRoot.render(
          <main>
            <b />
          </main>,
        ),
      );
      if (kind === 'element') {
        page.firstChild.removeChild = fail;
      }
      await act(() =>
        ReactDOM.flushSync(() =>
          pageRoot.render(
            <main>
              <Child />
            </main>,
          ),
        ),
      );
      expect(attempts).toBe(1);
      expect(errors).toEqual(['Not today']);
      await expectThatThePageStillWorks();
    }),
  );
});

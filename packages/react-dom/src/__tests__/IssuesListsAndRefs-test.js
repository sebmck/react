/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
let ReactDOMServer;
let Fragment;
let act;
let container;

// Every test states what the issue asks for, so it fails where the bug exists.
describe('issues: lists, refs, portals', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server.browser');
    Fragment = React.Fragment;
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  it('#38701 a ref is attached when the children are the same', async () => {
    const root = ReactDOMClient.createRoot(container);
    const ref = React.createRef();
    const child = <div>Child</div>;
    await act(() => root.render(<Fragment key="root">{child}</Fragment>));
    await act(() =>
      root.render(
        <Fragment key="root" ref={ref}>
          {child}
        </Fragment>,
      ),
    );
    expect(ref.current).not.toBe(null);
    await act(() => root.render(<Fragment key="root">{child}</Fragment>));
    expect(ref.current).toBe(null);
  });

  for (const kind of ['Suspense', 'Activity']) {
    it(`#38253 hydrated content in ${kind} is reached by a fragment ref`, async () => {
      let heard = 0;
      const targets = [];
      const attach = fragment => {
        if (!fragment) return;
        fragment.addEventListener('ping', () => {
          heard++;
        });
        fragment.observeUsing({
          observe: t => targets.push(t),
          unobserve() {},
          disconnect() {},
        });
      };
      const content = (
        <p>
          <input id="field" />
        </p>
      );
      const app = (
        <main>
          <Fragment ref={attach}>
            {kind === 'Suspense' ? (
              <React.Suspense fallback={null}>{content}</React.Suspense>
            ) : (
              <React.Activity mode="visible">{content}</React.Activity>
            )}
          </Fragment>
        </main>
      );
      container.innerHTML = ReactDOMServer.renderToString(app);
      await act(() => {
        ReactDOMClient.hydrateRoot(container, app);
      });
      const field = document.getElementById('field');
      field.dispatchEvent(new window.Event('ping', {bubbles: true}));
      expect({heard, observed: targets.includes(field.parentElement)}).toEqual({
        heard: 1,
        observed: true,
      });
    });
  }

  it('#38389 a portal with a node that settles later can be replayed', async () => {
    const Theme = React.createContext('default');
    const target = document.createElement('div');
    const recovered = [];
    function Outside() {
      return <p id="outside">{String(React.useContext(Theme))}</p>;
    }
    let setLate;
    function App() {
      const [late, set] = React.useState(null);
      setLate = set;
      return (
        <>
          <Theme.Provider value="outer">
            <Theme.Provider value="inner">
              {late && ReactDOM.createPortal(late, target)}
            </Theme.Provider>
          </Theme.Provider>
          <Outside />
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container, {
      onRecoverableError: e => recovered.push(e.cause && e.cause.message),
    });
    await act(() => root.render(<App />));
    await act(async () => {
      React.startTransition(() => setLate(Promise.resolve(<b>content</b>)));
    });
    expect(target.textContent).toBe('content');
    expect(recovered).toEqual([]);
    expect(container.querySelector('#outside').textContent).toBe('default');
  });

  it('#38481 a portal can be updated to 0', async () => {
    const target = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(ReactDOM.createPortal(1, target)));
    await act(() => root.render(ReactDOM.createPortal(0, target)));
    expect(target.textContent).toBe('0');
  });

  it('#38478 events on foreign nodes in a hydrated boundary are not swallowed', async () => {
    let clicks = 0;
    const app = (
      <button id="b" onClick={() => clicks++}>
        <React.Suspense fallback={null}>Submit</React.Suspense>
      </button>
    );
    container.innerHTML = ReactDOMServer.renderToString(app);
    await act(() => {
      ReactDOMClient.hydrateRoot(container, app);
    });
    const button = container.querySelector('#b');
    const text = Array.from(button.childNodes).find(n => n.nodeType === 3);
    const font = document.createElement('font');
    font.textContent = 'Soumettre';
    button.replaceChild(font, text);
    font.dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
    font.dispatchEvent(new window.MouseEvent('click', {bubbles: true}));
    expect(clicks).toBe(2);
  });

  it('#37866 no duplicate name warning after the name changed', async () => {
    const root = ReactDOMClient.createRoot(container);
    const VT = React.ViewTransition;
    if (VT === undefined) {
      // Not in www without the flag. Run it with -r=experimental.
      return;
    }
    const App = ({active, other}) => (
      <>
        <VT name={active ? 'cover' : undefined}>
          <i />
        </VT>
        {other && (
          <VT name="cover">
            <b />
          </VT>
        )}
      </>
    );
    await act(() => root.render(<App active={true} other={false} />));
    await act(() => root.render(<App active={false} other={false} />));
    await act(() => root.render(<App active={false} other={true} />));
  });

  it('#36229 only the changed input is written to', async () => {
    const Input = ({value}) => (
      <input type="text" name="n" value={value} readOnly={true} />
    );
    const root = ReactDOMClient.createRoot(container);
    const render = values =>
      act(() =>
        root.render(
          values.map((value, i) => (
            <Input key={i} value={value} />
          )),
        ),
      );
    await render(['a', 'b', 'c', 'd', 'e']);
    const written = new Set();
    const inputs = Array.from(container.querySelectorAll('input'));
    inputs.forEach((input, i) => {
      for (const prop of ['type', 'name', 'defaultValue', 'value', 'checked']) {
        const d = (function find(o) {
          return Object.getOwnPropertyDescriptor(o, prop) || find(Object.getPrototypeOf(o));
        })(input);
        Object.defineProperty(input, prop, {
          configurable: true,
          get() {
            return d.get.call(this);
          },
          set(v) {
            written.add(i);
            d.set.call(this, v);
          },
        });
      }
    });
    await render(['a', 'b', 'x', 'd', 'e']);
    expect(Array.from(written)).toEqual([2]);
  });

  function moved(from, to) {
    const root = ReactDOMClient.createRoot(container);
    const render = items =>
      act(() =>
        root.render(
          items.map(id =>
            id === 'frame' ? <iframe key={id} /> : <p key={id}>{id}</p>,
          ),
        ),
      );
    return (async () => {
      await render(from);
      const records = [];
      const observer = new window.MutationObserver(r => {
        records.push(...r);
      });
      observer.observe(container, {childList: true});
      await render(to);
      const result = records
        .concat(observer.takeRecords())
        .filter(r => r.addedNodes.length)
        .map(r => r.addedNodes[0].textContent || 'frame');
      expect(
        Array.from(container.childNodes).map(n => n.textContent || 'frame'),
      ).toEqual(to);
      return result;
    })();
  }

  it('#858 #18752 an iframe that goes down by one stays', async () => {
    expect(await moved(['a', 'frame', 'b'], ['a', 'b', 'frame'])).toEqual(['b']);
  });

  it('#858 an iframe that goes from the start to the end stays', async () => {
    expect(
      await moved(['frame', 'a', 'b', 'c'], ['a', 'b', 'c', 'frame']),
    ).not.toContain('frame');
  });

  it('#27236 #27044 moving a later item to the top only moves that one', async () => {
    const items = ['0', '1', '2', '3', '4', '5', '6', '7', '8'];
    expect(
      await moved(items, ['6', '0', '1', '2', '3', '4', '5', '7', '8']),
    ).toEqual(['6']);
  });
});

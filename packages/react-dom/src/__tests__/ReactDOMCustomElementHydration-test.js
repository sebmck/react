/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// https://github.com/react/react/issues/35446
describe('ReactDOMCustomElementHydration', () => {
  let React;
  let ReactDOMClient;
  let ReactDOMServer;
  let act;
  let container;
  let log;
  let nextTag = 0;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server.browser');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);
    log = [];
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function getTag() {
    return 'hydrated-element-' + nextTag++;
  }

  // Defines an element that logs every property that's set.
  function define(names, tag = getTag()) {
    class LoggedElement extends HTMLElement {}
    names.forEach(name => {
      Object.defineProperty(LoggedElement.prototype, name, {
        configurable: true,
        get() {
          return this['_' + name];
        },
        set(value) {
          log.push([this.id, name, value]);
          this['_' + name] = value;
        },
      });
    });
    customElements.define(tag, LoggedElement);
    return tag;
  }

  async function mount(element) {
    log = [];
    const node = document.createElement('div');
    document.body.appendChild(node);
    const root = ReactDOMClient.createRoot(node, {onCaughtError() {}});
    await act(() => root.render(element));
    const result = log;
    await act(() => root.unmount());
    document.body.removeChild(node);
    log = [];
    return result;
  }

  async function hydrate(element) {
    container.innerHTML = ReactDOMServer.renderToString(element);
    log = [];
    let root;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, element, {
        onCaughtError() {},
        onRecoverableError(error) {
          throw error;
        },
      });
    });
    return root;
  }

  it('sets what is not in the HTML, in the same order as when mounting', async () => {
    const names = 'object method symbol yes no nothing count big'.split(' ');
    const Tag = define(names);
    const props = {
      object: {},
      count: 5,
      method() {},
      big: BigInt(7),
      symbol: Symbol('symbol'),
      yes: true,
      nothing: null,
      no: false,
    };
    const element = <Tag id="a" {...props} />;
    const mounted = await mount(element);
    expect(mounted.length).toBe(8);

    const root = await hydrate(element);
    expect(log).toEqual(mounted);
    const node = container.firstChild;
    const html = node.outerHTML;

    log = [];
    await act(() => root.render(<Tag id="a" {...props} count={6} />));
    expect(log).toEqual([['a', 'count', 6]]);
    expect(node.outerHTML).toBe(html);
  });

  it('does not turn null into text for a property that every element has', async () => {
    const Tag = define(['own', 'version']);
    await hydrate(
      <Tag
        id={null}
        title={null}
        lang={null}
        dir={null}
        draggable={null}
        own={null}
        version={null}
      />,
    );
    expect(container.firstChild.getAttributeNames()).toEqual([]);
    expect(log).toEqual([
      ['', 'own', null],
      ['', 'version', null],
    ]);
  });

  it('only sets false for a property that every element has if it is a boolean', async () => {
    const Tag = define(['own']);
    await hydrate(
      <Tag
        id={false}
        title={false}
        tabIndex={false}
        draggable={false}
        own={false}
      />,
    );
    const node = container.firstChild;
    expect(node.getAttributeNames()).toEqual(['draggable']);
    expect(node.getAttribute('draggable')).toBe('false');
    expect(log).toEqual([['', 'own', false]]);
  });

  it('does not set what the element read from its attributes', async () => {
    const Tag = getTag();
    const element = <Tag label="text" count={5} open={true} other={{}} />;
    container.innerHTML = ReactDOMServer.renderToString(element);
    define(['label', 'count', 'open', 'other'], Tag);
    const node = container.firstChild;
    node.label = node.getAttribute('label');
    node.count = +node.getAttribute('count');
    node.open = node.hasAttribute('open');

    log = [];
    await act(() => {
      ReactDOMClient.hydrateRoot(container, element);
    });
    expect(log).toEqual([['', 'other', element.props.other]]);
  });

  it('sets properties before all refs and effects, and those of children first', async () => {
    const Tag = define(['data']);
    function Child({name}) {
      const read = phase => () => {
        const parent = document.getElementById('outer');
        log.push([name, phase, parent !== null && parent.data]);
      };
      React.useInsertionEffect(read('insertion effect'), []);
      React.useLayoutEffect(read('layout effect'), []);
      return <i ref={React.useCallback(() => read('ref')(), [])} />;
    }
    const root = await hydrate(
      <div>
        <Child name="before" />
        <Tag id="outer" data={1n}>
          <Child name="inside" />
          <Tag id="inner" data={2n} />
        </Tag>
      </div>,
    );
    expect(log.slice(0, 2)).toEqual([
      ['inner', 'data', 2n],
      ['outer', 'data', 1n],
    ]);
    const effects = log.slice(2);
    expect(effects.length).toBe(6);
    effects.forEach(([, , data]) => expect(data).toBe(1n));
    log = [];
    await act(() => root.unmount());
  });

  it('adds the listeners for custom events in the order of the props', async () => {
    const Tag = getTag();
    customElements.define(
      Tag,
      class extends HTMLElement {
        set data(value) {
          this.dispatchEvent(new CustomEvent('ready', {detail: value}));
        }
      },
    );
    const onReady = event => log.push(event.detail);
    const before = <Tag onready={onReady} data={{}} />;
    expect(await mount(before)).toEqual([before.props.data]);
    const root = await hydrate(before);
    expect(log).toEqual([before.props.data]);
    await act(() => root.unmount());

    const after = <Tag data={{}} onready={onReady} />;
    expect(await mount(after)).toEqual([]);
    await hydrate(after);
    expect(log).toEqual([]);
  });

  it('updates the state if a property calls a handler', async () => {
    const Tag = getTag();
    customElements.define(
      Tag,
      class extends HTMLElement {
        set data(value) {
          this.dispatchEvent(new CustomEvent('ready'));
        }
      },
    );
    const data = {};
    function App() {
      const [isReady, setReady] = React.useState(false);
      return (
        <Tag onready={() => setReady(true)} data={data}>
          {isReady ? 'ready' : 'waiting'}
        </Tag>
      );
    }
    await hydrate(<App />);
    expect(container.textContent).toBe('ready');
  });

  it('leaves an element alone that is not defined yet', async () => {
    const Tag = getTag();
    const data = {};
    const root = await hydrate(<Tag data={data} no={false} count={1} />);
    const node = container.firstChild;
    expect(node.getAttributeNames()).toEqual(['count']);

    define(['data'], Tag);
    expect(node.data).toBe(undefined);
    const next = {};
    await act(() => root.render(<Tag data={next} no={false} count={1} />));
    expect(node.data).toBe(next);
  });

  it('sets the properties of a boundary that hydrates later', async () => {
    const Tag = define(['data']);
    let resolve;
    let promise = null;
    function Lazy({children}) {
      if (promise !== null) {
        React.use(promise);
      }
      return children;
    }
    const App = () => (
      <div>
        <Tag id="shell" data={1n} />
        <React.Suspense fallback="loading">
          <Lazy>
            <Tag id="late" data={2n} />
          </Lazy>
        </React.Suspense>
      </div>
    );
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    const late = container.querySelector('#late');
    promise = new Promise(r => (resolve = r));
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    expect(log).toEqual([['shell', 'data', 1n]]);
    await act(() => resolve());
    expect(log).toEqual([
      ['shell', 'data', 1n],
      ['late', 'data', 2n],
    ]);
    expect(container.querySelector('#late')).toBe(late);
  });

  ['Suspense', 'Activity'].forEach(kind => {
    it(`finishes elements that hydrate inside of a hidden ${kind}`, async () => {
      const Tag = define(['data']);
      const promises = {};
      function Wait({name}) {
        if (promises[name] !== undefined) {
          React.use(promises[name].promise);
        }
        return null;
      }
      function suspend(name) {
        const entry = (promises[name] = {});
        entry.promise = new Promise(r => (entry.resolve = r));
      }
      function Hideable({isHidden, children}) {
        return kind === 'Activity' ? (
          <React.Activity mode={isHidden ? 'hidden' : 'visible'}>
            {children}
          </React.Activity>
        ) : (
          <React.Suspense fallback="loading">
            {isHidden && <Wait name="outer" />}
            {children}
          </React.Suspense>
        );
      }
      const changes = [];
      // It has to be the same element, or the boundary would render on the client.
      const content = (
        <div>
          <React.Suspense fallback="loading">
            <Wait name="inner" />
            <Tag id="inside" data={1n} />
            <input
              defaultValue="server"
              onChange={event => changes.push(event.target.value)}
            />
          </React.Suspense>
        </div>
      );
      const App = ({isHidden}) => (
        <Hideable isHidden={isHidden}>{content}</Hideable>
      );
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      const node = container.querySelector(Tag);
      container.querySelector('input').value = 'typed';

      suspend('inner');
      let root;
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, <App />);
      });
      suspend('outer');
      await act(() => root.render(<App isHidden={true} />));
      expect(container.querySelector('div').style.display).toBe('none');
      expect(log).toEqual([]);

      await act(() => promises.inner.resolve());
      await act(() => {
        promises.outer.resolve();
        root.render(<App isHidden={kind === 'Suspense'} />);
      });
      expect(container.querySelector('div').style.display).toBe('');
      expect(container.querySelector(Tag)).toBe(node);
      expect(log).toEqual([['inside', 'data', 1n]]);
      expect(changes).toEqual(['typed']);
    });
  });

  ['getter', 'setter'].forEach(kind => {
    it(`shows the error boundary if a ${kind} throws, like when mounting`, async () => {
      const Tag = define(['after']);
      Object.defineProperty(
        customElements.get(Tag).prototype,
        'data',
        kind === 'getter'
          ? {get: () => 1}
          : {
              set() {
                throw new Error('setter');
              },
            },
      );
      class Boundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          return this.state.error !== null ? (
            <p>{this.state.error.name}</p>
          ) : (
            this.props.children
          );
        }
      }
      const element = (
        <Boundary>
          <Tag data={{}} after={{}} />
        </Boundary>
      );
      expect(await mount(element)).toEqual([]);
      await hydrate(element);
      expect(log).toEqual([]);
      expect(container.innerHTML).toBe(
        kind === 'getter' ? '<p>TypeError</p>' : '<p>Error</p>',
      );
    });
  });

  it('works if a setter changes the elements around it', async () => {
    const Tag = getTag();
    customElements.define(
      Tag,
      class extends HTMLElement {
        set data(value) {
          this._data = value;
          this.prepend(document.createElement('b'));
          if (this.parentNode) {
            this.parentNode.insertBefore(document.createElement('hr'), this);
            this.parentNode.append(document.createElement('hr'));
          }
        }
        get data() {
          return this._data;
        }
      },
    );
    const onClick = jest.fn();
    const App = ({text}) => (
      <div>
        <Tag data={onClick}>
          <i>{text}</i>
        </Tag>
        <button onClick={onClick}>{text}</button>
      </div>
    );
    const root = await hydrate(<App text="a" />);
    expect(container.innerHTML).toBe(
      `<div><hr><${Tag}><b></b><i>a</i></${Tag}><button>a</button><hr></div>`,
    );
    await act(() => root.render(<App text="b" />));
    container.querySelector('button').click();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(container.querySelector('i').textContent).toBe('b');
    expect(container.querySelector('button').textContent).toBe('b');
  });
});

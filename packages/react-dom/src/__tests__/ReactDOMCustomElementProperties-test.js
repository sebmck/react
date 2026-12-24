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
describe('ReactDOMCustomElementProperties', () => {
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
    ReactDOMServer = require('react-dom/server');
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

  it('updates common attributes through custom property setters', async () => {
    const Tag = define(['title', 'lang', 'width']);
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<Tag title="One" lang="en" width={10} />));
    const node = container.firstChild;
    expect(node.title).toBe('One');
    expect(node.lang).toBe('en');
    expect(node.width).toBe(10);
    log = [];
    await act(() => root.render(<Tag title="Two" lang="en" width={0} />));
    expect(log).toEqual([
      ['', 'title', 'Two'],
      ['', 'width', 0],
    ]);
    expect(node.hasAttribute('title')).toBe(false);
    expect(node.hasAttribute('width')).toBe(false);
    await act(() => root.unmount());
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

  describe('if the element is defined later', () => {
    let root;

    async function mountIntoContainer(element) {
      log = [];
      root = ReactDOMClient.createRoot(container);
      await act(() => root.render(element));
    }

    async function defineLater(names, tag) {
      log = [];
      await act(() => define(names, tag));
    }

    const render = {
      async mounting(element) {
        await mountIntoContainer(element);
      },
      async hydrating(element) {
        root = await hydrate(element);
      },
    };

    ['mounting', 'hydrating'].forEach(kind => {
      it(`sets the newest properties once after ${kind}`, async () => {
        const Tag = getTag();
        const first = {};
        const second = {};
        const App = ({data}) => (
          <div>
            <Tag id="a" data-other="x" data={data} no={false} count={1}>
              <Tag id="b" data={data} />
            </Tag>
          </div>
        );
        await render[kind](<App data={first} />);
        await act(() => root.render(<App data={second} />));
        const node = container.querySelector('#a');

        await defineLater(['data', 'no', 'count'], Tag);
        expect(log).toEqual([
          ['b', 'data', second],
          ['a', 'data', second],
          ['a', 'no', false],
          ['a', 'count', 1],
        ]);
        expect(node.data).toBe(second);
        expect(node.getAttributeNames().sort()).toEqual([
          'count',
          'data-other',
          'id',
        ]);

        log = [];
        await act(() => root.render(<App data={first} />));
        expect(log).toEqual([
          ['b', 'data', first],
          ['a', 'data', first],
        ]);
      });
    });

    it('only sets what the element did not read from its attributes', async () => {
      const Tag = getTag();
      await mountIntoContainer(<Tag label="text" other="text" />);
      log = [];
      await act(() => {
        customElements.define(
          Tag,
          class extends HTMLElement {
            constructor() {
              super();
              this._label = this.getAttribute('label');
            }
            get label() {
              return this._label;
            }
            set label(value) {
              log.push(['label', value]);
            }
            set other(value) {
              log.push(['other', value]);
            }
          },
        );
      });
      expect(log).toEqual([['other', 'text']]);
    });

    it('asks once for each tag, also if there are many elements', async () => {
      const Tag = getTag();
      const whenDefined = jest.spyOn(customElements, 'whenDefined');
      await mountIntoContainer(
        Array.from({length: 1000}, (_, i) => <Tag key={i} data={i} />),
      );
      expect(whenDefined).toHaveBeenCalledTimes(1);
      whenDefined.mockRestore();
      await defineLater(['data'], Tag);
      expect(log.length).toBe(1000);

      // Now it's defined, so React sets it right away.
      log = [];
      await act(() => root.render(<Tag data="new" />));
      expect(log).toEqual([['', 'data', 'new']]);
    });

    it('ignores elements that were removed', async () => {
      const Tag = getTag();
      await mountIntoContainer(
        <div>
          <section>
            <Tag id="inside" data={{}} />
          </section>
          <Tag id="direct" data={{}} />
        </div>,
      );
      await act(() => root.render(<div />));
      await defineLater(['data'], Tag);
      expect(log).toEqual([]);
    });

    it('sets the properties of an element that is not on the page yet', async () => {
      const Tag = getTag();
      let resolve;
      const promise = new Promise(r => (resolve = r));
      const Pending = () => React.use(promise);
      const data = {};
      await mountIntoContainer(
        <React.Suspense fallback="loading">
          <Tag data={data} />
          <Pending />
        </React.Suspense>,
      );
      expect(container.textContent).toBe('loading');
      await defineLater(['data'], Tag);
      await act(() => resolve('ready'));
      expect(container.textContent).toBe('ready');
      expect(container.querySelector(Tag).data).toBe(data);
    });

    it('works in a shadow root', async () => {
      const Tag = getTag();
      const shadowRoot = container.attachShadow({mode: 'closed'});
      const data = {};
      await act(() => {
        ReactDOMClient.createRoot(shadowRoot).render(<Tag data={data} />);
      });
      await defineLater(['data'], Tag);
      expect(shadowRoot.firstChild.data).toBe(data);
    });

    it('does not set old props if a setter updates or removes the element', async () => {
      const ReactDOM = require('react-dom');
      const Tag = getTag();
      let update;
      function App() {
        const [data, setData] = React.useState('old');
        update = setData;
        return data === null ? null : (
          <Tag first={1} data={data} last={1} never={1} ref={() => {}} />
        );
      }
      await mountIntoContainer(<App />);
      const node = container.firstChild;
      log = [];
      await act(() => {
        const names = ['first', 'data', 'last', 'never', 'ref'];
        class UpdatingElement extends HTMLElement {}
        names.forEach(name => {
          Object.defineProperty(UpdatingElement.prototype, name, {
            get() {
              return this['_' + name];
            },
            set(value) {
              log.push([name, value]);
              this['_' + name] = value;
              if (name === 'first') {
                ReactDOM.flushSync(() => update('new'));
              } else if (name === 'last') {
                ReactDOM.flushSync(() => update(null));
              }
            },
          });
        });
        customElements.define(Tag, UpdatingElement);
      });
      expect(node.data).toBe('new');
      expect(log).toEqual([
        ['first', 1],
        ['data', 'new'],
        ['last', 1],
      ]);
      expect(container.firstChild).toBe(null);
    });

    it('reports an error of a setter and goes on with the next element', async () => {
      const Tag = getTag();
      await mountIntoContainer([
        <Tag key="a" id="a" data={1} />,
        <Tag key="b" id="b" data={2} />,
      ]);
      log = [];
      await expect(
        act(() => {
          customElements.define(
            Tag,
            class extends HTMLElement {
              set data(value) {
                log.push([this.id, value]);
                if (value === 1) {
                  throw new Error('setter');
                }
              }
            },
          );
        }),
      ).rejects.toThrow('setter');
      expect(log).toEqual([
        ['a', 1],
        ['b', 2],
      ]);
      expect(container.childNodes.length).toBe(2);
    });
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

  it('#34663: sets the attribute if a property has no setter', async () => {
    const Tag = define(['after']);
    Object.defineProperty(customElements.get(Tag).prototype, 'form', {
      get() {
        return document.getElementById(this.getAttribute('form'));
      },
    });
    const App = ({form}) => (
      <div>
        <form id="one" />
        <form id="two" />
        <Tag form={form} after={1n} />
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App form="one" />));
    const node = container.querySelector(Tag);
    expect(node.getAttribute('form')).toBe('one');
    expect(log).toEqual([['', 'after', 1n]]);

    await act(() => root.render(<App form="two" />));
    expect(node.getAttribute('form')).toBe('two');
    await act(() => root.render(<App form={null} />));
    expect(node.hasAttribute('form')).toBe(false);
  });

  it('shows the error boundary if a setter throws, like when mounting', async () => {
    const Tag = define(['after']);
    Object.defineProperty(customElements.get(Tag).prototype, 'data', {
      set() {
        throw new Error('setter');
      },
    });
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
    expect(container.innerHTML).toBe('<p>Error</p>');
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

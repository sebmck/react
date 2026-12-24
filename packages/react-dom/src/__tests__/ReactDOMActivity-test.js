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
let Scheduler;
let act;
let Activity;
let useState;
let useLayoutEffect;
let assertLog;
let Suspense;

describe('ReactDOMActivity', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    Scheduler = require('scheduler/unstable_mock');
    Activity = React.Activity;
    useState = React.useState;
    Suspense = React.Suspense;
    useState = React.useState;
    useLayoutEffect = React.useLayoutEffect;
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  it('shows a page that changes in the same update', async () => {
    const log = text => () => {
      Scheduler.log(text);
      return () => Scheduler.log(`clean up ${text}`);
    };
    const Item = ({name, version}) => {
      useLayoutEffect(log(`layout ${name}`), []);
      React.useEffect(log(`effect ${name}`), []);
      return <i ref={log(`ref ${name}`)}>{`${name}${version} `}</i>;
    };
    const Same = React.memo(() => <Item name="same" version={0} />);
    class Counter extends React.Component {
      state = {count: 0};
      componentDidMount() {
        Scheduler.log('did mount');
      }
      componentDidUpdate() {
        Scheduler.log('did update');
      }
      render() {
        counter = this;
        return <b>{this.state.count}</b>;
      }
    }
    let counter;
    const Page = ({version}) => (
      <div>
        <Item name="changes" version={version} />
        <section>
          {version > 0 ? <input autoFocus={true} onFocus={onFocus} /> : null}
          <Same />
        </section>
        <Counter />
      </div>
    );
    const onFocus = () => Scheduler.log('focus');
    const root = ReactDOMClient.createRoot(container);
    const render = (mode, version) =>
      root.render(
        <Activity mode={mode}>
          <Page version={version} />
        </Activity>,
      );
    await act(() => render('visible', 0));
    Scheduler.unstable_clearLog();
    ReactDOM.flushSync(() => render('hidden', 0));
    Scheduler.unstable_clearLog();

    ReactDOM.flushSync(() => {
      render('visible', 1);
      counter.setState({count: 1}, () => Scheduler.log('callback'));
    });
    assertLog([
      'ref changes',
      'layout changes',
      'focus',
      'ref same',
      'layout same',
      'did mount',
      'callback',
      'effect changes',
      'effect same',
    ]);
    expect(container.textContent).toBe('changes1 same0 1');

    // The input isn't new anymore.
    document.activeElement.blur();
    ReactDOM.flushSync(() => render('hidden', 1));
    ReactDOM.flushSync(() => render('visible', 2));
    expect(document.activeElement).toBe(document.body);
    expect(container.textContent).toBe('changes2 same0 1');
    Scheduler.unstable_clearLog();
  });

  it('attaches the refs of what belongs into the head again when it shows again', async () => {
    const refs = [];
    const ref = element => {
      refs.push(element === null ? null : element.nodeName);
    };
    const root = ReactDOMClient.createRoot(container);
    const render = mode =>
      act(() =>
        root.render(
          <Activity mode={mode}>
            <meta name="first" content="a" ref={ref} />
          </Activity>,
        ),
      );
    await render('visible');
    expect(refs).toEqual(['META']);
    await render('hidden');
    expect(refs).toEqual(['META', null]);
    await render('visible');
    expect(refs).toEqual(['META', null, 'META']);
    await act(() => root.unmount());
  });

  function Text(props) {
    Scheduler.log(props.text);
    return <span prop={props.text}>{props.children}</span>;
  }

  it(
    'hiding an Activity boundary also hides the direct children of any ' +
      'portals it contains, regardless of how deeply nested they are',
    async () => {
      const portalContainer = document.createElement('div');

      let setShow;
      function Accordion({children}) {
        const [shouldShow, _setShow] = useState(true);
        setShow = _setShow;
        return (
          <Activity mode={shouldShow ? 'visible' : 'hidden'}>
            {children}
          </Activity>
        );
      }

      function App() {
        return (
          <Accordion>
            <div>
              {ReactDOM.createPortal(
                <div>Portal contents</div>,
                portalContainer,
              )}
            </div>
          </Accordion>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      expect(container.innerHTML).toBe('<div></div>');
      expect(portalContainer.innerHTML).toBe('<div>Portal contents</div>');

      // Hide the Activity boundary. Not only are the nearest DOM elements hidden,
      // but also the children of the nested portal contained within it.
      await act(() => setShow(false));
      expect(container.innerHTML).toBe('<div style="display: none;"></div>');
      expect(portalContainer.innerHTML).toBe(
        '<div style="display: none;">Portal contents</div>',
      );
    },
  );

  it(
    'revealing an Activity boundary inside a portal does not reveal the ' +
      'portal contents if has a hidden Activity parent',
    async () => {
      const portalContainer = document.createElement('div');

      let setShow;
      function Accordion({children}) {
        const [shouldShow, _setShow] = useState(false);
        setShow = _setShow;
        return (
          <Activity mode={shouldShow ? 'visible' : 'hidden'}>
            {children}
          </Activity>
        );
      }

      function App() {
        return (
          <Activity mode="hidden">
            <div>
              {ReactDOM.createPortal(
                <Accordion>
                  <div>Portal contents</div>
                </Accordion>,
                portalContainer,
              )}
            </div>
          </Activity>
        );
      }

      // Start with both boundaries hidden.
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      expect(container.innerHTML).toBe('<div style="display: none;"></div>');
      expect(portalContainer.innerHTML).toBe(
        '<div style="display: none;">Portal contents</div>',
      );

      // Reveal the inner Activity boundary. It should not reveal its children,
      // because there's a parent Activity boundary that is still hidden.
      await act(() => setShow(true));
      expect(container.innerHTML).toBe('<div style="display: none;"></div>');
      expect(portalContainer.innerHTML).toBe(
        '<div style="display: none;">Portal contents</div>',
      );
    },
  );

  it('hides new portals added to an already hidden tree', async () => {
    function Child() {
      return <Text text="Child" />;
    }

    const portalContainer = document.createElement('div');

    function Portal({children}) {
      return <div>{ReactDOM.createPortal(children, portalContainer)}</div>;
    }

    const root = ReactDOMClient.createRoot(container);
    // Mount hidden tree.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Text text="Parent" />
        </Activity>,
      );
    });
    assertLog(['Parent']);
    expect(container.innerHTML).toBe(
      '<span prop="Parent" style="display: none;"></span>',
    );
    expect(portalContainer.innerHTML).toBe('');

    // Add a portal inside the hidden tree.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Text text="Parent" />
          <Portal>
            <Child />
          </Portal>
        </Activity>,
      );
    });
    assertLog(['Parent', 'Child']);
    expect(container.innerHTML).toBe(
      '<span prop="Parent" style="display: none;"></span><div style="display: none;"></div>',
    );
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style="display: none;"></span>',
    );

    // Now reveal it.
    await act(() => {
      root.render(
        <Activity mode="visible">
          <Text text="Parent" />
          <Portal>
            <Child />
          </Portal>
        </Activity>,
      );
    });

    assertLog(['Parent', 'Child']);
    expect(container.innerHTML).toBe(
      '<span prop="Parent" style=""></span><div style=""></div>',
    );
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style=""></span>',
    );
  });

  it('hides new insertions inside an already hidden portal', async () => {
    function Child({text}) {
      useLayoutEffect(() => {
        Scheduler.log(`Mount layout ${text}`);
        return () => {
          Scheduler.log(`Unmount layout ${text}`);
        };
      }, [text]);
      return <Text text={text} />;
    }

    const portalContainer = document.createElement('div');

    function Portal({children}) {
      return <div>{ReactDOM.createPortal(children, portalContainer)}</div>;
    }

    const root = ReactDOMClient.createRoot(container);
    // Mount hidden tree.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Portal>
            <Child text="A" />
          </Portal>
        </Activity>,
      );
    });
    assertLog(['A']);
    expect(container.innerHTML).toBe('<div style="display: none;"></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="A" style="display: none;"></span>',
    );

    // Add a node inside the hidden portal.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Portal>
            <Child text="A" />
            <Child text="B" />
          </Portal>
        </Activity>,
      );
    });
    assertLog(['A', 'B']);
    expect(container.innerHTML).toBe('<div style="display: none;"></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="A" style="display: none;"></span><span prop="B" style="display: none;"></span>',
    );

    // Now reveal it.
    await act(() => {
      root.render(
        <Activity mode="visible">
          <Portal>
            <Child text="A" />
            <Child text="B" />
          </Portal>
        </Activity>,
      );
    });

    assertLog(['A', 'B', 'Mount layout A', 'Mount layout B']);
    expect(container.innerHTML).toBe('<div style=""></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="A" style=""></span><span prop="B" style=""></span>',
    );
  });

  it('reveal an inner Suspense boundary without revealing an outer Activity on the same host child', async () => {
    const promise = new Promise(() => {});

    function Child({showInner}) {
      useLayoutEffect(() => {
        Scheduler.log('Mount layout');
        return () => {
          Scheduler.log('Unmount layout');
        };
      }, []);
      return (
        <>
          {showInner ? null : promise}
          <Text text="Child" />
        </>
      );
    }

    const portalContainer = document.createElement('div');

    function Portal({children}) {
      return <div>{ReactDOM.createPortal(children, portalContainer)}</div>;
    }

    const root = ReactDOMClient.createRoot(container);

    // Prerender the whole tree.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Portal>
            <Suspense name="Inner" fallback={<span>Loading</span>}>
              <Child showInner={true} />
            </Suspense>
          </Portal>
        </Activity>,
      );
    });

    assertLog(['Child']);
    expect(container.innerHTML).toBe('<div style="display: none;"></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style="display: none;"></span>',
    );

    // Re-suspend the inner.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Portal>
            <Suspense name="Inner" fallback={<span>Loading</span>}>
              <Child showInner={false} />
            </Suspense>
          </Portal>
        </Activity>,
      );
    });
    assertLog([]);
    expect(container.innerHTML).toBe('<div style="display: none;"></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style="display: none;"></span><span style="display: none;">Loading</span>',
    );

    // Toggle to visible while suspended.
    await act(() => {
      root.render(
        <Activity mode="visible">
          <Portal>
            <Suspense name="Inner" fallback={<span>Loading</span>}>
              <Child showInner={false} />
            </Suspense>
          </Portal>
        </Activity>,
      );
    });
    assertLog([]);
    expect(container.innerHTML).toBe('<div style=""></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style="display: none;"></span><span style="">Loading</span>',
    );

    // Now reveal.
    await act(() => {
      root.render(
        <Activity mode="visible">
          <Portal>
            <Suspense name="Inner" fallback={<span>Loading</span>}>
              <Child showInner={true} />
            </Suspense>
          </Portal>
        </Activity>,
      );
    });
    assertLog(['Child', 'Mount layout']);
    expect(container.innerHTML).toBe('<div style=""></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style=""></span>',
    );
  });

  it('mounts/unmounts layout effects in portal when visibility changes (starting visible)', async () => {
    function Child() {
      useLayoutEffect(() => {
        Scheduler.log('Mount layout');
        return () => {
          Scheduler.log('Unmount layout');
        };
      }, []);
      return <Text text="Child" />;
    }

    const portalContainer = document.createElement('div');

    function Portal({children}) {
      return <div>{ReactDOM.createPortal(children, portalContainer)}</div>;
    }

    const root = ReactDOMClient.createRoot(container);
    // Mount visible tree.
    await act(() => {
      root.render(
        <Activity mode="visible">
          <Portal>
            <Child />
          </Portal>
        </Activity>,
      );
    });
    assertLog(['Child', 'Mount layout']);
    expect(container.innerHTML).toBe('<div></div>');
    expect(portalContainer.innerHTML).toBe('<span prop="Child"></span>');

    // Hide the tree. The layout effect is unmounted.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Portal>
            <Child />
          </Portal>
        </Activity>,
      );
    });
    assertLog(['Unmount layout', 'Child']);
    expect(container.innerHTML).toBe('<div style="display: none;"></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style="display: none;"></span>',
    );
  });

  it('mounts/unmounts layout effects in portal when visibility changes (starting hidden)', async () => {
    function Child() {
      useLayoutEffect(() => {
        Scheduler.log('Mount layout');
        return () => {
          Scheduler.log('Unmount layout');
        };
      }, []);
      return <Text text="Child" />;
    }

    const portalContainer = document.createElement('div');

    function Portal({children}) {
      return <div>{ReactDOM.createPortal(children, portalContainer)}</div>;
    }

    const root = ReactDOMClient.createRoot(container);
    // Mount hidden tree.
    await act(() => {
      root.render(
        <Activity mode="hidden">
          <Portal>
            <Child />
          </Portal>
        </Activity>,
      );
    });
    // No layout effect.
    assertLog(['Child']);
    expect(container.innerHTML).toBe('<div style="display: none;"></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style="display: none;"></span>',
    );

    // Unhide the tree. The layout effect is mounted.
    await act(() => {
      root.render(
        <Activity mode="visible">
          <Portal>
            <Child />
          </Portal>
        </Activity>,
      );
    });
    assertLog(['Child', 'Mount layout']);
    expect(container.innerHTML).toBe('<div style=""></div>');
    expect(portalContainer.innerHTML).toBe(
      '<span prop="Child" style=""></span>',
    );
  });

  describe('hidden content that stays the same while its parent renders', () => {
    let ThemeContext;
    let setCount;
    let root;

    beforeEach(() => {
      ThemeContext = React.createContext('a');
      root = ReactDOMClient.createRoot(container);
    });

    function Hidden({data}) {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      if (data) {
        React.use(data);
      }
      const theme = React.useContext(ThemeContext);
      return `${theme}${count}`;
    }

    function App({count, theme = 'a', mode = 'hidden', content}) {
      return (
        <ThemeContext value={theme}>
          <b>{count}</b>
          <Activity mode={mode}>{content}</Activity>
        </ThemeContext>
      );
    }

    it('still updates it', async () => {
      const content = [
        <p key="p">
          <Hidden />
        </p>,
      ];
      const page = (count, text) =>
        `<b>${count}</b><p style="display: none;">${text}</p>`;
      await act(() => root.render(<App count={0} content={content} />));
      expect(container.innerHTML).toBe(page(0, 'a0'));
      // Its own state, in the same event and in another one.
      await act(() => {
        root.render(<App count={1} content={content} />);
        setCount(1);
      });
      expect(container.innerHTML).toBe(page(1, 'a1'));
      await act(() => {
        setCount(2);
        React.startTransition(() =>
          root.render(<App count={2} content={content} />),
        );
      });
      expect(container.innerHTML).toBe(page(2, 'a2'));
      // A context.
      await act(() =>
        root.render(<App count={3} content={content} theme="b" />),
      );
      expect(container.innerHTML).toBe(page(3, 'b2'));
      // The app changed the array.
      content[0] = (
        <p key="p">
          <Hidden /> new
        </p>
      );
      await act(() =>
        root.render(<App count={4} content={content} theme="b" />),
      );
      expect(container.innerHTML).toBe(page(4, 'b2 new'));
    });

    it('still requests the rest of its data', async () => {
      const requested = [];
      const resolve = {};
      const data = {};
      function Read({name, children = null}) {
        if (data[name] === undefined) {
          requested.push(name);
          data[name] = new Promise(_resolve => {
            resolve[name] = _resolve;
          });
        }
        React.use(data[name]);
        return children;
      }
      const content = (
        <p>
          <Suspense fallback="Loading">
            <Read name="first">
              <Read name="behind the first" />
            </Read>
          </Suspense>
          <Read name="other" />
        </p>
      );
      await act(() => root.render(<App count={0} content={content} />));
      await act(() => resolve.first());
      expect(requested).toEqual(['first', 'other']);
      // It still waits for the other one, but it can go on with the first.
      await act(() => root.render(<App count={1} content={content} />));
      expect(requested).toEqual(['first', 'other', 'behind the first']);
    });

    it('still renders it if that is not done yet', async () => {
      let resolve;
      const data = new Promise(_resolve => {
        resolve = _resolve;
      });
      const content = (
        <p>
          <Hidden data={data} />
        </p>
      );
      // The parent renders before React gets to what's hidden.
      for (let i = 0; i < 3; i++) {
        ReactDOM.flushSync(() =>
          root.render(<App count={i} content={content} />),
        );
      }
      await act(() => {});
      expect(container.innerHTML).toBe('<b>2</b>');
      // It waits for data.
      await act(() => root.render(<App count={3} content={content} />));
      expect(container.innerHTML).toBe('<b>3</b>');
      await act(() => resolve());
      expect(container.innerHTML).toBe(
        '<b>3</b><p style="display: none;">a0</p>',
      );
    });
  });

  it('hides what is in a document made of plain objects', async () => {
    // React Aria renders the items of its lists into one of these.
    class FakeNode {
      constructor(ownerDocument, nodeType) {
        this.ownerDocument = ownerDocument || this;
        this.nodeType = nodeType;
        this.children = [];
        this.isHidden = false;
        this.parentNode = null;
      }
      createElement() {
        return new FakeNode(this, 8);
      }
      appendChild(child) {
        this.children.push(child);
        child.parentNode = this;
      }
      insertBefore(child) {
        this.appendChild(child);
      }
      removeChild(child) {
        this.children.splice(this.children.indexOf(child), 1);
      }
      contains() {
        return false;
      }
      setAttribute() {}
      addEventListener() {}
      get style() {
        const node = this;
        return {
          get display() {
            return node.isHidden ? 'none' : '';
          },
          set display(value) {
            node.isHidden = value === 'none';
          },
        };
      }
    }
    const fakeDocument = new FakeNode(null, 11);
    const App = ({mode}) => (
      <Activity mode={mode}>
        {ReactDOM.createPortal(<div />, fakeDocument)}
      </Activity>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App mode="visible" />));
    expect(fakeDocument.children.map(it => it.isHidden)).toEqual([false]);
    await act(() => root.render(<App mode="hidden" />));
    expect(fakeDocument.children.map(it => it.isHidden)).toEqual([true]);
    await act(() => root.render(<App mode="visible" />));
    expect(fakeDocument.children.map(it => it.isHidden)).toEqual([false]);
  });

  // Trees without anything like this are skipped, so each kind has to say that it's there.
  it('finds everything that has effects deep inside of elements', async () => {
    class OnlyUnmount extends React.Component {
      componentWillUnmount() {
        Scheduler.log('class unmounts');
      }
      render() {
        return <i />;
      }
    }
    function Insertion() {
      React.useInsertionEffect(() => {
        return () => Scheduler.log('insertion unmounts');
      }, []);
      return <i />;
    }
    function Passive() {
      React.useEffect(() => {
        Scheduler.log('passive mounts');
        return () => Scheduler.log('passive unmounts');
      }, []);
      return <i />;
    }
    function ObservedNodes({children}) {
      const ref = React.useCallback(fragment => {
        if (fragment !== null) {
          fragment.addEventListener('click', () => Scheduler.log('click'));
        }
      }, []);
      return <React.Fragment ref={ref}>{children}</React.Fragment>;
    }
    const contents = {
      class: <OnlyUnmount />,
      insertion: <Insertion />,
      passive: <Passive />,
      ref: <i ref={node => Scheduler.log(node ? 'ref' : 'ref detached')} />,
      meta: <meta name="description" content="Something" />,
    };
    const Deep = ({children}) => (
      <main>
        <section>{children}</section>
      </main>
    );
    const App = ({mode, kind}) => (
      <Activity mode={mode}>
        <Deep>{kind && contents[kind]}</Deep>
      </Activity>
    );
    const getMeta = () => document.head.querySelectorAll('meta').length;
    const expected = {
      class: [[], ['class unmounts'], [], ['class unmounts']],
      insertion: [[], [], [], ['insertion unmounts']],
      passive: [
        ['passive mounts'],
        ['passive unmounts'],
        ['passive mounts'],
        ['passive unmounts'],
      ],
      ref: [['ref'], ['ref detached'], ['ref'], ['ref detached']],
      meta: [[], [], [], []],
    };
    for (const kind in contents) {
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App mode="visible" />));
      // Added later, so that only an update could tell its parents.
      await act(() => root.render(<App mode="visible" kind={kind} />));
      assertLog(expected[kind][0]);
      expect(getMeta()).toBe(kind === 'meta' ? 1 : 0);
      await act(() => root.render(<App mode="hidden" kind={kind} />));
      assertLog(expected[kind][1]);
      expect(getMeta()).toBe(0);
      await act(() => root.render(<App mode="visible" kind={kind} />));
      assertLog(expected[kind][2]);
      expect(getMeta()).toBe(kind === 'meta' ? 1 : 0);
      await act(() => root.unmount());
      assertLog(expected[kind][3]);
      expect(getMeta()).toBe(0);
    }

    const root = ReactDOMClient.createRoot(container);
    const Row = () => <b />;
    const AppWithFragment = ({mode}) => (
      <ObservedNodes>
        <Activity mode={mode}>
          <Row />
        </Activity>
      </ObservedNodes>
    );
    await act(() => root.render(<AppWithFragment mode="visible" />));
    const row = container.querySelector('b');
    row.click();
    assertLog(['click']);
    await act(() => root.render(<AppWithFragment mode="hidden" />));
    row.click();
    assertLog([]);
    await act(() => root.render(<AppWithFragment mode="visible" />));
    row.click();
    assertLog(['click']);
    await act(() => root.unmount());
  });

  it('does not run effects of what gets hidden inside of something hidden', async () => {
    function Effect() {
      React.useEffect(() => {
        Scheduler.log('mount');
        return () => Scheduler.log('unmount');
      }, []);
      return <i />;
    }
    const App = ({outer, inner, hasEffect}) => (
      <Activity mode={outer}>
        <main>
          <Activity mode={inner}>
            <section>{hasEffect && <Effect />}</section>
          </Activity>
        </main>
      </Activity>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App outer="visible" inner="visible" />));
    await act(() => root.render(<App outer="hidden" inner="visible" />));
    await act(() =>
      root.render(<App outer="hidden" inner="hidden" hasEffect={true} />),
    );
    assertLog([]);
    await act(() =>
      root.render(<App outer="visible" inner="hidden" hasEffect={true} />),
    );
    assertLog([]);
    await act(() =>
      root.render(<App outer="visible" inner="visible" hasEffect={true} />),
    );
    assertLog(['mount']);
    await act(() =>
      root.render(<App outer="hidden" inner="visible" hasEffect={true} />),
    );
    assertLog(['unmount']);
    await act(() => root.unmount());
    assertLog([]);
  });

  it('cleans up effects added before hiding and deleting a deferred tree', async () => {
    let setActive;
    const ref = node => {
      Scheduler.log(node ? 'attach' : 'detach');
    };

    function Child() {
      React.useInsertionEffect(() => {
        return () => Scheduler.log('delete');
      }, []);
      useLayoutEffect(() => {
        return () => Scheduler.log('layout');
      }, []);
      React.useEffect(() => {
        return () => Scheduler.log('passive');
      }, []);
      return <button ref={ref} />;
    }

    function Row() {
      const [active, set] = useState(false);
      setActive = set;
      return active ? <Child /> : null;
    }

    const root = ReactDOMClient.createRoot(container);
    const rows = (
      <>
        <span />
        <Row />
      </>
    );
    await act(() => root.render(<Activity mode="visible">{rows}</Activity>));
    await act(() => setActive(true));
    assertLog(['attach']);

    // Delete before the hidden render has a chance to visit the children.
    await act(() => {
      ReactDOM.flushSync(() => {
        root.render(<Activity mode="hidden">{rows}</Activity>);
      });
      assertLog(['layout', 'detach', 'passive']);
      ReactDOM.flushSync(() => root.render(null));
      assertLog(['delete']);
    });
    expect(container.innerHTML).toBe('');
  });

  it('deletes insertion effects in something hidden that waits to render again', async () => {
    function Insertion({value}) {
      Scheduler.log('render ' + value);
      React.useInsertionEffect(() => {
        return () => Scheduler.log('unmount');
      }, []);
      return <i />;
    }
    const App = ({value}) => (
      <div>
        {value !== null && (
          <main>
            <Activity mode="hidden">
              <Insertion value={value} />
            </Activity>
          </main>
        )}
      </div>
    );
    const {waitForPaint} = require('internal-test-utils');
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App value={1} />));
    assertLog(['render 1']);
    await act(async () => {
      root.render(<App value={2} />);
      await waitForPaint([]);
      ReactDOM.flushSync(() => root.render(<App value={null} />));
      assertLog(['unmount']);
    });
  });

  it('unmounts an error boundary that shows an error when it gets hidden', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      componentWillUnmount() {
        Scheduler.log('unmount');
      }
      render() {
        return this.state.error === null ? this.props.children : 'Error';
      }
    }
    const MaybeThrows = ({isBroken}) => {
      if (isBroken) {
        throw new Error('Broken');
      }
      return <i />;
    };
    // Its children change places, so that it finds out again what's in them.
    const Parent = ({isBroken}) => [
      isBroken && <b key="b" />,
      <Boundary key="a">
        <MaybeThrows isBroken={isBroken} />
      </Boundary>,
      !isBroken && <b key="b" />,
    ];
    const App = ({mode, isBroken}) => (
      <Activity mode={mode}>
        <main>
          <Parent isBroken={isBroken} />
        </main>
      </Activity>
    );
    const root = ReactDOMClient.createRoot(container, {onCaughtError() {}});
    await act(() => root.render(<App mode="visible" isBroken={false} />));
    await act(() => root.render(<App mode="visible" isBroken={true} />));
    expect(container.textContent).toBe('Error');
    assertLog([]);
    await act(() => root.render(<App mode="hidden" isBroken={true} />));
    assertLog(['unmount']);
  });

  // The server doesn't render what's hidden, so React hasn't rendered it either when the page
  // hydrates. It does that last, and people can use the page before.
  it.each(['urgent', 'normal', 'transition'])(
    'updates a page from a server before what is hidden in it has rendered, %s',
    async priority => {
      const ReactDOMServer = require('react-dom/server');
      const {waitForPaint} = require('internal-test-utils');
      let setCount;
      function App() {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return (
          <main>
            <b>{count}</b>
            <React.Activity mode="hidden">
              <p>hidden</p>
            </React.Activity>
          </main>
        );
      }
      const page = document.createElement('div');
      page.innerHTML = ReactDOMServer.renderToString(<App />);
      const errors = [];
      let root;
      await act(async () => {
        root = ReactDOMClient.hydrateRoot(page, <App />, {
          onUncaughtError: error => errors.push(error.message),
        });
        // Only up to the first commit.
        await waitForPaint([]);
        expect(page.querySelector('p')).toBe(null);
        const update = () => setCount(1);
        if (priority === 'urgent') {
          ReactDOM.flushSync(update);
        } else if (priority === 'normal') {
          update();
        } else {
          React.startTransition(update);
        }
      });
      expect(errors).toEqual([]);
      expect(page.querySelector('b').textContent).toBe('1');
      expect(page.querySelector('p').textContent).toBe('hidden');
      await act(() => root.unmount());
    },
  );

  it('shows the newest state if two updates in a hidden page had the same lane', async () => {
    const never = new Promise(() => {});
    let resolve;
    const data = new Promise(_resolve => (resolve = _resolve));
    const set = {};
    const Data = ({number}) =>
      number === 1 ? React.use(never) : `page ${number}`;
    function Page() {
      const [first, setFirst] = React.useState(0);
      const [second, setSecond] = React.useState(0);
      const [, setThird] = React.useState(0);
      Object.assign(set, {setFirst, setSecond, setThird});
      return (
        <p>
          <Data number={first + second} />
        </p>
      );
    }
    function Waits() {
      const [waits, setWaits] = React.useState(false);
      set.setWaits = setWaits;
      return waits ? React.use(data) : null;
    }
    function App() {
      const [mode, setMode] = React.useState('hidden');
      const [, setOther] = React.useState(0);
      Object.assign(set, {setMode, setOther});
      return (
        <>
          <Activity mode={mode}>
            <Page />
          </Activity>
          <Waits />
        </>
      );
    }
    const updateInTransition = callback =>
      act(() => React.startTransition(callback));
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    // Showing the page waits for data that never comes, and React keeps what it rendered.
    await updateInTransition(() => {
      set.setMode('visible');
      set.setFirst(1);
    });
    // The first update that commits while the page is hidden.
    await act(() => set.setThird(1));
    await updateInTransition(() => set.setOther(1));
    // The second one in that lane. The page doesn't need its data anymore, but this can't commit
    // yet, and in the meantime React tries to show the page again.
    await act(() => {
      set.setWaits(true);
      set.setSecond(1);
    });
    await updateInTransition(() => set.setOther(2));
    expect(container.innerHTML).toBe('<p style="display: none;">page 0</p>');
    await act(() => resolve('.'));
    expect(container.innerHTML).toBe('<p style="">page 2</p>.');
  });

  it('shows a page that waited for older data if what is around it keeps its elements', async () => {
    const never = new Promise(() => {});
    let resolve;
    const data = new Promise(_resolve => (resolve = _resolve));
    const set = {};
    const elements = {};
    const Data = ({number}) => {
      const text = number === 1 ? React.use(never) : `page ${number}`;
      Scheduler.log('data');
      return text;
    };
    function Page() {
      const [number, setNumber] = React.useState(0);
      set.setNumber = setNumber;
      return (
        <p>
          <Data number={number} />
        </p>
      );
    }
    const page = <Page />;
    function Deferred() {
      const [value, setValue] = React.useState(0);
      set.setValue = setValue;
      Scheduler.log('deferred');
      return React.useDeferredValue(value);
    }
    const deferred = <Deferred />;
    function Waits() {
      const [waits, setWaits] = React.useState(false);
      set.setWaits = setWaits;
      return waits ? React.use(data) : null;
    }
    function App() {
      const [mode, setMode] = React.useState('visible');
      const [count, setCount] = React.useState(0);
      Object.assign(set, {setMode, setCount});
      elements[mode] = elements[mode] || (
        <div>
          {deferred}
          <Activity mode={mode}>
            <section>{page}</section>
          </Activity>
        </div>
      );
      return (
        <main title={count}>
          <Activity mode="visible">{elements[mode]}</Activity>
          <Waits />
        </main>
      );
    }
    const previousEnvironment = global.IS_REACT_ACT_ENVIRONMENT;
    global.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      // Pauses after this many components.
      const render = async count => {
        for (let i = 0; i < 4; i++) {
          await null;
        }
        Scheduler.unstable_clearLog();
        Scheduler.unstable_flushNumberOfYields(count);
        Scheduler.unstable_clearLog();
      };
      const finish = async () => {
        for (let i = 0; i < 8; i++) {
          await render(Infinity);
          jest.advanceTimersByTime(1000);
        }
      };
      const root = ReactDOMClient.createRoot(container);
      root.render(<App />);
      await finish();
      React.startTransition(() => set.setMode('hidden'));
      await render(2);
      React.startTransition(() => {
        set.setMode('visible');
        set.setNumber(1);
      });
      await render(3);
      await finish();
      // The page doesn't need its data anymore, but this can't commit yet.
      set.setWaits(true);
      set.setNumber(2);
      await render(6);
      ReactDOM.flushSync(() => set.setValue(1));
      await render(2);
      await render(2);
      await render(8);
      React.startTransition(() => set.setCount(1));
      await render(1);
      resolve('.');
      await finish();
      expect(container.querySelector('section').style.display).toBe('');
      expect(container.textContent).toBe('1page 2.');
    } finally {
      global.IS_REACT_ACT_ENVIRONMENT = previousEnvironment;
    }
  });

  it("doesn't show older data first in a page that was hidden while it updated", async () => {
    const setters = new Map();
    const promises = new Map();
    function useCount(name) {
      const [count, setCount] = React.useState(0);
      setters.set(name, setCount);
      return count;
    }
    function Data({name}) {
      if (!name.endsWith('0')) {
        if (!promises.has(name)) {
          let resolve;
          const promise = new Promise(_resolve => (resolve = _resolve));
          promises.set(name, {promise, resolve});
        }
        React.use(promises.get(name).promise);
      }
      return name;
    }
    function Count({name}) {
      const count = useCount(name);
      return (
        <p>
          <Data name={name + count} />
        </p>
      );
    }
    function App() {
      const mode = useCount('mode');
      return (
        <>
          <Activity mode={mode % 2 === 0 ? 'visible' : 'hidden'}>
            <Count name="A" />
            <Activity mode="hidden">
              <Count name="B" />
            </Activity>
          </Activity>
          <Count name="C" />
        </>
      );
    }
    const updateLater = (...names) =>
      React.startTransition(() =>
        names.forEach(name => setters.get(name)(count => count + 1)),
      );

    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => updateLater('C'));
    await act(() => {
      updateLater('mode', 'A');
      updateLater('B');
    });
    await act(() => {
      updateLater('A');
      updateLater('C');
    });
    await act(() => updateLater('A'));
    await act(() => updateLater('mode'));
    expect(container.textContent).toBe('A0B0C0');

    const showNextData = async () => {
      await act(() => promises.forEach(({resolve}) => resolve()));
      return container.textContent;
    };
    expect(await showNextData()).toBe('A0B0C2');
    expect(await showNextData()).toBe('A3B0C2');
    expect(await showNextData()).toBe('A3B1C2');
  });

  it('shows the newest state of a page that waited for older data while it was hidden', async () => {
    const never = new Promise(() => {});
    const setters = {};
    function Data({number}) {
      return number === 1 ? React.use(never) : 'page ' + number;
    }
    function Page() {
      const [first, setFirst] = React.useState(0);
      const [second, setSecond] = React.useState(0);
      Object.assign(setters, {setFirst, setSecond});
      return (
        <p>
          <Data number={first + second} />
        </p>
      );
    }
    function App() {
      const [mode, setMode] = React.useState('hidden');
      const [, setOther] = React.useState(0);
      Object.assign(setters, {setMode, setOther});
      return (
        <Activity mode={mode}>
          <Page />
        </Activity>
      );
    }
    const inTransition = callback =>
      act(() => {
        React.startTransition(callback);
      });
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await inTransition(() => {
      setters.setMode('visible');
      setters.setFirst(1);
    });
    // After this one, others don't join the first one anymore.
    await inTransition(() => setters.setOther(1));
    await inTransition(() => setters.setSecond(1));
    expect(container.innerHTML).toBe('<p style="">page 2</p>');
  });
});

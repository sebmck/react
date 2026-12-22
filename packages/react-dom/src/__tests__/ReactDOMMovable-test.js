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
let act;
let assertLog;
let assertConsoleErrorDev;
let waitFor;
let Movable;
let Activity;
let Suspense;
let useState;
let useEffect;
let useLayoutEffect;
let useContext;
let startTransition;
let container;
let root;

// It's not in the stable builds.
const isSupported = require('react').unstable_Movable !== undefined;

(isSupported ? describe : describe.skip)('ReactDOMMovable', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = async callback => {
      // Each step only looks at what it logs itself.
      Scheduler.unstable_clearLog();
      await InternalTestUtils.act(callback);
    };
    assertLog = InternalTestUtils.assertLog;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
    waitFor = InternalTestUtils.waitFor;
    ({
      unstable_Movable: Movable,
      Activity,
      Suspense,
      useState,
      useEffect,
      useLayoutEffect,
      useContext,
      startTransition,
    } = React);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOMClient.createRoot(container);
  });

  afterEach(() => {
    delete Element.prototype.moveBefore;
    document.body.removeChild(container);
    // Nothing that was only needed for a move is left.
    expect(document.body.childNodes.length).toBe(0);
  });

  const log = value => Scheduler.log(value);
  const setters = {};

  function Counter({name, children}) {
    const [count, setCount] = useState(0);
    setters[name] = setCount;
    useLayoutEffect(() => {
      log(`layout ${name}`);
      return () => log(`unlayout ${name}`);
    }, [name]);
    useEffect(() => {
      log(`effect ${name}`);
      return () => log(`uneffect ${name}`);
    }, [name]);
    return (
      <span
        id={name}
        ref={node => {
          log(node ? `ref ${name}` : `unref ${name}`);
        }}>
        {name}:{count}
        {children}
      </span>
    );
  }
  // So that its ref is the same function each time.
  const StableCounter = props => {
    const [counter] = useState(<Counter {...props} />);
    return counter;
  };

  async function mountAndCount(element, name = 'a') {
    await act(() => root.render(element));
    await act(() => setters[name](c => c + 1));
    Scheduler.unstable_clearLog();
    return document.getElementById(name);
  }

  const a = () => (
    <Movable name="a">
      <StableCounter name="a" />
    </Movable>
  );

  it('keeps state, nodes, refs and effects', async () => {
    const App = ({right}) => (
      <>
        <div>{right ? null : a()}</div>
        <p>
          <i />
          {right ? a() : null}
          <b />
        </p>
      </>
    );
    const node = await mountAndCount(<App />);
    await act(() => root.render(<App right={true} />));
    assertLog([]);
    expect(container.innerHTML).toBe(
      '<div></div><p><i></i><span id="a">a:1</span><b></b></p>',
    );
    expect(document.getElementById('a')).toBe(node);

    // It still updates, and it unmounts from the new place.
    await act(() => setters.a(5));
    expect(node.textContent).toBe('a:5');
    await act(() => root.render(<App />));
    expect(container.innerHTML).toBe(
      '<div><span id="a">a:5</span></div><p><i></i><b></b></p>',
    );
    Scheduler.unstable_clearLog();
    await act(() => root.render(null));
    assertLog(['unlayout a', 'unref a', 'uneffect a']);
    await act(() => root.render(a()));
    expect(container.textContent).toBe('a:0');
  });

  it('moves out of a parent that is removed, into one that is added', async () => {
    const node = await mountAndCount(
      <section>
        <div>{a()}</div>
      </section>,
    );
    await act(() =>
      root.render(
        <main>
          <i />
          <p>
            text
            {a()}
            <b />
          </p>
        </main>,
      ),
    );
    assertLog([]);
    expect(container.innerHTML).toBe(
      '<main><i></i><p>text<span id="a">a:1</span><b></b></p></main>',
    );
    expect(document.getElementById('a')).toBe(node);
    await act(() => setters.a(2));
    expect(node.textContent).toBe('a:2');
  });

  it('leaves the page alone until the render commits', async () => {
    const Slow = () => {
      log('Slow');
      return null;
    };
    const node = await mountAndCount(<div key="old">{a()}</div>);
    startTransition(() =>
      root.render(
        <div key="new">
          {a()}
          <Slow />
          <Slow />
        </div>,
      ),
    );
    await waitFor(['Slow']);
    expect(container.firstChild.contains(node)).toBe(true);
    await act(() => {});
    expect(document.getElementById('a')).toBe(node);
    expect(node.textContent).toBe('a:1');
  });

  it('swaps two, and moves one into another one', async () => {
    const b = children => (
      <Movable name="b">
        <Counter name="b">{children}</Counter>
      </Movable>
    );
    await mountAndCount(
      <>
        <div>{a()}</div>
        <p>{b()}</p>
      </>,
      'b',
    );
    await act(() => setters.a(7));
    const nodes = ['a', 'b'].map(id => document.getElementById(id));
    const check = html => {
      expect(container.innerHTML).toBe(html);
      expect(['a', 'b'].map(id => document.getElementById(id))).toEqual(nodes);
    };
    await act(() =>
      root.render(
        <>
          <div>{b()}</div>
          <p>{a()}</p>
        </>,
      ),
    );
    check('<div><span id="b">b:1</span></div><p><span id="a">a:7</span></p>');
    await act(() =>
      root.render(
        <>
          <div />
          <p>{b(a())}</p>
        </>,
      ),
    );
    check('<div></div><p><span id="b">b:1<span id="a">a:7</span></span></p>');
    await act(() =>
      root.render(
        <>
          <div>{a()}</div>
          <p />
        </>,
      ),
    );
    expect(container.innerHTML).toBe(
      '<div><span id="a">a:7</span></div><p></p>',
    );
  });

  it('updates in the same commit, also what is directly in it', async () => {
    const App = ({right, items}) => {
      const content = (
        <Movable name="list">
          {items.map(item => (
            <StableCounter key={item} name={item} />
          ))}
        </Movable>
      );
      return (
        <>
          <div>{right ? null : content}</div>
          <p>
            <i />
            {right ? content : null}
            <b />
          </p>
        </>
      );
    };
    await mountAndCount(<App items={['x', 'y', 'z']} />, 'y');
    const node = document.getElementById('y');
    await act(() => root.render(<App right={true} items={['w', 'z', 'y']} />));
    assertLog([
      'unlayout x',
      'unref x',
      'ref w',
      'layout w',
      'uneffect x',
      'effect w',
    ]);
    expect(container.querySelector('p').textContent).toBe('w:0z:0y:1');
    expect(container.querySelector('p').firstChild.tagName).toBe('I');
    expect(container.querySelector('p').lastChild.tagName).toBe('B');
    expect(document.getElementById('y')).toBe(node);
  });

  it('renders what reads a context that is different in the new place', async () => {
    const Theme = React.createContext('default');
    const Other = React.createContext('same');
    const Reader = React.memo(() => {
      const [count, setCount] = useState(0);
      setters.reader = setCount;
      log('Reader');
      return `${useContext(Theme)}:${count}`;
    });
    const OtherReader = React.memo(() => {
      log('OtherReader');
      return useContext(Other);
    });
    const Between = React.memo(() => {
      log('Between');
      return (
        <u>
          <Reader />
          <OtherReader />
        </u>
      );
    });
    const content = (
      <Movable name="content">
        <Between />
      </Movable>
    );
    const App = ({place}) => (
      <Other value="other">
        <Theme value="dark">
          <div>{place === 0 ? content : null}</div>
        </Theme>
        <Theme value="light">
          <div>{place === 1 ? content : null}</div>
        </Theme>
        <Theme value="dark">
          <div>{place === 2 ? content : null}</div>
        </Theme>
        {place === 3 ? content : null}
        {place === 4 ? (
          <Theme value="new">
            <p>{content}</p>
          </Theme>
        ) : null}
      </Other>
    );
    await act(() => root.render(<App place={0} />));
    await act(() => setters.reader(1));
    Scheduler.unstable_clearLog();
    await act(() => root.render(<App place={2} />));
    assertLog([]);
    await act(() => root.render(<App place={1} />));
    assertLog(['Reader']);
    expect(container.textContent).toBe('light:1other');
    await act(() => root.render(<App place={3} />));
    assertLog(['Reader']);
    expect(container.textContent).toBe('default:1other');
    await act(() => root.render(<App place={4} />));
    assertLog(['Reader']);
    expect(container.textContent).toBe('new:1other');
  });

  it('stays where it is if something else renders it too', async () => {
    const App = ({left, right}) => (
      <>
        <div>{left ? a() : null}</div>
        <p>{right ? a() : null}</p>
      </>
    );
    // Before and after the one that's there.
    const places = ['left', 'right'];
    for (let i = 0; i < places.length; i++) {
      const first = places[i];
      const node = await mountAndCount(<App {...{[first]: true}} />);
      await act(() => root.render(<App left={true} right={true} />));
      assertConsoleErrorDev([
        'There are two <Movable name=a> components mounted at the same time. ' +
          'The one that was there first keeps its state, and the other one has its ' +
          "own. While there are two, they don't keep their state if they move.\n" +
          '    in a (at **)\n' +
          '    in App (at **)',
      ]);
      const parents = Array.from(container.children);
      const [old, other] = first === 'left' ? parents : parents.reverse();
      expect(old.firstChild).toBe(node);
      expect(old.textContent).toBe('a:1');
      expect(other.textContent).toBe('a:0');
      await act(() => root.render(<App {...{[first]: true}} />));
      expect(container.textContent).toBe('a:1');
      await act(() => root.render(null));
      Scheduler.unstable_clearLog();
    }
  });

  it('mounts both if it moves to two places', async () => {
    await mountAndCount(<div>{a()}</div>);
    await act(() =>
      root.render(
        <p>
          {a()}
          <b>{a()}</b>
        </p>,
      ),
    );
    assertConsoleErrorDev([
      'There are two <Movable name=a> components mounted at the same time. ' +
        'The one that was there first keeps its state, and the other one has its ' +
        "own. While there are two, they don't keep their state if they move.",
    ]);
    expect(container.textContent).toBe('a:0a:0');
  });

  it('is another one if its name changes in the same place', async () => {
    const App = ({name}) => (
      <div>
        <Movable name={name}>
          <Counter name="x" />
        </Movable>
      </div>
    );
    await mountAndCount(<App name="1" />, 'x');
    await act(() => root.render(<App name="2" />));
    expect(container.textContent).toBe('x:0');
  });

  it('waits in a transition if the new place suspends', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    const Data = () => React.use(promise);
    const node = await mountAndCount(<div>{a()}</div>);
    await act(() =>
      startTransition(() =>
        root.render(
          <p>
            <Suspense fallback="Loading">
              {a()}
              <Data />
            </Suspense>
          </p>,
        ),
      ),
    );
    expect(container.innerHTML).toBe('<div><span id="a">a:1</span></div>');
    // It can still update there.
    await act(() => setters.a(2));
    expect(node.textContent).toBe('a:2');
    await act(() => resolve('data'));
    expect(container.innerHTML).toBe('<p><span id="a">a:2</span>data</p>');
    expect(document.getElementById('a')).toBe(node);
    assertLog([]);
  });

  it('unmounts if the new place throws, and shows the error boundary', async () => {
    class Boundary extends React.Component {
      state = {failed: false};
      static getDerivedStateFromError() {
        return {failed: true};
      }
      render() {
        return this.state.failed ? 'failed' : this.props.children;
      }
    }
    const Throws = () => {
      throw new Error('oops');
    };
    await mountAndCount(<div>{a()}</div>);
    await act(() =>
      root.render(
        <p>
          <Boundary>
            {a()}
            <Throws />
          </Boundary>
        </p>,
      ),
    );
    expect(container.innerHTML).toBe('<p>failed</p>');
    assertLog(['unlayout a', 'unref a', 'uneffect a']);
  });

  it('runs no class lifecycles, except for an update', async () => {
    class Legacy extends React.Component {
      state = {count: 0};
      componentDidMount() {
        log('didMount');
      }
      componentDidUpdate() {
        log('didUpdate');
      }
      componentWillUnmount() {
        log('willUnmount');
      }
      render() {
        setters.legacy = count => this.setState({count});
        return this.state.count + this.props.text;
      }
    }
    const App = ({right, text}) => {
      const content = (
        <Movable name="legacy">
          <Legacy text={text} />
        </Movable>
      );
      return right ? <p>{content}</p> : <div>{content}</div>;
    };
    await act(() => root.render(<App text="a" />));
    assertLog(['didMount']);
    await act(() => setters.legacy(1));
    assertLog(['didUpdate']);
    await act(() => root.render(<App right={true} text="b" />));
    assertLog(['didUpdate']);
    expect(container.innerHTML).toBe('<p>1b</p>');
  });

  it('disconnects its effects if it moves into a hidden Activity, and connects them again', async () => {
    const App = ({place}) => (
      <>
        <div>{place === 'visible' ? a() : null}</div>
        <Activity mode="hidden">
          <p>{place === 'hidden' ? a() : null}</p>
          {place === 'direct' ? a() : null}
        </Activity>
      </>
    );
    const node = await mountAndCount(<App place="visible" />);
    const places = ['hidden', 'direct'];
    for (let i = 0; i < places.length; i++) {
      const place = places[i];
      await act(() => root.render(<App place={place} />));
      assertLog(['unlayout a', 'unref a', 'uneffect a']);
      expect(document.getElementById('a')).toBe(node);
      expect(node.textContent).toBe('a:1');
      expect(node.style.display).toBe(place === 'direct' ? 'none' : '');
      await act(() => root.render(<App place="visible" />));
      assertLog(['ref a', 'layout a', 'effect a']);
      expect(document.getElementById('a')).toBe(node);
      expect(container.firstChild.firstChild).toBe(node);
      expect(node.style.display).toBe('');
      expect(node.textContent).toBe('a:1');
    }
  });

  it('moves while the Activity around the old or new place changes', async () => {
    const App = ({place, mode}) => (
      <>
        <div>{place === 'outside' ? a() : null}</div>
        <Activity mode={mode}>{place === 'inside' ? a() : null}</Activity>
      </>
    );
    const node = await mountAndCount(<App place="outside" mode="hidden" />);
    await act(() => root.render(<App place="inside" mode="visible" />));
    assertLog([]);
    await act(() => root.render(<App place="outside" mode="hidden" />));
    assertLog([]);
    await act(() => root.render(<App place="inside" mode="visible" />));
    await act(() => root.render(<App place="inside" mode="hidden" />));
    assertLog(['unlayout a', 'unref a', 'uneffect a']);
    await act(() => root.render(<App place="outside" mode="visible" />));
    assertLog(['ref a', 'layout a', 'effect a']);
    expect(document.getElementById('a')).toBe(node);
    expect(node.style.display).toBe('');
  });

  it('starts over if the old place changes while the render is interrupted', async () => {
    const Slow = ({text}) => {
      log(text);
      return null;
    };
    let setLeft, setRight;
    const Left = () => {
      const [content, set] = useState(a());
      setLeft = set;
      return <div>{content}</div>;
    };
    const Right = () => {
      const [content, set] = useState(null);
      setRight = set;
      return <p>{content}</p>;
    };
    const node = await mountAndCount(
      <>
        <Left />
        <Right />
      </>,
    );
    startTransition(() => {
      setLeft(null);
      setRight(
        <>
          {a()}
          <Slow text="1" />
          <Slow text="2" />
        </>,
      );
    });
    await waitFor(['1']);
    // Both of these commit before the transition does.
    ReactDOM.flushSync(() => setters.a(10));
    expect(node.textContent).toBe('a:10');
    await act(() => {});
    expect(container.innerHTML).toBe(
      '<div></div><p><span id="a">a:10</span></p>',
    );
    expect(document.getElementById('a')).toBe(node);
    Scheduler.unstable_clearLog();

    startTransition(() => {
      setRight(null);
      setLeft(
        <>
          {a()}
          <Slow text="3" />
          <Slow text="4" />
        </>,
      );
    });
    await waitFor(['3']);
    ReactDOM.flushSync(() => setRight(null));
    assertLog(['unlayout a', 'unref a', 'uneffect a']);
    await act(() => {});
    expect(container.innerHTML).toBe(
      '<div><span id="a">a:0</span></div><p></p>',
    );
  });

  it('unmounts if one update removes it, and a later one adds it', async () => {
    let setLeft, setRight;
    const Place = ({init, onSet}) => {
      const [content, set] = useState(init);
      onSet(set);
      return <div>{content}</div>;
    };
    await mountAndCount(
      <>
        <Place init={a()} onSet={s => (setLeft = s)} />
        <Place init={null} onSet={s => (setRight = s)} />
      </>,
    );
    await act(() => {
      setLeft(null);
      startTransition(() => setRight(a()));
    });
    expect(container.textContent).toBe('a:0');
  });

  it('hydrates, and moves after that', async () => {
    const App = ({right}) => (
      <>
        <div>{right ? null : a()}</div>
        <p>
          <Suspense>{right ? a() : null}</Suspense>
        </p>
      </>
    );
    root.unmount();
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    const node = document.getElementById('a');
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App />);
    });
    await act(() => setters.a(3));
    Scheduler.unstable_clearLog();
    await act(() => root.render(<App right={true} />));
    assertLog([]);
    expect(document.getElementById('a')).toBe(node);
    expect(container.querySelector('p').textContent).toBe('a:3');
  });

  it('mounts again if it moves from HTML into SVG', async () => {
    await mountAndCount(<div>{a()}</div>);
    await act(() =>
      root.render(
        <svg>
          <Movable name="a">
            <g id="g" />
          </Movable>
        </svg>,
      ),
    );
    expect(document.getElementById('g').namespaceURI).toBe(
      'http://www.w3.org/2000/svg',
    );
    assertLog(['unlayout a', 'unref a', 'uneffect a']);
  });

  it("doesn't run its effects twice in StrictMode if its new parent mounts", async () => {
    root.unmount();
    root = ReactDOMClient.createRoot(container, {
      unstable_strictMode: true,
    });
    const Parent = ({children}) => <p>{children}</p>;
    await mountAndCount(<div>{a()}</div>);
    await act(() => root.render(<Parent>{a()}</Parent>));
    assertLog([]);
    expect(container.innerHTML).toBe('<p><span id="a">a:1</span></p>');
  });

  it('reads the status of the form that it is in now', async () => {
    let resolve;
    const Status = React.memo(() =>
      ReactDOM.useFormStatus().pending ? 'pending' : 'idle',
    );
    const status = (
      <Movable name="status">
        <Status />
      </Movable>
    );
    const App = ({inside}) => (
      <>
        <form action={() => new Promise(r => (resolve = r))}>
          <p>{inside ? status : null}</p>
        </form>
        <div>{inside ? null : status}</div>
      </>
    );
    await act(() => root.render(<App inside={true} />));
    await act(() => container.firstChild.requestSubmit());
    expect(container.textContent).toBe('pending');
    await act(() => root.render(<App inside={false} />));
    expect(container.textContent).toBe('idle');
    await act(() => root.render(<App inside={true} />));
    expect(container.textContent).toBe('pending');
    await act(() => resolve());
    expect(container.textContent).toBe('idle');
  });

  it('updates in a layout effect of the commit that moves it', async () => {
    const Measured = ({place}) => {
      const [parent, setParent] = useState(null);
      const ref = React.useRef(null);
      useLayoutEffect(() => {
        setParent(ref.current.parentNode.tagName);
      }, [place]);
      return <u ref={ref}>{parent}</u>;
    };
    const App = ({place}) =>
      React.createElement(
        place,
        null,
        <b>
          <Movable name="measured">
            <Measured place={place} />
          </Movable>
          {place === 'main' ? <i /> : null}
        </b>,
      );
    await act(() => root.render(<App place="div" />));
    const node = container.querySelector('u');
    await act(() => root.render(<App place="main" />));
    expect(container.innerHTML).toBe('<main><b><u>B</u><i></i></b></main>');
    expect(container.querySelector('u')).toBe(node);
  });

  it('bubbles events through its new parents', async () => {
    const App = ({right}) => (
      <>
        <div onClick={() => log('left')}>{right ? null : a()}</div>
        <p onClick={() => log('right')}>{right ? a() : null}</p>
      </>
    );
    const node = await mountAndCount(<App />);
    await act(() => root.render(<App right={true} />));
    await act(() => node.click());
    assertLog(['right']);
  });

  it('keeps the focus and the selection', async () => {
    const input = (
      <Movable name="input">
        <input defaultValue="hello" />
      </Movable>
    );
    await act(() => root.render(<div>{input}</div>));
    const node = container.querySelector('input');
    node.focus();
    node.setSelectionRange(1, 3);
    await act(() => root.render(<p>{input}</p>));
    expect(container.innerHTML).toBe('<p><input value="hello"></p>');
    expect(document.activeElement).toBe(node);
    expect([node.selectionStart, node.selectionEnd]).toEqual([1, 3]);
  });

  it('never takes the nodes off the page if the browser can do that', async () => {
    Element.prototype.moveBefore = function (node, before) {
      if (!this.isConnected || !node.isConnected) {
        throw new Error('HierarchyRequestError');
      }
      log(`move ${node.id} into ${this.tagName}`);
      this.insertBefore(node, before);
    };
    const node = await mountAndCount(
      <div>
        <div>{a()}</div>
      </div>,
    );
    await act(() =>
      root.render(
        <main>
          <p>
            {a()}
            <i />
          </p>
        </main>,
      ),
    );
    assertLog(['move a into DIV', 'move a into P']);
    expect(document.getElementById('a')).toBe(node);
  });

  it("doesn't render or visit what's in it", async () => {
    let renders = 0;
    const Item = () => {
      renders++;
      return <li />;
    };
    const content = (
      <Movable name="list">
        <ul>
          {Array.from({length: 1000}, (_, i) => (
            <Item key={i} />
          ))}
        </ul>
      </Movable>
    );
    await act(() => root.render(<div>{content}</div>));
    renders = 0;
    await act(() => root.render(<p>{content}</p>));
    expect(renders).toBe(0);
    expect(container.querySelectorAll('p li').length).toBe(1000);
  });
});

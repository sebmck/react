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
let errors;
let root;

// Values and combinations that apps rarely have. No other test got to the code for them.
describe('unusual values', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);
    errors = [];
    root = ReactDOMClient.createRoot(container, {
      onCaughtError: error => errors.push('caught ' + error.message),
      onUncaughtError: error => errors.push('uncaught ' + error.message),
    });
  });

  afterEach(async () => {
    await act(() => root.unmount());
    document.body.removeChild(container);
  });

  function createBoundary() {
    return class Boundary extends React.Component {
      state = {hasFailed: false};
      static getDerivedStateFromError() {
        return {hasFailed: true};
      }
      render() {
        return this.state.hasFailed ? 'failed' : this.props.children;
      }
    };
  }

  // Development also warns about these.
  // @gate !__DEV__
  it('shows nothing for a function or a symbol where a text was', async () => {
    const values = ['text', () => 'function', Symbol('symbol'), 1, null, true];
    const texts = ['text', '', '', '1', '', ''];
    for (let i = 0; i < values.length; i++) {
      for (let j = 0; j < values.length; j++) {
        for (let k = 0; k < 2; k++) {
          const index = k === 0 ? i : j;
          await act(() =>
            root.render(
              <p>
                <b />
                {values[index]}
                <i />
              </p>,
            ),
          );
          expect(container.innerHTML).toBe(
            `<p><b></b>${texts[index]}<i></i></p>`,
          );
        }
      }
    }
  });

  it('shows the fallback of a boundary if what was thrown throws as well', async () => {
    const Boundary = createBoundary();
    const thrown = {
      get then() {
        throw new Error('from the getter');
      },
    };
    function Throws() {
      throw thrown;
    }
    await act(() =>
      root.render(
        <div>
          <Boundary>
            <Throws />
          </Boundary>
        </div>,
      ),
    );
    expect(container.innerHTML).toBe('<div>failed</div>');
    expect(errors).toEqual(['caught from the getter']);
    await act(() => root.render('next'));
    expect(container.innerHTML).toBe('next');
  });

  it('shows the closest boundary if a prop throws when it is read', async () => {
    const {jsx} = require('react/jsx-runtime');
    const Outer = createBoundary();
    const Inner = createBoundary();
    const Context = React.createContext(null);
    const PassesOn = React.memo(({children}) => children);
    const places = {
      'directly in it': child => child,
      'in an element': child => <p>{child}</p>,
      'next to a component': child => (
        <p>
          <PassesOn>text</PassesOn>
          {child}
        </p>
      ),
      'in a fragment': child => (
        <>
          <i />
          {child}
        </>
      ),
      'in a provider': child => <Context value={null}>{child}</Context>,
      'in a memo component': child => <PassesOn>{child}</PassesOn>,
      'in a Suspense boundary': child => (
        <React.Suspense>{child}</React.Suspense>
      ),
    };
    const names = Object.keys(places);
    for (let i = 0; i < names.length; i++) {
      const App = ({count}) => (
        <Outer key={names[i]}>
          <div>
            {count}
            <Inner>
              {places[names[i]](
                jsx('b', {
                  children: 'text',
                  get title() {
                    if (count === 1) {
                      throw new Error(names[i]);
                    }
                    return 'title';
                  },
                }),
              )}
            </Inner>
          </div>
        </Outer>
      );
      errors.length = 0;
      await act(() => root.render(<App count={0} />));
      expect(container.querySelector('b').title).toBe('title');
      await act(() => root.render(<App count={1} />));
      expect(container.innerHTML).toBe('<div>1failed</div>');
      expect(errors).toEqual(['caught ' + names[i]]);
    }
  });

  it('shows the closest boundary if a context throws when several components update', async () => {
    const {jsx} = require('react/jsx-runtime');
    const Boundary = createBoundary();
    const Throwing = React.createContext('default');
    let canThrow = false;
    const setCounts = {};
    function Counter({name}) {
      const [count, setCount] = React.useState(0);
      setCounts[name] = setCount;
      return count;
    }
    function App() {
      return (
        <>
          <p>
            <Boundary>
              {jsx(Throwing.Provider, {
                get value() {
                  if (canThrow) {
                    throw new Error('from the value');
                  }
                  return 0;
                },
                children: (
                  <i>
                    <Counter name="inside" />
                    <Counter name="insideToo" />
                  </i>
                ),
              })}
              <Counter name="inBoundary" />
            </Boundary>
          </p>
          <b>
            <Counter name="outside" />
          </b>
        </>
      );
    }
    const others = ['insideToo', 'inBoundary', 'outside'];
    for (let i = 0; i < others.length; i++) {
      canThrow = false;
      errors.length = 0;
      await act(() => root.render(<App key={i} />));
      expect(container.innerHTML).toBe('<p><i>00</i>0</p><b>0</b>');
      canThrow = true;
      await act(() => {
        setCounts.inside(1);
        setCounts[others[i]](1);
      });
      expect(errors).toEqual(['caught from the value']);
      const outside = others[i] === 'outside' ? 1 : 0;
      expect(container.innerHTML).toBe(`<p>failed</p><b>${outside}</b>`);
      // Nothing of it is left for other renders.
      await act(() => setCounts.outside(5));
      expect(container.innerHTML).toBe('<p>failed</p><b>5</b>');
    }
  });

  it('shows the closest boundary if anything throws when several components update', async () => {
    const {jsx} = require('react/jsx-runtime');
    const Boundary = createBoundary();
    const Context = React.createContext('default');
    let canThrow = false;
    // Returns the value, or throws.
    const read = value => {
      if (canThrow) {
        throw new Error('thrown');
      }
      return value;
    };
    const subscribe = () => () => {};
    const Memo = React.memo(
      ({content}) => content,
      () => read(false),
    );
    const Store = ({content}) => {
      React.useSyncExternalStore(subscribe, () => read(1));
      return content;
    };
    class Class extends React.Component {
      shouldComponentUpdate() {
        return read(true);
      }
      render() {
        return this.props.content;
      }
    }
    const cases = [
      content => <Memo content={content} />,
      content => <Store content={content} />,
      content => <Class content={content} />,
      content =>
        jsx('i', {
          get title() {
            return read('title');
          },
          children: content,
        }),
      content => (
        <i>{{[Symbol.iterator]: () => read([content])[Symbol.iterator]()}}</i>
      ),
      content =>
        jsx(Context.Provider, {
          get value() {
            return read('value');
          },
          children: content,
        }),
    ];
    const setCounts = {};
    function Counter({name}) {
      const [count, setCount] = React.useState(0);
      setCounts[name] = setCount;
      return count;
    }
    const inside = <Counter key="inside" name="inside" />;
    function Parent({index}) {
      setCounts.parent = React.useState(0)[1];
      return cases[index](inside);
    }
    for (let i = 0; i < cases.length; i++) {
      canThrow = false;
      errors.length = 0;
      await act(() =>
        root.render(
          <React.Fragment key={i}>
            <p>
              <Boundary>
                <Parent index={i} />
              </Boundary>
            </p>
            <b>
              <Counter name="outside" />
            </b>
          </React.Fragment>,
        ),
      );
      canThrow = true;
      await act(() => {
        setCounts.parent(1);
        setCounts.inside(1);
        setCounts.outside(1);
      });
      expect(errors).toEqual(['caught thrown']);
      expect(container.innerHTML).toBe('<p>failed</p><b>1</b>');
    }
  });

  it('shows the closest boundary if the value of a context throws', async () => {
    const {jsx} = require('react/jsx-runtime');
    const Boundary = createBoundary();
    const Throwing = React.createContext('default');
    const Other = React.createContext('default');
    let setCount;
    let setInner;
    let canThrow = false;
    const read = context => {
      const Reads = () => React.useContext(context);
      return <Reads />;
    };
    function Inner() {
      const [count, _setCount] = React.useState(0);
      setInner = _setCount;
      return count;
    }
    const inner = <Inner />;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <>
          <Other value="outer">
            <p>
              <Boundary>
                {jsx(Throwing.Provider, {
                  get value() {
                    if (canThrow) {
                      throw new Error('from the value');
                    }
                    return count;
                  },
                  children: <i>{inner}</i>,
                })}
              </Boundary>
              {count}
              {read(Other)}
              {read(Throwing)}
            </p>
          </Other>
          {read(Other)}
        </>
      );
    }
    for (let i = 0; i < 2; i++) {
      canThrow = false;
      errors.length = 0;
      await act(() => root.render(<App key={i} />));
      expect(container.innerHTML).toBe('<p><i>0</i>0outerdefault</p>default');
      canThrow = true;
      // The second time, only something in the provider updates.
      await act(() => (i === 0 ? setCount(1) : setInner(1)));
      expect(errors).toEqual(['caught from the value']);
      const count = i === 0 ? 1 : 0;
      expect(container.innerHTML).toBe(
        `<p>failed${count}outerdefault</p>default`,
      );
      // Nothing of it is left for other renders.
      await act(() => setCount(5));
      expect(container.innerHTML).toBe('<p>failed5outerdefault</p>default');
    }
  });

  it('compares with each memo if there is one in another', async () => {
    const log = [];
    const Row = ({text}) => {
      log.push(text);
      return <li>{text}</li>;
    };
    const ignoresCase = (previous, next) =>
      previous.text.toLowerCase() === next.text.toLowerCase();
    const Inner = React.memo(React.memo(Row, ignoresCase));
    const Outer = React.memo(React.memo(Row), ignoresCase);
    const App = ({text}) => (
      <ul>
        <Inner text={text} />
        <Outer text={text} />
      </ul>
    );
    await act(() => root.render(<App text="a" />));
    log.length = 0;
    await act(() => root.render(<App text="A" />));
    expect(log).toEqual([]);
    expect(container.innerHTML).toBe('<ul><li>a</li><li>a</li></ul>');
    await act(() => root.render(<App text="b" />));
    expect(log).toEqual(['b', 'b']);
    expect(container.innerHTML).toBe('<ul><li>b</li><li>b</li></ul>');
  });

  it('shows an error if the comparison of a memo component throws', async () => {
    const Boundary = createBoundary();
    let setCount;
    const Text = React.memo(
      ({count}) => count,
      (previous, next) => {
        if (next.count === 2) {
          throw new Error('from the comparison');
        }
        return false;
      },
    );
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <p>
          <Boundary>
            <Text count={count} />
          </Boundary>
          <b>{count}</b>
        </p>
      );
    }
    await act(() => root.render(<App />));
    await act(() => setCount(1));
    expect(container.innerHTML).toBe('<p>1<b>1</b></p>');
    await act(() => setCount(2));
    expect(container.innerHTML).toBe('<p>failed<b>2</b></p>');
    expect(errors).toEqual(['caught from the comparison']);
  });

  // Development also warns about the key.
  // @gate !__DEV__
  it('leaves a row behind if its key was there twice and it moved', async () => {
    let setKeys;
    let nextId = 0;
    function Row({name}) {
      const [id] = React.useState(() => nextId++);
      return <li>{name + id}</li>;
    }
    function List() {
      const [keys, _setKeys] = React.useState(['a', 'b', 'a', 'c']);
      setKeys = _setKeys;
      return (
        <ul>
          {keys.map(key => (
            <Row key={key} name={key} />
          ))}
        </ul>
      );
    }
    await act(() => root.render(<List />));
    expect(container.textContent).toBe('a0b1a2c3');
    await act(() => setKeys(['c', 'a', 'b']));
    // Keys have to be different, so nobody can rely on this. But it's what always happened.
    expect(container.textContent).toBe('a0c3a2b1');
    await act(() => setKeys([]));
    expect(container.innerHTML).toBe('<ul><li>a0</li></ul>');
  });

  it('goes on after an update adds an element that cannot be created', async () => {
    const Boundary = createBoundary();
    const target = document.createElement('div');
    let setCount;
    const Invalid = 'not a name';
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <>
          <p>
            {count}
            {count === 1 ? <Invalid /> : null}
          </p>
          {ReactDOM.createPortal(<i>{count}</i>, target)}
        </>
      );
    }
    const render = key =>
      root.render(
        <main>
          <Boundary key={key}>
            <App />
          </Boundary>
          <b>next to it</b>
        </main>,
      );
    await act(() => render(1));
    await act(() => setCount(1));
    expect(container.innerHTML).toBe('<main>failed<b>next to it</b></main>');
    expect(target.innerHTML).toBe('');
    expect(errors.length).toBe(1);
    await act(() => render(2));
    await act(() => setCount(2));
    expect(container.innerHTML).toBe('<main><p>2</p><b>next to it</b></main>');
    expect(target.innerHTML).toBe('<i>2</i>');
  });

  it('updates state and a context below very many elements at once', async () => {
    const Context = React.createContext(0);
    let setOuter;
    let setInner;
    function Text() {
      const [count, setCount] = React.useState(0);
      setInner = setCount;
      return `${count} ${React.useContext(Context)}`;
    }
    const text = <Text />;
    const nest = (depth, title) =>
      depth === 0 ? text : <div title={title}>{nest(depth - 1, title)}</div>;
    function App() {
      const [count, setCount] = React.useState(0);
      setOuter = setCount;
      return <Context value={count}>{nest(300, count)}</Context>;
    }
    await act(() => root.render(<App />));
    await act(() => {
      setOuter(1);
      setInner(2);
    });
    expect(container.textContent).toBe('2 1');
    expect(container.querySelectorAll('[title="1"]').length).toBe(300);
    await act(() => setInner(3));
    expect(container.textContent).toBe('3 1');
  });

  it('knows that no form is sent once content that waited shows up', async () => {
    let finishAction;
    let resolve;
    let show;
    const promise = new Promise(callback => (resolve = callback));
    const Status = () =>
      ReactDOM.useFormStatus().pending === false ? 'not sent' : 'sent';
    const Waits = () => React.use(promise);
    function App() {
      const [isShown, setShown] = React.useState(false);
      show = () => setShown(true);
      return (
        <form action={() => new Promise(callback => (finishAction = callback))}>
          {isShown ? (
            <React.Suspense fallback="waits">
              <Status />
              <Waits />
            </React.Suspense>
          ) : null}
        </form>
      );
    }
    await act(() => root.render(<App />));
    const form = container.querySelector('form');
    await act(() => form.requestSubmit());
    await act(() => show());
    expect(form.textContent).toBe('waits');
    await act(() => finishAction());
    await act(() => resolve(', done'));
    expect(form.textContent).toBe('not sent, done');
  });
});

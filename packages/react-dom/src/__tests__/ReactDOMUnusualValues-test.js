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

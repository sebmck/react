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
let ReactDOMClient;
let ReactDOM;
let Scheduler;
let act;
let assertLog;
let getFieldName;
let waitFor;
let waitForAll;

// ReactDOMDirectUpdatesFlat-test.js runs these a second time.
const isFlat = global.isFlatRun === true;

// Elements whose props or text change are updated without fibers. See
// ReactFiberDirectUpdates.
describe('ReactDOMDirectUpdates', () => {
  jest.setTimeout(600000);

  let container;
  let root;

  beforeEach(() => {
    jest.resetModules();
    global.__FLAT__ = isFlat;
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({
      act,
      assertLog,
      getFieldName,
      waitFor,
      waitForAll,
    } = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOMClient.createRoot(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  const render = element => act(() => root.render(element));

  // Whether an element needs a second fiber for an update. It's gone again after that.
  async function needsFiber(node, update) {
    const fiber =
      node[Object.keys(node).find(name => name.startsWith('__reactFiber'))];
    let didGetOne = false;
    let alternate = fiber.alternate;
    Object.defineProperty(fiber, 'alternate', {
      configurable: true,
      get: () => alternate,
      set(next) {
        didGetOne = didGetOne || next !== null;
        alternate = next;
      },
    });
    await update();
    Object.defineProperty(fiber, 'alternate', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: alternate,
    });
    return didGetOne;
  }

  // How often an update looks at where the rows are. Times would depend on the machine.
  async function countReadsOfRows(App, count) {
    const list = document.createElement('div');
    const listRoot = ReactDOMClient.createRoot(list);
    await act(() => listRoot.render(<App count={count} value={0} />));
    let reads = 0;
    list.querySelectorAll('.row').forEach(node => {
      const key = Object.keys(node).find(name =>
        name.startsWith('__reactFiber'),
      );
      const fiber = node[key];
      const name = getFieldName(fiber, 'index');
      let index = fiber[name];
      Object.defineProperty(fiber, name, {
        get() {
          reads++;
          return index;
        },
        set(value) {
          index = value;
        },
      });
    });
    await act(() => listRoot.render(<App count={count} value={1} />));
    expect(reads).toBeGreaterThan(0);
    return {reads, text: list.textContent};
  }

  it('gives a PureComponent its own props back after a render was given up', async () => {
    let instance;
    let setValue;
    const Slow = ({value}) => {
      Scheduler.log('Slow ' + value);
      return null;
    };
    class Row extends React.PureComponent {
      state = {shown: 'nothing'};
      render() {
        instance = this;
        return <p onClick={this.show}>{this.props.value}</p>;
      }
      show = () => this.setState({shown: this.props.value});
    }
    const App = ({title}) => {
      const [value, set] = React.useState('A');
      setValue = set;
      return (
        <div title={title}>
          <Row value={value} />
          <Slow value={value} />
          <Slow value={value} />
        </div>
      );
    };
    await render(<App title="1" />);
    Scheduler.unstable_clearLog();
    await act(async () => {
      React.startTransition(() => setValue('B'));
      // The row has rendered with the new value, and isn't on the page yet.
      await waitFor(['Slow B']);
      expect(container.textContent).toBe('A');
      ReactDOM.flushSync(() => root.render(<App title="2" />));
      expect(container.firstChild.title).toBe('2');
      expect(container.textContent).toBe('A');
      expect(instance.props.value).toBe('A');
    });
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('B');
    expect(instance.props.value).toBe('B');
    await act(() => container.querySelector('p').click());
    expect(instance.state.shown).toBe('B');
  });

  it('only renders a PureComponent again for what changed', async () => {
    const {assertConsoleErrorDev} = require('internal-test-utils');
    const Context = React.createContext('light');
    const log = [];
    class Row extends React.PureComponent {
      static contextType = Context;
      state = {count: 0};
      render() {
        log.push(`row ${this.props.id} ${this.context} ${this.state.count}`);
        return (
          <li onClick={() => this.setState({count: this.state.count + 1})}>
            <Theme />
          </li>
        );
      }
    }
    class Derived extends React.PureComponent {
      state = {calls: 0};
      static getDerivedStateFromProps(props, state) {
        return {calls: state.calls + 1};
      }
      render() {
        return <b>{this.state.calls}</b>;
      }
    }
    class Asks extends React.PureComponent {
      shouldComponentUpdate() {
        return true;
      }
      render() {
        log.push('asks');
        return null;
      }
    }
    const Theme = () => <i>{React.useContext(Context)}</i>;
    class WithRef extends React.PureComponent {
      render() {
        log.push('with ref');
        return <u />;
      }
    }
    const App = ({theme, title, itemRef}) => (
      <Context value={theme}>
        <ul title={title}>
          <Row id={1} />
          <Row id={2} />
          <Derived />
          <Asks />
          <WithRef ref={itemRef} />
        </ul>
      </Context>
    );
    const first = React.createRef();
    const second = React.createRef();
    const update = async element => {
      log.length = 0;
      await render(element);
      return log.slice();
    };
    await update(<App theme="light" title="1" itemRef={first} />);
    assertConsoleErrorDev([
      'Asks has a method called shouldComponentUpdate(). shouldComponentUpdate should ' +
        'not be used when extending React.PureComponent. Please extend React.Component ' +
        'if shouldComponentUpdate is used.\n    in App (at **)',
    ]);
    expect(container.querySelector('b').textContent).toBe('1');
    const withRef = first.current;
    expect(withRef).not.toBe(null);

    expect(
      await update(<App theme="light" title="2" itemRef={first} />),
    ).toEqual(['asks']);
    expect(container.querySelector('b').textContent).toBe('2');

    await update(<App theme="light" title="2" itemRef={second} />);
    expect(first.current).toBe(null);
    expect(second.current).toBe(withRef);

    log.length = 0;
    await act(() => container.querySelectorAll('li')[1].click());
    expect(log).toEqual(['row 2 light 1']);

    expect(
      await update(<App theme="dark" title="3" itemRef={second} />),
    ).toEqual(['row 1 dark 0', 'row 2 dark 1', 'asks']);
    expect(container.querySelector('i').textContent).toBe('dark');
  });

  it('keeps the elements and state inside of fragments and nested lists', async () => {
    const Counter = () => {
      const [count, setCount] = React.useState(0);
      return <button onClick={() => setCount(count + 1)}>{count}</button>;
    };
    const App = ({value, items}) => (
      <div>
        <h1>{value}</h1>
        {items.map(item => (
          <p key={item} title={value}>
            {item}
          </p>
        ))}
        <>
          <b>{value}</b>
          <React.Fragment key="a">
            <i>{value}</i>
            <Counter />
          </React.Fragment>
        </>
        <>{0}</>
      </div>
    );
    await render(<App value="a" items={[1, 2]} />);
    const nodes = Array.from(container.querySelectorAll('*'));
    await act(() => container.querySelector('button').click());
    await render(<App value="b" items={[1, 2]} />);
    await render(<App value="c" items={[1, 2]} />);
    expect(container.innerHTML).toBe(
      '<div><h1>c</h1><p title="c">1</p><p title="c">2</p>' +
        '<b>c</b><i>c</i><button>1</button>0</div>',
    );
    expect(Array.from(container.querySelectorAll('*'))).toEqual(nodes);
    await render(<App value="d" items={[2, 3]} />);
    expect(container.innerHTML).toBe(
      '<div><h1>d</h1><p title="d">2</p><p title="d">3</p>' +
        '<b>d</b><i>d</i><button>1</button>0</div>',
    );
  });

  it('finds what reads a context that changed, also below what did not', async () => {
    const Context = React.createContext(null);
    let renders = 0;
    const Reader = () => {
      renders++;
      return <i>{React.useContext(Context).value}</i>;
    };
    const Wrapper = ({children}) => <article>{children}</article>;
    const Memo = React.memo(() => (
      <u>
        <Reader />
      </u>
    ));
    // The same objects in every render.
    const same = (
      <section>
        <b>
          <Reader />
        </b>
      </section>
    );
    const sameWithoutReader = <em>nothing</em>;
    const App = ({value}) => (
      <Context value={{value}}>
        <div title={value}>
          <Wrapper>{same}</Wrapper>
          <span>{same}</span>
          <Memo />
          {sameWithoutReader}
          <Wrapper>
            <Reader />
            {value}
          </Wrapper>
        </div>
      </Context>
    );
    for (let i = 0; i < 4; i++) {
      renders = 0;
      await render(<App value={i} />);
      expect(container.textContent).toBe(`${i}${i}${i}nothing${i}${i}`);
      expect(container.firstChild.title).toBe(String(i));
      expect(renders).toBe(4);
    }
  });

  it('adds and removes elements inside of elements', async () => {
    const App = ({value, show}) => (
      <div title={value}>
        {show.a ? <a>a{value}</a> : null}
        <p>{value}</p>
        {show.b ? (
          <section title={value}>
            <>
              <b>b</b>
              {value}
            </>
            {[1, 2].map(n => (
              <i key={n}>{n}</i>
            ))}
          </section>
        ) : (
          'text'
        )}
        {show.c && <u />}
        <svg>{show.a && <circle r={value} />}</svg>
        {show.list.map(n => (
          <em key={n}>{n}</em>
        ))}
      </div>
    );
    let node = null;
    let paragraph = null;
    for (let i = 0; i < 40; i++) {
      const show = {
        a: i % 2 === 0,
        b: i % 3 === 0,
        c: i % 5 < 2,
        list: [1, 2, 3, 4].slice(0, i % 4),
      };
      await render(<App value={i} show={show} />);
      const fresh = document.createElement('div');
      const freshRoot = ReactDOMClient.createRoot(fresh);
      await act(() => freshRoot.render(<App value={i} show={show} />));
      expect(container.innerHTML).toBe(fresh.innerHTML);
      if (node === null) {
        node = container.firstChild;
        paragraph = container.querySelector('p');
      }
      expect(container.firstChild).toBe(node);
      expect(container.querySelector('p')).toBe(paragraph);
      const circle = container.querySelector('circle');
      if (circle !== null) {
        expect(circle.namespaceURI).toBe('http://www.w3.org/2000/svg');
      }
    }
  });

  it('hoists what is added to HTML inside of an SVG', async () => {
    // The ref needs a fiber when it changes from nothing to something. So the closest
    // parent with one is the svg, but what's added is in HTML.
    const App = ({value, isOpen, nested}) => (
      <svg ref={value > 0 ? () => {} : null}>
        <foreignObject>
          <div title={value}>
            {isOpen && !nested ? <title>{'Title ' + value}</title> : null}
            {isOpen && nested ? (
              <p>
                <title>{'Title ' + value}</title>
              </p>
            ) : null}
          </div>
        </foreignObject>
        <g>{isOpen ? <title>in the svg</title> : null}</g>
      </svg>
    );
    for (let i = 0; i < 2; i++) {
      const nested = i === 1;
      await render(<App value={0} isOpen={false} nested={nested} />);
      await render(<App value={1} isOpen={true} nested={nested} />);
      expect(container.querySelector('[title] title')).toBe(null);
      expect(document.head.querySelector('title').textContent).toBe('Title 1');
      const inSVG = container.querySelector('g title');
      expect(inSVG.namespaceURI).toBe('http://www.w3.org/2000/svg');
      await render(<App value={2} isOpen={false} nested={nested} />);
      expect(document.head.querySelector('title')).toBe(null);
      expect(container.querySelector('title')).toBe(null);
      await render(null);
    }
  });

  it('does not scan earlier siblings for every key it adds', async () => {
    const App = ({rows}) => <ul>{rows}</ul>;
    await render(<App rows={[]} />);

    const rows = Array.from({length: 500}, (_, i) => <li key={i}>{i}</li>);
    const first = rows[0];
    let reads = 0;
    Object.defineProperty(rows, 0, {
      get() {
        reads++;
        return first;
      },
    });
    await render(<App rows={rows} />);
    expect(container.firstChild.childNodes.length).toBe(rows.length);
    expect(container.firstChild.firstChild.textContent).toBe('0');
    expect(reads).toBeLessThan(10);
  });

  it('warns about the keys of elements that an update adds', async () => {
    const {assertConsoleErrorDev} = require('internal-test-utils');
    const App = ({children}) => (
      <div>
        <p>{children}</p>
      </div>
    );
    const create = keys => keys.map(key => <b key={key} />);
    const duplicateKey =
      'Encountered two children with the same key, `a`. ' +
      'Keys should be unique so that components maintain their identity across updates. ' +
      'Non-unique keys may cause children to be duplicated and/or omitted — ' +
      'the behavior is unsupported and could change in a future version.\n' +
      '    in b (at **)';
    await render(<App>{create(['a'])}</App>);
    await render(<App>{create(['a', 'a'])}</App>);
    assertConsoleErrorDev([duplicateKey]);

    // The last addition repeats a key retained between two additions.
    await render(<App key="mixed">{create(['b', 'a'])}</App>);
    await render(<App key="mixed">{create(['b', 'x', 'a', 'y', 'a'])}</App>);
    assertConsoleErrorDev([duplicateKey]);
    const List = ({count}) => (
      <div>
        <p>
          {Array.from({length: count}, () => (
            <i />
          ))}
        </p>
      </div>
    );
    await render(<List count={0} />);
    await render(<List count={1} />);
    assertConsoleErrorDev([
      'Each child in a list should have a unique "key" prop.\n\n' +
        'Check the render method of `List`. ' +
        'See https://react.dev/link/warning-keys for more information.\n' +
        '    in i (at **)\n' +
        '    in **/ReactDOMDirectUpdates-test.js:**:** (at **)\n' +
        '    in Array.from (at **)\n' +
        '    in List (at **)',
    ]);
  });

  it('runs the cleanup of something that was updated while it is removed', async () => {
    const log = [];
    let setSecond;
    const First = () => {
      React.useLayoutEffect(
        () => () => {
          log.push('first');
          setSecond(1);
        },
        [],
      );
      return <i />;
    };
    const Second = () => {
      const [state, setState] = React.useState(0);
      setSecond = setState;
      React.useLayoutEffect(() => () => log.push('second'), []);
      React.useEffect(() => () => log.push('second passive'), []);
      return <b ref={node => log.push(node ? 'attach' : 'detach')}>{state}</b>;
    };
    const App = ({isOpen}) => (
      <div>
        <p>
          {isOpen ? <First /> : null}
          {isOpen ? <Second /> : null}
        </p>
      </div>
    );
    await render(<App isOpen={true} />);
    log.length = 0;
    await render(<App isOpen={false} />);
    expect(container.innerHTML).toBe('<div><p></p></div>');
    expect(log).toEqual(['first', 'second', 'detach', 'second passive']);
  });

  it('creates each element once, whatever is next to it', async () => {
    const kinds = {
      image: <img alt="" />,
      focus: <input autoFocus={true} />,
      boundary: (
        <React.Suspense>
          <i />
        </React.Suspense>
      ),
      invalid: <img alt="" ref={() => {}} />,
    };
    const names = Object.keys(kinds);
    for (let j = 0; j < names.length; j++) {
      const kind = names[j];
      const App = ({count}) => (
        <div>
          <ul>
            {Array.from({length: count}, (_, i) => (
              <li key={i}>
                <b>{i}</b>
                {i === count - 1 ? kinds[kind] : null}
              </li>
            ))}
          </ul>
        </div>
      );
      await render(<App count={0} />);
      const createElement = jest.spyOn(document, 'createElement');
      try {
        await act(() =>
          ReactDOM.flushSync(() => root.render(<App count={10} />)),
        );
        expect(createElement).toHaveBeenCalledTimes(21);
      } finally {
        createElement.mockRestore();
      }
      expect(container.querySelectorAll('b').length).toBe(10);
      if (kind === 'focus') {
        expect(document.activeElement).toBe(container.querySelector('input'));
      }
    }
  });

  it('can pause while it adds or compares elements', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <div>
          <ul>
            {Array.from({length: 1000}, (_, i) =>
              i < count ? <li key={i} title={count} /> : null,
            )}
          </ul>
        </div>
      );
    }
    await render(<App />);
    const {unstable_requestPaint: requestPaint} = Scheduler;
    const update = async count => {
      let calls = 0;
      let callsBeforePause = null;
      const createElement = jest
        .spyOn(document, 'createElement')
        .mockImplementation(function (type) {
          calls++;
          if (calls === 10) {
            requestPaint();
          }
          return Document.prototype.createElement.call(document, type);
        });
      try {
        React.startTransition(() => setCount(count));
        await null;
        await null;
        Scheduler.unstable_flushUntilNextPaint();
        callsBeforePause = calls;
        Scheduler.unstable_flushAllWithoutAsserting();
      } finally {
        createElement.mockRestore();
      }
      return callsBeforePause;
    };
    expect(await update(1000)).toBeLessThan(1000);
    expect(container.querySelectorAll('li').length).toBe(1000);
  });

  it('updates through portals, consumers, StrictMode and HTML', async () => {
    const Context = React.createContext('none');
    const target = document.createElement('div');
    const App = ({value}) => (
      <Context value={value}>
        <div>
          <React.StrictMode>
            <b title={value}>{value}</b>
          </React.StrictMode>
          <Context.Consumer>{context => <i>{context}</i>}</Context.Consumer>
          <p dangerouslySetInnerHTML={{__html: `<u>${value}</u>`}} />
          {ReactDOM.createPortal(
            <section title={value}>
              {value > 1 ? <em>{value}</em> : null}
            </section>,
            target,
          )}
        </div>
      </Context>
    );
    await render(<App value={0} />);
    const getNodes = () =>
      Array.from(container.querySelectorAll('b, i, p')).concat(
        target.firstChild,
      );
    const nodes = getNodes();
    const values = [1, 2, 3, 1];
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      await render(<App value={value} />);
      expect(container.innerHTML).toBe(
        `<div><b title="${value}">${value}</b><i>${value}</i>` +
          `<p><u>${value}</u></p></div>`,
      );
      expect(target.innerHTML).toBe(
        `<section title="${value}">` +
          (value > 1 ? `<em>${value}</em>` : '') +
          '</section>',
      );
    }
    const nextNodes = getNodes();
    expect(nextNodes.length).toBe(4);
    nextNodes.forEach((node, i) => expect(node).toBe(nodes[i]));
  });

  it('only renders what reads a context that changed below a memoized component', async () => {
    const Context = React.createContext(0);
    const Other = React.createContext(0);
    const log = [];
    const Reader = ({context, name}) => {
      const value = React.useContext(context);
      log.push(name + value);
      return <b>{value}</b>;
    };
    const Memoized = React.memo(({context, name}) => {
      log.push(name);
      return (
        <p>
          <Reader context={context} name={name} />
        </p>
      );
    });
    // It reads the value of the provider that's inside.
    const Inside = React.memo(() => (
      <Context value={5}>
        <Reader context={Context} name="inside" />
      </Context>
    ));
    const App = ({value}) => (
      <Context value={value}>
        <div>
          <Memoized context={Context} name="reads" />
          <Memoized context={Other} name="other" />
          <Inside />
        </div>
      </Context>
    );
    await render(<App value={0} />);
    log.length = 0;
    await render(<App value={1} />);
    expect(log).toEqual(['reads1']);
    expect(container.textContent).toBe('105');
  });

  it('keeps the nodes with the same key in lists that change', async () => {
    let mounts = 0;
    const Item = ({name, value}) => {
      const [mount] = React.useState(() => ++mounts);
      return (
        <i id={name} title={mount}>
          {value}
        </i>
      );
    };
    const App = ({names, value}) => (
      <div>
        <p>
          <b>{value}</b>
          {names.map(name =>
            name === null ? null : name === 'text' ? (
              value
            ) : name[0] === 'x' ? (
              <Item key={name} name={name} value={value} />
            ) : (
              <u key={name} id={name}>
                {value}
              </u>
            ),
          )}
          <s key={'last' + (value % 3)}>{value}</s>
        </p>
      </div>
    );
    const lists = [
      ['a', 'x1', 'b'],
      ['x1', 'b', 'c'],
      ['x1', 'c'],
      ['x0', 'x1', 'x2', 'c'],
      [],
      ['text', 'a', null, 'x1'],
      [null, 'a', 'text', 'x1'],
      ['x1', 'a'],
      ['a', 'x3', 'x1'],
      ['b', 'x4'],
    ];
    let previous = [];
    for (let i = 0; i < 50; i++) {
      const names = lists[(i * 7 + (i >> 3)) % lists.length];
      const nodes = new Map();
      previous.forEach(name => {
        const node = container.querySelector('#' + name);
        nodes.set(name, node);
        // It keeps its state.
        nodes.set(name + ' mount', node.title);
      });
      await render(<App names={names} value={i} />);
      const present = names.filter(name => name !== null && name !== 'text');
      const elements = Array.from(container.querySelectorAll('i, u'));
      expect(elements.map(element => element.id)).toEqual(present);
      present.forEach((name, j) => {
        if (nodes.has(name)) {
          expect(elements[j]).toBe(nodes.get(name));
          expect(elements[j].title).toBe(nodes.get(name + ' mount'));
        }
        expect(elements[j].textContent).toBe('' + i);
      });
      const count = names.filter(name => name !== null).length;
      expect(container.textContent).toBe(('' + i).repeat(count + 2));
      previous = present;
    }
  });

  it('adds and removes rows anywhere in a long list', async () => {
    let log = [];
    const Row = React.memo(({id}) => {
      const [state] = React.useState(() => ({id}));
      React.useLayoutEffect(() => {
        log.push('+' + id);
        return () => log.push('-' + id);
      }, [id]);
      return <li title={state.id}>{id}</li>;
    });
    const App = ({ids, hasKeys}) => (
      <ul>
        {ids.map((id, i) =>
          id === null ? null : <Row key={hasKeys ? id : i} id={id} />,
        )}
      </ul>
    );
    let seed = 1;
    const random = count => {
      seed = (seed * 48271) % 2147483647;
      return seed % count;
    };
    let nextId = 100;
    let ids = Array.from({length: 100}, (_, i) => i);
    await render(<App ids={ids} hasKeys={true} />);
    for (let i = 0; i < 60; i++) {
      const previous = ids;
      const previousNodes = Array.from(container.querySelectorAll('li'));
      ids = ids.slice();
      for (let j = random(6); j >= 0; j--) {
        const at = random(ids.length);
        switch (random(5)) {
          case 0:
            ids.splice(at, 1 + random(10));
            break;
          case 1:
            ids.splice(at, 0, nextId++, null, nextId++);
            break;
          case 2:
            ids[at] = nextId++;
            break;
          case 3:
            ids.unshift(nextId++);
            break;
          default:
            // One that moves.
            if (i % 4 === 0) {
              ids.push(...ids.splice(at, 1));
            } else {
              ids.push(nextId++);
            }
        }
      }
      log = [];
      await render(<App ids={ids} hasKeys={true} />);
      const nodes = Array.from(container.querySelectorAll('li'));
      const rows = ids.filter(id => id !== null);
      const previousRows = previous.filter(id => id !== null);
      expect(nodes.map(node => node.textContent)).toEqual(rows.map(String));
      // What stays keeps its state and its element.
      expect(nodes.map(node => node.title)).toEqual(rows.map(String));
      rows.forEach((id, index) => {
        const before = previousRows.indexOf(id);
        if (before !== -1) {
          expect(nodes[index]).toBe(previousNodes[before]);
        }
      });
      expect(log.sort()).toEqual(
        [
          ...previousRows.filter(id => !rows.includes(id)).map(id => '-' + id),
          ...rows.filter(id => !previousRows.includes(id)).map(id => '+' + id),
        ].sort(),
      );
    }
    // Without keys, the ones at the same index are the same.
    await render(<App ids={ids} hasKeys={false} />);
    const first = container.querySelector('li');
    await render(<App ids={[ids[0], null, ...ids]} hasKeys={false} />);
    expect(container.querySelector('li')).toBe(first);
    expect(container.textContent).toBe(
      [ids[0], ...ids].filter(id => id !== null).join(''),
    );
  });

  it('shows a tree that has a provider in it', async () => {
    const Theme = React.createContext('none');
    const Size = React.createContext('none');
    let renders = 0;
    const Reader = () => {
      renders++;
      return <b>{React.useContext(Theme) + React.useContext(Size)}</b>;
    };
    let setTheme;
    const App = ({isShown}) => {
      const [theme, set] = React.useState('light');
      setTheme = set;
      return (
        <div>
          <Reader />
          {isShown ? (
            <section>
              <Theme value={theme}>
                <Reader />
                <Size value="large">
                  <Reader />
                </Size>
              </Theme>
              <Reader />
            </section>
          ) : null}
        </div>
      );
    };
    await render(<App isShown={false} />);
    renders = 0;
    await render(<App isShown={true} />);
    const html = theme =>
      '<div><b>nonenone</b><section>' +
      `<b>${theme}none</b><b>${theme}large</b><b>nonenone</b></section></div>`;
    expect(container.innerHTML).toBe(html('light'));
    expect(renders).toBe(4);
    await act(() => setTheme('dark'));
    expect(container.innerHTML).toBe(html('dark'));
    await render(<App isShown={false} />);
    expect(container.innerHTML).toBe('<div><b>nonenone</b></div>');
  });

  // The same element is added in three places. The last one needs a fiber, so all of
  // them are added again in another way, but what already rendered doesn't render again.
  describe('if the same element is added more than once', () => {
    let nextNumber;
    let effects;
    let show;

    async function addThreeTimes(reader, Parent) {
      function App() {
        const [isShown, setIsShown] = React.useState(false);
        show = () => setIsShown(true);
        return (
          <div>
            <main>
              {isShown ? <Parent value={1}>{reader}</Parent> : null}
              {isShown ? <Parent value={2}>{reader}</Parent> : null}
              {isShown ? (
                <Parent value={3}>
                  {reader}
                  <React.Suspense />
                </Parent>
              ) : null}
            </main>
          </div>
        );
      }
      await act(() => root.render(<App />));
      await act(() => show());
      return Array.from(container.querySelectorAll('i')).map(
        node => node.textContent,
      );
    }

    beforeEach(() => {
      nextNumber = 1;
      effects = [];
    });

    it('each shows the context of its own provider', async () => {
      const Context = React.createContext(0);
      function Reader() {
        const value = React.useContext(Context);
        const [first] = React.useState(value);
        return <i>{value + ' since ' + first}</i>;
      }
      expect(await addThreeTimes(<Reader />, Context.Provider)).toEqual([
        '1 since 1',
        '2 since 2',
        '3 since 3',
      ]);
    });

    it('each keeps what it created when it rendered', async () => {
      function Numbered() {
        const [number] = React.useState(() => nextNumber++);
        const id = React.useId();
        React.useLayoutEffect(() => {
          effects.push(number);
        }, [number]);
        return <i title={id}>{number}</i>;
      }
      const Parent = ({children}) => <p>{children}</p>;
      expect(await addThreeTimes(<Numbered />, Parent)).toEqual([
        '1',
        '2',
        '3',
      ]);
      expect(effects).toEqual([1, 2, 3]);
      const ids = Array.from(container.querySelectorAll('i')).map(
        node => node.title,
      );
      expect(ids).toEqual(ids.slice().sort());
    });

    it('each reads a context that changed while the render was paused', async () => {
      const Outer = React.createContext('a');
      const Inner = React.createContext(0);
      let setOuter;
      let add;
      function Reader() {
        const text = React.useContext(Outer) + React.useContext(Inner);
        Scheduler.log(text);
        return <i>{text}</i>;
      }
      const reader = <Reader />;
      const List = React.memo(() => {
        const [isShown, setIsShown] = React.useState(false);
        add = () => setIsShown(true);
        return (
          <main>
            {isShown
              ? [1, 2, 3, 4].map(value => (
                  <Inner.Provider key={value} value={value}>
                    {reader}
                    {value === 4 ? <React.Suspense /> : null}
                  </Inner.Provider>
                ))
              : null}
          </main>
        );
      });
      function App() {
        const [value, setValue] = React.useState('a');
        setOuter = setValue;
        return (
          <Outer.Provider value={value}>
            <List />
          </Outer.Provider>
        );
      }
      await act(() => root.render(<App />));
      await act(async () => {
        React.startTransition(() => add());
        await waitFor(['a1', 'a2']);
        ReactDOM.flushSync(() => setOuter('b'));
      });
      Scheduler.unstable_clearLog();
      expect(
        Array.from(container.querySelectorAll('i')).map(
          node => node.textContent,
        ),
      ).toEqual(['b1', 'b2', 'b3', 'b4']);
    });

    it('each shows its own context if there are others after a pause', async () => {
      const Context = React.createContext(0);
      let add;
      let setFirst;
      function Reader() {
        const value = React.useContext(Context);
        Scheduler.log(value);
        return <i>{value}</i>;
      }
      const reader = <Reader />;
      function List() {
        const [isShown, setIsShown] = React.useState(false);
        const [first, set] = React.useState(1);
        add = () => setIsShown(true);
        setFirst = set;
        return (
          <main>
            {isShown
              ? [first, first + 1, first + 2].map(value => (
                  <Context.Provider key={value} value={value}>
                    {reader}
                    {value === first + 2 ? <React.Suspense /> : null}
                  </Context.Provider>
                ))
              : null}
          </main>
        );
      }
      await act(() =>
        root.render(
          <div>
            <List />
          </div>,
        ),
      );
      for (let pauseAfter = 1; pauseAfter <= 3; pauseAfter++) {
        await act(() => root.render(null));
        await act(() =>
          root.render(
            <div>
              <List />
            </div>,
          ),
        );
        await act(async () => {
          React.startTransition(() => add());
          await waitFor([1, 2, 3].slice(0, pauseAfter));
          ReactDOM.flushSync(() => setFirst(2));
        });
        Scheduler.unstable_clearLog();
        expect(container.querySelector('main').innerHTML).toBe(
          '<i>2</i><i>3</i><i>4</i>',
        );
      }
    });
  });

  it('calls getSnapshotBeforeUpdate in order, before anything changes', async () => {
    const log = [];
    class Snapshot extends React.Component {
      getSnapshotBeforeUpdate(prevProps) {
        log.push(
          `${this.props.name}: ${prevProps.value} -> ${this.props.value}, ` +
            container.textContent,
        );
        return this.props.name + prevProps.value;
      }
      componentDidUpdate(_, __, snapshot) {
        log.push('snapshot ' + snapshot);
      }
      render() {
        return (
          <b>
            {this.props.value}
            {this.props.children}
          </b>
        );
      }
    }
    const App = ({value}) => (
      <div>
        <Snapshot name="a" value={value}>
          <Snapshot name="b" value={value} />
        </Snapshot>
        <React.Profiler id="needs a fiber" onRender={() => {}}>
          <Snapshot name="c" value={value} />
        </React.Profiler>
        <p>
          <Snapshot name="d" value={value} />
        </p>
      </div>
    );
    await render(<App value={0} />);
    await render(<App value={1} />);
    expect(log).toEqual([
      'b: 0 -> 1, 0000',
      'a: 0 -> 1, 0000',
      'c: 0 -> 1, 0000',
      'd: 0 -> 1, 0000',
      'snapshot b0',
      'snapshot a0',
      'snapshot c0',
      'snapshot d0',
    ]);
  });

  it('only looks at each update once to call getSnapshotBeforeUpdate', async () => {
    class Snapshot extends React.Component {
      getSnapshotBeforeUpdate() {
        return null;
      }
      componentDidUpdate() {}
      render() {
        return this.props.value;
      }
    }
    const App = ({count, value}) => {
      const items = Array.from({length: count}, (_, i) => i);
      return (
        <div>
          {[
            ...items.map(i => (
              <p key={i} className="row">
                <Snapshot value={value} />
              </p>
            )),
            ...items.map(i => (
              <React.Profiler key={-i - 1} id="fiber" onRender={() => {}}>
                <Snapshot value={value} />
              </React.Profiler>
            )),
          ]}
        </div>
      );
    };

    const {reads} = await countReadsOfRows(App, 20);
    const twice = await countReadsOfRows(App, 40);
    expect(twice.text).toBe('1'.repeat(80));
    expect(twice.reads).toBeLessThan(reads * 2.5);
  });

  it('only goes through a list once if what is in it adds something too', async () => {
    const App = ({count, value}) => {
      const rows = Array.from({length: count}, (_, i) =>
        i % 2 === 0 ? (
          <li className="row">{value === 1 ? <b>a</b> : null}</li>
        ) : value === 1 ? (
          <li>b</li>
        ) : null,
      );
      // Without keys, or adding several goes another way.
      return <div>{React.createElement('ul', null, ...rows)}</div>;
    };
    const {reads} = await countReadsOfRows(App, 40);
    const twice = await countReadsOfRows(App, 80);
    expect(twice.text).toBe('ab'.repeat(40));
    expect(twice.reads).toBeLessThan(reads * 2.5);
  });

  it('reads the right context if one element is in several rows of a paused render', async () => {
    const Context = React.createContext('default');
    const Reader = () => {
      const value = React.useContext(Context);
      Scheduler.log(value);
      return value;
    };
    const reader = <Reader />;
    const setters = {};
    const List = ({name}) => {
      const [{rows, count}, setState] = React.useState({rows: [], count: 0});
      setters[name] = setState;
      Scheduler.log(name);
      return (
        <ul title={count}>
          {rows.map(row => (
            <Context key={row} value={row}>
              <i title={row}>{reader}</i>
              {row === 'd' ? <React.Activity mode="hidden" /> : null}
              <p>
                <i title={row}>{reader}</i>
              </p>
            </Context>
          ))}
        </ul>
      );
    };
    const App = () => (
      <main>
        <List name="first" />
        <section>
          <List name="second" />
        </section>
      </main>
    );
    // Wherever it pauses, and the first list is empty again after that.
    for (let i = 1; i < 12; i++) {
      const list = document.createElement('div');
      const listRoot = ReactDOMClient.createRoot(list);
      await act(() => listRoot.render(<App />));
      Scheduler.unstable_clearLog();
      await act(async () => {
        React.startTransition(() => {
          setters.first({rows: ['a', 'b'], count: 1});
          setters.second({rows: ['c', 'd'], count: 1});
        });
        await null;
        Scheduler.unstable_flushNumberOfYields(i);
        Scheduler.unstable_clearLog();
        ReactDOM.flushSync(() => setters.first({rows: [], count: 2}));
        await null;
        Scheduler.unstable_flushAllWithoutAsserting();
        Scheduler.unstable_clearLog();
      });
      expect(list.textContent).toBe('ccdd');
    }
  });

  it('fails once in each parent if several elements cannot be created', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? this.props.name + ' failed'
          : this.props.children;
      }
    }
    const Invalid = 'not a name';
    const App = ({count, value}) => (
      <Boundary name="outer">
        <section>
          <Boundary name="inner">
            <div>
              {Array.from({length: count}, (_, i) => (
                <p key={i}>
                  <i>
                    <u>{value === 1 ? <Invalid /> : null}</u>
                  </i>
                </p>
              ))}
            </div>
          </Boundary>
          <b>{value}</b>
        </section>
      </Boundary>
    );
    const counts = [1, 2, 3, 10];
    for (let i = 0; i < counts.length; i++) {
      const count = counts[i];
      await render(<App key={count} count={count} value={0} />);
      const createElement = jest.spyOn(document, 'createElement');
      let calls;
      try {
        await render(<App key={count} count={count} value={1} />);
        calls = createElement.mock.calls.filter(([type]) => type === Invalid);
      } finally {
        createElement.mockRestore();
      }
      expect(container.innerHTML).toBe(
        '<section>inner failed<b>1</b></section>',
      );
      // Once in each parent, and then where it's handled, and again without pausing.
      expect(calls.length).toBeLessThanOrEqual(count + 2);
    }
  });

  it('updates a context that is used as a child', async () => {
    const Context = React.createContext('none');
    const Other = React.createContext('none');
    const list = ['in a list: ', Context];
    const App = ({value}) => (
      <Context value={value}>
        <section>
          <p>{Context}</p>
          <i title="same">{list}</i>
          <React.StrictMode>{Context}</React.StrictMode>
          <Other value="other">{Context}</Other>
          <React.Suspense>{Context}</React.Suspense>
          <Context value={value + ' inside'}>{Context}</Context>
        </section>
      </Context>
    );
    const values = ['a', 'b', 'c'];
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      await render(<App value={value} />);
      expect(container.innerHTML).toBe(
        `<section><p>${value}</p><i title="same">in a list: ${value}</i>` +
          `${value}${value}${value}${value} inside</section>`,
      );
    }
  });

  it('updates every element that has the same context as a child', async () => {
    const Context = React.createContext('none');
    // These are never created again, so only the context says that they changed.
    const first = <p>{Context}</p>;
    const second = <i>{Context}</i>;
    const App = ({value}) => (
      <Context value={value}>
        <div>
          {first}
          {second}
          <>{Context}</>
        </div>
      </Context>
    );
    await render(<App value="a" />);
    expect(container.innerHTML).toBe('<div><p>a</p><i>a</i>a</div>');
    await render(<App value="b" />);
    expect(container.innerHTML).toBe('<div><p>b</p><i>b</i>b</div>');
  });

  it('updates a context that is used as a child in hidden content', async () => {
    const Theme = React.createContext(null);
    function Text() {
      return (
        <p>
          <b>{Theme}</b>
        </p>
      );
    }
    const App = ({theme}) => (
      <Theme value={theme}>
        <React.Activity mode="hidden">
          <Text />
        </React.Activity>
      </Theme>
    );
    await act(() => root.render(<App theme="light" />));
    expect(container.textContent).toBe('light');
    // The hidden content renders after the provider has committed. So it can only tell by
    // its lanes that the context changed.
    await act(() => root.render(<App theme="dark" />));
    expect(container.textContent).toBe('dark');
  });

  it('remembers what a component reads if it also has a context as a child', async () => {
    const Context = React.createContext('none');
    const Child = React.createContext('none');
    const Other = ({count}) => <i>{count}</i>;
    let setCount;
    const Counter = React.memo(() => {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <div>
          <Reader count={count} />
        </div>
      );
    });
    function Reader({count}) {
      const value = React.useContext(Context);
      return (
        <>
          <Other count={count} />
          {value}
          {Child}
        </>
      );
    }
    const App = ({value, child}) => (
      <Context value={value}>
        <Child value={child}>
          <Counter />
        </Child>
      </Context>
    );
    await render(<App value="a" child="x" />);
    expect(container.innerHTML).toBe('<div><i>0</i>ax</div>');
    await act(() => setCount(1));
    expect(container.innerHTML).toBe('<div><i>1</i>ax</div>');
    await render(<App value="b" child="x" />);
    expect(container.innerHTML).toBe('<div><i>1</i>bx</div>');
    await render(<App value="b" child="y" />);
    expect(container.innerHTML).toBe('<div><i>1</i>by</div>');
  });

  it('updates what is next to a context that did not change in there', async () => {
    const Context = React.createContext('none');
    const Shadowed = React.createContext('none');
    const Reader = React.memo(() => React.useContext(Context));
    const Both = () => (
      <>
        {Shadowed}
        <b>{Context}</b>
        <Reader />
      </>
    );
    const Inner = React.memo(() => (
      <Shadowed value="same">
        <Both />
      </Shadowed>
    ));
    const App = ({value}) => (
      <Context value={value}>
        <Shadowed value={value}>
          <Inner />
        </Shadowed>
      </Context>
    );
    await render(<App value="1" />);
    expect(container.innerHTML).toBe('same<b>1</b>1');
    await render(<App value="2" />);
    expect(container.innerHTML).toBe('same<b>2</b>2');
  });

  it('updates a context that is a child next to a component that reads it', async () => {
    const Context = React.createContext('none');
    const Reads = () => <i>{React.useContext(Context)}</i>;
    const Unchanged = React.memo(() => (
      <p>
        <Reads />
        <b>{Context}</b>
      </p>
    ));
    const App = ({value}) => (
      <Context value={value}>
        <Unchanged />
      </Context>
    );
    await render(<App value="a" />);
    expect(container.innerHTML).toBe('<p><i>a</i><b>a</b></p>');
    await render(<App value="b" />);
    expect(container.innerHTML).toBe('<p><i>b</i><b>b</b></p>');
  });

  it('attaches the refs of added elements twice in StrictMode', async () => {
    const log = [];
    const ref = node => {
      log.push('attach');
      return () => log.push('detach');
    };
    const App = ({isOpen}) => (
      <div>
        <p>{isOpen ? <b ref={ref} /> : null}</p>
      </div>
    );
    const renderStrict = isOpen =>
      render(
        <React.StrictMode>
          <App isOpen={isOpen} />
        </React.StrictMode>,
      );
    await renderStrict(false);
    await renderStrict(true);
    expect(log).toEqual(__DEV__ ? ['attach', 'detach', 'attach'] : ['attach']);
  });

  it('compares the ref of a memoized component like its other props', async () => {
    const Child = React.memo(props => ('ref' in props ? 'has a ref' : 'none'));
    let setHasRef;
    const App = () => {
      const [hasRef, _setHasRef] = React.useState(false);
      setHasRef = _setHasRef;
      return hasRef ? <Child ref={null} /> : <Child />;
    };
    await render(<App />);
    expect(container.textContent).toBe('none');
    await act(() => setHasRef(true));
    expect(container.textContent).toBe('has a ref');
  });

  it('updates and adds a lot of nested components', async () => {
    // Three trees that are this deep are compared at once, which isn't an endless loop.
    global.__MAX_ITERATIONS__ = 20000;
    const depth = 1000;
    const Nested = ({level, value}) =>
      level === 0 ? <i>{value}</i> : <Nested level={level - 1} value={value} />;
    const Context = React.createContext(0);
    const Reader = () => React.useContext(Context);
    let reader = <Reader />;
    for (let i = 0; i < depth; i++) {
      reader = <b>{reader}</b>;
    }
    const App = ({value}) => (
      <Context value={value}>
        <div>
          <Nested level={depth} value={value} />
          <p>{value > 0 ? <Nested level={depth} value={value} /> : null}</p>
          {reader}
        </div>
      </Context>
    );
    await render(<App value={0} />);
    expect(container.textContent).toBe('00');
    await render(<App value={1} />);
    expect(container.textContent).toBe('111');
    await render(<App value={2} />);
    expect(container.textContent).toBe('222');
    global.__MAX_ITERATIONS__ = 0;
  });

  it('moves keyed children past empty siblings in order', async () => {
    const Empty = () => null;
    const App = ({order}) => (
      <div>
        {order.map(id => (id < 0 ? <Empty key={id} /> : <b key={id}>{id}</b>))}
      </div>
    );
    await render(<App order={[1, 2, 3, -1, -2, -3, 4]} />);
    const list = container.firstChild;
    const [one, two, three, tail] = list.children;
    // Each empty sibling stays in place, so all three moves target the tail.
    const insert = jest.spyOn(list, 'insertBefore');
    try {
      await render(<App order={[-1, 3, -2, 1, -3, 2, 4]} />);
      expect(insert).toHaveBeenCalledTimes(3);
      [three, one, two].forEach((node, i) => {
        expect(insert.mock.calls[i][0]).toBe(node);
        expect(insert.mock.calls[i][1]).toBe(tail);
        expect(list.children[i]).toBe(node);
      });
      expect(list.lastChild).toBe(tail);
    } finally {
      insert.mockRestore();
    }
  });

  function countSiblingReads(fiber) {
    let sibling = fiber.sibling;
    let reads = 0;
    Object.defineProperty(fiber, 'sibling', {
      get() {
        reads++;
        return sibling;
      },
      set(next) {
        sibling = next;
      },
      configurable: true,
    });
    return () => reads;
  }

  it('looks past a run of empty siblings only once when revealing them', async () => {
    const setters = [];
    function Cell({index, show}) {
      const [visible, setVisible] = React.useState(false);
      setters[index] = setVisible;
      return show || visible ? <b>{index < 100 ? 'a' : 'b'}</b> : null;
    }
    function App({show}) {
      const cells = [];
      for (let i = 0; i < 200; i++) {
        if (i === 100) {
          cells.push(<i key="middle">|</i>);
        }
        cells.push(<Cell key={i} index={i} show={show} />);
      }
      return (
        <section>
          <div>{cells}</div>
          <u>outside</u>
        </section>
      );
    }
    await render(<App show={false} />);
    const [list, outside] = container.firstChild.children;
    const separator = list.firstChild;
    const key = Object.keys(list).find(name => name.startsWith('__reactFiber'));
    // Without a shared insertion point every earlier cell visits this one.
    let cell = list[key].child;
    for (let i = 1; i < 100; i++) {
      cell = cell.sibling;
    }
    const reads = countSiblingReads(cell);
    function checkList(show) {
      expect(container.firstChild.firstChild).toBe(list);
      expect(list.nextSibling).toBe(outside);
      expect(list.textContent).toBe(
        show ? 'a'.repeat(100) + '|' + 'b'.repeat(100) : '|',
      );
      expect(list.children[show ? 100 : 0]).toBe(separator);
    }
    await render(<App show={true} />);
    checkList(true);
    await render(<App show={false} />);
    checkList(false);
    // This time the new children have Placement instead of a direct update.
    await act(() => {
      for (let i = 0; i < setters.length; i++) {
        setters[i](true);
      }
    });
    checkList(true);
    expect(reads()).toBeLessThan(50);
  });

  it('shares the insertion point when each sibling reveals several nodes', async () => {
    const setters = [];
    function Row({index}) {
      const [open, setOpen] = React.useState(false);
      setters[index] = setOpen;
      return open ? (
        <>
          <dt>{index}</dt>
          <dd>details</dd>
        </>
      ) : null;
    }
    const rows = Array.from({length: 200}, (_, i) => <Row key={i} index={i} />);
    rows.splice(100, 0, <dt key="middle">middle</dt>);
    await render(<dl>{rows}</dl>);
    const list = container.firstChild;
    const middle = list.firstChild;
    const key = Object.keys(list).find(name => name.startsWith('__reactFiber'));
    let row = list[key].child;
    for (let i = 1; i < 99; i++) {
      row = row.sibling;
    }
    // Each search used to walk through all the remaining pairs.
    const reads = countSiblingReads(row);
    await act(() => {
      setters.forEach(setOpen => setOpen(true));
    });
    expect(list.children[200]).toBe(middle);
    const expected = Array.from({length: 200}, (_, i) => i + 'details');
    expected.splice(100, 0, 'middle');
    expect(list.textContent).toBe(expected.join(''));
    expect(reads()).toBeGreaterThan(0);
    expect(reads()).toBeLessThan(20);
  });

  it('uses the same insertion point for a group that expands and moves', async () => {
    const ids = Array.from({length: 300}, (_, i) => i);
    const App = ({open, tail}) => (
      <dl>
        {(open ? ids.slice().reverse() : ids).map(id => (
          <React.Fragment key={id}>
            <dt>{id}</dt>
            {open && <dd>details</dd>}
          </React.Fragment>
        ))}
        {tail && <dt key="end">end</dt>}
      </dl>
    );

    for (let t = 0; t < 2; t++) {
      const tail = t === 0;
      await render(<App open={false} tail={tail} />);
      const list = container.firstChild;
      const titles = Array.from(list.children);
      const key = Object.keys(list).find(name =>
        name.startsWith('__reactFiber'),
      );
      // The first insertion is before any group moves. Count how many
      // later searches pass through a group near the end.
      let reads;
      const method = tail ? 'insertBefore' : 'appendChild';
      const insert = list[method];
      const spy = jest.spyOn(list, method).mockImplementationOnce(function (
        ...args
      ) {
        // It only has another fiber if it doesn't move without one.
        const group = titles[ids.length - 251][key].return;
        reads = countSiblingReads(group.alternate || group);
        return insert.apply(this, args);
      });
      try {
        await render(<App open={true} tail={tail} />);
      } finally {
        spy.mockRestore();
      }
      let node = list.firstChild;
      for (let i = ids.length - 1; i >= 0; i--) {
        expect(node).toBe(titles[i]);
        expect(node.nextSibling.textContent).toBe('details');
        node = node.nextSibling.nextSibling;
      }
      expect(node).toBe(tail ? titles[ids.length] : null);
      expect(reads()).toBeGreaterThan(0);
      expect(reads()).toBeLessThan(20);
    }
  });

  it('finds the place of many removed children without starting over', async () => {
    const App = ({count, value}) => (
      <div>
        <ul>
          {Array.from({length: count}, (_, i) => (
            <li key={i}>{i === 0 ? value : null}</li>
          ))}
        </ul>
      </div>
    );
    await render(<App count={1000} value={0} />);
    const list = container.querySelector('ul');
    const key = Object.keys(list).find(name => name.startsWith('__reactFiber'));
    // Counts how often it looks at the first child to get to the others.
    const reads = countSiblingReads(list[key].child);
    await render(<App count={500} value={1} />);
    expect(container.querySelectorAll('li').length).toBe(500);
    expect(reads()).toBeLessThan(50);
  });

  it('ignores functions and symbols that an update adds', async () => {
    const {assertConsoleErrorDev} = require('internal-test-utils');
    const App = ({replaced, added}) => (
      <div>
        <p>{replaced}</p>
        <section>
          <i />
          {added}
        </section>
      </div>
    );
    function fn() {}
    await render(<App replaced={<b />} added={null} />);
    await render(<App replaced={fn} added={fn} />);
    assertConsoleErrorDev([
      'Functions are not valid as a React child. This may happen if you return fn ' +
        'instead of <fn /> from render. Or maybe you meant to call this function ' +
        'rather than return it.\n' +
        '  <p>{fn}</p>\n' +
        '    in p (at **)\n' +
        '    in App (at **)',
      'Functions are not valid as a React child. This may happen if you return fn ' +
        'instead of <fn /> from render. Or maybe you meant to call this function ' +
        'rather than return it.\n' +
        '  <section>{fn}</section>\n' +
        '    in section (at **)\n' +
        '    in App (at **)',
    ]);
    const expected = '<div><p></p><section><i></i></section></div>';
    expect(container.innerHTML).toBe(expected);

    await render(<App replaced={<b />} added={null} />);
    await render(<App replaced={Symbol('a')} added={Symbol('b')} />);
    assertConsoleErrorDev([
      'Symbols are not valid as a React child.\n' +
        '  <p>Symbol(a)</p>\n' +
        '    in p (at **)\n' +
        '    in App (at **)',
      'Symbols are not valid as a React child.\n' +
        '  <section>Symbol(b)</section>\n' +
        '    in section (at **)\n' +
        '    in App (at **)',
    ]);
    expect(container.innerHTML).toBe(expected);

    await render(<App replaced={<b />} added={null} />);
    await render(<App replaced={0} added={BigInt(1)} />);
    expect(container.innerHTML).toBe(
      '<div><p>0</p><section><i></i>1</section></div>',
    );
  });

  describe('if a promise is next to something that an update adds', () => {
    const createResolved = value => {
      const promise = Promise.resolve(value);
      promise.status = 'fulfilled';
      promise.value = value;
      return promise;
    };

    async function expectSecond(Added, expected) {
      const second = createResolved('second');
      class ErrorBoundary extends React.Component {
        state = {didCatch: false};
        static getDerivedStateFromError() {
          return {didCatch: true};
        }
        render() {
          return this.state.didCatch ? 'caught' : this.props.children;
        }
      }
      let setShow;
      function App() {
        const [show, _setShow] = React.useState(false);
        setShow = _setShow;
        return (
          <section>
            <div>
              <ErrorBoundary>
                <React.Suspense fallback="inner">
                  <p>{show ? <Added /> : null}</p>
                </React.Suspense>
              </ErrorBoundary>
            </div>
            {second}
          </section>
        );
      }
      await render(
        <React.Suspense fallback="outer">
          <App />
        </React.Suspense>,
      );
      await act(() => ReactDOM.flushSync(() => setShow(true)));
      expect(container.innerHTML).toBe(expected);
    }

    it('does not wait for the one that suspended', async () => {
      const pending = new Promise(() => {});
      await expectSecond(
        () => pending,
        '<section><div><p style="display: none;"></p>inner</div>second</section>',
      );
    });

    it('does not show the value of the one before', async () => {
      const first = createResolved('first');
      const pending = new Promise(() => {});
      await expectSecond(
        () => [first, pending],
        '<section><div><p style="display: none;"></p>inner</div>second</section>',
      );
    });

    it('does not mix them up if there was an error', async () => {
      const first = createResolved('first');
      await expectSecond(
        () => [first, {invalid: true}],
        '<section><div>caught</div>second</section>',
      );
    });
  });

  it('handles events on elements that an update added', async () => {
    const log = [];
    const App = ({isOpen, value}) => (
      <div onClick={() => log.push('parent ' + value)}>
        <p>
          {isOpen ? (
            <button onClick={() => log.push('button ' + value)}>click</button>
          ) : null}
        </p>
      </div>
    );
    await render(<App isOpen={false} value={1} />);
    await render(<App isOpen={true} value={2} />);
    await act(() => container.querySelector('button').click());
    expect(log.splice(0)).toEqual(['button 2', 'parent 2']);
    await render(<App isOpen={true} value={3} />);
    await act(() => container.querySelector('button').click());
    expect(log.splice(0)).toEqual(['button 3', 'parent 3']);
    const button = container.querySelector('button');
    await render(<App isOpen={false} value={4} />);
    expect(container.innerHTML).toBe('<div><p></p></div>');
    await act(() => button.click());
    expect(log).toEqual([]);
  });

  it('unmounts what has effects or refs when an element is removed', async () => {
    const log = [];
    const Effect = ({name}) => {
      React.useEffect(() => {
        log.push('mount ' + name);
        return () => log.push('unmount ' + name);
      }, [name]);
      return name;
    };
    class Class extends React.Component {
      componentWillUnmount() {
        log.push('unmount class');
      }
      render() {
        return 'class';
      }
    }
    const ref = node => {
      log.push(node === null ? 'detach' : 'attach');
    };
    const kinds = {
      effect: <Effect name="effect" />,
      class: <Class />,
      ref: <i ref={ref} />,
      nothing: null,
    };
    const App = ({kind, isOpen}) => (
      <div>
        <p>{isOpen ? <b>{kinds[kind]}</b> : null}</p>
      </div>
    );
    const expected = {
      effect: ['mount effect', 'unmount effect'],
      class: ['unmount class'],
      ref: ['attach', 'detach'],
      nothing: [],
    };
    const names = Object.keys(kinds);
    for (let i = 0; i < names.length; i++) {
      const kind = names[i];
      await render(<App kind={kind} isOpen={false} />);
      await render(<App kind={kind} isOpen={true} />);
      await render(<App kind={kind} isOpen={false} />);
      expect(log.splice(0)).toEqual(expected[kind]);
      expect(container.innerHTML).toBe('<div><p></p></div>');
    }
  });

  it('does not compare first if the structure changed the last time', async () => {
    const {jsx} = require('react/jsx-runtime');
    let reads = 0;
    const App = ({isOpen, text}) => {
      const counted = jsx('i', {
        get title() {
          reads++;
          return text + isOpen;
        },
      });
      return (
        <div>
          <section>
            {counted}
            {/* To move something, it needs a fiber. */}
            {isOpen
              ? [<b key="open">open</b>, <u key="other" />]
              : [<u key="other" />, <b key="open" />]}
            {text}
          </section>
        </div>
      );
    };
    const update = async props => {
      reads = 0;
      await render(<App {...props} />);
      return reads;
    };
    await update({isOpen: false, text: 'a'});
    // The first time, it only finds out after comparing it.
    const first = await update({isOpen: true, text: 'a'});
    const second = await update({isOpen: false, text: 'a'});
    expect(second).toBeLessThan(first);
    expect(await update({isOpen: true, text: 'a'})).toBe(second);
    expect(container.textContent).toBe('opena');
    // If only the text changes, it goes back to updating it without fibers.
    await update({isOpen: true, text: 'b'});
    const section = container.querySelector('section');
    await update({isOpen: true, text: 'c'});
    expect(container.textContent).toBe('openc');
    expect(container.querySelector('section')).toBe(section);
  });

  it('does not compare nested elements again at every level', async () => {
    const {jsx} = require('react/jsx-runtime');
    let reads = 0;
    const App = ({isOpen}) => {
      const counted = jsx('i', {
        get title() {
          reads++;
          return 'same';
        },
      });
      let element = (
        <section>
          {counted}
          {isOpen ? <b>open</b> : null}
        </section>
      );
      for (let i = 0; i < 20; i++) {
        element = <div>{element}</div>;
      }
      return element;
    };
    await render(<App isOpen={false} />);
    for (let i = 0; i < 4; i++) {
      reads = 0;
      await render(<App isOpen={i % 2 === 0} />);
      expect(container.textContent).toBe(i % 2 === 0 ? 'open' : '');
      expect(reads).toBeLessThan(10);
    }
  });

  it('renders what is in new elements after components before them', async () => {
    const log = [];
    const Row = ({name}) => {
      log.push(name);
      return <b>{name}</b>;
    };
    const App = ({ids}) => (
      <main>
        <React.Profiler id="needs a fiber" onRender={() => {}}>
          <Row name={'before ' + ids.join()} />
        </React.Profiler>
        <ul>
          {ids.map(id => (
            <li key={id}>
              <Row name={id} />
            </li>
          ))}
        </ul>
      </main>
    );
    await render(<App ids={['a', 'b']} />);
    log.length = 0;
    await act(() =>
      ReactDOM.flushSync(() => root.render(<App ids={['c', 'b', 'a']} />)),
    );
    expect(log).toEqual(['before c,b,a', 'c', 'b', 'a']);
    expect(container.textContent).toBe('before c,b,acba');
  });

  it('updates elements in the same order as components next to them', async () => {
    // A custom element runs code as soon as an attribute changes, and can look at
    // what's next to it.
    const log = [];
    class LogChange extends HTMLElement {
      static get observedAttributes() {
        return ['value'];
      }
      attributeChangedCallback(name, previous, value) {
        const sibling = this.previousElementSibling;
        log.push(this.id + (sibling === null ? '' : ' after ' + sibling.title));
      }
    }
    customElements.define('log-change', LogChange);
    const Component = ({children, ...props}) => (
      <log-change {...props}>{children}</log-change>
    );
    const App = ({value}) => (
      <section>
        <log-change id="a" title={value} value={value} />
        <Component id="b" title={value} value={value} />
        <p title={value}>
          <log-change id="c" title={value} value={value} />
          <log-change id="d" title={value} value={value}>
            <log-change id="e" title={value} value={value} />
          </log-change>
        </p>
        <Component id="f" title={value} value={value}>
          <log-change id="g" title={value} value={value} />
        </Component>
        <p title={value}>
          <log-change id="h" title={value} value={value} />
          <Component id="i" title={value} value={value} />
          <log-change id="j" title={value} value={value} />
        </p>
        <log-change id="k" title={value} value={value} />
      </section>
    );
    await render(<App value="old" />);
    log.length = 0;
    await render(<App value="new" />);
    expect(log).toEqual([
      'a',
      'b after new',
      'c',
      'e',
      'd after new',
      'g',
      'f after new',
      'h',
      'i after new',
      'j after new',
      'k after new',
    ]);
  });

  it('updates back to elements that were rendered before', async () => {
    const Page = ({element}) => element;
    const elements = [0, 1].map(value => (
      <div>
        <p title={'title ' + value}>
          <b>{value}</b>
          {'text ' + value}
        </p>
        <i>same</i>
      </div>
    ));
    const order = [0, 1, 0, 1, 1, 0];
    for (let i = 0; i < order.length; i++) {
      const index = order[i];
      await render(<Page element={elements[index]} />);
      expect(container.innerHTML).toBe(
        `<div><p title="title ${index}"><b>${index}</b>text ${index}</p>` +
          '<i>same</i></div>',
      );
    }
  });

  it('updates components inside of elements that are the same', async () => {
    const Context = React.createContext('');
    let setCount;
    function Count() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return <b>{count + React.useContext(Context)}</b>;
    }
    const same = (
      <p>
        <Count />
      </p>
    );
    let setTitle;
    function Page() {
      const [title, _setTitle] = React.useState('a');
      setTitle = _setTitle;
      return (
        <div title={title}>
          <section>{same}</section>
        </div>
      );
    }
    const page = <Page />;
    const text = () => container.querySelector('b').textContent;
    await render(<Context value="x">{page}</Context>);
    expect(text()).toBe('0x');
    await act(() => setTitle('b'));
    await act(() => {
      setTitle('c');
      setCount(1);
    });
    expect(text()).toBe('1x');
    await act(() => {
      root.render(<Context value="y">{page}</Context>);
      setTitle('d');
    });
    expect(text()).toBe('1y');
    expect(container.firstChild.title).toBe('d');
  });

  it('calls the event handler of the last render', async () => {
    const log = [];
    const Button = ({value}) => (
      <div>
        <button onClick={() => log.push(value)}>Same text</button>
      </div>
    );
    for (let value = 0; value < 3; value++) {
      await render(<Button value={value} />);
      container.querySelector('button').click();
    }
    expect(log).toEqual([0, 1, 2]);
  });

  it('attaches a ref that changes', async () => {
    const log = [];
    const Page = ({value}) => (
      <div>
        <p ref={element => log.push(element === null ? 'detach' : value)}>
          {value}
        </p>
      </div>
    );
    await render(<Page value={0} />);
    await render(<Page value={1} />);
    expect(log).toEqual([0, 'detach', 1]);
  });

  it('continues a paused render after an element that it changes was updated', async () => {
    let setA;
    let setB;
    function Later() {
      Scheduler.log('Later');
      return null;
    }
    const Cell = React.memo(({a, b}) => (
      <div title={a}>
        <p>{a}</p>
        <p>{b}</p>
      </div>
    ));
    function Page() {
      const [a, _setA] = React.useState(0);
      const [b, _setB] = React.useState(0);
      setA = _setA;
      setB = _setB;
      return (
        <>
          <Cell a={a} b={b} />
          <Later />
          <Later />
        </>
      );
    }
    await render(<Page />);
    Scheduler.unstable_clearLog();
    React.startTransition(() => setA(1));
    await waitFor(['Later']);
    ReactDOM.flushSync(() => setB(1));
    Scheduler.unstable_clearLog();
    expect(container.innerHTML).toBe('<div title="0"><p>0</p><p>1</p></div>');
    await waitForAll(['Later', 'Later']);
    expect(container.innerHTML).toBe('<div title="1"><p>1</p><p>1</p></div>');
  });

  it('keeps hidden content hidden if it updates', async () => {
    let setText;
    function Content() {
      const [text, _setText] = React.useState('a');
      setText = _setText;
      return (
        <p style={{color: text === 'a' ? 'red' : 'blue'}}>
          <b>{text}</b>
        </p>
      );
    }
    await render(
      <React.Activity mode="hidden">
        <Content />
      </React.Activity>,
    );
    const element = container.querySelector('p');
    expect(element.style.display).toBe('none');
    await act(() => setText('b'));
    expect(element.textContent).toBe('b');
    expect(element.style.color).toBe('blue');
    expect(element.style.display).toBe('none');
  });

  // DIRECT_UPDATES_TREES=5000 runs more.
  it('has the same result as rendering from scratch', async () => {
    const Context = React.createContext(0);
    let seed = 1;
    const random = max => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    let nextKey = 0;
    const tags = ['div', 'p', 'b', 'i', 'section', 'input', 'select', 'svg'];
    const kinds = {
      Plain: props => props.children,
      Memo: React.memo(props => props.children),
      Reads: ({children}) => (
        <u>
          {React.useContext(Context)}
          {children}
        </u>
      ),
      Provides: ({value, children}) => (
        <Context value={value}>{children}</Context>
      ),
    };
    // Describes an element, so that it can be changed.
    const create = depth => {
      const roll = random(depth > 3 ? 4 : 12);
      if (roll < 2) {
        return {text: random(5)};
      }
      if (roll === 2) {
        return {nothing: [null, false, undefined][random(3)]};
      }
      const node = {
        type: tags[random(depth > 3 ? 4 : tags.length)],
        props: {title: 't' + random(3), 'data-x': random(2)},
        key: random(4) === 0 ? 'k' + nextKey++ : null,
        isStatic: random(5) === 0,
        children: [],
      };
      if (roll > 8) {
        node.type = Object.keys(kinds)[random(4)];
        node.props = {value: random(3)};
      } else if (roll === 8) {
        node.type = random(2) === 0 ? 'fragment' : 'array';
        node.props = {};
      }
      if (node.type !== 'input') {
        const count = random(4);
        for (let i = 0; i < count; i++) {
          node.children.push(create(depth + 1));
        }
      }
      if (node.type === 'select') {
        node.children = [
          {type: 'option', props: {}, key: null, children: [{text: 1}]},
        ];
      }
      return node;
    };
    const change = (node, depth) => {
      if (!node.children) {
        return random(3) === 0 ? create(depth) : node;
      }
      if (random(14) === 0) {
        return create(depth);
      }
      if (random(3) === 0) {
        // Nothing in it changes.
        return node;
      }
      const next = {...node, props: {...node.props}, element: undefined};
      if (random(3) === 0) {
        if ('title' in next.props && random(3) === 0) {
          delete next.props.title;
        } else {
          next.props.title = 't' + random(3);
        }
        next.props.value = 'value' in node.props ? random(3) : next.props.value;
        if (next.props.value === undefined) {
          delete next.props.value;
        }
      }
      next.children = node.children.map(child => change(child, depth + 1));
      if (random(12) === 0 && node.type !== 'input') {
        next.children.splice(random(4), random(2), create(depth + 1));
      }
      return next;
    };
    const toElement = node => {
      if (node.text !== undefined) {
        return node.text;
      }
      if (!node.children) {
        return node.nothing;
      }
      if (node.isStatic && node.element) {
        return node.element;
      }
      if (node.type === 'array') {
        return node.children.map(toElement);
      }
      const type =
        node.type === 'fragment'
          ? React.Fragment
          : kinds[node.type] || node.type;
      const props = node.type === 'fragment' ? {} : {...node.props};
      if (node.key !== null) {
        props.key = node.key;
      }
      if (type === 'input') {
        delete props.children;
        node.element = React.createElement(type, props);
      } else {
        node.element = React.createElement(
          type,
          props,
          ...node.children.map(toElement),
        );
      }
      return node.element;
    };
    const App = ({element}) => <main>{element}</main>;
    const error = console.error;
    // Some of it is nested in ways that aren't valid.
    console.error = () => {};
    try {
      const trees = +process.env.DIRECT_UPDATES_TREES || 60;
      for (let i = 0; i < trees; i++) {
        root = ReactDOMClient.createRoot(document.createElement('div'));
        let node = create(0);
        for (let step = 0; step < 12; step++) {
          const current = node;
          const element = toElement(current);
          ReactDOM.flushSync(() => root.render(<App element={element} />));
          const fresh = document.createElement('div');
          const freshRoot = ReactDOMClient.createRoot(fresh);
          ReactDOM.flushSync(() => freshRoot.render(<App element={element} />));
          const updated = root._internalRoot.containerInfo;
          if (!updated.isEqualNode(fresh)) {
            throw new Error(
              `Tree ${i}, step ${step}\nExpected: ${fresh.innerHTML}\n` +
                `Received: ${updated.innerHTML}`,
            );
          }
          freshRoot.unmount();
          // React cleans up its roots in a microtask.
          await null;
          Scheduler.unstable_flushAllWithoutAsserting();
          node = change(node, 0);
        }
      }
    } finally {
      console.error = error;
    }
  });

  it('removes a bigint that was the only child of an element', async () => {
    function App({count}) {
      return (
        <div>
          <p>{count}</p>
        </div>
      );
    }
    await act(() => root.render(<App count={BigInt(1)} />));
    expect(container.innerHTML).toBe('<div><p>1</p></div>');
    await act(() => root.render(<App count={BigInt(2)} />));
    expect(container.innerHTML).toBe('<div><p>2</p></div>');
    await act(() => root.render(<App count={null} />));
    expect(container.innerHTML).toBe('<div><p></p></div>');
  });

  it('keeps an element that becomes the only child, wherever it was', async () => {
    const input = <input />;
    const cases = [
      // The next one is the same as the first one without a key.
      [[null, input], input, true],
      [[false, null, input], input, true],
      [[null, input, null], input, true],
      [[null, input, <b />], input, true],
      [[<b key="b" />, input], input, true],
      [<>{[null]}</>, input, false],
      [[<b />, input], input, false],
      [[null, <b />, input], input, false],
      // In a list, the place matters.
      [[null, input], [input], false],
      [input, [null, input], false],
      [input, [input, null], true],
    ];
    const parents = [
      'div',
      ({children}) => <p>{children}</p>,
      ({children}) => <p>{React.createElement('i', null, children)}</p>,
    ];
    for (let i = 0; i < cases.length * parents.length; i++) {
      const Parent = parents[i % parents.length];
      const [first, second, isKept] = cases[Math.floor(i / parents.length)];
      const toChildren = value => (Array.isArray(value) ? value : [value]);
      // Children in JSX are arguments, so that they don't need keys.
      const createParent = value =>
        React.createElement(
          Parent,
          null,
          ...(value === first || Array.isArray(value)
            ? toChildren(value)
            : [value]),
        );
      const App = ({isSecond}) =>
        isSecond && Array.isArray(second) && second.length === 1 ? (
          <Parent children={second} />
        ) : (
          createParent(isSecond ? second : first)
        );
      await act(() => root.render(<App isSecond={false} />));
      const before = container.querySelector('input');
      await act(() => root.render(<App isSecond={true} />));
      const after = container.querySelector('input');
      expect(after).not.toBe(null);
      expect(before === after).toBe(isKept);
      await act(() => root.render(null));
    }
  });

  // If the stack is full, any call can throw, also in the middle of taking off a provider. How
  // much room there is depends on the machine. So here, reading or setting the value of the
  // context throws like that, once in every other update, and each time at the next place.
  it('takes off every provider if there was no room for a call', async () => {
    const Context = React.createContext('none');
    let value = Context._currentValue;
    let uses = 0;
    let failingUse = 0;
    const noRoom = new RangeError('Maximum call stack size exceeded');
    const use = () => {
      if (++uses === failingUse) {
        throw noRoom;
      }
    };
    Object.defineProperty(Context, '_currentValue', {
      get() {
        use();
        return value;
      },
      set(nextValue) {
        use();
        value = nextValue;
      },
    });
    const Reader = ({expected}) => {
      const actual = React.use(Context);
      return <i title={expected}>{actual}</i>;
    };
    let setCount;
    const App = () => {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <main>
          <Context value={'a' + count}>
            <Reader expected={'a' + count} />
            <div>
              <Context value={'b' + count}>
                <Reader expected={'b' + count} />
                <Context value={'c' + count}>
                  <Reader expected={'c' + count} />
                </Context>
                <Reader expected={'b' + count} />
              </Context>
            </div>
            <Reader expected={'a' + count} />
            <Context key={count} value={'new' + count}>
              <Reader expected={'new' + count} />
            </Context>
          </Context>
          <Reader expected="none" />
        </main>
      );
    };
    const otherContainer = document.createElement('div');
    const otherRoot = ReactDOMClient.createRoot(otherContainer);
    const expectRightValues = async count => {
      const readers = Array.from(container.querySelectorAll('i'));
      expect(readers.map(reader => reader.textContent)).toEqual(
        readers.map(reader => reader.title),
      );
      expect(readers.map(reader => reader.title)).toEqual(
        ['a', 'b', 'c', 'b', 'a', 'new']
          .map(name => name + count)
          .concat('none'),
      );
      expect(value).toBe('none');
      await act(() => otherRoot.render(<Reader key={count} expected="none" />));
      expect(otherContainer.textContent).toBe('none');
    };
    // With the performance tracks, development renders once more after comparing. If there's no
    // room in there, React renders again, and reports it.
    const recoveredErrors = [];
    await act(() => root.unmount());
    root = ReactDOMClient.createRoot(container, {
      onRecoverableError: error => recoveredErrors.push(error.cause),
    });
    await act(() => root.render(<App />));
    let count = 0;
    do {
      uses = 0;
      failingUse++;
      await act(() => setCount(++count));
      const didFail = uses >= failingUse;
      const nextFailingUse = failingUse;
      failingUse = 0;
      await expectRightValues(count);
      await act(() => setCount(++count));
      await expectRightValues(count);
      failingUse = didFail ? nextFailingUse : 0;
    } while (failingUse > 0);
    // Each of the four is at least read, set, and set back.
    expect(count).toBeGreaterThan(2 * 12);
    expect(recoveredErrors.filter(error => error !== noRoom)).toEqual([]);
    await act(() => otherRoot.unmount());
  });

  // The first thing that React does with an error in something that's added is to look its fiber
  // up in a set. Here, that throws once, as if there was no room for the call.
  it('can still add something if there was no room to handle an error', async () => {
    const error = new Error('Only once');
    const noRoom = new RangeError('Maximum call stack size exceeded');
    let hasThrown = false;
    let hasFailed = false;
    const Failing = () => {
      const [, setState] = React.useState(0);
      if (!hasThrown) {
        hasThrown = true;
        setState(1);
        throw error;
      }
      return <i>added</i>;
    };
    let setCount;
    const App = () => {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <main>
          <b>{count}</b>
          {count > 0 && (
            <p>
              <Failing />
            </p>
          )}
          {count > 1 && <u>last</u>}
        </main>
      );
    };
    const causes = [];
    await act(() => root.unmount());
    root = ReactDOMClient.createRoot(container, {
      onRecoverableError: recovered => causes.push(recovered.cause),
    });
    await act(() => root.render(<App />));
    const has = Set.prototype.has;
    // eslint-disable-next-line no-extend-native
    Set.prototype.has = function (value) {
      if (hasThrown && !hasFailed && value !== null && value.type === Failing) {
        hasFailed = true;
        throw noRoom;
      }
      return has.call(this, value);
    };
    try {
      await act(() => setCount(1));
    } finally {
      // eslint-disable-next-line no-extend-native
      Set.prototype.has = has;
    }
    expect(hasFailed).toBe(true);
    expect(container.textContent).toBe('1added');
    expect(causes.filter(it => it !== error && it !== noRoom)).toEqual([]);

    const otherContainer = document.createElement('div');
    const otherRoot = ReactDOMClient.createRoot(otherContainer);
    let renders = 0;
    const Other = () => {
      renders++;
      return <b>{React.useState('other')[0]}</b>;
    };
    await act(() => otherRoot.render(<Other />));
    expect(otherContainer.textContent).toBe('other');
    // It isn't rendered again because of the other component's update.
    expect(renders).toBe(1);
    await act(() => setCount(2));
    expect(container.textContent).toBe('2addedlast');
    await act(() => otherRoot.unmount());
  });

  // Comparing stops after 200 nodes, and continues with an empty stack. Every level has two.
  it('updates chains that grow and shrink around the depth where it needs a fiber', async () => {
    const Context = React.createContext(0);
    for (let seed = 1; seed <= 10; seed++) {
      let random = seed * 7919;
      const next = count => {
        random = (random * 1103515245 + 12345) & 0x7fffffff;
        return (random >> 8) % count;
      };
      const setters = [];
      let rendered = [];
      const Level = ({index, levels, value}) => {
        const [count, setCount] = React.useState(0);
        const context = React.useContext(Context);
        setters[index] = setCount;
        rendered.push(index);
        return (
          <div title={[value, count, context].join(':')}>
            {index + 1 < levels ? (
              <Child index={index + 1} levels={levels} value={value} />
            ) : (
              <b>{value}</b>
            )}
          </div>
        );
      };
      const isMemo = seed % 2 === 0;
      const Child = isMemo ? React.memo(Level) : Level;
      const App = ({levels, value, context}) => (
        <Context value={context}>
          <Child index={0} levels={levels} value={value} />
        </Context>
      );
      let state = {levels: 95 + next(11), value: 0, context: 0};
      const counts = Array(state.levels).fill(0);
      const chain = document.createElement('div');
      const chainRoot = ReactDOMClient.createRoot(chain);
      const show = () => chainRoot.render(<App {...state} />);
      await act(show);
      for (let step = 0; step < 30; step++) {
        const level = next(state.levels);
        const setCount = setters[level];
        rendered = [];
        switch (next(5)) {
          case 0:
            state = {...state, levels: 95 + next(11)};
            await act(show);
            while (counts.length < state.levels) {
              counts.push(0);
            }
            counts.length = state.levels;
            break;
          case 1:
            state = {...state, value: state.value + 1};
            await act(show);
            break;
          case 2:
            state = {...state, context: state.context + 1};
            await act(show);
            break;
          case 3:
            counts[level]++;
            await act(() => setCount(count => count + 1));
            // What's inside of it has the same props, but only memo compares those.
            expect(new Set(rendered)).toEqual(
              new Set(
                isMemo ? [level] : counts.map((_, index) => index).slice(level),
              ),
            );
            break;
          case 4:
            // An update from the top is interrupted by one deep in the tree.
            state = {...state, value: state.value + 1};
            counts[level]++;
            await act(() => {
              React.startTransition(show);
              ReactDOM.flushSync(() => setCount(count => count + 1));
            });
            break;
        }
        const titles = Array.from(chain.querySelectorAll('div')).map(
          node => node.title,
        );
        expect(titles).toEqual(
          counts.map(count => [state.value, count, state.context].join(':')),
        );
        expect(chain.textContent).toBe(String(state.value));
      }
      await act(() => chainRoot.unmount());
    }
  });

  it('does not add the children of an element that only has text', async () => {
    const App = ({value}) => (
      <section>
        <noscript>
          <b title={value} />
        </noscript>
        <i title={value} />
      </section>
    );
    await render(<App value="a" />);
    expect(container.innerHTML).toBe(
      '<section><noscript></noscript><i title="a"></i></section>',
    );
    await render(<App value="b" />);
    expect(container.innerHTML).toBe(
      '<section><noscript></noscript><i title="b"></i></section>',
    );
  });

  it('can replace an element in a textarea after it changed', async () => {
    const {assertConsoleErrorDev} = require('internal-test-utils');
    const App = ({children}) => (
      <section>
        <textarea>{children}</textarea>
      </section>
    );
    await render(
      <App>
        <b title="a" />
      </App>,
    );
    assertConsoleErrorDev([
      'Use the `defaultValue` or `value` props instead of setting children on <textarea>.\n' +
        '    in textarea (at **)\n' +
        '    in App (at **)',
    ]);
    const textarea = container.querySelector('textarea');
    await render(
      <App>
        <b title="b" />
      </App>,
    );
    // It only has text, like when it mounted.
    expect(textarea.children.length).toBe(0);
    await render(<App>{1}</App>);
    expect(container.querySelector('textarea')).toBe(textarea);
    expect(textarea.defaultValue).toBe('1');
  });

  it('cleans up what nested parents remove from the outside in', async () => {
    let log = [];
    const Removed = ({name}) => {
      React.useLayoutEffect(() => () => log.push(name), [name]);
      return <i>{name}</i>;
    };
    const App = ({value}) => {
      const removed = name => (value === 0 ? <Removed name={name} /> : null);
      return (
        <div>
          {removed('first in div')}
          <section>
            {removed('first in section')}
            <p>
              {removed('only in p')}
              <b>{value}</b>
            </p>
            {removed('last in section')}
          </section>
          <section>{removed('only in the second section')}</section>
          <section>
            <b>{value}</b>
            {removed('last in the third section')}
          </section>
          {removed('last in div')}
        </div>
      );
    };
    await act(() => root.render(<App value={0} />));
    log = [];
    await act(() => root.render(<App value={1} />));
    expect(log).toEqual([
      'first in div',
      'last in div',
      'first in section',
      'last in section',
      'only in p',
      'only in the second section',
      'last in the third section',
    ]);
    expect(container.innerHTML).toBe(
      '<div><section><p><b>1</b></p></section><section></section>' +
        '<section><b>1</b></section></div>',
    );
  });

  // An update of something deep in the page goes there directly, through everything around
  // it that stays the same.
  describe('if something inside of unchanged nodes has an update', () => {
    let log;
    let setters;
    let Counter;

    beforeEach(() => {
      log = [];
      setters = {};
      Counter = ({name, children}) => {
        const [value, setValue] = React.useState(0);
        setters[name] = setValue;
        log.push(name);
        return (
          <b id={name} title={value}>
            {children}
          </b>
        );
      };
    });

    const getTitles = () =>
      Array.from(container.querySelectorAll('[id]')).map(
        node => node.id + node.title,
      );

    const maxFibers = __DEV__ && isFlat ? Infinity : 5;

    // How many fibers the last commit had.
    async function countFibers(callback) {
      const [key] = Object.keys(container).filter(name =>
        name.startsWith('__reactContainer'),
      );
      let count = 0;
      const fiberRoot = container[key].stateNode;
      let current = fiberRoot.current;
      Object.defineProperty(fiberRoot, 'current', {
        configurable: true,
        get: () => current,
        set(next) {
          if (next !== container[key]) {
            const renderId = getFieldName(next, 'renderId');
            const visit = fiber => {
              count++;
              let child = fiber.child;
              while (child !== null && child[renderId] === next[renderId]) {
                visit(child);
                child = child.sibling;
              }
            };
            visit(next);
          }
          current = next;
        },
      });
      await act(callback);
      Object.defineProperty(fiberRoot, 'current', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: current,
      });
      return count;
    }

    it('gets there through every kind of node', async () => {
      const Context = React.createContext('context');
      const Memo = React.memo(
        React.forwardRef(({children}, ref) => <i ref={ref}>{children}</i>),
      );
      const SimpleMemo = React.memo(({children}) => children);
      class Class extends React.Component {
        render() {
          return this.props.children;
        }
      }
      const portal = document.createElement('div');
      container.appendChild(portal);
      const inside = document.createElement('div');
      container.appendChild(inside);
      const insideRoot = ReactDOMClient.createRoot(inside);
      const Page = React.memo(() => (
        <main>
          <Context value="other">
            <React.StrictMode>
              <SimpleMemo>
                <Class>
                  <>
                    <p>
                      <Memo>
                        <Counter name="a" />
                      </Memo>
                    </p>
                    {ReactDOM.createPortal(<Counter name="b" />, portal)}
                  </>
                </Class>
              </SimpleMemo>
            </React.StrictMode>
          </Context>
          <React.Suspense fallback="Loading">
            <React.Activity>
              <Context.Consumer>{() => <Counter name="c" />}</Context.Consumer>
            </React.Activity>
          </React.Suspense>
        </main>
      ));
      await act(() => insideRoot.render(<Page />));
      for (let value = 1; value < 4; value++) {
        const names = ['a', 'b', 'c'];
        for (let i = 0; i < names.length; i++) {
          const name = names[i];
          log = [];
          await act(() => setters[name](value));
          expect(new Set(log)).toEqual(new Set([name]));
          expect(container.querySelector('#' + name).title).toBe(String(value));
        }
      }
      log = [];
      await act(() => {
        setters.c(5);
        setters.a(5);
        setters.b(5);
      });
      expect(Array.from(new Set(log))).toEqual(['a', 'b', 'c']);
      await act(() => insideRoot.unmount());
      expect(portal.innerHTML).toBe('');
    });

    it('does not create fibers for what is around it', async () => {
      const Wrapped = ({depth, children}) =>
        depth === 0 ? (
          children
        ) : (
          <div>
            <Wrapped depth={depth - 1}>{children}</Wrapped>
          </div>
        );
      const Context = React.createContext(0);
      const Reader = ({name}) => {
        log.push(name);
        return <b id={name} title={React.useContext(Context)} />;
      };
      const Page = React.memo(() => (
        <main>
          <Wrapped depth={150}>
            <Counter name="a" />
            <Reader name="b" />
          </Wrapped>
          <Counter name="c" />
        </main>
      ));
      const App = ({value}) => (
        <Context value={value}>
          <Page />
        </Context>
      );
      await render(<App value={0} />);
      log = [];
      const forState = await countFibers(() => {
        setters.a(1);
        setters.c(1);
      });
      expect(log).toEqual(['a', 'c']);
      expect(getTitles()).toEqual(['a1', 'b0', 'c1']);
      expect(forState).toBeLessThan(maxFibers);
      log = [];
      const forContext = await countFibers(() =>
        root.render(<App value={1} />),
      );
      expect(log).toEqual(['b']);
      expect(getTitles()).toEqual(['a1', 'b1', 'c1']);
      expect(forContext).toBeLessThan(maxFibers);
    });

    it('gets there without fibers however deep it is', async () => {
      const Context = React.createContext(0);
      const Leaf = ({value}) => {
        const [state, setState] = React.useState(0);
        setters.leaf = setState;
        log.push('leaf');
        const context = React.useContext(Context);
        return <b id="leaf" title={[value, state, context].join(' ')} />;
      };
      const Item = ({name}) => {
        const [, setState] = React.useState(0);
        setters[name] = setState;
        log.push(name);
        return null;
      };
      const Other = React.createContext(0);
      const kinds = {
        components: child => child,
        elements: child => <div>{child}</div>,
        'before another one': (child, depth) => (
          <div>
            {child}
            <Item name={depth} />
          </div>
        ),
        providers: child => <Other value="same">{child}</Other>,
        fragments: child => [<React.Fragment key="a">{child}</React.Fragment>],
      };
      for (const name in kinds) {
        const Level = ({depth, value}) =>
          depth === 0 ? (
            <Leaf value={value} />
          ) : (
            kinds[name](<Level depth={depth - 1} value={value} />, depth)
          );
        const depths = [90, 101, 150, 300, 600];
        for (let i = 0; i < depths.length; i++) {
          const depth = depths[i];
          const Page = React.memo(({value}) => (
            <main>
              <Level depth={depth} value={value} />
            </main>
          ));
          const App = ({value, context}) => (
            <Context value={context}>
              <Page value={value} />
            </Context>
          );
          const getTitle = () => container.querySelector('#leaf').title;
          await render(<App value={0} context={0} />);
          log = [];
          expect(await countFibers(() => setters.leaf(1))).toBeLessThan(
            maxFibers,
          );
          expect(getTitle()).toBe('0 1 0');
          expect(
            await countFibers(() => root.render(<App value={0} context={1} />)),
          ).toBeLessThan(maxFibers);
          expect(getTitle()).toBe('0 1 1');
          expect(log).toEqual(['leaf', 'leaf']);
          log = [];
          if (name === 'before another one') {
            await countFibers(() => {
              setters[depth](1);
              setters[1](1);
              setters.leaf(2);
              setters[depth - 1](1);
            });
            // As always, the deepest one is the first.
            expect(log).toEqual(['leaf', 1, depth - 1, depth]);
            await act(() => setters.leaf(1));
          }
          await render(<App value={2} context={2} />);
          expect(getTitle()).toBe('2 1 2');
          await render(null);
        }
      }
    });

    it('does not lose other updates of what is around it', async () => {
      const Page = React.memo(() => (
        <main>
          <div>
            <p>
              <Counter name="a" />
              <Counter name="b" />
            </p>
            <Counter name="c" />
          </div>
        </main>
      ));
      await render(<Page />);
      await act(async () => {
        React.startTransition(() => {
          setters.a(value => value + 1);
          setters.b(value => value + 1);
          setters.c(value => value + 1);
        });
        ReactDOM.flushSync(() => setters.a(value => value + 10));
        expect(getTitles()).toEqual(['a10', 'b0', 'c0']);
        ReactDOM.flushSync(() => setters.c(value => value + 10));
        expect(getTitles()).toEqual(['a10', 'b0', 'c10']);
      });
      expect(getTitles()).toEqual(['a11', 'b1', 'c11']);
      log = [];
      await act(() => setters.b(5));
      expect(log).toEqual(['b']);
      expect(getTitles()).toEqual(['a11', 'b5', 'c11']);
    });

    it('does not lose updates that arrive while it renders', async () => {
      const Slow = ({name}) => {
        const [value, setValue] = React.useState(0);
        setters[name] = setValue;
        Scheduler.log(name + value);
        return <b id={name} title={value} />;
      };
      const Page = React.memo(() => (
        <main>
          <div>
            <Slow name="a" />
            <Slow name="b" />
          </div>
          <div>
            <Slow name="c" />
          </div>
        </main>
      ));
      await render(<Page />);
      Scheduler.unstable_clearLog();
      const update = value =>
        React.startTransition(() => {
          setters.a(value);
          setters.c(value);
        });
      React.startTransition(() => update(1));
      await waitFor(['a1']);
      // In the same lane, for one that has rendered, and one that didn't have to.
      React.startTransition(() => {
        setters.a(2);
        setters.b(2);
      });
      await waitForAll(['a2', 'b2', 'c1']);
      expect(getTitles()).toEqual(['a2', 'b2', 'c1']);
      setters.b(3);
      // The others don't have anything left to do.
      await waitForAll(['b3']);
      expect(getTitles()).toEqual(['a2', 'b3', 'c1']);
    });

    it('does not lose updates that arrive while it commits', async () => {
      const WithEffect = ({name}) => {
        const [value, setValue] = React.useState(0);
        const [, setOther] = React.useState(0);
        setters[name] = setValue;
        React.useInsertionEffect(() => {
          if (value === 1) {
            setOther(1);
          }
        }, [value]);
        React.useLayoutEffect(
          () => () => {
            if (value === 0) {
              setters.b(1);
              // It was changed to 1 before, so this isn't the same as its last state.
              setters.b(0);
              setters.b(7);
            }
          },
          [value],
        );
        return <b id={name} title={value} />;
      };
      const {assertConsoleErrorDev} = require('internal-test-utils');
      const Page = React.memo(() => (
        <main>
          <p>
            <Counter name="b" />
          </p>
          <div>
            <WithEffect name="a" />
          </div>
        </main>
      ));
      await render(<Page />);
      await act(() => {
        setters.a(1);
        setters.b(1);
      });
      assertConsoleErrorDev([
        'useInsertionEffect must not schedule updates.\n' +
          '    in **/ReactDOMDirectUpdates-test.js:**:** (at **)',
      ]);
      expect(getTitles()).toEqual(['b7', 'a1']);
    });

    it('keeps an update that came just before its component commits', async () => {
      const Effect = ({name, cleanUp}) => {
        const [value, setValue] = React.useState(0);
        setters[name] = setValue;
        React.useLayoutEffect(() => cleanUp, [value]);
        return <b id={name} title={value} />;
      };
      const Page = React.memo(() => (
        <main>
          <p>
            <Effect name="a" cleanUp={() => setters.b(5)} />
          </p>
          <p>
            <Counter name="b" />
          </p>
          <p>
            <Effect name="c" cleanUp={() => setters.b(1)} />
          </p>
        </main>
      ));
      await render(<Page />);
      await act(() =>
        // So that the updates of the effects have the same lane.
        ReactDOM.flushSync(() => {
          setters.a(1);
          setters.b(1);
          setters.c(1);
        }),
      );
      // The last one isn't the same as the state, because of the one before.
      expect(getTitles()).toEqual(['a1', 'b1', 'c1']);
    });

    it('keeps an update that a class made for another one while it rendered', async () => {
      const {assertConsoleErrorDev} = require('internal-test-utils');
      let other;
      class Other extends React.Component {
        state = {value: 0};
        render() {
          other = this;
          return <b id="b" title={this.state.value} />;
        }
      }
      class Updating extends React.Component {
        state = {value: 0};
        render() {
          setters.a = value => this.setState({value});
          if (this.state.value === 1 && !this.didUpdate) {
            this.didUpdate = true;
            other.setState({value: 5});
          }
          return <b id="a" title={this.state.value} />;
        }
      }
      const Page = React.memo(() => (
        <main>
          <p>
            <Other />
          </p>
          <p>
            <Updating />
          </p>
        </main>
      ));
      await render(<Page />);
      await act(() => setters.a(1));
      assertConsoleErrorDev([
        'Cannot update during an existing state transition (such as within `render`). ' +
          'Render methods should be a pure function of props and state.\n' +
          '    in **/ReactDOMDirectUpdates-test.js:**:** (at **)',
      ]);
      expect(getTitles()).toEqual(['b5', 'a1']);
    });

    it('leaves nothing behind that looks like an update', async () => {
      const Page = React.memo(() => (
        <main>
          <div>
            <p>
              <Counter name="a" />
            </p>
            <Counter name="b" />
          </div>
        </main>
      ));
      await render(<Page />);
      await act(() => {
        setters.a(1);
        setters.b(1);
      });
      await act(() => setters.a(2));
      container.querySelectorAll('*').forEach(node => {
        const [key] = Object.keys(node).filter(name =>
          name.startsWith('__reactFiber'),
        );
        const fiber = node[key];
        expect(fiber[getFieldName(fiber, 'lanes')]).toBe(0);
        expect(fiber[getFieldName(fiber, 'childLanes')]).toBe(0);
      });
    });

    it('handles an error if it adds something that cannot be created', async () => {
      class Boundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          const {error} = this.state;
          return error !== null ? error.message : this.props.children;
        }
      }
      const Unsafe = () => {
        const [value, setValue] = React.useState(0);
        setters.a = setValue;
        return (
          <div>
            <Counter name="c" />
            {value > 0 ? React.createElement('<b', null, 'invalid') : null}
          </div>
        );
      };
      const Page = React.memo(() => (
        <main>
          <div>
            <Boundary>
              <section>
                <Unsafe />
              </section>
            </Boundary>
          </div>
          <Counter name="b" />
        </main>
      ));
      await render(<Page />);
      await act(() => {
        setters.a(1);
        setters.b(1);
      });
      // It's the error of creating it, and not a later one because it's missing.
      expect(container.textContent).toContain('<b');
      expect(getTitles()).toEqual(['b1']);
    });

    it('does not continue with outdated props', async () => {
      const Context = React.createContext(0);
      const Child = ({context}) => {
        const [value, setValue] = React.useState(0);
        setters.a = setValue;
        Scheduler.log('child');
        return <b id="a" title={value + ' ' + context} />;
      };
      const Parent = () => (
        <section>
          <Child context={React.useContext(Context)} />
        </section>
      );
      const Slow = () => {
        const [value, setValue] = React.useState(0);
        setters.b = setValue;
        Scheduler.log('slow');
        return <b id="b" title={value} />;
      };
      const Page = React.memo(() => (
        <>
          <div>
            <Parent />
          </div>
          <div>
            <Slow />
          </div>
        </>
      ));
      const App = ({value}) => (
        <Context value={value}>
          <Page />
        </Context>
      );
      await render(<App value={0} />);
      Scheduler.unstable_clearLog();
      React.startTransition(() => {
        setters.a(1);
        setters.b(1);
      });
      await waitFor(['child']);
      ReactDOM.flushSync(() => root.render(<App value={1} />));
      expect(getTitles()).toEqual(['a0 1', 'b0']);
      Scheduler.unstable_clearLog();
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(getTitles()).toEqual(['a1 1', 'b1']);
    });

    it('continues after a pause without rendering again', async () => {
      const Slow = ({name, isEager}) => {
        const [value, setValue] = React.useState(0);
        setters[name] = setValue;
        if (!isEager) {
          Scheduler.log(name + value);
        }
        return <b id={name} title={value} />;
      };
      const Page = React.memo(() => (
        <main>
          <div>
            <p>
              <Slow name="a" />
            </p>
            <Slow name="b" />
          </div>
          <div>
            <p>
              <Slow name="c" />
              <Slow name="d" isEager={true} />
            </p>
          </div>
        </main>
      ));
      await render(<Page />);
      Scheduler.unstable_clearLog();
      React.startTransition(() => {
        setters.a(1);
        setters.b(1);
        setters.c(1);
      });
      await waitFor(['a1', 'b1']);
      ReactDOM.flushSync(() => setters.d(1));
      expect(getTitles()).toEqual(['a0', 'b0', 'c0', 'd1']);
      await waitForAll(['c1']);
      expect(getTitles()).toEqual(['a1', 'b1', 'c1', 'd1']);

      // This time, one that has rendered changes.
      React.startTransition(() => {
        setters.a(value => value + 1);
        setters.b(value => value + 1);
        setters.c(value => value + 1);
      });
      await waitFor(['a2', 'b2']);
      ReactDOM.flushSync(() => setters.a(value => value * 10));
      Scheduler.unstable_clearLog();
      expect(getTitles()).toEqual(['a10', 'b1', 'c1', 'd1']);
      await waitForAll(['a20', 'c2']);
      expect(getTitles()).toEqual(['a20', 'b2', 'c2', 'd1']);
    });

    it('bails out if its state is the same', async () => {
      const Child = ({name}) => {
        log.push(name);
        return null;
      };
      const effects = [];
      const Parent = () => {
        const [value, setValue] = React.useState({value: 1});
        setters.a = setValue;
        log.push('parent');
        React.useEffect(() => {
          effects.push('effect');
        });
        return (
          <b title={value.value}>
            <Child name="child" />
          </b>
        );
      };
      const Page = React.memo(() => (
        <main>
          <Parent />
          <Counter name="b" />
        </main>
      ));
      await render(<Page />);
      log = [];
      effects.length = 0;
      await act(() => {
        setters.a({value: 2});
        setters.a(value => ({value: value.value}));
        setters.b(1);
      });
      expect(log).toEqual(['parent', 'child', 'b']);
      expect(effects).toEqual(['effect']);
      log = [];
      await act(() => {
        // Not the same as the last one, until it renders.
        setters.a(value => {
          log.push('update');
          return value;
        });
        setters.b(2);
      });
      expect(log.filter(entry => entry !== 'update')).not.toContain('child');
      expect(effects).toEqual(['effect']);
      expect(getTitles()).toEqual(['b2']);
    });

    it('does not repeat the effects of what is around it', async () => {
      const WithEffects = ({name, children}) => {
        const [value, setValue] = React.useState(0);
        setters[name] = setValue;
        React.useLayoutEffect(() => {
          log.push('layout ' + name);
        }, [value]);
        React.useEffect(() => {
          log.push('effect ' + name);
          return () => log.push('cleanup ' + name);
        }, [value]);
        return <div>{children}</div>;
      };
      await render(
        <WithEffects name="a">
          <section>
            <WithEffects name="b">
              <WithEffects name="c" />
            </WithEffects>
          </section>
        </WithEffects>,
      );
      log = [];
      await act(() => setters.c(1));
      expect(log).toEqual(['layout c', 'cleanup c', 'effect c']);
      log = [];
      await act(() => setters.b(1));
      expect(log).toEqual(['layout b', 'cleanup b', 'effect b']);
    });

    it('only reads the children of a component that it adds once', async () => {
      function* generate() {
        yield <i key="a">text</i>;
      }
      const Added = () => (
        <section>
          <p>{generate()}</p>
          <React.Suspense>after</React.Suspense>
        </section>
      );
      const Toggle = () => {
        const [isShown, setShown] = React.useState(false);
        setters.a = setShown;
        return <div>{isShown ? <Added /> : null}</div>;
      };
      const Page = React.memo(() => (
        <main>
          <Toggle />
        </main>
      ));
      await render(<Page />);
      await act(() => setters.a(true));
      const {assertConsoleErrorDev} = require('internal-test-utils');
      assertConsoleErrorDev([
        'Using Iterators as children is unsupported and will likely yield ' +
          'unexpected results because enumerating a generator mutates it. ' +
          'You may convert it to an array with `Array.from()` or the ' +
          '`[...spread]` operator before rendering. You can also use an ' +
          'Iterable that can iterate multiple times over the same items.\n' +
          '    in p (at **)\n' +
          '    in Added (at **)\n' +
          '    in Toggle (at **)\n' +
          '    in **/ReactDOMDirectUpdates-test.js:**:** (at **)',
      ]);
      expect(container.textContent).toBe('textafter');
    });

    it('still reads a context child after it had nothing to do', async () => {
      const Context = React.createContext(0);
      const Reader = () => {
        const [, setValue] = React.useState({});
        setters.a = setValue;
        log.push('reader');
        return <b>{Context}</b>;
      };
      const ReaderWithoutElement = () => {
        const [, setValue] = React.useState({});
        setters.b = setValue;
        return Context;
      };
      const Page = React.memo(() => (
        <main>
          <div>
            <Reader />
            <ReaderWithoutElement />
            <Counter name="c" />
          </div>
        </main>
      ));
      const App = ({value}) => (
        <Context value={value}>
          <Page />
        </Context>
      );
      await render(<App value={1} />);
      expect(container.textContent).toBe('11');
      // It only finds out that nothing changed once it renders.
      const changeAndRestore = setValue => {
        let previous;
        setValue(value => {
          previous = value;
          return {};
        });
        setValue(() => previous);
      };
      log = [];
      await act(() => {
        changeAndRestore(setters.a);
        changeAndRestore(setters.b);
        setters.c(1);
      });
      expect(log).toEqual(['reader', 'c']);
      await render(<App value={2} />);
      expect(container.textContent).toBe('22');
    });

    it('renders a deferred value', async () => {
      const Deferred = ({name, value}) => (
        <b id={name} title={React.useDeferredValue(value)} />
      );
      const App = ({value}) => (
        <main>
          <div>
            <Deferred name="a" value={value} />
          </div>
        </main>
      );
      await render(<App value={0} />);
      await render(<App value={1} />);
      expect(getTitles()).toEqual(['a1']);
      const WithState = () => {
        const [value, setValue] = React.useState(0);
        setters.a = setValue;
        return <b id="a" title={React.useDeferredValue(value)} />;
      };
      const Page = React.memo(() => (
        <main>
          <div>
            <WithState />
          </div>
        </main>
      ));
      await render(<Page />);
      await act(() => setters.a(5));
      expect(getTitles()).toEqual(['a5']);
    });

    it('handles errors and promises in there', async () => {
      class Boundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          return this.state.error !== null
            ? this.state.error.message
            : this.props.children;
        }
      }
      let resolve;
      const promise = new Promise(fn => (resolve = fn));
      const Unsafe = () => {
        const [value, setValue] = React.useState(0);
        setters.a = setValue;
        if (value === 'error') {
          throw new Error('Failed');
        }
        return <b>{value === 'promise' ? React.use(promise) : value}</b>;
      };
      const Page = React.memo(() => (
        <main>
          <Boundary>
            <div>
              <React.Suspense fallback="Loading">
                <p>
                  <Counter name="b" />
                  <Unsafe />
                </p>
              </React.Suspense>
            </div>
          </Boundary>
          <Counter name="c" />
        </main>
      ));
      await render(<Page />);
      log = [];
      await act(() => {
        setters.a('promise');
        setters.b(1);
        setters.c(1);
      });
      expect(container.textContent).toContain('Loading');
      // What's hidden stays as it was.
      expect(getTitles()).toEqual(['b0', 'c1']);
      expect(log.slice(0, 2)).toEqual(['b', 'c']);
      await act(() => resolve('Data'));
      expect(container.textContent).toBe('Data');
      expect(getTitles()).toEqual(['b1', 'c1']);
      await act(() => setters.a('error'));
      expect(container.textContent).toBe('Failed');
      expect(getTitles()).toEqual(['c1']);
    });

    it('has the same result as rendering from scratch', async () => {
      const contexts = [React.createContext(0), React.createContext(0)];
      for (let seed = 1; seed <= 60; seed++) {
        let random = seed * 7919;
        const next = count => {
          random = (random * 1103515245 + 12345) & 0x7fffffff;
          return (random >> 8) % count;
        };
        const states = new Map();
        const setStates = new Map();
        const State = ({name, children}) => {
          const [state, setState] = React.useState(() => states.get(name) ?? 0);
          setStates.set(name, setState);
          const first = React.useContext(contexts[0]);
          const second =
            name % 3 === 0 ? React.use(contexts[1]) : 'does not read it';
          React.useLayoutEffect(() => {}, [state]);
          return (
            <i title={[state, first, second].join(' ')}>
              {children}
              {state % 3 === 1 ? <u>{state}</u> : null}
              {state % 5 === 2 ? (
                <State key="nested" name={name * 100} />
              ) : null}
            </i>
          );
        };
        const Memo = React.memo(({children}) => <s>{children}</s>);
        let names = 0;
        const create = depth => {
          const children = Array.from({length: depth === 0 ? 0 : next(4)}, () =>
            create(depth - 1),
          );
          switch (next(8)) {
            case 0:
              return React.createElement('div', null, ...children);
            case 1:
              return React.createElement(React.Fragment, null, ...children);
            case 2:
              return React.createElement(Memo, null, ...children);
            case 3:
              return React.createElement(
                contexts[next(2)],
                {value: 'inner' + next(3)},
                ...children,
              );
            case 4:
              return React.createElement(React.Suspense, null, ...children);
            default:
              return React.createElement(State, {name: ++names}, ...children);
          }
        };
        const page = <main>{create(6)}</main>;
        const App = ({values}) =>
          React.createElement(
            contexts[0],
            {value: values[0]},
            React.createElement(contexts[1], {value: values[1]}, page),
          );
        const updated = document.createElement('div');
        const updatedRoot = ReactDOMClient.createRoot(updated);
        const values = [0, 0];
        await act(() => updatedRoot.render(<App values={[...values]} />));
        for (let step = 0; step < 12; step++) {
          const update = () => {
            if (next(3) === 0) {
              values[next(2)]++;
              updatedRoot.render(<App values={[...values]} />);
            }
            const mounted = Array.from(setStates.keys());
            for (let i = next(4); i > 0 && mounted.length > 0; i--) {
              const name = mounted[next(mounted.length)];
              if (name < 100) {
                states.set(name, (states.get(name) ?? 0) + 1);
                setStates.get(name)(state => state + 1);
              }
            }
          };
          await act(async () => {
            if (next(2) === 0) {
              React.startTransition(update);
              await null;
            }
            if (next(2) === 0) {
              ReactDOM.flushSync(update);
            }
            update();
          });
          const fresh = document.createElement('div');
          const freshRoot = ReactDOMClient.createRoot(fresh);
          const setStatesOfUpdated = new Map(setStates);
          await act(() => freshRoot.render(<App values={[...values]} />));
          if (fresh.innerHTML !== updated.innerHTML) {
            throw new Error(
              `Seed ${seed}, step ${step}\nExpected: ${fresh.innerHTML}\n` +
                `Received: ${updated.innerHTML}`,
            );
          }
          await act(() => freshRoot.unmount());
          setStatesOfUpdated.forEach((setState, name) =>
            setStates.set(name, setState),
          );
        }
        await act(() => updatedRoot.unmount());
      }
    });
  });

  describe('if components read from a store in a transition', () => {
    let value;
    let Reader;
    let committed;
    let App;

    beforeEach(() => {
      value = 'a';
      committed = [];
      Reader = () => (
        <b>{React.useSyncExternalStore(noSubscription, () => value)}</b>
      );
      const Slow = ({name, step}) => {
        Scheduler.log(name + step);
        return <i title={step} />;
      };
      App = ({step, count, hasLast = true}) => {
        React.useLayoutEffect(() => {
          committed.push(container.textContent);
        });
        return (
          <main>
            <section>
              <p title={step}>
                <Reader />
                {count > 1 ? <Reader /> : null}
              </p>
            </section>
            <Slow name="first" step={step} />
            <Slow name="second" step={step} />
            <Slow name="third" step={step} />
            <Slow name="fourth" step={step} />
            {hasLast ? <Reader /> : null}
          </main>
        );
      };
    });

    const noSubscription = () => () => {};

    it('updates them without fibers', async () => {
      const List = ({step}) =>
        [1, 2, 3].map(key => (
          <p key={key}>
            <Reader />
            <Row step={step} />
          </p>
        ));
      const Row = ({step}) => <u title={step} />;
      await render(<List step={0} />);
      const getFiber = node =>
        node[Object.keys(node).find(name => name.startsWith('__reactFiber'))];
      let fibers = 0;
      container.querySelectorAll('b, u').forEach(node => {
        const component = getFiber(node).return;
        let alternate = component.alternate;
        Object.defineProperty(component, 'alternate', {
          get: () => alternate,
          set(next) {
            if (next !== null) {
              fibers++;
            }
            alternate = next;
          },
        });
      });
      value = 'b';
      await act(() =>
        React.startTransition(() => root.render(<List step={1} />)),
      );
      expect(container.textContent).toBe('bbb');
      expect(container.querySelectorAll('u[title="1"]').length).toBe(3);
      expect(fibers).toBe(0);
    });

    it('never shows two values if one read the same as before', async () => {
      const getValue = () => value;
      const ReaderOfSame = () => (
        <b>{React.useSyncExternalStore(noSubscription, getValue)}</b>
      );
      const Slow = ({step}) => {
        Scheduler.log('slow');
        return <i title={step} />;
      };
      const Page = ({step}) => {
        React.useLayoutEffect(() => {
          committed.push(container.textContent);
        });
        return (
          <main>
            <p title={step}>
              <ReaderOfSame />
            </p>
            <Slow step={step} />
            <ReaderOfSame />
          </main>
        );
      };
      await render(<Page step={0} />);
      Scheduler.unstable_clearLog();
      committed = [];
      React.startTransition(() => root.render(<Page step={1} />));
      await waitFor(['slow']);
      value = 'b';
      await waitForAll([]);
      expect(committed).toEqual(['bb']);
    });

    it('does not compare what they had read before this update', async () => {
      // If that changed since, it would render everything again without a pause.
      const steps = [];
      const ReaderOfStep = ({step}) => {
        React.useSyncExternalStore(noSubscription, () => {
          steps.push(step);
          return value;
        });
        return <b title={step} />;
      };
      const Page = ({step}) => (
        <p>
          <ReaderOfStep step={step} />
        </p>
      );
      await render(<Page step={0} />);
      await act(() =>
        React.startTransition(() => root.render(<Page step={1} />)),
      );
      steps.length = 0;
      value = 'b';
      await act(() =>
        React.startTransition(() => root.render(<Page step={2} />)),
      );
      expect(container.innerHTML).toBe('<p><b title="2"></b></p>');
      expect(new Set(steps)).toEqual(new Set([2]));
    });

    [1, 2].forEach(count => {
      it(`never shows two values if it ${
        count === 1 ? 'updates' : 'adds'
      } one`, async () => {
        await render(<App step={0} count={1} />);
        Scheduler.unstable_clearLog();
        committed = [];
        React.startTransition(() =>
          root.render(<App step={1} count={count} />),
        );
        await waitFor(['first1']);
        value = 'b';
        await waitForAll(['second1', 'third1', 'fourth1']);
        expect(committed).toEqual([count === 1 ? 'bb' : 'bbb']);
      });

      it(`never shows an old value if it ${
        count === 1 ? 'updates' : 'adds'
      } one and something else interrupts it`, async () => {
        let setOther;
        const Other = () => {
          const [other, _setOther] = React.useState(0);
          setOther = _setOther;
          return <em title={other} />;
        };
        const other = <Other />;
        const Page = props => (
          <>
            <App {...props} />
            {other}
          </>
        );
        await render(<Page step={0} count={1} hasLast={false} />);
        Scheduler.unstable_clearLog();
        committed = [];
        React.startTransition(() =>
          root.render(<Page step={1} count={count} hasLast={false} />),
        );
        await waitFor(['first1']);
        // Now the element around them has a fiber, with a list.
        await waitFor(['second1']);
        ReactDOM.flushSync(() => setOther(1));
        await waitFor(['third1']);
        value = 'b';
        await waitForAll(['fourth1']);
        expect(committed).toEqual([count === 1 ? 'b' : 'bb']);
      });
    });
  });

  it('throws if an element that cannot have children gets some', async () => {
    async function checkElement(props, noChildren) {
      const testRoot = ReactDOMClient.createRoot(document.createElement('div'));
      const show = children =>
        act(() =>
          testRoot.render(
            <section>{React.createElement('br', props, children)}</section>,
          ),
        );
      await show(noChildren);
      await expect(show(<b />)).rejects.toThrow(
        'br is a void element tag and must neither have',
      );
    }
    // It has a fiber with a ref, and none without.
    await checkElement({ref: () => {}}, null);
    await checkElement({ref: () => {}}, undefined);
    await checkElement({}, null);
    await checkElement({}, undefined);
  });

  describe('if only one component has an update', () => {
    let update;
    let log;

    beforeEach(() => {
      log = [];
    });

    function Counter({children}) {
      const [count, setCount] = React.useState(0);
      update = setCount;
      return children(count);
    }

    // @gate !__DEV__
    it('creates no collections', async () => {
      const created = [];
      const originals = {};
      ['Map', 'Set', 'WeakMap', 'WeakSet'].forEach(name => {
        const Original = (originals[name] = global[name]);
        global[name] = class extends Original {
          constructor(...args) {
            super(...args);
            created.push(name);
          }
        };
      });
      try {
        jest.resetModules();
        React = require('react');
        ReactDOM = require('react-dom');
        ReactDOMClient = require('react-dom/client');
        const testRoot = ReactDOMClient.createRoot(container);
        ReactDOM.flushSync(() =>
          testRoot.render(<Counter>{count => <b>{count}</b>}</Counter>),
        );
        ReactDOM.flushSync(() => update(1));
        created.length = 0;
        ReactDOM.flushSync(() => update(2));
        ReactDOM.flushSync(() => update(3));
        expect(container.innerHTML).toBe('<b>3</b>');
        expect(created).toEqual([]);
        ReactDOM.flushSync(() => testRoot.unmount());
      } finally {
        Object.assign(global, originals);
      }
    });

    it('uses the object of the lane again', async () => {
      const {Session} = require('inspector');
      const session = new Session();
      session.connect();
      // How many bytes this created in the function that takes a lane. If V8 has put that
      // into the functions that call it, their names are here instead.
      const names = ['holdLane', 'holdLanes', 'holdRootLanes'];
      const measure = callback => {
        let bytes = 0;
        session.post('HeapProfiler.startSampling', {
          samplingInterval: 1,
          includeObjectsCollectedByMinorGC: true,
          includeObjectsCollectedByMajorGC: true,
        });
        callback();
        session.post('HeapProfiler.stopSampling', (error, result) => {
          const nodes = [result.profile.head];
          while (nodes.length > 0) {
            const node = nodes.pop();
            if (names.includes(node.callFrame.functionName)) {
              bytes += node.selfSize;
            }
            nodes.push(...node.children);
          }
        });
        return bytes;
      };
      try {
        await render(<Counter>{count => <b>{count}</b>}</Counter>);
        // V8 also creates something for a function itself, once it has run a few times.
        for (let i = 0; i < 100; i++) {
          ReactDOM.flushSync(() => update(-i));
        }
        ReactDOM.flushSync(() => update(1));
        const bytes = measure(() => {
          ReactDOM.flushSync(() => update(2));
          ReactDOM.flushSync(() => update(3));
        });
        expect(container.innerHTML).toBe('<b>3</b>');
        expect(bytes).toBe(0);
        // Several at the same time need their own.
        await act(() => {
          const bytesOfTransitions = measure(() => {
            React.startTransition(() => update(4));
            ReactDOM.flushSync(() => update(5));
          });
          expect(bytesOfTransitions).toBeGreaterThan(0);
        });
      } finally {
        session.disconnect();
      }
    });

    it('looks only once at what else is around it if a parent needs a fiber', async () => {
      // Only React may look at the tree here.
      global.missingInFiberTree = null;
      const Outer = React.createContext('outer');
      const Inner = React.createContext('inner');
      const promise = new Promise(() => {});
      const Never = () => React.use(promise);
      const Other = () => 'other';
      const Fallback = () => (
        <Counter>
          {count => `${React.use(Outer)} ${React.use(Inner)} ${count}`}
        </Counter>
      );
      // A boundary that shows its fallback needs a fiber.
      await render(
        <Outer value="far">
          <main>
            <Other />
            <React.Suspense
              fallback={
                <Inner value="near">
                  <Fallback />
                </Inner>
              }>
              <Never />
            </React.Suspense>
          </main>
        </Outer>,
      );
      const main = container.firstChild;
      const fiber =
        main[Object.keys(main).find(name => name.startsWith('__reactFiber'))];
      const other = fiber.child;
      let reads = 0;
      const name = getFieldName(other, 'childLanes');
      const childLanes = other[name];
      Object.defineProperty(other, name, {
        get() {
          reads++;
          return childLanes;
        },
      });
      for (let i = 1; i < 3; i++) {
        reads = 0;
        ReactDOM.flushSync(() => update(i));
        expect(container.innerHTML).toBe(`<main>otherfar near ${i}</main>`);
        expect(reads).toBe(1);
      }
    });

    it('reads the nearest of several values of a context', async () => {
      const Outer = React.createContext('none');
      const Inner = React.createContext('none');
      const Reader = ({count}) =>
        `${React.useContext(Outer)} ${React.useContext(Inner)} ${count}`;
      await render(
        <Outer value="a">
          <Inner value="b">
            <Outer value="c">
              <main>
                <Counter>
                  {count => (count > 1 ? <Reader count={count} /> : count)}
                </Counter>
              </main>
            </Outer>
          </Inner>
          <Reader count="last" />
        </Outer>,
      );
      ReactDOM.flushSync(() => update(1));
      expect(container.innerHTML).toBe('<main>1</main>a none last');
      ReactDOM.flushSync(() => update(2));
      expect(container.innerHTML).toBe('<main>c b 2</main>a none last');
      ReactDOM.flushSync(() => update(3));
      expect(container.innerHTML).toBe('<main>c b 3</main>a none last');
    });

    it('lets the nearest boundary handle an error', async () => {
      class Boundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          return this.state.error !== null
            ? this.state.error.message
            : this.props.children;
        }
      }
      await render(
        <main>
          <Boundary>
            <Counter>
              {count => {
                if (count > 0) {
                  throw new Error('thrown');
                }
                return <b>{count}</b>;
              }}
            </Counter>
          </Boundary>
          <i />
        </main>,
      );
      await act(() => ReactDOM.flushSync(() => update(1)));
      expect(container.innerHTML).toBe('<main>thrown<i></i></main>');
    });

    it('shows a fallback, and updates what is behind it', async () => {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      await render(
        <React.Suspense fallback="loading">
          <Counter>
            {count => <b>{count === 1 ? React.use(promise) : count}</b>}
          </Counter>
        </React.Suspense>,
      );
      await act(() => ReactDOM.flushSync(() => update(1)));
      expect(container.textContent).toBe('0loading');
      await act(() => resolve('loaded'));
      expect(container.innerHTML).toBe('<b style="">loaded</b>');
      ReactDOM.flushSync(() => update(2));
      expect(container.textContent).toBe('2');
    });

    it('does not lose an update of a component around it', async () => {
      let updateOuter;
      const Outer = () => {
        const [outer, setOuter] = React.useState(0);
        updateOuter = setOuter;
        return (
          <main title={outer}>
            <Counter>{count => <b>{`${outer} ${count}`}</b>}</Counter>
          </main>
        );
      };
      await render(<Outer />);
      await act(() => {
        React.startTransition(() => updateOuter(1));
        ReactDOM.flushSync(() => update(1));
        expect(container.innerHTML).toBe('<main title="0"><b>0 1</b></main>');
      });
      expect(container.innerHTML).toBe('<main title="1"><b>1 1</b></main>');
      ReactDOM.flushSync(() => {
        update(2);
        updateOuter(2);
      });
      expect(container.innerHTML).toBe('<main title="2"><b>2 2</b></main>');
    });

    it('updates below an Activity once that is visible again', async () => {
      const App = ({mode}) => (
        <React.Activity mode={mode}>
          <Counter>{count => <b>{count}</b>}</Counter>
        </React.Activity>
      );
      await render(<App mode="visible" />);
      await render(<App mode="hidden" />);
      await act(() => ReactDOM.flushSync(() => update(1)));
      expect(container.textContent).toBe('1');
      await render(<App mode="visible" />);
      ReactDOM.flushSync(() => update(2));
      expect(container.innerHTML).toBe('<b style="">2</b>');
    });

    it('attaches refs of what the root renders again', async () => {
      const App = ({value}) => (
        <b ref={node => void (node && log.push('ref ' + value))}>{value}</b>
      );
      await render(<App value={0} />);
      await render(<App value={1} />);
      expect(log).toEqual(['ref 0', 'ref 1']);
      expect(container.innerHTML).toBe('<b>1</b>');
    });
  });

  describe('if something has the focus', () => {
    it('gives it back after a cleanup or a custom element took it', async () => {
      class Greedy extends HTMLElement {
        static observedAttributes = ['title'];
        attributeChangedCallback() {
          document.getElementById('other').focus();
        }
      }
      customElements.define('greedy-element', Greedy);
      class Leaving extends React.Component {
        componentWillUnmount() {
          document.getElementById('other').focus();
        }
        render() {
          return null;
        }
      }
      let update;
      const App = () => {
        const [state, setState] = React.useState({});
        update = setState;
        React.useLayoutEffect(
          () => () => document.getElementById('other').focus(),
          [state.effect],
        );
        React.useInsertionEffect(() => {
          if (state.insertion) {
            document.getElementById('other').focus();
          }
        }, [state.insertion]);
        return (
          <main title={state.title}>
            <input id="first" />
            <input id="other" />
            <greedy-element title={state.greedy} />
            {state.hasLeft ? null : <Leaving />}
            {state.isGone ? null : (
              <b ref={() => () => document.getElementById('other').focus()} />
            )}
          </main>
        );
      };
      await render(<App />);
      const first = document.getElementById('first');
      [
        {title: 'a'},
        {title: 'a', effect: 1},
        {title: 'a', effect: 1, greedy: 'b'},
        {title: 'a', effect: 1, greedy: 'b', isGone: true},
        {title: 'a', effect: 1, greedy: 'b', isGone: true, hasLeft: true},
        {title: 'a', effect: 1, greedy: 'b', isGone: true, insertion: true},
      ].forEach(state => {
        first.focus();
        ReactDOM.flushSync(() => update(state));
        expect(document.activeElement).toBe(first);
      });
    });
  });

  describe('rows that move while a transition that updates them is paused', () => {
    let log;
    let setRows;
    let setCounts;

    let Row;
    const createRow = () =>
      React.memo(({id}) => {
        const [count, setCount] = React.useState(0);
        setCounts[id] = () => setCount(previous => previous + 1);
        Scheduler.log(id);
        React.useInsertionEffect(() => {
          log.push(`insertion ${id}`);
        }, [id, count]);
        React.useLayoutEffect(() => {
          log.push(`layout ${id}`);
        }, [id, count]);
        return (
          <li>
            <b key={count}>{id + count}</b>
            <Inner />
          </li>
        );
      });
    // Together with the new element, this makes a render pause inside of a row.
    const Inner = () => null;
    // The list has no attribute that changes, so its rows move without a fiber for it.
    const List = () => {
      const [rows, _setRows] = React.useState(['a', 'b', 'c', 'd']);
      setRows = _setRows;
      return (
        <ul>
          {rows.map(id => (
            <Row key={id} id={id} />
          ))}
        </ul>
      );
    };

    // Updates some rows in a transition, which pauses inside of the last one. Then the list
    // changes, and the transition finishes.
    async function changeWhilePaused(updated, nextRows) {
      React.startTransition(() => updated.forEach(id => setCounts[id]()));
      if (updated.length > 0) {
        await waitFor(updated);
      }
      ReactDOM.flushSync(() => setRows(nextRows));
      Scheduler.unstable_clearLog();
      await act(() => {});
      Scheduler.unstable_clearLog();
    }
    const getRows = () =>
      Array.from(container.querySelectorAll('li'), li => li.textContent);

    beforeEach(async () => {
      log = [];
      setCounts = {};
      Row = createRow();
      await render(<List />);
      Scheduler.unstable_clearLog();
    });

    // Afterwards, an update of all rows runs their effects in the order of the list.
    const updateAll = async rows => {
      log = [];
      await act(() => rows.forEach(id => setCounts[id]()));
      Scheduler.unstable_clearLog();
    };

    [
      ['are reversed', ['a', 'b'], ['d', 'c', 'b', 'a']],
      ['are swapped', ['a', 'c'], ['b', 'a', 'd', 'c']],
      ['move when others are removed', ['a'], ['d', 'a']],
      ['follow a new one', ['a'], ['new', 'a']],
    ].forEach(([name, updated, nextRows]) => {
      it(`keeps the order of rows that ${name}`, async () => {
        await changeWhilePaused(updated, nextRows);
        expect(getRows()).toEqual(
          nextRows.map(id => id + (updated.includes(id) ? 1 : 0)),
        );
        await updateAll(nextRows);
        expect(log.filter(entry => entry.startsWith('insertion'))).toEqual(
          nextRows.map(id => `insertion ${id}`),
        );
        expect(log.filter(entry => entry.startsWith('layout'))).toEqual(
          nextRows.map(id => `layout ${id}`),
        );
      });
    });

    // A portal always has all of its rows. A row that rendered before the pause and that didn't
    // begin yet is used again then.
    it('keeps the order of rows in a portal', async () => {
      const PortalRow = React.memo(({id}) => {
        const [count, setCount] = React.useState(0);
        setCounts[id] = () => setCount(previous => previous + 1);
        Scheduler.log(id);
        return (
          <li>
            {id + count}
            <Inner />
          </li>
        );
      });
      const list = document.createElement('ul');
      const Portal = () => {
        const [rows, _setRows] = React.useState(['a', 'b']);
        setRows = _setRows;
        return ReactDOM.createPortal(
          rows.map(id => <PortalRow key={id} id={id} />),
          list,
        );
      };
      await render(<Portal />);
      Scheduler.unstable_clearLog();
      await changeWhilePaused(['a', 'b'], ['b', 'a']);
      expect(list.textContent).toBe('b1a1');
      await act(() => setRows(['a', 'b']));
      expect(list.textContent).toBe('a1b1');
    });

    // The list was a circle after this, so looking for the next element never ended.
    it('can move rows again after they moved during a pause', async () => {
      await changeWhilePaused([], ['c', 'a', 'b']);
      await changeWhilePaused(['a', 'b'], ['c', 'b', 'd']);
      await changeWhilePaused(['c', 'b'], ['b', 'c']);
      expect(getRows()).toEqual(['b2', 'c1']);
    });
  });

  // A transition removed it and paused. What it had to clean up was decided then.
  it('cleans up an effect that mounts in something while its removal is paused', async () => {
    let setOther;
    // If only one component updates, that goes another way.
    const Other = () => {
      const [value, setValue] = React.useState(0);
      setOther = setValue;
      return value;
    };
    const log = [];
    let setIsShown;
    let addRow;
    const Row = () => {
      React.useEffect(() => {
        log.push('mount');
        return () => log.push('cleanup');
      }, []);
      return <li />;
    };
    const List = () => {
      const [hasRow, setHasRow] = React.useState(false);
      addRow = () => setHasRow(true);
      return <ul>{hasRow ? <Row /> : null}</ul>;
    };
    const Slow = ({value}) => {
      Scheduler.log('slow');
      return value;
    };
    const Page = ({isShown}) => (
      <main>
        <div>
          {isShown ? (
            <section>
              <List />
            </section>
          ) : null}
        </div>
      </main>
    );
    const App = () => {
      const [isShown, _setIsShown] = React.useState(true);
      setIsShown = _setIsShown;
      return (
        <>
          <Page isShown={isShown} />
          <Slow value={String(isShown)} />
          <Slow value={String(isShown)} />
        </>
      );
    };
    await render(
      <>
        <Other />
        <App />
      </>,
    );
    Scheduler.unstable_clearLog();
    React.startTransition(() => {
      setIsShown(false);
      setOther(1);
    });
    await waitFor(['slow']);
    ReactDOM.flushSync(addRow);
    expect(container.querySelector('li')).not.toBe(null);
    await waitForAll(['slow']);
    expect(container.innerHTML).toBe('1<main><div></div></main>falsefalse');
    expect(log).toEqual(['mount', 'cleanup']);
  });

  it('calls getSnapshotBeforeUpdate in the order of the rows if one before them was removed', async () => {
    const log = [];
    class Row extends React.Component {
      getSnapshotBeforeUpdate() {
        log.push(this.props.name);
        return null;
      }
      componentDidUpdate() {}
      render() {
        return <b>{this.props.value}</b>;
      }
    }
    const App = ({value}) => (
      <main>
        {[
          value === 0 ? <i key="removed" /> : null,
          <Row key="A" name="A" value={value} />,
          // This one can't be updated without a fiber.
          <React.Profiler key="B" id="B" onRender={() => {}}>
            <Row name="B" value={value} />
          </React.Profiler>,
        ].filter(Boolean)}
      </main>
    );
    await render(<App value={0} />);
    await act(() => ReactDOM.flushSync(() => root.render(<App value={1} />)));
    expect(log).toEqual(['A', 'B']);
    expect(container.textContent).toBe('11');
  });

  // React runs these after the component around them rendered.
  describe('reads a context', () => {
    let Theme;
    let setTheme;
    let setValue;
    let errors;
    let assertConsoleErrorDev;

    beforeEach(() => {
      ({assertLog, assertConsoleErrorDev} = require('internal-test-utils'));
    });

    const renderInTheme = async Component => {
      errors = [];
      Theme = React.createContext('');
      const Inner = React.memo(() => {
        const [value, set] = React.useState(0);
        setValue = set;
        return <Component value={value} />;
      });
      const App = () => {
        const [theme, set] = React.useState('light');
        setTheme = set;
        return (
          <Theme value={theme}>
            <Inner />
          </Theme>
        );
      };
      await act(() => root.unmount());
      root = ReactDOMClient.createRoot(container, {
        onRecoverableError: error => errors.push(error.message),
        onUncaughtError: error => errors.push(error.message),
      });
      await render(<App />);
    };
    const update = change => act(() => ReactDOM.flushSync(change));

    const checkGenerator = async Component => {
      await renderInTheme(Component);
      if (Component.constructor.name !== 'GeneratorFunction') {
        assertConsoleErrorDev([
          'Using Iterators as children is unsupported and will likely yield ' +
            'unexpected results because enumerating a generator mutates it. ' +
            'You may convert it to an array with `Array.from()` or the ' +
            '`[...spread]` operator before rendering. You can also use an ' +
            'Iterable that can iterate multiple times over the same items.\n' +
            '    in ul (at **)\n' +
            '    in GeneratorAsChild (at **)\n' +
            '    in **/ReactDOMDirectUpdates-test.js:**:** (at **)\n' +
            '    in App (at **)',
        ]);
      }
      assertLog(['render 0']);
      expect(container.textContent).toBe('light0');
      await update(() => setValue(1));
      assertLog(['render 1']);
      expect(container.textContent).toBe('light1');
      await update(() => setTheme('dark'));
      assertLog(['render 1']);
      expect(container.textContent).toBe('dark1');
      expect(errors).toEqual([]);
    };
    function* createItems(value) {
      yield <li key="theme">{React.use(Theme)}</li>;
      yield <li key="value">{value}</li>;
    }

    it('in a generator that is a child', () =>
      checkGenerator(function GeneratorAsChild({value}) {
        Scheduler.log('render ' + value);
        return <ul>{createItems(value)}</ul>;
      }));

    it('in a component that is a generator', () =>
      checkGenerator(function* ({value}) {
        Scheduler.log('render ' + value);
        yield* createItems(value);
      }));

    it('in the compare function of memo', async () => {
      const Text = React.memo(
        ({value}) => <b>{value}</b>,
        () => {
          Scheduler.log('compare ' + React.use(Theme));
          return false;
        },
      );
      await renderInTheme(({value}) => (
        <p>
          <Text value={value} />
        </p>
      ));
      assertLog([]);
      await update(() => setValue(1));
      assertLog(['compare light']);
      expect(container.innerHTML).toBe('<p><b>1</b></p>');
      // The component around it renders again.
      await update(() => setTheme('dark'));
      assertLog(['compare dark']);
      await update(() => setValue(2));
      assertLog(['compare dark']);
      expect(container.innerHTML).toBe('<p><b>2</b></p>');
      expect(errors).toEqual([]);
    });

    // Then the form renders after the component, with hooks of its own.
    it('in a form that had an action', async () => {
      const Text = React.memo(
        ({value}) => <b>{value}</b>,
        () => {
          Scheduler.log('compare ' + React.use(Theme));
          return false;
        },
      );
      await renderInTheme(({value}) => (
        <form action={async () => {}}>
          <Text value={value} />
        </form>
      ));
      await act(() => container.querySelector('form').requestSubmit());
      Scheduler.unstable_clearLog();
      await update(() => setValue(1));
      assertLog(['compare light']);
      // The component around the form renders again, not only the form.
      await update(() => setTheme('dark'));
      assertLog(['compare dark']);
      expect(container.textContent).toBe('1');
      expect(errors).toEqual([]);
    });

    it('in the init function of lazy', async () => {
      const createLazy = () =>
        React.lazy(() => {
          const theme = React.use(Theme);
          return {
            then(resolve) {
              resolve({default: () => <b>{theme}</b>});
            },
          };
        });
      const First = createLazy();
      const Second = createLazy();
      await renderInTheme(({value}) => (
        <p>{value === 0 ? <First /> : <Second />}</p>
      ));
      expect(container.innerHTML).toBe('<p><b>light</b></p>');
      await update(() => setTheme('dark'));
      await update(() => setValue(1));
      expect(container.innerHTML).toBe('<p><b>dark</b></p>');
      expect(errors).toEqual([]);
    });
  });

  describe('adds and removes what is in a portal', () => {
    let otherDocument;
    let outside;
    let svg;

    beforeEach(() => {
      otherDocument = document.implementation.createHTMLDocument('');
      outside = otherDocument.body;
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    });

    const Row = ({id}) => (
      <li>
        <b>{id}</b> <i title={id}>text</i>
      </li>
    );
    const getNodes = parent => Array.from(parent.querySelectorAll('*'));

    it('with the document and namespace of its container', async () => {
      const create = jest.spyOn(document, 'createElement');
      const App = ({ids}) => (
        <main>
          <p>{ids.length}</p>
          {ids.map(id => (
            <u key={id}>{id}</u>
          ))}
          {ReactDOM.createPortal(
            <ul>
              {ids.map(id => (
                <Row key={id} id={id} />
              ))}
            </ul>,
            outside,
          )}
          {ReactDOM.createPortal(
            <g>
              {ids.map(id => (
                <a key={id}>{id}</a>
              ))}
            </g>,
            svg,
          )}
        </main>
      );
      await render(<App ids={['a']} />);
      const steps = [['a', 'b', 'c'], ['c'], ['d', 'c', 'e'], []];
      for (let i = 0; i < steps.length; i++) {
        const ids = steps[i];
        create.mockClear();
        await act(() =>
          ReactDOM.flushSync(() => root.render(<App ids={ids} />)),
        );
        const items = ids
          .map(id => `<li><b>${id}</b> <i title="${id}">text</i></li>`)
          .join('');
        expect(outside.innerHTML).toBe(`<ul>${items}</ul>`);
        expect(container.querySelectorAll('u').length).toBe(ids.length);
        expect(svg.textContent).toBe(ids.join(''));
        getNodes(svg).forEach(node =>
          expect(node.namespaceURI).toBe(svg.namespaceURI),
        );
        // Those would only move to the other document when they're inserted.
        const names = create.mock.calls.map(([name]) => name);
        expect(names).not.toContain('li');
        expect(names).not.toContain('b');
        expect(names).not.toContain('i');
      }
    });

    it('if only a component in it updates', async () => {
      const create = jest.spyOn(document, 'createElement');
      let setIds;
      let clicked = null;
      const List = () => {
        const [ids, set] = React.useState(['a']);
        setIds = set;
        return (
          <ul onClick={event => (clicked = event.target.textContent)}>
            {ids.map(id => (
              <Row key={id} id={id} />
            ))}
          </ul>
        );
      };
      const App = () => {
        Scheduler.log('App');
        return ReactDOM.createPortal(<List />, outside);
      };
      await render(<App />);
      Scheduler.unstable_clearLog();
      create.mockClear();
      await act(() => ReactDOM.flushSync(() => setIds(['b', 'a', 'c'])));
      expect(outside.textContent).toBe('b texta textc text');
      expect(create).not.toHaveBeenCalled();
      outside
        .querySelector('li')
        .querySelector('b')
        .dispatchEvent(new Event('click', {bubbles: true}));
      expect(clicked).toBe('b');
      await act(() => ReactDOM.flushSync(() => setIds(['c'])));
      expect(outside.textContent).toBe('c text');
      await act(() => setIds(['c', 'd']));
      expect(outside.textContent).toBe('c textd text');
      expect(Scheduler.unstable_clearLog()).toEqual([]);
    });

    it('if it is a portal in a portal, or next to one', async () => {
      const App = ({value}) => (
        <main>
          {ReactDOM.createPortal(
            <div>
              {value % 2 === 1 && <b>{value}</b>}
              {ReactDOM.createPortal(
                <g>
                  {value % 2 === 1 && <a>{value}</a>}
                  <text>{value}</text>
                </g>,
                svg,
              )}
              <p>
                {value % 2 === 1 && <i>{value}</i>}
                <u>{value}</u>
              </p>
            </div>,
            outside,
          )}
          <section>{value % 2 === 1 && <s>{value}</s>}</section>
        </main>
      );
      await render(<App value={0} />);
      for (let value = 3; value >= 0; value--) {
        await act(() =>
          ReactDOM.flushSync(() => root.render(<App value={value} />)),
        );
        const text = value % 2 === 1 ? String(value) : '';
        expect(container.textContent).toBe(text);
        expect(outside.textContent).toBe(text + text + value);
        expect(svg.textContent).toBe(text + value);
        getNodes(svg).forEach(node =>
          expect(node.namespaceURI).toBe(svg.namespaceURI),
        );
        getNodes(container).forEach(node => {
          expect(node.ownerDocument).toBe(document);
          expect(node.namespaceURI).toBe('http://www.w3.org/1999/xhtml');
        });
      }
    });
  });

  // Without a boundary, the page stays as it is until the data is there. What's next to it can
  // still update.
  [true, false].forEach(isAfter =>
    it(`${isAfter ? 'shows' : 'waits with'} an update of a memoized component ${
      isAfter ? 'after' : 'before'
    } something that suspends`, async () => {
      let resolve;
      const promise = new Promise(_resolve => {
        resolve = _resolve;
      });
      const Waits = ({isWaiting}) => (isWaiting ? React.use(promise) : 'old ');
      let setCount;
      const Row = React.memo(() => {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return <b>{count}</b>;
      });
      let setIsWaiting;
      const App = () => {
        const [isWaiting, _setIsWaiting] = React.useState(false);
        setIsWaiting = _setIsWaiting;
        const waits = <Waits key="waits" isWaiting={isWaiting} />;
        const row = <Row key="row" />;
        return <p>{isAfter ? [waits, row] : [row, waits]}</p>;
      };
      await render(<App />);
      await act(async () => {
        ReactDOM.flushSync(() => setIsWaiting(true));
        await null;
        setCount(1);
      });
      expect(container.innerHTML).toBe(
        isAfter ? '<p>old <b>1</b></p>' : '<p><b>0</b>old </p>',
      );
      await act(() => resolve('new '));
      expect(container.innerHTML).toBe(
        isAfter ? '<p>new <b>1</b></p>' : '<p><b>1</b>new </p>',
      );
    }),
  );

  // These are in the same lane as what waits.
  describe('if something waits before a memoized component', () => {
    let setIsWaiting;
    let setCount;

    beforeEach(async () => {
      const promise = new Promise(() => {});
      const Waits = ({isWaiting}) => (isWaiting ? React.use(promise) : 'old ');
      const Row = React.memo(() => {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return <b>{count}</b>;
      });
      const App = () => {
        const [isWaiting, _setIsWaiting] = React.useState(false);
        setIsWaiting = _setIsWaiting;
        return (
          <p>
            <Waits isWaiting={isWaiting} />
            <Row />
          </p>
        );
      };
      await render(<App />);
      expect(container.innerHTML).toBe('<p>old <b>0</b></p>');
    });

    it('unmounts the root right away', async () => {
      await act(() => {
        ReactDOM.flushSync(() => setIsWaiting(true));
        root.unmount();
        expect(container.innerHTML).toBe('');
      });
    });

    it('renders nothing right away', async () => {
      await act(() => {
        ReactDOM.flushSync(() => setIsWaiting(true));
        ReactDOM.flushSync(() => root.render(null));
        expect(container.innerHTML).toBe('');
      });
    });

    it('shows the next update right away if nothing waits anymore', async () => {
      await act(() => {
        ReactDOM.flushSync(() => setIsWaiting(true));
        // This one can't show while something waits in the same lane.
        ReactDOM.flushSync(() => setCount(1));
        ReactDOM.flushSync(() => {
          setIsWaiting(false);
          setCount(2);
        });
        expect(container.innerHTML).toBe('<p>old <b>2</b></p>');
      });
    });
  });

  // Something that needs a fiber in each update comes after the rows. If React only finds that
  // out there, it compares them a second time.
  describe('shows a fallback', () => {
    let log;
    let setPage;

    beforeEach(() => {
      log = [];
    });

    function Effects({name, children}) {
      React.useLayoutEffect(() => {
        log.push('layout ' + name);
        return () => log.push('clean up layout ' + name);
      }, [name]);
      React.useEffect(() => {
        log.push('effect ' + name);
        return () => log.push('clean up effect ' + name);
      }, [name]);
      const ref = React.useCallback(
        node => {
          log.push((node === null ? 'detach ' : 'attach ') + name);
        },
        [name],
      );
      return <i ref={ref}>{children || name}</i>;
    }

    function Data({promise}) {
      return <b>{React.use(promise)}</b>;
    }

    function createPromise() {
      let resolve;
      const promise = new Promise(_resolve => {
        resolve = _resolve;
      });
      return {promise, resolve};
    }

    it('without a fiber for what is around it', async () => {
      const {promise, resolve} = createPromise();
      function App() {
        const [page, _setPage] = React.useState(null);
        setPage = _setPage;
        return (
          <main>
            <React.Suspense fallback={<Effects name="fallback" />}>
              {page === null ? (
                <Effects key="old" name="old" />
              ) : (
                <section key="new">
                  <Effects name="new" />
                  <Data promise={page} />
                </section>
              )}
            </React.Suspense>
          </main>
        );
      }
      await render(<App />);
      const main = container.firstChild;
      expect(log).toEqual(['attach old', 'layout old', 'effect old']);
      log = [];

      const didNeedFiber = await needsFiber(main, () =>
        ReactDOM.flushSync(() => setPage(promise)),
      );
      expect(main.innerHTML).toBe(
        '<i style="display: none;">old</i><i>fallback</i>',
      );
      // The effect of the old content stays, because it's only hidden.
      expect(log).toEqual([
        'clean up layout old',
        'detach old',
        'attach fallback',
        'layout fallback',
        'effect fallback',
      ]);
      if (!__DEV__ || !isFlat) {
        expect(didNeedFiber).toBe(false);
      }
      log = [];

      await act(() => resolve('data'));
      expect(main.innerHTML).toBe('<section><i>new</i><b>data</b></section>');
      expect(log).toEqual([
        'clean up layout fallback',
        'detach fallback',
        'attach new',
        'layout new',
        'clean up effect fallback',
        'clean up effect old',
        'effect new',
      ]);
    });

    it('only for the boundary right around what waits', async () => {
      const {promise, resolve} = createPromise();
      function App() {
        const [page, _setPage] = React.useState(null);
        setPage = _setPage;
        return (
          <main>
            <React.Suspense fallback="outer">
              <section key={page === null ? 'old' : 'new'}>
                <React.Suspense fallback="inner">
                  {page !== null && <Data promise={page} />}
                </React.Suspense>
              </section>
            </React.Suspense>
          </main>
        );
      }
      await render(<App />);

      ReactDOM.flushSync(() => setPage(promise));
      expect(container.innerHTML).toBe('<main><section>inner</section></main>');
      await act(() => resolve('data'));
      expect(container.innerHTML).toBe(
        '<main><section><b>data</b></section></main>',
      );
    });

    it('for two boundaries, and each goes on with its own content', async () => {
      const first = createPromise();
      const second = createPromise();
      function Name({name}) {
        log.push('render ' + name);
        return name;
      }
      function App() {
        const [isNew, _setPage] = React.useState(false);
        setPage = _setPage;
        const boundary = (name, promise) => (
          <React.Suspense fallback={'loading ' + name}>
            {isNew && (
              <p>
                <Name name={name} />
                <Data promise={promise} />
              </p>
            )}
          </React.Suspense>
        );
        return (
          <main>
            {boundary('first', first.promise)}
            {boundary('second', second.promise)}
          </main>
        );
      }
      await render(<App />);

      const didNeedFiber = await needsFiber(container.firstChild, () =>
        ReactDOM.flushSync(() => setPage(true)),
      );
      expect(container.innerHTML).toBe(
        '<main>loading firstloading second</main>',
      );
      if (!__DEV__ || !isFlat) {
        expect(didNeedFiber).toBe(false);
      }

      await act(() => second.resolve('2'));
      expect(container.innerHTML).toBe(
        '<main>loading first<p>second<b>2</b></p></main>',
      );
      await act(() => first.resolve('1'));
      expect(container.innerHTML).toBe(
        '<main><p>first<b>1</b></p><p>second<b>2</b></p></main>',
      );
      // What's next to the data doesn't render again.
      expect(log).toEqual(['render first', 'render second']);
    });

    it('of a boundary that moved before', async () => {
      function New({name}) {
        log.push('render ' + name);
        return <i>{name}</i>;
      }
      function App() {
        const [state, _setPage] = React.useState({
          order: ['a', 'b', 'c'],
          isWrapped: false,
          page: null,
        });
        setPage = _setPage;
        const {order, isWrapped, page} = state;
        const rows = order.map(name => (
          <React.Suspense key={name} fallback={'loading ' + name}>
            {name === 'c' && page !== null ? (
              <p key={page.name}>
                <New name={page.name} />
                <Data promise={page.promise} />
              </p>
            ) : (
              <p key="old">{name}</p>
            )}
          </React.Suspense>
        ));
        return <main>{isWrapped ? <>{rows}</> : rows}</main>;
      }
      await render(<App />);
      const main = container.firstChild;

      const moves = [
        {order: ['c', 'a', 'b'], isWrapped: false},
        {order: ['a', 'c', 'b'], isWrapped: true},
        {order: ['b', 'a', 'c'], isWrapped: false},
      ];
      for (let i = 0; i < moves.length; i++) {
        const move = moves[i];
        const expectRow = html =>
          expect(main.innerHTML.replace(/ style=""/g, '')).toBe(
            move.order
              .map(name => (name === 'c' ? html : `<p>${name}</p>`))
              .join(''),
          );
        await act(() => setPage({...move, page: null}));
        // The next update after one that moves something still uses fibers.
        await act(() => setPage({...move, page: null}));
        expectRow('<p>c</p>');

        const {promise, resolve} = createPromise();
        const page = {name: 'new ' + i, promise};
        log = [];
        const didNeedFiber = await needsFiber(main, () =>
          ReactDOM.flushSync(() => setPage({...move, page})),
        );
        if (!__DEV__ || !isFlat) {
          expect(didNeedFiber).toBe(false);
        }
        expectRow('<p style="display: none;">c</p>loading c');
        await act(() => resolve('data'));
        expectRow(`<p><i>new ${i}</i><b>data</b></p>`);
        // What was rendered before the fallback is used again.
        expect(log).toEqual(['render new ' + i]);
      }
    });

    it('or starts over, and does not render the content twice', async () => {
      const {promise, resolve} = createPromise();
      function Name({name}) {
        log.push('render ' + name);
        return name;
      }
      class Boundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          return this.state.error === null
            ? this.props.children
            : this.state.error.message;
        }
      }
      function Throws({isNew}) {
        if (isNew) {
          throw new Error('failed');
        }
        return 'fine';
      }
      function App() {
        const [isNew, _setPage] = React.useState(false);
        setPage = _setPage;
        return (
          <main>
            <React.Suspense fallback="loading">
              <p>
                {isNew && <Name name="content" />}
                {isNew && <Data promise={promise} />}
              </p>
            </React.Suspense>
            <Boundary>
              <Throws isNew={isNew} />
            </Boundary>
          </main>
        );
      }
      await render(<App />);
      ReactDOM.flushSync(() => setPage(true));
      expect(container.innerHTML).toBe(
        '<main><p style="display: none;"></p>loadingfailed</main>',
      );
      await act(() => resolve('data'));
      expect(container.innerHTML).toBe(
        '<main><p style="">content<b>data</b></p>failed</main>',
      );
      expect(log).toEqual(['render content']);
    });

    it('until the deferred value of what waits is there', async () => {
      // Only its first value waits.
      const never = new Promise(() => {});
      function Preview() {
        const text = React.useDeferredValue('full', 'preview');
        return <b>{text === 'preview' ? React.use(never) : text}</b>;
      }
      function App() {
        const [isNew, _setPage] = React.useState(false);
        setPage = _setPage;
        return (
          <main>
            <React.Suspense fallback="loading">
              {isNew && <Preview />}
            </React.Suspense>
          </main>
        );
      }
      await render(<App />);
      await act(() => {
        ReactDOM.flushSync(() => setPage(true));
        expect(container.innerHTML).toBe('<main>loading</main>');
      });
      expect(container.innerHTML).toBe('<main><b>full</b></main>');
    });

    it('of the boundary around it if the fallback waits as well', async () => {
      const {promise, resolve} = createPromise();
      function App() {
        const [page, _setPage] = React.useState(null);
        setPage = _setPage;
        return (
          <main>
            <React.Suspense fallback="outer">
              <p>next to it</p>
              <React.Suspense fallback={<Data promise={promise} />}>
                {page === null ? 'old' : <Data promise={page} />}
              </React.Suspense>
            </React.Suspense>
          </main>
        );
      }
      await render(<App />);

      ReactDOM.flushSync(() => setPage(promise));
      expect(container.textContent).toBe('next to itouter');
      expect(container.querySelector('p').style.display).toBe('none');
      await act(() => resolve('data'));
      expect(container.textContent).toBe('next to itdata');
      expect(container.querySelector('p').style.display).toBe('');
    });
  });

  it('compares what is next to a boundary only once if that waits', async () => {
    const never = new Promise(() => {});
    const Waits = () => React.use(never);
    const Row = ({value}) => <li className="row">{value}</li>;
    const count = async Boundary => {
      const App = ({value}) => (
        <main>
          <ul>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(id => (
              <Row key={id} value={value} />
            ))}
          </ul>
          <Boundary value={value} />
        </main>
      );
      const list = document.createElement('div');
      const listRoot = ReactDOMClient.createRoot(list);
      for (let value = 0; value < 4; value++) {
        await act(() => listRoot.render(<App value={value} />));
      }
      let reads = 0;
      list.querySelectorAll('.row').forEach(node => {
        const key = Object.keys(node).find(name =>
          name.startsWith('__reactFiber'),
        );
        const fiber = node[key][getFieldName(node[key], 'return')];
        const field = getFieldName(fiber, 'index');
        let index = fiber[field];
        Object.defineProperty(fiber, field, {
          get() {
            reads++;
            return index;
          },
          set(value) {
            index = value;
          },
        });
      });
      await act(() => listRoot.render(<App value={4} />));
      expect(list.querySelector('.row').textContent).toBe('4');
      await act(() => listRoot.unmount());
      return reads;
    };
    const expected = await count(({value}) => <p>{value}</p>);
    expect(expected).toBeGreaterThan(8);
    expect(
      await count(({value}) => (
        <React.Suspense fallback={value}>
          <Waits />
        </React.Suspense>
      )),
    ).toBeLessThan(expected * 1.5);
  });

  it('updates a component directly again after something in it needed a fiber', async () => {
    let setCount;
    let setData;
    const Data = ({data}) => <b>{data === null ? 'text' : React.use(data)}</b>;
    const Counter = () => {
      const [count, _setCount] = React.useState(0);
      const [data, _setData] = React.useState(null);
      setCount = _setCount;
      setData = _setData;
      return (
        <main>
          <p>{count}</p>
          <React.Suspense fallback="waiting">
            <Data data={data} />
          </React.Suspense>
        </main>
      );
    };
    await render(<Counter />);
    let resolve;
    await act(() => setData(new Promise(r => (resolve = r))));
    expect(container.textContent).toBe('0textwaiting');
    await act(() => resolve('done'));
    expect(container.textContent).toBe('0done');

    // It can still expect that the next one is like the last one.
    await act(() => setCount(1));
    const node = container.firstChild;
    const element =
      node[Object.keys(node).find(name => name.startsWith('__reactFiber'))];
    // The one of the component.
    const fiber = element[getFieldName(element, 'return')];
    let fibers = 0;
    let alternate = fiber.alternate;
    Object.defineProperty(fiber, 'alternate', {
      get: () => alternate,
      set(next) {
        fibers += next !== null ? 1 : 0;
        alternate = next;
      },
    });
    for (let count = 2; count < 6; count++) {
      await act(() => setCount(count));
      expect(container.textContent).toBe(`${count}done`);
    }
    if (!__DEV__ || !isFlat) {
      expect(fibers).toBe(0);
    }
  });

  describe('removes something with a boundary or a portal in it', () => {
    let log;
    const Effects = ({name}) => {
      React.useInsertionEffect(() => () => log.push(`insertion ${name}`), []);
      React.useLayoutEffect(() => () => log.push(`layout ${name}`), []);
      React.useEffect(() => () => log.push(`effect ${name}`), []);
      return (
        <i ref={React.useCallback(() => () => log.push(`ref ${name}`), [])} />
      );
    };
    let Cleanup;
    const createData = () => {
      let resolve;
      const data = new Promise(r => (resolve = r));
      return {data, resolve};
    };
    const Data = ({data}) => <b>{data === null ? 'text' : React.use(data)}</b>;

    beforeEach(() => {
      log = [];
      Cleanup = class extends React.Component {
        componentWillUnmount() {
          log.push('class');
        }
        render() {
          return this.props.children;
        }
      };
    });

    const parts = {
      'a boundary': () => (
        <React.Suspense fallback="waiting">
          <Effects name="a" />
          <Cleanup>
            <Effects name="b" />
          </Cleanup>
        </React.Suspense>
      ),
      'a boundary in a boundary': () => (
        <React.Suspense fallback="waiting">
          <Effects name="a" />
          <React.Suspense fallback="waiting">
            <Effects name="b" />
          </React.Suspense>
        </React.Suspense>
      ),
      'an Activity': () => (
        <React.Activity>
          <Effects name="a" />
        </React.Activity>
      ),
      'a hidden Activity in a boundary': () => (
        <React.Suspense fallback="waiting">
          <Effects name="a" />
          <React.Activity mode="hidden">
            <Effects name="b" />
          </React.Activity>
        </React.Suspense>
      ),
    };
    Object.keys(parts).forEach(name => {
      it(`${name}, with the same cleanups as if the root is removed`, async () => {
        const Part = parts[name];
        const App = ({isOpen, value}) => (
          <main title={value}>
            {isOpen ? (
              <section>
                <Part />
              </section>
            ) : null}
            <p>{value}</p>
          </main>
        );
        await render(<App isOpen={true} value="1" />);
        log = [];
        await render(<App isOpen={false} value="2" />);
        const removed = log;
        expect(container.innerHTML).toBe('<main title="2"><p>2</p></main>');
        // The same, but the root is removed.
        await render(<App isOpen={true} value="1" />);
        log = [];
        await act(() => root.unmount());
        expect(removed).toEqual(log);
        expect(removed.length).toBeGreaterThan(0);
        root = ReactDOMClient.createRoot(container);
      });
    });

    it('a portal', async () => {
      const outside = document.createElement('div');
      const App = ({isOpen}) => (
        <main>
          <p>{String(isOpen)}</p>
          {isOpen ? (
            <section>
              {ReactDOM.createPortal(
                <div>
                  <Effects name="a" />
                  {ReactDOM.createPortal(<u>inner</u>, outside)}
                </div>,
                outside,
              )}
            </section>
          ) : null}
        </main>
      );
      await render(<App isOpen={true} />);
      expect(outside.textContent).toBe('inner');
      expect(outside.childNodes.length).toBe(2);
      log = [];
      expect(
        await needsFiber(container.firstChild, () =>
          render(<App isOpen={false} />),
        ),
      ).toBe(false);
      expect(outside.innerHTML).toBe('');
      expect(container.innerHTML).toBe('<main><p>false</p></main>');
      expect(log).toEqual(['insertion a', 'layout a', 'ref a', 'effect a']);
    });

    it('that waits, or that waited before', async () => {
      const first = createData();
      const App = ({isOpen, data}) => (
        <main>
          <p>{String(isOpen)}</p>
          {isOpen ? (
            <section>
              <React.Suspense fallback="waiting">
                <Data data={data} />
              </React.Suspense>
            </section>
          ) : null}
        </main>
      );
      // Its content is there, but what it waited for before isn't.
      await render(<App isOpen={true} data={first.data} />);
      expect(container.textContent).toBe('truewaiting');
      await render(<App isOpen={true} data={null} />);
      expect(container.textContent).toBe('truetext');
      expect(
        await needsFiber(container.firstChild, () =>
          render(<App isOpen={false} data={null} />),
        ),
      ).toBe(false);
      expect(container.innerHTML).toBe('<main><p>false</p></main>');
      await act(() => first.resolve('late'));
      expect(container.innerHTML).toBe('<main><p>false</p></main>');

      // It still waits.
      const second = createData();
      await render(<App isOpen={true} data={second.data} />);
      expect(container.textContent).toBe('truewaiting');
      await render(<App isOpen={false} data={second.data} />);
      expect(container.innerHTML).toBe('<main><p>false</p></main>');
      await act(() => second.resolve('late'));
      expect(container.innerHTML).toBe('<main><p>false</p></main>');
      await render(<App isOpen={true} data={second.data} />);
      expect(container.textContent).toBe('truelate');
    });
  });

  describe('adds something with a boundary or a portal in it', () => {
    let log;
    let outside;

    beforeEach(() => {
      log = [];
      outside = document.createElement('div');
      document.body.appendChild(outside);
    });

    afterEach(() => {
      document.body.removeChild(outside);
    });

    const Effects = ({name}) => {
      React.useInsertionEffect(() => {
        log.push(`insertion ${name}`);
      }, []);
      React.useLayoutEffect(() => {
        log.push(`layout ${name} ${outside.textContent}`);
      }, []);
      React.useEffect(() => {
        log.push(`effect ${name}`);
      }, []);
      const ref = React.useCallback(node => {
        log.push(`ref ${name} ${node !== null && node.isConnected}`);
      }, []);
      return <i ref={ref}>{name}</i>;
    };
    const Toggle = ({isOpen, children}) => (
      <main>
        <p>{String(isOpen)}</p>
        {isOpen ? <section>{children}</section> : null}
      </main>
    );
    const parts = {
      'a boundary': () => (
        <React.Suspense fallback="waiting">
          <Effects name="a" />
          <b>text</b>
          <Effects name="b" />
        </React.Suspense>
      ),
      'a boundary in a boundary': () => (
        <React.Suspense fallback="waiting">
          <Effects name="a" />
          <React.Suspense fallback="waiting">
            <Effects name="b" />
          </React.Suspense>
        </React.Suspense>
      ),
      'a portal': () => (
        <>
          <Effects name="a" />
          {ReactDOM.createPortal(
            <div>
              <Effects name="b" />
              <u>text</u>
            </div>,
            outside,
          )}
          <Effects name="c" />
        </>
      ),
      'a portal with several children': () =>
        ReactDOM.createPortal(
          [<Effects key="a" name="a" />, 'text', <Effects key="b" name="b" />],
          outside,
        ),
      'two portals with the same container': () => (
        <>
          {ReactDOM.createPortal(<Effects name="a" />, outside)}
          {ReactDOM.createPortal(<Effects name="b" />, outside)}
        </>
      ),
      'a portal in a boundary in a portal': () =>
        ReactDOM.createPortal(
          <div>
            <React.Suspense fallback="waiting">
              {ReactDOM.createPortal(<Effects name="a" />, outside)}
              <Effects name="b" />
            </React.Suspense>
          </div>,
          outside,
        ),
    };
    Object.keys(parts).forEach(name => {
      it(`${name}, like when the page opens`, async () => {
        const content = parts[name];
        await render(<Toggle isOpen={true}>{content()}</Toggle>);
        const expected = [log.slice(), container.innerHTML, outside.innerHTML];
        await act(() => root.unmount());
        root = ReactDOMClient.createRoot(container);
        await render(<Toggle isOpen={false}>{content()}</Toggle>);
        log = [];
        expect(
          await needsFiber(container.firstChild, () =>
            render(<Toggle isOpen={true}>{content()}</Toggle>),
          ),
        ).toBe(false);
        expect([log, container.innerHTML, outside.innerHTML]).toEqual(expected);
        expect(
          await needsFiber(container.firstChild, () =>
            render(<Toggle isOpen={false}>{content()}</Toggle>),
          ),
        ).toBe(false);
        expect(container.innerHTML).toBe('<main><p>false</p></main>');
        expect(outside.innerHTML).toBe('');
      });
    });

    it('a portal whose events and focus work', async () => {
      const clicks = [];
      const App = ({isOpen}) => (
        <Toggle isOpen={isOpen}>
          <div onClick={() => clicks.push('parent')}>
            {ReactDOM.createPortal(
              <form>
                <input autoFocus={true} />
                <button type="button" onClick={() => clicks.push('button')} />
                <svg>
                  <a />
                </svg>
              </form>,
              outside,
            )}
          </div>
        </Toggle>
      );
      await render(<App isOpen={false} />);
      await render(<App isOpen={true} />);
      expect(document.activeElement).toBe(outside.querySelector('input'));
      expect(outside.querySelector('a').namespaceURI).toBe(
        'http://www.w3.org/2000/svg',
      );
      await act(() => outside.querySelector('button').click());
      expect(clicks).toEqual(['button', 'parent']);
    });

    it('a portal into something that it renders itself, and one in SVG', async () => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const App = () => {
        const [node, setNode] = React.useState(null);
        return (
          <main>
            <p ref={setNode} />
            {node !== null
              ? ReactDOM.createPortal(<Effects name="a" />, node)
              : null}
            {node !== null ? ReactDOM.createPortal(<a>b</a>, svg) : null}
            <b />
          </main>
        );
      };
      await render(<App />);
      expect(container.innerHTML).toBe('<main><p><i>a</i></p><b></b></main>');
      expect(svg.firstChild.namespaceURI).toBe(svg.namespaceURI);
      await act(() => root.unmount());
      expect(svg.childNodes.length).toBe(0);
      root = ReactDOMClient.createRoot(container);
    });

    // @gate enableCPUSuspense
    it('a boundary that shows its fallback first', async () => {
      const App = ({isOpen}) => (
        <Toggle isOpen={isOpen}>
          <React.Suspense defer={true} fallback="waiting">
            <b>text</b>
          </React.Suspense>
        </Toggle>
      );
      await render(<App isOpen={false} />);
      await act(() => {
        ReactDOM.flushSync(() => root.render(<App isOpen={true} />));
        expect(container.textContent).toBe('truewaiting');
      });
      expect(container.textContent).toBe('truetext');
    });

    // Production builds have no warnings, so this has no gate.
    it('a boundary with a wrong prop', async () => {
      const {assertConsoleErrorDev} = require('internal-test-utils');
      const App = ({isOpen}) => (
        <Toggle isOpen={isOpen}>
          <React.Suspense unstable_throttle="soon" fallback="waiting">
            <b>text</b>
          </React.Suspense>
        </Toggle>
      );
      await render(<App isOpen={false} />);
      await render(<App isOpen={true} />);
      assertConsoleErrorDev(
        gate(flags => flags.enableSuspenseThrottleConfig)
          ? [
              'The `unstable_throttle` prop on <Suspense> must be a finite number greater ' +
                'than or equal to 0, but received `string`. The default throttle will be ' +
                'used instead.\n    in Suspense (at **)\n    in App (at **)',
            ]
          : [],
      );
      expect(container.textContent).toBe('truetext');
    });

    // @gate enableSuspenseList
    it('a boundary in a list that waits as a whole', async () => {
      const never = new Promise(() => {});
      const Waits = () => React.use(never);
      const App = ({isOpen}) => (
        <React.unstable_SuspenseList revealOrder="together">
          <Toggle key="1" isOpen={isOpen}>
            <React.Suspense fallback="first waits">
              <b>first</b>
            </React.Suspense>
          </Toggle>
          <React.Suspense key="2" fallback=" second waits">
            <Waits />
          </React.Suspense>
        </React.unstable_SuspenseList>
      );
      await render(<App isOpen={false} />);
      await render(<App isOpen={true} />);
      expect(container.textContent).toBe('truefirst waits second waits');
    });

    // @gate enableSuspenseList
    it('a boundary in a fallback, in a list that waits as a whole', async () => {
      const never = new Promise(() => {});
      const Waits = () => React.use(never);
      let setIsOpen;
      const Fallback = () => {
        const [isOpen, _setIsOpen] = React.useState(false);
        setIsOpen = _setIsOpen;
        return (
          <Toggle isOpen={isOpen}>
            <React.Suspense fallback=" inner waits">
              <b> inner</b>
            </React.Suspense>
          </Toggle>
        );
      };
      const App = ({value}) => (
        <React.unstable_SuspenseList revealOrder="together">
          <React.Suspense key="1" fallback={<Fallback />}>
            <Waits />
          </React.Suspense>
          <React.Suspense key="2" fallback={` second waits ${value}`}>
            <Waits />
          </React.Suspense>
        </React.unstable_SuspenseList>
      );
      await render(<App value={1} />);
      await act(() => {
        setIsOpen(true);
        root.render(<App value={2} />);
      });
      expect(container.textContent).toBe('true inner waits second waits 2');
    });

    it('that waits, or throws', async () => {
      let resolve;
      const data = new Promise(r => (resolve = r));
      const Data = () => <b>{React.use(data)}</b>;
      const content = (
        <>
          <Effects name="a" />
          {ReactDOM.createPortal(<Effects name="b" />, outside)}
          <React.Suspense fallback={<i>waiting</i>}>
            <Effects name="c" />
            <Data />
          </React.Suspense>
        </>
      );
      await render(<Toggle isOpen={false}>{content}</Toggle>);
      await render(<Toggle isOpen={true}>{content}</Toggle>);
      expect(container.textContent).toBe('trueawaiting');
      expect(outside.textContent).toBe('b');
      await act(() => resolve('text'));
      expect(container.querySelector('section').lastChild.textContent).toBe(
        'text',
      );
      expect(outside.textContent).toBe('b');
      expect(log.filter(entry => entry === 'effect b').length).toBe(1);
      expect(log.filter(entry => entry === 'effect c').length).toBe(1);

      class Boundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          return this.state.error !== null
            ? this.state.error.message
            : this.props.children;
        }
      }
      const Throws = () => {
        throw new Error('no');
      };
      const broken = (
        <Boundary>
          {ReactDOM.createPortal(
            <p>
              <Throws />
            </p>,
            outside,
          )}
        </Boundary>
      );
      await render(<Toggle isOpen={false}>{broken}</Toggle>);
      await render(<Toggle isOpen={true}>{broken}</Toggle>);
      expect(container.textContent).toBe('trueno');
      expect(outside.innerHTML).toBe('');
    });
  });

  it('defers a value without a fiber for the update', async () => {
    const setters = {};
    const Shown = React.memo(function Shown({name, value}) {
      Scheduler.log(`${name} ${value}`);
      return <b id={name}>{value}</b>;
    });
    function Field({name}) {
      const [value, setValue] = React.useState('');
      setters[name] = setValue;
      return (
        <p>
          <i id={`${name}-now`}>{value}</i>
          <Shown name={name} value={React.useDeferredValue(value)} />
        </p>
      );
    }
    // The second one gets its value from what's updated.
    function Inside({value}) {
      return <Shown name="inside" value={React.useDeferredValue(value)} />;
    }
    function Outside() {
      const [value, setValue] = React.useState('');
      setters.outside = setValue;
      return (
        <section>
          <div>
            <Inside value={value} />
          </div>
        </section>
      );
    }
    await render(
      <main>
        <Field name="first" />
        <Field name="second" />
        <Outside />
      </main>,
    );
    Scheduler.unstable_clearLog();
    const text = id => document.getElementById(id).textContent;

    const parent = container.firstChild;
    expect(
      await needsFiber(parent, () =>
        ReactDOM.flushSync(() => setters.first('a')),
      ),
    ).toBe(false);
    expect([text('first-now'), text('first')]).toEqual(['a', '']);
    // The next ones come while that's still to do.
    ReactDOM.flushSync(() => setters.second('b'));
    ReactDOM.flushSync(() => setters.outside('c'));
    ReactDOM.flushSync(() => setters.first('d'));
    expect([text('first-now'), text('second-now')]).toEqual(['d', 'b']);
    expect([text('first'), text('second'), text('inside')]).toEqual([
      '',
      '',
      '',
    ]);
    await waitForAll(['first d', 'second b', 'inside c']);
    expect([text('first'), text('second'), text('inside')]).toEqual([
      'd',
      'b',
      'c',
    ]);

    // Also if nothing else is updated.
    ReactDOM.flushSync(() => setters.outside('e'));
    expect(text('inside')).toBe('c');
    await waitForAll(['inside e']);
    expect(text('inside')).toBe('e');
    // The same value again has nothing to defer.
    ReactDOM.flushSync(() => setters.outside('e'));
    await waitForAll([]);
  });

  it('does not render again for a deferred value that was replaced', async () => {
    let setValue;
    const Shown = React.memo(function Shown({value}) {
      Scheduler.log(`shown ${value}`);
      return <b>{value}</b>;
    });
    function Field() {
      const [value, set] = React.useState('');
      setValue = set;
      const deferred = React.useDeferredValue(value);
      Scheduler.log(`field ${value} ${deferred}`);
      return (
        <p>
          {value}
          <Shown value={deferred} />
        </p>
      );
    }
    await render(<Field />);
    Scheduler.unstable_clearLog();
    ReactDOM.flushSync(() => setValue('a'));
    ReactDOM.flushSync(() => setValue('b'));
    ReactDOM.flushSync(() => setValue('c'));
    assertLog(['field a ', 'field b ', 'field c ']);
    await waitForAll(['field c c', 'shown c']);
    // Also if there's nothing to defer anymore.
    ReactDOM.flushSync(() => setValue('d'));
    ReactDOM.flushSync(() => setValue('c'));
    assertLog(['field d c', 'field c c']);
    await waitForAll([]);
    expect(container.textContent).toBe('cc');
  });

  it('only puts small integers in the lanes of fibers', async () => {
    let list = null;
    const seen = [];
    function getFiber(node) {
      return node[
        Object.keys(node).find(name => name.startsWith('__reactFiber'))
      ];
    }
    function Row({id}) {
      const fiber = list !== null ? getFiber(list) : null;
      if (fiber !== null && fiber.alternate !== null) {
        // Those after this one didn't begin yet.
        let row = fiber.alternate.child;
        while (row !== null) {
          seen.push(row[getFieldName(row, 'lanes')]);
          row = row.sibling;
        }
      }
      return <li>{id}</li>;
    }
    const Rows = React.memo(function Rows({count}) {
      return (
        <ul ref={node => void (list = node)}>
          {Array.from({length: count}, (_, id) => (
            <Row key={id} id={id} />
          ))}
        </ul>
      );
    });
    let setCount;
    function App() {
      const [count, set] = React.useState(1);
      setCount = set;
      return <Rows count={React.useDeferredValue(count)} />;
    }
    await render(<App />);
    seen.length = 0;
    // That many are only added with fibers if the render can pause.
    await act(() => setCount(300));
    expect(list.childNodes.length).toBe(300);
    expect(seen.some(lanes => lanes !== 0)).toBe(true);
    // These have 31 bits in Chrome, and one is for the sign. With anything larger, V8 gives
    // all fibers another shape.
    expect(Math.max(...seen)).toBeLessThan(2 ** 30);
  });

  it('only puts small integers in the lanes of fibers that read a context', async () => {
    const Context = React.createContext('');
    const seen = [];
    let setValue;
    const Reader = React.memo(function Reader({name}) {
      return <b id={name}>{React.useContext(Context)}</b>;
    });
    const Readers = React.memo(() => (
      <p>
        <Reader name="first" />
        <Reader name="second" />
      </p>
    ));
    const Hidden = React.memo(() => (
      <React.Activity mode="hidden">
        <Reader name="hidden" />
      </React.Activity>
    ));
    function App() {
      const [value, set] = React.useState('');
      setValue = set;
      const deferred = React.useDeferredValue(value);
      return (
        <Context value={deferred}>
          {/* It needs a fiber, so everything around it does, too. */}
          {deferred !== '' ? (
            <React.Activity key="new">new</React.Activity>
          ) : null}
          <Readers key="readers" />
          <Hidden key="hidden" />
        </Context>
      );
    }
    await render(<App />);
    // All that a component in there gets, also if it's gone when the render is done.
    ['first', 'second', 'hidden'].forEach(id => {
      const node = document.getElementById(id);
      let fiber =
        node[Object.keys(node).find(name => name.startsWith('__reactFiber'))];
      while (fiber.return !== null) {
        const owner = fiber;
        ['lanes', 'childLanes'].forEach(field => {
          const name = getFieldName(owner, field);
          let lanes = owner[name];
          if (Object.getOwnPropertyDescriptor(owner, name).set === undefined) {
            Object.defineProperty(owner, name, {
              get: () => lanes,
              set(next) {
                seen.push(next);
                lanes = next;
              },
            });
          }
        });
        fiber = fiber.return;
      }
    });
    await act(() => setValue('a'));
    expect(document.getElementById('first').textContent).toBe('a');
    expect(document.getElementById('hidden').textContent).toBe('a');
    expect(seen.some(lanes => lanes !== 0)).toBe(true);
    expect(Math.max(...seen)).toBeLessThan(2 ** 30);
  });
});

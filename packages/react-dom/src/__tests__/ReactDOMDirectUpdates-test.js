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
let waitFor;
let waitForAll;

// Elements whose props or text change are updated without fibers. See
// ReactFiberDirectUpdates.
describe('ReactDOMDirectUpdates', () => {
  jest.setTimeout(600000);

  let container;
  let root;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({act, waitFor, waitForAll} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOMClient.createRoot(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  const render = element => act(() => root.render(element));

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
      let index = fiber.index;
      Object.defineProperty(fiber, 'index', {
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
        let group = list[key].alternate.child.child;
        for (let i = 0; i < 250; i++) {
          group = group.sibling;
        }
        reads = countSiblingReads(group);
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
          return 'same';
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

  // Comparing gives up after 100 nodes, and continues from a fiber. Every level has two.
  it('updates chains that grow and shrink around the depth where it needs a fiber', async () => {
    const Context = React.createContext(0);
    for (let seed = 1; seed <= 20; seed++) {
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
      let state = {levels: 45 + next(11), value: 0, context: 0};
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
            state = {...state, levels: 45 + next(11)};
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
    expect(textarea.childNodes.length).toBe(0);
    await render(<App>{1}</App>);
    expect(container.querySelector('textarea')).toBe(textarea);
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
});

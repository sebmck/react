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
let waitFor;
let container;

// Apps aren't supposed to change an array after they rendered it. But many do, and it
// always worked, as long as something around it renders again.
describe('children that are changed in place', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    ({act, assertLog, waitFor} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function Component({name}) {
    return <li>{name}</li>;
  }
  const kinds = {
    'elements with text': name => <li key={name}>{name}</li>,
    'elements in elements': name => (
      <li key={name}>
        <b>{name}</b>
      </li>
    ),
    components: name => <Component key={name} name={name} />,
    texts: name => name + ' ',
  };
  const changes = {
    push: (rows, create) => rows.push(create('new')),
    unshift: (rows, create) => rows.unshift(create('new')),
    pop: rows => rows.pop(),
    splice: (rows, create) => rows.splice(1, 1, create('x'), create('y')),
    'delete one': rows => rows.splice(1, 1),
    empty: rows => {
      rows.length = 0;
    },
    reverse: rows => rows.reverse(),
    'replace one': (rows, create) => {
      rows[1] = create('new');
    },
    'set one to null': rows => {
      rows[1] = null;
    },
  };
  // What renders after the array changed. Only the first is the same array.
  const updates = {
    'the same array': rows => <ul>{rows}</ul>,
    'a copy of it': rows => <ul>{rows.slice()}</ul>,
    'other rows': (rows, create) => <ul>{[create('other')]}</ul>,
    'no rows': () => <ul />,
    'another element': () => <p>gone</p>,
  };

  async function getExpected(element) {
    const otherContainer = document.createElement('div');
    const root = ReactDOMClient.createRoot(otherContainer);
    await act(() => root.render(element));
    const html = otherContainer.innerHTML;
    await act(() => root.unmount());
    return html;
  }

  Object.keys(kinds).forEach(kind => {
    Object.keys(updates).forEach(update => {
      it(`shows ${update} after a change (${kind})`, async () => {
        for (const change in changes) {
          const create = kinds[kind];
          const rows = ['a', 'b', 'c'].map(create);
          const root = ReactDOMClient.createRoot(container);
          await act(() => root.render(<ul>{rows}</ul>));
          for (let i = 0; i < 2; i++) {
            if (i === 0 || change !== 'splice') {
              changes[change](rows, name => create(name + i));
            }
            const next = updates[update](rows, create);
            await act(() => root.render(next));
            expect([change, container.innerHTML]).toEqual([
              change,
              await getExpected(updates[update](rows, create)),
            ]);
          }
          await act(() => root.unmount());
          expect(container.innerHTML).toBe('');
        }
      });
    });
  });

  it('shows what a class pushed before it called forceUpdate', async () => {
    let list;
    class List extends React.Component {
      rows = [];
      add(name) {
        this.rows.push(<li key={name}>{name}</li>);
        this.forceUpdate();
      }
      render() {
        list = this;
        return <ul>{this.rows}</ul>;
      }
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<List />));
    await act(() => list.add('a'));
    const first = container.querySelector('li');
    await act(() => list.add('b'));
    await act(() => list.add('c'));
    expect(container.innerHTML).toBe('<ul><li>a</li><li>b</li><li>c</li></ul>');
    expect(container.querySelector('li')).toBe(first);
  });

  it('keeps the nodes of what is still there', async () => {
    const rows = ['a', 'b', 'c'].map(name => (
      <li key={name}>
        <input defaultValue={name} />
      </li>
    ));
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<ul>{rows}</ul>));
    const [a, b, c] = container.querySelectorAll('li');
    c.firstChild.focus();
    rows.reverse();
    await act(() => root.render(<ul>{rows}</ul>));
    expect(Array.from(container.querySelectorAll('li'))).toEqual([c, b, a]);
    rows.splice(1, 1);
    await act(() => root.render(<ul>{rows}</ul>));
    expect(Array.from(container.querySelectorAll('li'))).toEqual([c, a]);
    expect(document.activeElement).toBe(c.firstChild);
  });

  it('shows it for everything that an app can iterate', async () => {
    const set = new Set(['a']);
    const iterable = {
      items: ['a'],
      [Symbol.iterator]() {
        return this.items[Symbol.iterator]();
      },
    };
    const App = () => (
      <div>
        <p>{set}</p>
        <p>{iterable}</p>
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    set.add('b');
    iterable.items.push('b');
    await act(() => root.render(<App />));
    expect(container.innerHTML).toBe('<div><p>ab</p><p>ab</p></div>');
  });

  it('shows it if something around the array takes it as its children', async () => {
    const Context = React.createContext(null);
    const Box = ({children}) => <p>{children}</p>;
    const rows = [<i key="a">a</i>];
    const App = () => (
      <div>
        <Box>{rows}</Box>
        <Context.Provider value={null}>{rows}</Context.Provider>
        <React.Suspense>{rows}</React.Suspense>
        <React.StrictMode>{rows}</React.StrictMode>
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    rows.push(<i key="b">b</i>);
    await act(() => root.render(<App />));
    const both = '<i>a</i><i>b</i>';
    expect(container.innerHTML).toBe(
      `<div><p>${both}</p>${both}${both}${both}</div>`,
    );
  });

  it('shows it in an unkeyed fragment that the app keeps', async () => {
    const rows = [<i key="a">a</i>];
    const fragment = <>{rows}</>;
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<div>{fragment}</div>));
    rows.push(<i key="b">b</i>);
    await act(() => root.render(<div>{fragment}</div>));
    expect(container.innerHTML).toBe('<div><i>a</i><i>b</i></div>');
  });

  it('does not show it where React does not look at the array again', async () => {
    const box = document.createElement('div');
    const rows = [<i key="a">a</i>];
    const kept = <p>{rows}</p>;
    const App = () => (
      <div>
        <React.Fragment key="fragment">{rows}</React.Fragment>
        {rows}
        {kept}
        {ReactDOM.createPortal(rows, box)}
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    const before = container.innerHTML;
    rows.push(<i key="b">b</i>);
    await act(() => root.render(<App />));
    expect(container.innerHTML).toBe(before);
    expect(box.innerHTML).toBe('<i>a</i>');
  });

  it('does not show it if useMemo returns the same element', async () => {
    let update;
    function App() {
      const [rows, setRows] = React.useState([<i key="a">a</i>]);
      const [, rerender] = React.useReducer(count => count + 1, 0);
      update = {rows, setRows, rerender};
      const inner = React.useMemo(() => <p>{rows}</p>, [rows]);
      const outer = React.useMemo(() => <div>{rows}</div>, [rows]);
      return (
        <section>
          <div>{inner}</div>
          {outer}
        </section>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    // Other elements, but they look the same.
    await act(() => update.setRows(update.rows.slice()));
    const before = container.innerHTML;
    update.rows.push(<i key="b">b</i>);
    await act(() => update.rerender());
    expect(container.innerHTML).toBe(before);
    await act(() => update.setRows(update.rows.slice()));
    expect(container.textContent).toBe('abab');
  });

  it('commits what it rendered if the array changes before that', async () => {
    const rows = [<i key="a">a</i>, <i key="b">b</i>];
    function Sibling({name}) {
      Scheduler.log(name);
      return null;
    }
    const App = ({step}) => (
      <>
        <p>{rows}</p>
        <Sibling name={'first ' + step} />
        <Sibling name={'second ' + step} />
      </>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App step={1} />));
    assertLog(['first 1', 'second 1']);

    rows.push(<i key="c">c</i>);
    await act(async () => {
      React.startTransition(() => root.render(<App step={2} />));
      await waitFor(['first 2']);
      rows.length = 0;
    });
    assertLog(['second 2']);
    expect(container.innerHTML).toBe('<p><i>a</i><i>b</i><i>c</i></p>');
    await act(() => root.render(<App step={3} />));
    expect(container.innerHTML).toBe('<p></p>');
  });

  it('creates what it rendered if the array changes before that', async () => {
    const rows = [<i key="a">a</i>];
    function Sibling({name}) {
      Scheduler.log(name);
      return null;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(async () => {
      React.startTransition(() =>
        root.render(
          <section>
            <Sibling name="first" />
            <p>{rows}</p>
            <Sibling name="second" />
            <Sibling name="third" />
          </section>,
        ),
      );
      await waitFor(['first', 'second']);
      rows[0] = <Component key="b" name="b" />;
    });
    assertLog(['third']);
    expect(container.innerHTML).toBe('<section><p><i>a</i></p></section>');
  });

  it('does not fail if the app also changes the props that it gave to jsx', async () => {
    const {jsx} = require('react/jsx-runtime');
    const others = [[<i key="c">c</i>], 'text', null, <i>one</i>];
    const ways = ['removed', 'moved', 'the same', 'other'];
    for (let i = 0; i < others.length; i++) {
      for (let j = 0; j < ways.length; j++) {
        const children = others[i];
        const after = ways[j];
        const props = {children: [<b key="a">a</b>, <b key="b">b</b>]};
        const root = ReactDOMClient.createRoot(container);
        const App = ({element}) => (
          <div>
            {element}
            <hr />
          </div>
        );
        await act(() => root.render(<App element={jsx('p', props)} />));
        if (Object.isFrozen(props)) {
          // In development, nobody can change them.
          await act(() => root.unmount());
          return;
        }
        props.children = children;
        const elements = {
          removed: null,
          moved: [<u key="u">u</u>, jsx('p', props, 'p')],
          'the same': jsx('p', props),
          other: <p title="other">other</p>,
        };
        await act(() => root.render(<App element={elements[after]} />));
        const expected = {
          removed: '<div><hr></div>',
          moved: `<div><u>u</u>${await getExpected(jsx('p', props))}<hr></div>`,
          // It's the same object, so React doesn't look at it again.
          'the same': '<div><p><b>a</b><b>b</b></p><hr></div>',
          other: '<div><p title="other">other</p><hr></div>',
        };
        expect([after, container.innerHTML]).toEqual([after, expected[after]]);
        await act(() => root.unmount());
        expect(container.innerHTML).toBe('');
      }
    }
  });

  it('does not show it if an array between others was only a copy before', async () => {
    const App = ({rows}) => (
      <ul>
        <li>first</li>
        {rows}
        <Component name="last" />
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App rows={[<li key="a">a</li>]} />));
    const rows = [<li key="a">a</li>];
    await act(() => root.render(<App rows={rows} />));
    const before = container.innerHTML;
    rows.push(<li key="b">b</li>);
    await act(() => root.render(<App rows={rows} />));
    expect(container.innerHTML).toBe(before);
    await act(() => root.render(<App rows={rows.slice()} />));
    expect(container.textContent).toBe('firstablast');
  });

  it('knows which of two elements that look the same is there', async () => {
    const a = [<i key="1">1</i>];
    const b = [<i key="1">1</i>];
    const one = <p>{a}</p>;
    const other = <p>{b}</p>;
    const App = ({element}) => (
      <section>
        {element}
        <div>{element}</div>
      </section>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App element={one} />));
    await act(() => root.render(<App element={other} />));
    a.push(<i key="2">2</i>);
    await act(() => root.render(<App element={one} />));
    expect(container.textContent).toBe('1212');
  });

  it('sends events to what is there', async () => {
    const log = [];
    const create = name => (
      <li key={name} onClick={() => log.push(name)}>
        <b>{name}</b>
      </li>
    );
    const rows = ['a', 'b'].map(create);
    const App = () => <ul onClick={() => log.push('list')}>{rows}</ul>;
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    container.querySelector('b').click();
    // Before it renders again, it's still the one that's on the page.
    rows.unshift(create('c'));
    container.querySelectorAll('b')[1].click();
    await act(() => root.render(<App />));
    container.querySelectorAll('b')[0].click();
    container.querySelectorAll('b')[2].click();
    expect(log.join()).toBe('a,list,b,list,c,list,b,list');
  });

  it('shows it after it took the HTML of the server', async () => {
    const rows = [<li key="a">a</li>, <li key="b">b</li>];
    const App = () => <ul>{rows}</ul>;
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    const first = container.querySelector('li');
    let root;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App />);
    });
    rows.push(<li key="c">c</li>);
    await act(() => root.render(<App />));
    expect(container.innerHTML).toBe('<ul><li>a</li><li>b</li><li>c</li></ul>');
    expect(container.querySelector('li')).toBe(first);
  });
});

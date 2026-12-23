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
let getFieldName;

// Elements in an element get no fibers until something needs them. These check
// that nobody can tell.
describe('ReactDOMPlainElements', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ({act, getFieldName} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function expectNoNewFibers() {
    // The root, the component and the outer element.
    expect(countFibers(container)).toBe(3);
  }

  function countFibers(node) {
    const key = Object.keys(node).find(name =>
      name.startsWith('__reactContainer'),
    );
    let count = 0;
    const fibers = [node[key]];
    while (fibers.length > 0) {
      count++;
      for (let child = fibers.pop().child; child; child = child.sibling) {
        fibers.push(child);
      }
    }
    return count;
  }

  it('does not create fibers for elements in an element', async () => {
    function Row() {
      return (
        <li>
          <b>name</b>
          <i>
            <u>deep</u> text
          </i>
        </li>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<Row />));
    expect(container.innerHTML).toBe(
      '<li><b>name</b><i><u>deep</u> text</i></li>',
    );
    // The root, the component and the li.
    expect(countFibers(container)).toBe(3);
  });

  it('does not create fibers for elements in what is added later', async () => {
    const Row = ({name}) => (
      <li>
        <b>{name}</b>
        <i>
          <u>deep</u> text
        </i>
      </li>
    );
    const List = ({names}) => (
      <ul>
        {names.map(name => (
          <Row key={name} name={name} />
        ))}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<List names={['a']} />));
    await act(() => root.render(<List names={['a', 'b', 'c']} />));
    expect(container.textContent).toBe('adeep textbdeep textcdeep text');
    // The root, the list, the ul, and the component and the li of each row.
    expect(countFibers(container)).toBe(9);
  });

  it('updates attributes and text of the same nodes', async () => {
    function Row({n}) {
      return (
        <li title={'li ' + n}>
          <b className={'b' + n}>static</b>
          <i>
            {n} of <u data-n={n}>{n * 2}</u>
          </i>
        </li>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<Row n={1} />));
    const nodes = Array.from(container.querySelectorAll('*'));
    await act(() => root.render(<Row n={2} />));
    expect(container.innerHTML).toBe(
      '<li title="li 2"><b class="b2">static</b><i>2 of <u data-n="2">4</u></i></li>',
    );
    expect(Array.from(container.querySelectorAll('*'))).toEqual(nodes);
  });

  it('keeps the nodes when the number of children changes', async () => {
    function List({items, isBold}) {
      return (
        <section>
          <ul>
            {items.map(item => (
              <li key={item}>
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <p>{isBold ? <b>text</b> : 'text'}</p>
        </section>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<List items={['a', 'b', 'c']} />));
    const [a, b, c] = container.querySelectorAll('li');
    const p = container.querySelector('p');
    await act(() => root.render(<List items={['c', 'd', 'a']} />));
    expect(container.querySelector('ul').textContent).toBe('cda');
    const next = container.querySelectorAll('li');
    expect(next[0]).toBe(c);
    expect(next[2]).toBe(a);
    expect(b.parentNode).toBe(null);
    await act(() => root.render(<List items={['a']} isBold={true} />));
    expect(container.innerHTML).toBe(
      '<section><ul><li><span>a</span></li></ul><p><b>text</b></p></section>',
    );
    expect(container.querySelector('p')).toBe(p);
    await act(() => root.render(<List items={[]} />));
    expect(container.innerHTML).toBe('<section><ul></ul><p>text</p></section>');
  });

  it('can replace elements with text, and the other way around', async () => {
    const App = ({children}) => <div>{children}</div>;
    const root = ReactDOMClient.createRoot(container);
    const states = [
      [
        <p key="p">
          <b />
        </p>,
        '<div><p><b></b></p></div>',
      ],
      ['text', '<div>text</div>'],
      [
        <p key="p">
          <i>1</i>
        </p>,
        '<div><p><i>1</i></p></div>',
      ],
      [null, '<div></div>'],
      [<p key="q">text</p>, '<div><p>text</p></div>'],
    ];
    const twice = states.concat(states);
    for (let i = 0; i < twice.length; i++) {
      const [children, html] = twice[i];
      await act(() => root.render(<App>{children}</App>));
      expect(container.innerHTML).toBe(html);
    }
  });

  it('calls the current handlers in the right order', async () => {
    const log = [];
    function Row({n}) {
      const on = name => event =>
        log.push(
          `${name} ${n} ${event.currentTarget.localName} ${event.target.localName}`,
        );
      return (
        <li onClick={on('li')} onClickCapture={on('li capture')}>
          <div onClick={on('div')} onClickCapture={on('div capture')}>
            <span />
            <button onClick={on('button')}>
              <b>x</b>
            </button>
            <button disabled={true} onClick={on('disabled')}>
              y
            </button>
          </div>
        </li>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<Row n={1} />));
    const b = container.querySelector('b');
    b.click();
    expect(log).toEqual([
      'li capture 1 li b',
      'div capture 1 div b',
      'button 1 button b',
      'div 1 div b',
      'li 1 li b',
    ]);
    log.length = 0;
    await act(() => root.render(<Row n={2} />));
    b.click();
    expect(log).toEqual([
      'li capture 2 li b',
      'div capture 2 div b',
      'button 2 button b',
      'div 2 div b',
      'li 2 li b',
    ]);
  });

  it('finds what is around both elements if one is much deeper', async () => {
    const log = [];
    let deep = <i id="deep" />;
    for (let i = 0; i < 90; i++) {
      deep = <div>{deep}</div>;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <main>
          <section
            onMouseEnter={() => log.push('enter')}
            onMouseLeave={() => log.push('leave')}>
            {deep}
            <b id="near" />
          </section>
        </main>,
      ),
    );
    expect(countFibers(container)).toBe(2);
    const move = (type, from, to) =>
      from.dispatchEvent(
        new MouseEvent(type, {bubbles: true, relatedTarget: to}),
      );
    const deepNode = container.querySelector('#deep');
    const near = container.querySelector('#near');
    move('mouseover', deepNode, null);
    expect(log).toEqual(['enter']);
    move('mouseout', deepNode, near);
    move('mouseover', near, deepNode);
    move('mouseout', near, deepNode);
    move('mouseover', deepNode, near);
    expect(log).toEqual(['enter']);
  });

  it('does not leave an element that rendered again around the same children', async () => {
    const log = [];
    const first = <b key="first" />;
    const second = <i key="second" />;
    const App = ({count}) => (
      <main>
        <section
          onMouseEnter={() => log.push('enter ' + count)}
          onMouseLeave={() => log.push('leave ' + count)}>
          {first}
          {second}
        </section>
        <u />
      </main>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App count={1} />));
    const [from, to, outside] = ['b', 'i', 'u'].map(name =>
      container.querySelector(name),
    );
    const move = (a, b) => {
      a.dispatchEvent(
        new MouseEvent('mouseout', {bubbles: true, relatedTarget: b}),
      );
      b.dispatchEvent(
        new MouseEvent('mouseover', {bubbles: true, relatedTarget: a}),
      );
    };
    move(outside, from);
    expect(log).toEqual(['enter 1']);
    await act(() => root.render(<App count={2} />));
    move(from, to);
    expect(log).toEqual(['enter 1']);
    move(to, outside);
    expect(log).toEqual(['enter 1', 'leave 2']);
  });

  it('calls the handlers of the parent in React if a node was moved', async () => {
    const log = [];
    const icon = <b />;
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <main>
          <p onClick={() => log.push('first')}>{icon}</p>
          <p onClick={() => log.push('second')}>{icon}</p>
        </main>,
      ),
    );
    const [firstParent, secondParent] = container.querySelectorAll('p');
    const [firstIcon, secondIcon] = container.querySelectorAll('b');
    // For example by a library that sorts by dragging.
    secondParent.appendChild(firstIcon);
    firstParent.appendChild(secondIcon);
    const click = node =>
      node.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    click(firstIcon);
    click(secondIcon);
    expect(log).toEqual(['first', 'second']);
  });

  it('handles events if the array of the children changed later', async () => {
    const log = [];
    const children = ['b', 'i', 'u'].map(type =>
      React.createElement(type, {key: type}),
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        React.createElement(
          'main',
          {onClick: () => log.push('click')},
          children,
        ),
      ),
    );
    const last = container.querySelector('u');
    children.length = 1;
    last.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    expect(log).toEqual(['click']);
  });

  it('only keeps fibers of the last elements that had events', async () => {
    // Each element that has a list of fibers, for each map of lists.
    const maps = [];
    const NativeWeakMap = global.WeakMap;
    global.WeakMap = class extends NativeWeakMap {
      set(owner, list) {
        if (list && list[getFieldName(list, 'fibers')]) {
          if (!this.parents) {
            this.parents = new Set();
            maps.push(this);
          }
          this.parents.add(owner);
        }
        return super.set(owner, list);
      }
    };
    try {
      jest.resetModules();
      React = require('react');
      ReactDOMClient = require('react-dom/client');
      act = require('internal-test-utils').act;
      const updates = [];
      const Row = ({index}) => {
        const [isLive, setLive] = React.useState(false);
        updates[index] = setLive;
        return (
          <p>
            <b>{index}</b>
            {isLive ? <u /> : null}
            <i>text</i>
          </p>
        );
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <div onClick={() => {}}>
            {Array.from({length: 100}, (_, i) => (
              <Row key={i} index={i} />
            ))}
          </div>,
        ),
      );
      const targets = container.querySelectorAll('b');
      for (let i = 0; i < targets.length; i++) {
        targets[i].dispatchEvent(new MouseEvent('click', {bubbles: true}));
        if (i % 5 === 4) {
          await act(() => updates.forEach(setLive => setLive(i % 2 === 0)));
        }
      }
      const parents = new Set();
      maps.slice(-2).forEach(map => {
        map.parents.forEach(parent => parents.add(parent));
      });
      expect(parents.size).toBeGreaterThan(1);
      expect(parents.size).toBeLessThan(20);
    } finally {
      global.WeakMap = NativeWeakMap;
    }
  });

  it('does not go through all elements again for each event', async () => {
    let reads = 0;
    const counts = [];
    function List({count}) {
      const rows = [<b key="b">{'row ' + count}</b>, <i key="i">last</i>];
      const first = rows[0];
      Object.defineProperty(rows, 0, {
        enumerable: true,
        get() {
          reads++;
          return first;
        },
      });
      return React.createElement(
        'div',
        {onClick: () => counts.push(count)},
        rows,
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<List count={1} />));
    const click = () =>
      container
        .querySelector('i')
        .dispatchEvent(new MouseEvent('click', {bubbles: true}));
    click();
    reads = 0;
    click();
    click();
    expect(reads).toBe(0);
    await act(() => root.render(<List count={2} />));
    click();
    reads = 0;
    click();
    expect(reads).toBe(0);
    expect(counts).toEqual([1, 1, 1, 2, 2]);
  });

  it('stops where a handler stops the event', async () => {
    const log = [];
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <li onClick={() => log.push('li')}>
          <p
            onClick={event => {
              log.push('p');
              event.stopPropagation();
            }}>
            <b />
          </p>
        </li>,
      ),
    );
    container.querySelector('b').click();
    expect(log).toEqual(['p']);
  });

  it('calls handlers of a parent for nodes that are not from React', async () => {
    const log = [];
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <li onClick={() => log.push('li')}>
          <p onClick={() => log.push('p')}>
            <i />
          </p>
        </li>,
      ),
    );
    const foreign = document.createElement('em');
    container.querySelector('i').appendChild(foreign);
    foreign.click();
    expect(log).toEqual(['p', 'li']);
  });

  it('updates the right nodes if something else added some', async () => {
    const App = ({n}) => (
      <div>
        <b>{n}</b>
        <i>{n}</i>
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App n={1} />));
    const [b, i] = container.firstChild.children;
    b.before(document.createElement('em'), document.createTextNode('?'));
    i.before(document.createElement('em'));
    await act(() => root.render(<App n={2} />));
    expect(b.textContent).toBe('2');
    expect(i.textContent).toBe('2');
  });

  it('updates the right nodes if something else sorted them', async () => {
    const App = ({n}) => (
      <ul>
        <li>a{n}</li>
        <li>b{n}</li>
        {n === 3 ? <li>c{n}</li> : null}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App n={1} />));
    const [a, b] = container.firstChild.children;
    a.before(b);
    await act(() => root.render(<App n={2} />));
    expect(a.textContent).toBe('a2');
    expect(b.textContent).toBe('b2');
    // They get fibers now, for the same nodes.
    await act(() => root.render(<App n={3} />));
    expect(a.textContent).toBe('a3');
    expect(b.textContent).toBe('b3');
  });

  it('calls handlers of a node that something else moved away', async () => {
    const log = [];
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div onClick={() => log.push('div')}>
          <p onClick={() => log.push('p')}>
            <b />
          </p>
        </div>,
      ),
    );
    const b = container.querySelector('b');
    container.appendChild(b);
    b.click();
    expect(log).toEqual(['p', 'div']);
  });

  it('tells which elements the mouse left and entered', async () => {
    const log = [];
    const on = event =>
      log.push(
        `${event.type} ${event.currentTarget.localName} to ` +
          event.relatedTarget.localName,
      );
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div onMouseEnter={on} onMouseLeave={on}>
          <p onMouseEnter={on} onMouseLeave={on}>
            <b>1</b>
          </p>
          <ul onMouseEnter={on} onMouseLeave={on}>
            <li>2</li>
          </ul>
        </div>,
      ),
    );
    container.querySelector('b').dispatchEvent(
      new MouseEvent('mouseout', {
        bubbles: true,
        cancelable: true,
        relatedTarget: container.querySelector('li'),
      }),
    );
    expect(log).toEqual(['mouseleave p to li', 'mouseenter ul to b']);
  });

  it('puts back a text that something else replaced, and updates the rest', async () => {
    // This is what translating a page does.
    const App = ({n}) => (
      <p>
        {'text ' + n} <b>{n}</b>
      </p>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App n={1} />));
    const p = container.firstChild;
    const translated = document.createElement('font');
    translated.textContent = 'texto 1';
    p.replaceChild(translated, p.firstChild);
    await act(() => root.render(<App n={2} />));
    expect(p.innerHTML).toBe('text 2 <b>2</b>');
    await act(() => root.unmount());
    expect(container.innerHTML).toBe('');
  });

  it('uses fibers for what needs them', async () => {
    const ref = React.createRef();
    const log = [];
    function App({n}) {
      return (
        <div>
          <p>
            <b ref={ref}>{n}</b>
          </p>
          <p onMouseEnter={() => log.push('enter')}>
            <input defaultValue="a" />
          </p>
          <svg>
            <g>
              <circle r={n} />
            </g>
          </svg>
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App n={1} />));
    expect(ref.current).toBe(container.querySelector('b'));
    expect(container.querySelector('circle').namespaceURI).toBe(
      'http://www.w3.org/2000/svg',
    );
    await act(() => root.render(<App n={2} />));
    expect(container.querySelector('circle').getAttribute('r')).toBe('2');
  });

  it('attaches a ref that is added later', async () => {
    const ref = React.createRef();
    const App = ({withRef}) => (
      <div>
        <p>
          <b ref={withRef ? ref : undefined}>text</b>
        </p>
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App withRef={false} />));
    const b = container.querySelector('b');
    await act(() => root.render(<App withRef={true} />));
    expect(ref.current).toBe(b);
    await act(() => root.render(<App withRef={false} />));
    expect(ref.current).toBe(null);
  });

  it('can add a component later, and keeps its state', async () => {
    let setCount;
    function Counter() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return <u>{count}</u>;
    }
    const App = ({n, withCounter}) => (
      <div>
        <p>
          <b>{n}</b>
          {withCounter ? <Counter /> : null}
        </p>
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App n={0} withCounter={false} />));
    const b = container.querySelector('b');
    await act(() => root.render(<App n={1} withCounter={true} />));
    await act(() => setCount(5));
    await act(() => root.render(<App n={2} withCounter={true} />));
    expect(container.innerHTML).toBe('<div><p><b>2</b><u>5</u></p></div>');
    expect(container.querySelector('b')).toBe(b);
  });

  it('continues a paused render after another one needed fibers', async () => {
    const setters = {};
    function Item({name}) {
      const [items, setItems] = React.useState(['a']);
      setters[name] = setItems;
      return (
        <ul title={name}>
          {items.map(item => (
            <li key={item}>
              <b>{item}</b>
            </li>
          ))}
        </ul>
      );
    }
    const Page = React.memo(function Page({page}) {
      return (
        <p>
          <i>{page}</i>
        </p>
      );
    });
    let setPage;
    function App() {
      const [page, _setPage] = React.useState(0);
      setPage = _setPage;
      return (
        <>
          <Item name="first" />
          <Page page={page} />
          <Item name="second" />
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(async () => {
      React.startTransition(() => {
        setPage(1);
        setters.first(['a', 'b']);
      });
      ReactDOM.flushSync(() => setters.first(items => [...items, 'c']));
      ReactDOM.flushSync(() => setters.second(['b', 'a']));
    });
    expect(container.innerHTML).toBe(
      '<ul title="first"><li><b>a</b></li><li><b>b</b></li><li><b>c</b></li></ul>' +
        '<p><i>1</i></p>' +
        '<ul title="second"><li><b>b</b></li><li><b>a</b></li></ul>',
    );
  });

  it('adds and removes elements without creating fibers', async () => {
    const App = ({state}) => (
      <div>
        {state.includes('a') ? <a title={state}>a</a> : null}
        <b>b</b>
        {state.includes('c') ? 'c' : false}
        {state.includes('d') ? (
          <p>
            <i>d</i>
            {state.includes('e') ? <u>e</u> : null}
          </p>
        ) : null}
        {state.includes('f') ? <em>f</em> : <s>no f</s>}
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    const states = ['', 'a', 'acdef', 'cd', 'de', 'ade', 'f', 'acf', 'cde', ''];
    await act(() => root.render(<App state="" />));
    const b = container.querySelector('b');
    for (let i = 0; i < states.length; i++) {
      const state = states[i];
      await act(() => root.render(<App state={state} />));
      const has = (name, html, otherwise = '') =>
        state.includes(name) ? html : otherwise;
      expect(container.innerHTML).toBe(
        '<div>' +
          has('a', `<a title="${state}">a</a>`) +
          '<b>b</b>' +
          has('c', 'c') +
          has('d', `<p><i>d</i>${has('e', '<u>e</u>')}</p>`) +
          has('f', '<em>f</em>', '<s>no f</s>') +
          '</div>',
      );
      expect(container.querySelector('b')).toBe(b);
      expectNoNewFibers();
    }
  });

  it('compares other rows only once after one got a new element', async () => {
    const {jsx} = require('react/jsx-runtime');
    const {waitForAll} = require('internal-test-utils');
    let reads = 0;
    const App = ({title, isAdded}) => (
      <ul>
        {Array.from({length: 300}, (_, i) => (
          <li key={i}>
            {jsx('b', {
              children: 'text',
              get title() {
                reads++;
                return title;
              },
            })}
            {isAdded && i === 0 ? <i>new</i> : null}
          </li>
        ))}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    const update = async (title, isAdded) => {
      reads = 0;
      // Only a render that can pause limits what it adds at once, and it can't in act().
      React.startTransition(() =>
        root.render(<App title={title} isAdded={isAdded} />),
      );
      await waitForAll([]);
      return reads;
    };
    await update('a', false);
    const expectedReads = await update('b', false);
    await update('c', true);
    expect(await update('d', true)).toBe(expectedReads);
    expect(container.querySelectorAll('[title="d"]').length).toBe(300);
  });

  it('creates what is next to a portal in its own document', async () => {
    const otherDocument = document.implementation.createHTMLDocument();
    const created = [];
    const createElement = otherDocument.createElement;
    otherDocument.createElement = function (type) {
      created.push(type);
      return createElement.apply(this, arguments);
    };
    const App = ({isAdded}) => (
      <main>
        {ReactDOM.createPortal(
          <p>
            <b>in the portal</b>
            {isAdded ? <i /> : null}
          </p>,
          otherDocument.body,
        )}
        <p>
          <b>next to it</b>
          {isAdded ? <u /> : null}
        </p>
      </main>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App isAdded={false} />));
    created.length = 0;
    await act(() => root.render(<App isAdded={true} />));
    expect(created).toEqual(['i']);
    expect(container.innerHTML).toBe(
      '<main><p><b>next to it</b><u></u></p></main>',
    );
    await act(() => root.unmount());
  });

  it('changes between an element and a text that is the only child', async () => {
    const App = ({child}) => <p>{child}</p>;
    const root = ReactDOMClient.createRoot(container);
    // Without siblings, a text isn't a node of its own. An empty one removes it.
    const b = <b />;
    const i = <i />;
    const children = [b, 'a', '', 'b', b, 'c', b, null, 'd', i];
    for (let n = 0; n < children.length * 2; n++) {
      const child = children[n % children.length];
      await act(() => root.render(<App child={child} />));
      const expected = document.createElement('p');
      if (typeof child === 'string') {
        expected.textContent = child;
      } else if (child !== null) {
        expected.appendChild(document.createElement(child.type));
      }
      expect(container.firstChild.outerHTML).toBe(expected.outerHTML);
    }
  });

  it('only adds and removes elements with a key at the end of a list', async () => {
    const App = ({keys}) => (
      <ul>
        {keys.map(key =>
          key === null ? null : (
            <li key={key}>
              <b>{key}</b>
            </li>
          ),
        )}
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    const render = keys => act(() => root.render(<App keys={keys} />));
    await render(['a', 'b']);
    const [a, b] = container.querySelectorAll('li');
    await render(['a', 'b', 'c', 'd']);
    expect(container.textContent).toBe('abcd');
    expectNoNewFibers();
    const c = container.querySelectorAll('li')[2];
    await render(['a', 'b', 'c']);
    expect(container.textContent).toBe('abc');
    expectNoNewFibers();
    // This one moves, and has to stay the same node.
    await render([null, 'a', 'c', 'b']);
    expect(Array.from(container.querySelectorAll('li'))).toEqual([a, c, b]);
    await render(['b', null, 'a']);
    expect(Array.from(container.querySelectorAll('li'))).toEqual([b, a]);
  });

  it('creates what it adds in the right namespace', async () => {
    const App = ({isOpen}) => (
      <div>
        <svg>
          <g>{isOpen ? <circle r="1" /> : null}</g>
          <foreignObject>{isOpen ? <p>text</p> : null}</foreignObject>
        </svg>
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App isOpen={false} />));
    await act(() => root.render(<App isOpen={true} />));
    expect(container.querySelector('circle').namespaceURI).toBe(
      'http://www.w3.org/2000/svg',
    );
    expect(container.querySelector('p').namespaceURI).toBe(
      'http://www.w3.org/1999/xhtml',
    );
    expectNoNewFibers();
  });

  it('sends events to what the same commit added, and not to what it removed', async () => {
    const log = [];
    const click = node =>
      node.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    function App({isOpen}) {
      React.useLayoutEffect(() => {
        const added = container.querySelector('em');
        if (added !== null) {
          click(added);
        }
      });
      return (
        <div onClick={() => log.push('div')}>
          <p>
            {isOpen ? (
              <em onClick={() => log.push('em')}>open</em>
            ) : (
              <i onClick={() => log.push('i')}>closed</i>
            )}
          </p>
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App isOpen={false} />));
    const removed = container.querySelector('i');
    await act(() => root.render(<App isOpen={true} />));
    expect(log).toEqual(['em', 'div']);
    log.length = 0;
    container.appendChild(removed);
    click(removed);
    expect(log).toEqual([]);
    click(container.querySelector('em'));
    expect(log).toEqual(['em', 'div']);
    container.removeChild(removed);
  });

  it('keeps what a paused render adds apart from what another one does', async () => {
    const Scheduler = require('scheduler');
    const {waitFor} = require('internal-test-utils');
    const Log = ({name}) => {
      Scheduler.log(name);
      return null;
    };
    let setA;
    let setB;
    function App() {
      const [a, _setA] = React.useState(false);
      const [b, _setB] = React.useState(false);
      setA = _setA;
      setB = _setB;
      return (
        <>
          <div>
            {a ? <a>a</a> : null}
            <i>i</i>
            {b ? <b>b</b> : null}
          </div>
          <Log name="first" />
          <Log name="second" />
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    await act(async () => {
      React.startTransition(() => setA(true));
      await waitFor(['first']);
      ReactDOM.flushSync(() => setB(true));
      expect(container.innerHTML).toBe('<div><i>i</i><b>b</b></div>');
      ReactDOM.flushSync(() => setB(false));
      expect(container.innerHTML).toBe('<div><i>i</i></div>');
    });
    Scheduler.unstable_clearLog();
    expect(container.innerHTML).toBe('<div><a>a</a><i>i</i></div>');
  });

  it('updates what is in a form after its action ran', async () => {
    const App = ({n}) => (
      <form action={async () => {}}>
        <p>{n}</p>
        <button>
          send <b>{n}</b>
        </button>
      </form>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App n={1} />));
    await act(() => container.querySelector('form').requestSubmit());
    await act(() => root.render(<App n={2} />));
    expect(container.textContent).toBe('2send 2');
  });

  it('ignores events after an effect asked for a node and it unmounted', async () => {
    const log = [];
    const click = node =>
      node.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    function App({n}) {
      React.useLayoutEffect(() => {
        if (n === 2) {
          click(container.querySelector('b'));
        }
      });
      return (
        <ul onClick={() => log.push('ul ' + n)} title={n}>
          <li onClick={() => log.push('li ' + n)}>
            <b>{n}</b>
          </li>
        </ul>
      );
    }
    const other = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App n={1} />));
    const b = container.querySelector('b');
    await act(() => root.render(<App n={2} />));
    expect(log).toEqual(['li 2', 'ul 2']);
    await act(() => root.render(<App n={3} />));
    log.length = 0;
    click(b);
    expect(log).toEqual(['li 3', 'ul 3']);
    await act(() => root.render(<p />));
    log.length = 0;
    container.appendChild(other);
    other.appendChild(b);
    click(b);
    expect(log).toEqual([]);
  });

  describe('on a page from the server', () => {
    function Row({n, onClick}) {
      return (
        <li>
          <b className="name">Row {n}</b>
          <i onClick={onClick}>
            <u>deep</u> text {n} {n * 2}
          </i>
          {null}
        </li>
      );
    }

    // Hydrating only looks for elements without fibers after the first 2,000, so this has a row
    // at the end of a long list.
    const createPage = (n, onClick) => (
      <main>
        <ul>
          {Array.from({length: 1200}, (_, i) => (
            <li key={i}>
              <p>
                <b>Item</b>
              </p>
            </li>
          ))}
        </ul>
        <Row n={n} onClick={onClick} />
      </main>
    );

    function getFiber(node) {
      return node[
        Object.keys(node).find(name => name.startsWith('__reactFiber'))
      ];
    }

    async function hydrate(element, change) {
      const ReactDOMServer = require('react-dom/server');
      container.innerHTML = ReactDOMServer.renderToString(element);
      if (change) {
        change();
      }
      const nodes = Array.from(container.querySelectorAll('*'));
      const errors = [];
      let root;
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, element, {
          onRecoverableError: error => errors.push(error),
        });
      });
      return {root, nodes, errors, row: container.querySelector('main > li')};
    }

    it('hydrates a large page without fibers, updates and gets events', async () => {
      const log = [];
      const onClick = () => log.push('click');
      const {root, nodes, errors, row} = await hydrate(createPage(1, onClick));
      expect(errors).toEqual([]);
      expect(getFiber(row).child).toBe(null);
      row.querySelector('u').click();
      expect(log).toEqual(['click']);
      await act(() => root.render(createPage(2, onClick)));
      expect(row.textContent).toBe('Row 2deep text 2 4');
      expect(Array.from(container.querySelectorAll('*'))).toEqual(nodes);
    });

    it('hydrates a small page with fibers', async () => {
      const {root, nodes, errors} = await hydrate(<Row n={1} />);
      expect(errors).toEqual([]);
      expect(getFiber(container.firstChild).child).not.toBe(null);
      await act(() => root.render(<Row n={2} />));
      expect(container.textContent).toBe('Row 2deep text 2 4');
      expect(Array.from(container.querySelectorAll('*'))).toEqual(nodes);
    });

    it('renders again if something without fibers is different', async () => {
      const {errors} = await hydrate(createPage(1), () => {
        container.querySelector('u').textContent = 'other';
      });
      expect(errors.length).toBe(1);
      expect(container.querySelector('main > li').textContent).toBe(
        'Row 1deep text 1 2',
      );
    });

    it('renders again if something is different', async () => {
      container.innerHTML = '<li><b class="name">Row 1</b><i>other</i></li>';
      const errors = [];
      await act(() => {
        ReactDOMClient.hydrateRoot(container, <Row n={1} />, {
          onRecoverableError: error => errors.push(error),
        });
      });
      expect(errors.length).toBe(1);
      expect(container.textContent).toBe('Row 1deep text 1 2');
    });
  });

  it('names the right element in a warning', async () => {
    const {assertConsoleErrorDev} = require('internal-test-utils');
    const App = () => (
      <div>
        <p>
          <b class="x" />
        </p>
      </div>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    assertConsoleErrorDev([
      'Invalid DOM property `class`. Did you mean `className`?\n' +
        '    in b (at **)\n' +
        '    in App (at **)',
    ]);
  });
});

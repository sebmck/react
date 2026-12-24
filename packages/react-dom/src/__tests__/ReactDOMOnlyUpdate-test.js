/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment jsdom
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
let act;
let assertConsoleErrorDev;
let getFieldName;
let container;
let root;
let log;
let commitsOfRoot;

// ReactDOMOnlyUpdateFlat-test.js runs these a second time.
const isFlat = global.isFlatRun === true;

// If one component updates and nothing else is going on, React doesn't go through the root.
describe('ReactDOMOnlyUpdate', () => {
  beforeEach(() => {
    jest.resetModules();
    global.__FLAT__ = isFlat;
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ({
      act,
      assertConsoleErrorDev,
      getFieldName,
    } = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOMClient.createRoot(container);
    log = [];
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function mount(element) {
    return mountAtRoot(<main>{element}</main>);
  }

  async function mountAtRoot(element) {
    await act(() => root.render(element));
    log = [];
    commitsOfRoot = 0;
    const internalRoot = root._internalRoot;
    let current = internalRoot.current;
    Object.defineProperty(internalRoot, 'current', {
      get: () => current,
      set(fiber) {
        current = fiber;
        commitsOfRoot++;
      },
    });
  }

  function getHTML() {
    return container.firstChild.innerHTML;
  }

  function expectNothingPending() {
    const internalRoot = root._internalRoot;
    expect(internalRoot[getFieldName(internalRoot, 'pendingLanes')]).toBe(0);
  }

  function expectNoCommitOfRoot() {
    if (!__DEV__ || !isFlat) {
      expect(commitsOfRoot).toBe(0);
    }
  }

  let setState;
  function Updated({render}) {
    const [state, set] = React.useState(0);
    setState = set;
    log.push('render ' + state);
    return render(state);
  }

  it('does not commit the root for attributes and texts', async () => {
    const Child = ({value}) => {
      log.push('child ' + value);
      return <b>{value} times</b>;
    };
    await mount(
      <Updated
        render={state => (
          <p title={state}>
            <i>{state}</i>
            <Child value={state} />
          </p>
        )}
      />,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(getHTML()).toBe('<p title="1"><i>1</i><b>1 times</b></p>');
    expect(log).toEqual(['render 1', 'child 1']);

    // In a timer or a promise.
    log = [];
    await act(() => setState(2));
    expect(getHTML()).toBe('<p title="2"><i>2</i><b>2 times</b></p>');
    expect(log).toEqual(['render 2', 'child 2']);
    expectNoCommitOfRoot();

    // The root can still update.
    await act(() => root.render(<main>new</main>));
    expect(getHTML()).toBe('new');
  });

  it('does not commit the root for setState in an event', async () => {
    await mount(
      <Updated
        render={state => (
          <button onClick={() => setState(state + 1)}>{state}</button>
        )}
      />,
    );
    for (let i = 1; i < 4; i++) {
      await act(() => container.querySelector('button').click());
      expect(getHTML()).toBe(`<button>${i}</button>`);
      expect(log).toEqual(['render ' + i]);
      log = [];
    }
    expectNoCommitOfRoot();
  });

  it('does not commit the root for layout effects and refs', async () => {
    let setOther;
    function Other() {
      const [value, set] = React.useState(0);
      setOther = set;
      return value;
    }
    function WithLayoutEffect({value}) {
      React.useInsertionEffect(() => {
        log.push('insertion ' + value);
      }, [value]);
      React.useLayoutEffect(() => {
        log.push('layout ' + value + container.querySelector('i').title);
        if (value === 1) {
          setOther(1);
        }
        return () => log.push('layout cleanup ' + value);
      }, [value]);
      return (
        <i
          title={value}
          ref={() => {
            log.push('ref ' + value);
            return () => log.push('ref cleanup ' + value);
          }}
        />
      );
    }
    await mount(
      <>
        <Updated render={state => <WithLayoutEffect value={state} />} />
        <Other />
      </>,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(getHTML()).toBe('<i title="1"></i>1');
    expect(log).toEqual([
      'render 1',
      'ref cleanup 0',
      'insertion 1',
      'layout cleanup 0',
      'ref 1',
      'layout 11',
    ]);
    expectNoCommitOfRoot();
  });

  it('does not commit the root while a transition waits for its turn', async () => {
    let setPage;
    function Page() {
      const [page, set] = React.useState(0);
      setPage = set;
      return <b>{page}</b>;
    }
    await mount(
      <>
        <Page />
        <Updated render={state => <i>{state}</i>} />
      </>,
    );
    await act(() => {
      React.startTransition(() => setPage(1));
      for (let i = 1; i < 4; i++) {
        ReactDOM.flushSync(() => setState(i));
        expect(getHTML()).toBe(`<b>0</b><i>${i}</i>`);
        if (i === 1) {
          // The first one also adds the transition to the queue of its component.
          commitsOfRoot = 0;
        }
      }
      expectNoCommitOfRoot();
    });
    expect(getHTML()).toBe('<b>1</b><i>3</i>');
  });

  it('does not commit the root for a transition', async () => {
    await mount(<Updated render={state => <p title={state}>text</p>} />);
    for (let i = 1; i < 4; i++) {
      await act(() => React.startTransition(() => setState(i)));
      expect(getHTML()).toBe(`<p title="${i}">text</p>`);
    }
    expect(log).toEqual(['render 1', 'render 2', 'render 3']);
    expectNoCommitOfRoot();
  });

  it('does not let a newer transition overtake an older one', async () => {
    const Scheduler = require('scheduler');
    const {assertLog, waitForAll} = require('internal-test-utils');
    const {flushSync} = require('react-dom');
    let setChild;
    const Child = React.memo(() => {
      const [value, setValue] = React.useState(0);
      setChild = setValue;
      Scheduler.log('child ' + value);
      return value;
    });
    await mount(
      <Updated
        render={state => {
          Scheduler.log('parent ' + state);
          return (
            <p title={state}>
              <Child />
            </p>
          );
        }}
      />,
    );
    assertLog(['parent 0', 'child 0']);
    // Transitions take the next lane each time, and then begin with the first one again. So
    // the newer one can have the lower lane. There's an even number of them, and each round
    // takes two. So this one makes sure that a round has the last and the first.
    await act(() => React.startTransition(() => setState(0.5)));
    assertLog(['parent 0.5']);
    for (let i = 1; i <= 20; i++) {
      React.startTransition(() => setState(i));
      await null;
      await null;
      // After this, the update of the parent isn't in the queue of new ones anymore.
      flushSync(() => setChild(-i));
      assertLog(['child ' + -i]);
      React.startTransition(() => setChild(i));
      await waitForAll(['parent ' + i, 'child ' + i]);
      expect(getHTML()).toBe(`<p title="${i}">${i}</p>`);
    }
  });

  it('does not commit the root for a transition that shows that it is pending', async () => {
    let update;
    function Pending() {
      const [value, setValue] = React.useState(0);
      const [isPending, start] = React.useTransition();
      update = next => start(() => setValue(next));
      log.push(value + (isPending ? ' pending' : ''));
      return <p title={isPending ? 'pending' : 'done'}>{value}</p>;
    }
    await mount(<Pending />);
    for (let i = 1; i < 4; i++) {
      log = [];
      await act(() => update(i));
      expect(log).toEqual([i - 1 + ' pending', String(i)]);
      expect(getHTML()).toBe(`<p title="done">${i}</p>`);
    }
    expectNoCommitOfRoot();
  });

  it('keeps the transition of one root apart from that of another', async () => {
    const other = document.createElement('div');
    const otherRoot = ReactDOMClient.createRoot(other);
    const updates = [];
    function Pending({index}) {
      const [value, setValue] = React.useState(0);
      const [isPending, start] = React.useTransition();
      updates[index] = next => start(() => setValue(next));
      return <p>{value + (isPending ? ' pending' : '')}</p>;
    }
    await mount(<Pending index={0} />);
    await act(() => otherRoot.render(<Pending index={1} />));
    for (let i = 1; i < 4; i++) {
      await act(() => {
        updates[0](i);
        updates[1](i * 2);
      });
      expect(getHTML()).toBe(`<p>${i}</p>`);
      expect(other.innerHTML).toBe(`<p>${i * 2}</p>`);
    }
    await act(() => otherRoot.unmount());
  });

  it('keeps what is on the page if a transition suspends', async () => {
    let resolve;
    const promise = new Promise(it => (resolve = it));
    const Data = () => <b>{React.use(promise)}</b>;
    await mount(
      <React.Suspense fallback="loading">
        <Updated render={state => (state === 0 ? <i>old</i> : <Data />)} />
      </React.Suspense>,
    );
    await act(() => React.startTransition(() => setState(1)));
    expect(getHTML()).toBe('<i>old</i>');
    await act(() => resolve('new'));
    expect(getHTML()).toBe('<b>new</b>');
  });

  it('can pause a transition in the component', async () => {
    const Scheduler = require('scheduler');
    const {assertLog, waitFor, waitForAll} = require('internal-test-utils');
    const Child = ({value, name}) => {
      Scheduler.log(name + value);
      return value;
    };
    await mount(
      <Updated
        render={state => (
          <>
            <Child name="a" value={state} />
            <Child name="b" value={state} />
          </>
        )}
      />,
    );
    assertLog(['a0', 'b0']);
    React.startTransition(() => setState(1));
    await waitFor(['a1']);
    expect(getHTML()).toBe('00');
    await waitForAll(['b1']);
    expect(getHTML()).toBe('11');
    expect(log).toEqual(['render 1']);
  });

  it('shows the contexts around the component', async () => {
    const Theme = React.createContext('default');
    const Reader = () => <b>{React.useContext(Theme)}</b>;
    await mount(
      <Theme value="outer">
        <Theme value="inner">
          <Updated
            render={state => (
              <p title={React.useContext(Theme) + state}>
                <Reader key={state} />
              </p>
            )}
          />
        </Theme>
      </Theme>,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(getHTML()).toBe('<p title="inner1"><b>inner</b></p>');
  });

  // These need more than a new attribute, but the component rendered already then.
  const Other = ({value}) => {
    log.push('other ' + value);
    return <i>{value}</i>;
  };
  function WithEffects({value}) {
    log.push('with effects ' + value);
    React.useLayoutEffect(() => {
      log.push('layout ' + value);
      return () => log.push('layout cleanup ' + value);
    }, [value]);
    React.useEffect(() => {
      log.push('effect ' + value);
      return () => log.push('cleanup ' + value);
    }, [value]);
    return <i>{value}</i>;
  }

  it('renders once if elements come and go', async () => {
    await mount(
      <Updated
        render={state => (
          <p>
            {state === 1 ? <b>added</b> : null}
            {state === 2 ? <Other value={state} /> : null}
            {state}
          </p>
        )}
      />,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(getHTML()).toBe('<p><b>added</b>1</p>');
    expect(log).toEqual(['render 1']);
    log = [];
    ReactDOM.flushSync(() => setState(2));
    expect(getHTML()).toBe('<p><i>2</i>2</p>');
    expect(log).toEqual(['render 2', 'other 2']);
  });

  it('renders once if a component becomes another one', async () => {
    await mount(
      <Updated
        render={state => (state === 0 ? <b>0</b> : <Other value={state} />)}
      />,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(getHTML()).toBe('<i>1</i>');
    expect(log).toEqual(['render 1', 'other 1']);
  });

  describe('without an element around the component', () => {
    const Page = ({name}) => {
      React.useLayoutEffect(() => {
        log.push('show ' + name + ' in ' + container.innerHTML);
        return () => log.push('hide ' + name);
      });
      return <main>{name}</main>;
    };

    it('shows another page', async () => {
      await mountAtRoot(
        <>
          <header />
          <Updated
            render={state => (state % 2 === 0 ? <Page name="A" /> : <p>B</p>)}
          />
          <footer />
        </>,
      );
      ReactDOM.flushSync(() => setState(1));
      expect(container.innerHTML).toBe(
        '<header></header><p>B</p><footer></footer>',
      );
      expect(log).toEqual(['render 1', 'hide A']);
      log = [];
      ReactDOM.flushSync(() => setState(2));
      const html = '<header></header><main>A</main><footer></footer>';
      expect(container.innerHTML).toBe(html);
      expect(log).toEqual(['render 2', 'show A in ' + html]);
      expectNoCommitOfRoot();
    });

    it('updates an app that renders the whole document', async () => {
      const page = document.implementation.createHTMLDocument();
      root = ReactDOMClient.createRoot(page);
      const Title = () => {
        const [title, setTitle] = React.useState('first');
        setState = setTitle;
        return <title>{title}</title>;
      };
      let setCount;
      let setPage;
      const Counter = () => {
        const [count, set] = React.useState(0);
        setCount = set;
        return count === 2 ? <u>two</u> : <i title={count}>{count}</i>;
      };
      const Switch = () => {
        const [name, set] = React.useState('A');
        setPage = set;
        return name === 'A' ? <p>A</p> : [<ul key="b" />, name];
      };
      await mountAtRoot(
        <html>
          <head>
            <Title />
          </head>
          <body>
            <header>
              <Counter />
            </header>
            <Switch />
            <footer />
          </body>
        </html>,
      );
      const getBody = () => page.body.innerHTML;
      ReactDOM.flushSync(() => setCount(1));
      expect(getBody()).toBe(
        '<header><i title="1">1</i></header><p>A</p><footer></footer>',
      );
      ReactDOM.flushSync(() => setCount(2));
      expect(getBody()).toBe(
        '<header><u>two</u></header><p>A</p><footer></footer>',
      );
      ReactDOM.flushSync(() => setPage('B'));
      expect(getBody()).toBe(
        '<header><u>two</u></header><ul></ul>B<footer></footer>',
      );
      ReactDOM.flushSync(() => setPage('A'));
      expect(getBody()).toBe(
        '<header><u>two</u></header><p>A</p><footer></footer>',
      );
      expectNoCommitOfRoot();
      ReactDOM.flushSync(() => setState('second'));
      expect(page.title).toBe('second');
      await act(() => root.unmount());
      expect(getBody()).toBe('');
      expect(page.head.innerHTML).toBe('');
    });

    it('adds and removes several children in the right order', async () => {
      const pages = [
        null,
        [<a key="a" />, 'text', <b key="b" />],
        <>
          <i />
          {[<a key="a" />, <u key="u" />]}
        </>,
        'text',
        [<b key="b" />],
      ];
      const Last = () => <footer />;
      const Around = () => (
        <>
          <Updated render={state => pages[state]} />
          {null}
          <Last />
        </>
      );
      const element = (
        <>
          <header />
          <Around />
        </>
      );
      await mountAtRoot(element);
      const other = document.createElement('div');
      const otherRoot = ReactDOMClient.createRoot(other);
      for (let i = 0; i < 25; i++) {
        const next = (i * 7 + Math.floor(i / 5)) % 5;
        ReactDOM.flushSync(() => setState(next));
        ReactDOM.flushSync(() =>
          otherRoot.render(
            <>
              <header />
              {pages[next]}
              <footer />
            </>,
          ),
        );
        expect(container.innerHTML).toBe(other.innerHTML);
      }
      await act(() => root.render(<p />));
      expect(container.innerHTML).toBe('<p></p>');
    });
  });

  it('does not commit the root for effects that run again', async () => {
    let setOther;
    function Reader() {
      const [value, set] = React.useState(0);
      setOther = set;
      log.push('other ' + value);
      return <b>{value}</b>;
    }
    await mount(
      <>
        <Updated render={state => <WithEffects value={state} />} />
        <Reader />
      </>,
    );
    ReactDOM.flushSync(() => setState(1));
    // After a synchronous update, they have run already.
    expect(log).toEqual([
      'render 1',
      'with effects 1',
      'layout cleanup 0',
      'layout 1',
      'cleanup 0',
      'effect 1',
    ]);
    log = [];
    await act(() => setState(2));
    expect(log).toEqual([
      'render 2',
      'with effects 2',
      'layout cleanup 1',
      'layout 2',
      'cleanup 1',
      'effect 2',
    ]);
    // They run before the next update renders.
    log = [];
    await act(() => {
      React.startTransition(() => {});
      setState(3);
    });
    ReactDOM.flushSync(() => setOther(1));
    expect(log.indexOf('effect 3')).toBeLessThan(log.indexOf('other 1'));
    expect(getHTML()).toBe('<i>3</i><b>1</b>');
    expectNoCommitOfRoot();
  });

  it('runs the effects of a StrictMode that comes twice in development', async () => {
    await mount(
      <Updated
        render={state => (
          <p>
            {state === 0 ? null : (
              <React.StrictMode>
                <WithEffects value={state} />
              </React.StrictMode>
            )}
          </p>
        )}
      />,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(log.filter(entry => /^(layout|effect|cleanup)/.test(entry))).toEqual(
      __DEV__
        ? [
            'layout 1',
            'effect 1',
            'layout cleanup 1',
            'cleanup 1',
            'layout 1',
            'effect 1',
          ]
        : ['layout 1', 'effect 1'],
    );
    // But not again when something else updates.
    log = [];
    ReactDOM.flushSync(() => setState(1));
    ReactDOM.flushSync(() => setState(2));
    expect(log.filter(entry => /^(layout|effect|cleanup)/.test(entry))).toEqual(
      ['layout cleanup 1', 'layout 2', 'cleanup 1', 'effect 2'],
    );
  });

  it('updates it while a transition from popstate waits', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setPage;
    const Page = () => {
      const [page, _setPage] = React.useState('A');
      setPage = _setPage;
      return page === 'B' ? React.use(promise) : page;
    };
    await mount(
      <>
        <Page />
        <Updated render={state => <i>{state}</i>} />
      </>,
    );
    const onPopstate = () => {
      React.startTransition(() => setPage('B'));
      setState(1);
    };
    window.addEventListener('popstate', onPopstate);
    await act(async () => {
      const event = new Event('popstate');
      window.event = event;
      window.dispatchEvent(event);
      await null;
      await null;
      window.event = undefined;
    });
    window.removeEventListener('popstate', onPopstate);
    expect(getHTML()).toBe('A<i>1</i>');
    ReactDOM.flushSync(() => setState(2));
    expect(getHTML()).toBe('A<i>2</i>');
    await act(() => setState(3));
    expect(getHTML()).toBe('A<i>3</i>');
    await act(() => resolve('B'));
    expect(getHTML()).toBe('B<i>3</i>');
  });

  it('updates it if an effect before had an update too', async () => {
    await mount(
      <Updated
        render={state => {
          const [last, setLast] = React.useState(0);
          React.useEffect(() => setLast(state), [state]);
          return (
            <p>
              {last} {state}
            </p>
          );
        }}
      />,
    );
    for (let i = 1; i < 4; i++) {
      ReactDOM.flushSync(() => setState(i));
      expect(getHTML()).toBe(`<p>${i - 1} ${i}</p>`);
    }
    await act(() => {});
    expect(getHTML()).toBe('<p>3 3</p>');
    expectNoCommitOfRoot();
  });

  [
    // The place that the last commit remembered was removed in between.
    [
      36,
      [
        [31, 0, 1],
        [31, 0, 1],
      ],
      [
        [32, 1],
        [32, 1],
      ],
      [
        [32, 1],
        [34, 1],
      ],
    ],
    [
      34,
      [
        [32, 0, 1],
        [33, 1],
      ],
      [
        [33, 1],
        [32, 1],
      ],
      [[30, 1]],
    ],
    // It has another index.
    [
      50,
      [[40, 1]],
      [[33, 2]],
      [[36, 0, 1]],
      [[32, 12]],
      [[34, 0, 9]],
      [[0, 5]],
    ],
  ].forEach(([count, ...commits], n) => {
    it('finds places in a long list again in each commit, ' + n, async () => {
      let nextId = count;
      const lists = [Array.from({length: count}, (_, i) => i)];
      commits.forEach(changes => {
        const list = lists[lists.length - 1].slice();
        changes.forEach(([at, remove, add = 0]) =>
          list.splice(at, remove, ...Array.from({length: add}, () => nextId++)),
        );
        lists.push(list);
      });
      await mount(
        <Updated
          render={state => (
            <ul>
              {lists[state].map(id => (
                <li key={id}>{id}</li>
              ))}
            </ul>
          )}
        />,
      );
      for (let i = 1; i < lists.length; i++) {
        ReactDOM.flushSync(() => setState(i));
        expect(
          Array.from(
            container.querySelectorAll('li'),
            item => +item.textContent,
          ),
        ).toEqual(lists[i]);
      }
      expectNoCommitOfRoot();
    });
  });

  it('calls getSnapshotBeforeUpdate in order if rows move', async () => {
    class Row extends React.Component {
      getSnapshotBeforeUpdate() {
        const row = document.getElementById(this.props.id);
        log.push(this.props.id + ' after ' + (row.previousSibling || {}).id);
        return null;
      }
      componentDidUpdate() {
        log.push('update ' + this.props.id);
      }
      render() {
        return <li id={this.props.id}>{this.props.value}</li>;
      }
    }
    const orders = ['abc', 'cab', 'xbca', 'ab'];
    await mount(
      <Updated
        render={state => (
          <ul>
            {orders[state].split('').map(id => (
              <Row key={id} id={id} value={state} />
            ))}
          </ul>
        )}
      />,
    );
    // They run in the next order, but the page is still what it was before.
    ReactDOM.flushSync(() => setState(1));
    expect(log).toEqual([
      'render 1',
      'c after b',
      'a after undefined',
      'b after a',
      'update c',
      'update a',
      'update b',
    ]);
    log = [];
    ReactDOM.flushSync(() => setState(2));
    expect(log).toEqual([
      'render 2',
      'b after a',
      'c after undefined',
      'a after c',
      'update b',
      'update c',
      'update a',
    ]);
    log = [];
    ReactDOM.flushSync(() => setState(3));
    expect(log).toEqual([
      'render 3',
      'a after c',
      'b after x',
      'update a',
      'update b',
    ]);
    expect(getHTML()).toBe('<ul><li id="a">3</li><li id="b">3</li></ul>');
  });

  it('keeps the focus and the selection of a field that changes and moves', async () => {
    const orders = ['abc', 'bca', 'abc', 'cba'];
    await mount(
      <Updated
        render={state => (
          <ul>
            {orders[state].split('').map(id => (
              <li key={id}>
                <input id={id} value={'value ' + state} onChange={() => {}} />
              </li>
            ))}
          </ul>
        )}
      />,
    );
    const field = document.getElementById('a');
    field.focus();
    for (let i = 1; i < orders.length; i++) {
      field.setSelectionRange(1, 3);
      ReactDOM.flushSync(() => setState(i));
      expect(
        Array.from(container.querySelectorAll('input'), it => it.id).join(''),
      ).toBe(orders[i]);
      expect(field.value).toBe('value ' + i);
      expect(document.activeElement).toBe(field);
      if (i !== 2) {
        // In that one, the others move past it.
        expect([field.selectionStart, field.selectionEnd]).toEqual([1, 3]);
      }
    }
    expectNoCommitOfRoot();
  });

  // Moving an iframe loads it again.
  it('only moves the rows that have to', async () => {
    const orders = ['abcd', 'bcda', 'dbca', 'dxbac', 'cabxd'];
    await mount(
      <Updated
        render={state => (
          <ul>
            {orders[state].split('').map(id => (
              <li key={id} id={id}>
                <iframe title={state} />
              </li>
            ))}
          </ul>
        )}
      />,
    );
    const list = container.querySelector('ul');
    const observer = new MutationObserver(() => {});
    observer.observe(list, {childList: true});
    const moved = [];
    for (let i = 1; i < orders.length; i++) {
      ReactDOM.flushSync(() => setState(i));
      expect(Array.from(list.children, row => row.id).join('')).toBe(orders[i]);
      moved.push(
        observer
          .takeRecords()
          .filter(record => record.removedNodes.length > 0)
          .map(record => record.removedNodes[0].id)
          .join(''),
      );
    }
    observer.disconnect();
    // The same ones as with a commit of the root.
    expect(moved).toEqual(['a', 'bc', 'c', 'abxd']);
    expectNoCommitOfRoot();
  });

  it('changes what is in a row before the row moves', async () => {
    const Row = ({id, hasMore}) => (
      <>
        <i id={id} />
        {hasMore && <b id={id + '+'} />}
      </>
    );
    await mount(
      <Updated
        render={state => (
          <p>
            {(state % 2 ? ['b', 'a'] : ['a', 'b']).map(id => (
              <Row key={id} id={id} hasMore={state > 1} />
            ))}
          </p>
        )}
      />,
    );
    const parent = container.querySelector('p');
    const observer = new MutationObserver(() => {});
    observer.observe(parent, {childList: true});
    const update = state => {
      ReactDOM.flushSync(() => setState(state));
      return observer
        .takeRecords()
        .map(({addedNodes, removedNodes}) =>
          addedNodes.length > 0
            ? 'add ' + addedNodes[0].id
            : 'remove ' + removedNodes[0].id,
        );
    };
    const getIds = () => Array.from(parent.children, node => node.id).join(' ');
    // Each move is both.
    expect(update(1)).toEqual(['remove a', 'add a']);
    expect(getIds()).toBe('b a');
    expect(update(2)).toEqual([
      'add a+',
      'add b+',
      'remove b',
      'add b',
      'remove b+',
      'add b+',
    ]);
    expect(getIds()).toBe('a a+ b b+');
    // What's removed doesn't move first.
    expect(update(1)).toEqual(['remove b+', 'remove a+', 'remove a', 'add a']);
    expect(getIds()).toBe('b a');
    observer.disconnect();
    expectNoCommitOfRoot();
  });

  it('cleans up what a row itself has after the row moved', async () => {
    const getOrder = () =>
      Array.from(container.querySelectorAll('li'), row => row.id).join('');
    const Row = ({id, value}) => {
      React.useLayoutEffect(() => {
        log.push(`effect ${id} in ${getOrder()}`);
        return () => log.push(`cleanup ${id} in ${getOrder()}`);
      }, [id, value]);
      return <li id={id}>{value}</li>;
    };
    await mount(
      <Updated
        render={state => (
          <ul>
            {(state % 2 ? ['b', 'c', 'a'] : ['a', 'b', 'c']).map(id =>
              id === 'c' ? (
                <Row key={id} id={id} value={state} />
              ) : (
                <li
                  key={id}
                  id={id}
                  ref={element => {
                    log.push(`ref ${id} ${element !== null} in ${getOrder()}`);
                  }}>
                  {state}
                </li>
              ),
            )}
          </ul>
        )}
      />,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(log).toEqual([
      'render 1',
      'ref b false in abc',
      'cleanup c in abc',
      // It has moved.
      'ref a false in bca',
      'ref b true in bca',
      'effect c in bca',
      'ref a true in bca',
    ]);
    log = [];
    ReactDOM.flushSync(() => setState(2));
    expect(log).toEqual([
      'render 2',
      'ref a false in bca',
      'ref b false in cab',
      'cleanup c in abc',
      'ref a true in abc',
      'ref b true in abc',
      'effect c in abc',
    ]);
    expectNoCommitOfRoot();
  });

  it('moves rows of a long list to where they belong', async () => {
    let seed = 1;
    const random = max => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    let nextId = 60;
    const lists = [Array.from({length: nextId}, (_, i) => i)];
    for (let i = 0; i < 60; i++) {
      const list = lists[i].slice();
      for (let n = random(4); n >= 0; n--) {
        const [id] = list.splice(random(list.length), 1);
        const kind = random(4);
        if (kind > 0) {
          list.splice(random(list.length), 0, kind > 1 ? id : nextId++);
        }
      }
      lists.push(list);
    }
    await mount(
      <Updated
        render={state => (
          <ul>
            {lists[state].map(id => (
              <li key={id}>
                <Other value={id} />
              </li>
            ))}
          </ul>
        )}
      />,
    );
    const items = new Map();
    for (let i = 0; i < lists.length; i++) {
      ReactDOM.flushSync(() => setState(i));
      const rows = Array.from(container.querySelectorAll('li'));
      expect(rows.map(row => +row.textContent)).toEqual(lists[i]);
      rows.forEach(row => {
        // They keep their elements.
        const before = items.get(row.textContent);
        expect(before === undefined || before === row).toBe(true);
        items.set(row.textContent, row);
      });
    }
    expectNoCommitOfRoot();
  });

  it('does not commit the root if children come, go and move', async () => {
    const orders = [
      [1, 2, 3],
      [3, 1, 2],
      [2],
      [4, 2, 5],
      [],
      [1, 2],
      [2, 3, 1],
    ];
    await mount(
      <Updated
        render={state => (
          <ul>
            {orders[state].map(id => (
              <li key={id}>
                <WithEffects value={id} />
              </li>
            ))}
          </ul>
        )}
      />,
    );
    const getItem = id =>
      Array.from(container.querySelectorAll('li')).find(
        item => item.textContent === String(id),
      );
    for (let i = 1; i < orders.length; i++) {
      const before = getItem(2);
      const mounted = orders[i - 1];
      log = [];
      await act(() => setState(i));
      expect(getHTML()).toBe(
        `<ul>${orders[i].map(id => `<li><i>${id}</i></li>`).join('')}</ul>`,
      );
      if (before && orders[i].includes(2)) {
        expect(getItem(2)).toBe(before);
      }
      const added = orders[i].filter(id => !mounted.includes(id));
      const removed = mounted.filter(id => !orders[i].includes(id));
      expect(log.filter(entry => entry.startsWith('effect'))).toEqual(
        added.map(id => 'effect ' + id),
      );
      expect(log.filter(entry => entry.startsWith('cleanup'))).toEqual(
        removed.map(id => 'cleanup ' + id),
      );
      expectNoCommitOfRoot();
    }
  });

  it('does not commit the root for a store', async () => {
    let value = 0;
    const listeners = new Set();
    function Store() {
      return (
        <i>
          {React.useSyncExternalStore(
            listener => {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
            () => value,
          )}
        </i>
      );
    }
    await mount(<Store />);
    for (let i = 1; i < 4; i++) {
      value = i;
      ReactDOM.flushSync(() => listeners.forEach(listener => listener()));
      expect(getHTML()).toBe(`<i>${i}</i>`);
      expect(listeners.size).toBe(1);
    }
    expectNoCommitOfRoot();
  });

  describe('if several components update at once', () => {
    let setters;
    let ThemeContext;

    beforeEach(() => {
      setters = {};
      ThemeContext = React.createContext('none');
    });

    function Part({name, render}) {
      const [state, set] = React.useState(0);
      const theme = React.useContext(ThemeContext);
      setters[name] = set;
      log.push(`render ${name}`);
      React.useLayoutEffect(() => {
        log.push(`layout ${name}`);
      }, [name, state]);
      React.useEffect(() => {
        log.push(`effect ${name}`);
      }, [name, state]);
      return render ? render(state) : <i>{`${name} ${state} ${theme}`}</i>;
    }

    it('does not commit the root, and goes in the order of the page', async () => {
      await mount(
        <>
          <ThemeContext value="light">
            <Part name="a" />
          </ThemeContext>
          <section>
            <ThemeContext value="dark">
              <Part name="b" />
            </ThemeContext>
          </section>
          <Part name="c" />
        </>,
      );
      await act(() => {
        setters.c(1);
        setters.a(1);
        setters.b(1);
      });
      expect(getHTML()).toBe(
        '<i>a 1 light</i><section><i>b 1 dark</i></section><i>c 1 none</i>',
      );
      expect(log).toEqual([
        'render a',
        'render b',
        'render c',
        'layout a',
        'layout b',
        'layout c',
        'effect a',
        'effect b',
        'effect c',
      ]);
      expectNoCommitOfRoot();
      expectNothingPending();
    });

    it('renders one that is in another one only once', async () => {
      await mount(
        <>
          <Part name="outer" render={s => (s < 2 ? <Part name="in" /> : s)} />
          <Part name="next" />
        </>,
      );
      await act(() => {
        setters.in(1);
        setters.next(1);
        setters.outer(1);
      });
      expect(getHTML()).toBe('<i>in 1 none</i><i>next 1 none</i>');
      expect(log.filter(entry => entry.startsWith('render'))).toEqual([
        'render outer',
        'render in',
        'render next',
      ]);
      expectNoCommitOfRoot();

      // This one removes the one in it, which has an update too.
      log = [];
      await act(() => {
        setters.in(2);
        setters.next(2);
        setters.outer(2);
      });
      expect(getHTML()).toBe('2<i>next 2 none</i>');
      expect(log.filter(entry => entry.startsWith('render'))).toEqual([
        'render outer',
        'render next',
      ]);
      expectNothingPending();
    });

    it('adds and removes children where they belong if the root is around all of them', async () => {
      const rows = {a: ['', '12', '2'], b: ['', '3', ''], c: ['4', '', '54']};
      const Rows = ({name}) => (
        <Part
          name={name}
          render={s =>
            rows[name][s].split('').map(row => <b key={row}>{row}</b>)
          }
        />
      );
      const App = () =>
        ['a', 'b', 'c'].map(name => <Rows key={name} name={name} />);
      await mountAtRoot(<App />);
      expect(container.textContent).toBe('4');
      const steps = [
        [1, '123'],
        [2, '254'],
        [0, '4'],
        [2, '254'],
        [1, '123'],
      ];
      for (let i = 0; i < steps.length; i++) {
        const [state, text] = steps[i];
        ReactDOM.flushSync(() => {
          setters.c(state);
          setters.b(state);
          setters.a(state);
        });
        expect(container.textContent).toBe(text);
      }
      expectNoCommitOfRoot();
      expectNothingPending();
    });

    it('keeps what rendered if one of them suspends', async () => {
      let resolve;
      const promise = new Promise(r => {
        resolve = r;
      });
      await mount(
        <>
          <Part name="a" />
          <React.Suspense fallback="loading">
            <Part name="b" render={s => (s === 1 ? React.use(promise) : s)} />
          </React.Suspense>
          <Part name="c" />
        </>,
      );
      await act(() => {
        setters.a(1);
        setters.b(1);
        setters.c(1);
      });
      expect(getHTML()).toBe('<i>a 1 none</i>loading<i>c 1 none</i>');
      expect(log.filter(entry => entry === 'render a').length).toBe(1);
      await act(() => resolve('done'));
      expect(getHTML()).toBe('<i>a 1 none</i>done<i>c 1 none</i>');
      expectNothingPending();
    });
  });

  it('renders once if there are effects and refs', async () => {
    await mount(
      <Updated
        render={state => (
          <p
            ref={() => {
              log.push('ref ' + state);
              return () => log.push('ref cleanup ' + state);
            }}>
            <WithEffects value={state} />
          </p>
        )}
      />,
    );
    await act(() => setState(1));
    expect(getHTML()).toBe('<p><i>1</i></p>');
    expect(log).toEqual([
      'render 1',
      'with effects 1',
      'layout cleanup 0',
      'ref cleanup 0',
      'layout 1',
      'ref 1',
      'cleanup 0',
      'effect 1',
    ]);
  });

  it('keeps an update that a component makes while another one renders', async () => {
    let setOther;
    function Sibling() {
      const [value, set] = React.useState(0);
      setOther = set;
      log.push('sibling ' + value);
      return <b>{value}</b>;
    }
    await mount(
      <>
        <Updated
          render={state => {
            if (!__DEV__ && state === 1) {
              setOther(1);
            }
            return <i>{state}</i>;
          }}
        />
        <Sibling />
      </>,
    );
    await act(() => setState(1));
    if (!__DEV__) {
      expect(getHTML()).toBe('<i>1</i><b>1</b>');
      expect(log).toEqual(['render 1', 'sibling 1']);
    }
  });

  it('keeps an update that a component makes while it renders, if the root has to commit', async () => {
    let setOther;
    function Sibling() {
      const [value, set] = React.useState(0);
      setOther = set;
      log.push('sibling ' + value);
      return <b>{value}</b>;
    }
    class WithSnapshot extends React.Component {
      getSnapshotBeforeUpdate() {
        return null;
      }
      componentDidUpdate() {}
      render() {
        return <i>{this.props.value}</i>;
      }
    }
    await mount(
      <>
        <Updated
          render={state => {
            if (!__DEV__ && state > 0) {
              setOther(state);
            }
            return <WithSnapshot value={state} />;
          }}
        />
        <p>
          <Sibling />
        </p>
      </>,
    );
    for (let i = 1; i < 3; i++) {
      log = [];
      if (i === 1) {
        await act(() => setState(i));
      } else {
        await act(() => ReactDOM.flushSync(() => setState(i)));
      }
      if (!__DEV__) {
        expect(getHTML()).toBe(`<i>${i}</i><p><b>${i}</b></p>`);
        expect(log).toEqual(['render ' + i, 'sibling ' + i]);
      }
    }
  });

  it('keeps an update that an attribute makes', async () => {
    class Changed extends HTMLElement {
      static observedAttributes = ['value'];
      attributeChangedCallback() {
        if (this.getAttribute('value') === '1') {
          setState(2);
        }
      }
    }
    customElements.define('only-update-changed', Changed);
    await mount(
      <Updated render={state => <only-update-changed value={state} />} />,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(getHTML()).toBe(
      '<only-update-changed value="2"></only-update-changed>',
    );
    expect(log).toEqual(['render 1', 'render 2']);
  });

  it('shows the fallback and the error of a boundary', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error
          ? this.state.error.message
          : this.props.children;
      }
    }
    let resolve;
    const promise = new Promise(r => (resolve = r));
    await mount(
      <Boundary>
        <React.Suspense fallback="Loading">
          <Updated
            render={state => {
              if (state === 1) {
                React.use(promise);
              } else if (state === 2) {
                throw Error('Oops');
              }
              return <i>{state}</i>;
            }}
          />
        </React.Suspense>
      </Boundary>,
    );
    ReactDOM.flushSync(() => setState(1));
    expect(container.textContent).toBe('0Loading');
    await act(() => resolve());
    expect(getHTML()).toBe('<i style="">1</i>');
    ReactDOM.flushSync(() => setState(2));
    expect(getHTML()).toBe('Oops');
  });

  it('updates a root that came before, if a layout effect of the next one updates it', async () => {
    let setFirst;
    let setSecond;
    const First = () => {
      const [value, set] = React.useState(0);
      setFirst = set;
      return <i>{value}</i>;
    };
    const Second = () => {
      const [value, set] = React.useState(0);
      setSecond = set;
      React.useLayoutEffect(() => {
        if (value === 1) {
          setFirst(2);
        }
      }, [value]);
      return <i>{value}</i>;
    };
    const containers = [First, Second].map(() => document.createElement('div'));
    await act(() => ReactDOMClient.createRoot(containers[0]).render(<First />));
    await act(() =>
      ReactDOMClient.createRoot(containers[1]).render(<Second />),
    );
    let text;
    await act(() => {
      ReactDOM.flushSync(() => {
        setFirst(1);
        setSecond(1);
      });
      text = containers[0].textContent + containers[1].textContent;
    });
    expect(text).toBe('21');
  });

  it('commits an update of a layout effect before the next task', async () => {
    const Scheduler = require('scheduler');
    const Component = () => {
      const [value, set] = React.useState(0);
      setState = set;
      React.useLayoutEffect(() => {
        if (value === 1) {
          set(2);
        }
      }, [value]);
      return <i>{value}</i>;
    };
    await mount(<Component />);
    await act(async () => {
      setState(1);
      await null;
      Scheduler.unstable_scheduleCallback(
        Scheduler.unstable_NormalPriority,
        () => log.push(container.textContent),
      );
      Scheduler.unstable_flushAllWithoutAsserting();
    });
    expect(log).toEqual(['2']);
  });

  it('ignores an update of a component that an error removed', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error === null ? this.props.children : 'caught';
      }
    }
    const Thrower = ({value}) => {
      if (value === 1) {
        throw new Error('no');
      }
      return null;
    };
    let setRemoved;
    function Removed() {
      const [value, set] = React.useState(0);
      setRemoved = set;
      log.push('removed ' + value);
      return <i>{value}</i>;
    }
    await mount(
      <Updated
        render={state => (
          <div title={state}>
            <Boundary>
              <Removed />
              <Thrower value={state} />
            </Boundary>
          </div>
        )}
      />,
    );
    await act(() => setState(1));
    expect(getHTML()).toBe('<div title="1">caught</div>');
    log = [];
    await act(() => setRemoved(1));
    await act(() => React.startTransition(() => setRemoved(2)));
    expect(getHTML()).toBe('<div title="1">caught</div>');
    expect(log).toEqual([]);
  });

  it('only schedules a task for effects that did not run in the commit', async () => {
    const Scheduler = require('scheduler');
    await mount(
      <Updated
        render={state => {
          React.useEffect(() => {
            log.push('effect ' + state);
          }, [state]);
          return <i>{state}</i>;
        }}
      />,
    );
    await act(() => {
      ReactDOM.flushSync(() => setState(1));
      expect(log).toEqual(['render 1', 'effect 1']);
      expect(Scheduler.unstable_hasPendingWork()).toBe(false);
    });
    log = [];
    await act(() => setState(2));
    expect(log).toEqual(['render 2', 'effect 2']);
    if (!__DEV__) {
      expectNoCommitOfRoot();
    }
  });

  [
    ['a transition waits', false, false],
    ['a transition waits in another root', true, false],
    ['the task of an earlier update is left', false, true],
  ].forEach(([reason, isInOtherRoot, hasEarlierTask]) => {
    it(`runs effects before the tasks of the app if ${reason}`, async () => {
      const Scheduler = require('scheduler');
      const {waitForAll} = require('internal-test-utils');
      let setPage;
      function Page() {
        const [page, set] = React.useState(0);
        setPage = set;
        React.useEffect(() => {
          log.push('effect of page ' + page);
        }, [page]);
        return <b>{page}</b>;
      }
      await mount(
        <>
          {isInOtherRoot ? null : <Page />}
          <Updated
            render={state => {
              React.useLayoutEffect(() => {
                Scheduler.unstable_scheduleCallback(
                  Scheduler.unstable_NormalPriority,
                  () => {
                    log.push('task ' + state);
                  },
                );
              }, [state]);
              React.useEffect(() => {
                log.push('effect ' + state);
              }, [state]);
              return <i>{state}</i>;
            }}
          />
        </>,
      );
      if (isInOtherRoot) {
        const otherRoot = ReactDOMClient.createRoot(
          document.createElement('div'),
        );
        await act(() => otherRoot.render(<Page />));
      }
      await waitForAll([]);
      log = [];
      if (hasEarlierTask) {
        // It renders together with the urgent one.
        setState(-1);
      } else {
        React.startTransition(() => setPage(1));
      }
      await null;
      ReactDOM.flushSync(() => setState(1));
      if (hasEarlierTask) {
        React.startTransition(() => setPage(1));
      }
      await waitForAll([]);
      expect(log).toEqual([
        'render 1',
        'effect 1',
        'effect of page 1',
        'task 1',
      ]);
    });
  });

  it('ignores an update of a component that was removed', async () => {
    let setRemoved;
    const Removed = () => {
      const [value, set] = React.useState(0);
      setRemoved = set;
      log.push('removed ' + value);
      return value;
    };
    await mount(
      <Updated render={state => (state === 0 ? <Removed /> : null)} />,
    );
    ReactDOM.flushSync(() => setState(1));
    log = [];
    ReactDOM.flushSync(() => setRemoved(1));
    expect(log).toEqual([]);
    expect(getHTML()).toBe('');
  });

  it('tells DevTools about an update in a hidden Activity before it renders', async () => {
    const previousHook = global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    const onCommitFiberRoot = jest.fn();
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberRoot,
      onCommitFiberUnmount() {},
    };
    try {
      jest.resetModules();
      React = require('react');
      ReactDOM = require('react-dom');
      ReactDOMClient = require('react-dom/client');
      act = require('internal-test-utils').act;
      root = ReactDOMClient.createRoot(container);
      let setText;
      const Text = () => {
        const [text, _setText] = React.useState(0);
        setText = _setText;
        return <b>{text}</b>;
      };
      await act(() =>
        root.render(
          <React.Activity mode="hidden">
            <Text />
          </React.Activity>,
        ),
      );
      onCommitFiberRoot.mockClear();
      await act(() => {
        ReactDOM.flushSync(() => setText(1));
        expect(onCommitFiberRoot).toHaveBeenCalledTimes(1);
        expect(container.textContent).toBe('0');
      });
      expect(container.textContent).toBe('1');
    } finally {
      if (previousHook === undefined) {
        delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
      } else {
        global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = previousHook;
      }
    }
  });

  // Like a layout with tabs or pages that it keeps.
  it('does not commit the root for a hidden Activity with the same content', async () => {
    const content = [
      <b key="b">hidden</b>,
      <Updated key="u" render={s => s} />,
    ];
    let setCount;
    function Layout({children}) {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <p title={count}>
          <React.Activity mode={count === 4 ? 'visible' : 'hidden'}>
            {children}
          </React.Activity>
        </p>
      );
    }
    await mount(<Layout>{content}</Layout>);
    const hidden = '<b style="display: none;">hidden</b>';
    for (let i = 1; i < 4; i++) {
      await act(() => setCount(i));
      expect(getHTML()).toBe(`<p title="${i}">${hidden}</p>`);
    }
    expect(log).toEqual([]);
    expectNoCommitOfRoot();
    expectNothingPending();
    await act(() => setCount(4));
    expect(getHTML()).toBe('<p title="4"><b style="">hidden</b>0</p>');
  });

  describe('in a hidden Activity', () => {
    let setMode;
    let setVisible;
    function App({children}) {
      const [mode, _setMode] = React.useState('hidden');
      const [visible, _setVisible] = React.useState(0);
      setMode = _setMode;
      setVisible = _setVisible;
      return (
        <>
          <b>{visible}</b>
          <React.Activity mode={mode}>
            <section>{children}</section>
          </React.Activity>
        </>
      );
    }
    const Text = () => <Updated render={state => <i>{state}</i>} />;
    const getText = () => container.querySelector('i').textContent;

    it('puts off an urgent update without rendering twice', async () => {
      await mount(<App>{<Text />}</App>);
      await act(() => {
        ReactDOM.flushSync(() => setState(1));
        expect(getText()).toBe('0');
        expect(log).toEqual([]);
        ReactDOM.flushSync(() => setState(2));
        expect(getText()).toBe('0');
        if (!__DEV__) {
          expectNoCommitOfRoot();
        }
      });
      expect(log).toEqual(['render 2']);
      expect(getText()).toBe('2');
      expectNothingPending();
    });

    it('puts off updates of two priorities together', async () => {
      await mount(<App>{<Text />}</App>);
      await act(() => {
        setState(state => state + 1);
        ReactDOM.flushSync(() => setState(state => state * 10));
        expect(log).toEqual([]);
        ReactDOM.flushSync(() => setMode('visible'));
        expect(getText()).toBe('10');
      });
      expect(getText()).toBe('10');
      expectNothingPending();
    });

    it('has the update if it is shown before that rendered', async () => {
      await mount(<App>{<Text />}</App>);
      await act(() => {
        ReactDOM.flushSync(() => setState(1));
        ReactDOM.flushSync(() => setVisible(1));
        expect(getHTML()).toContain('<b>1</b>');
        expect(getText()).toBe('0');
        ReactDOM.flushSync(() => setMode('visible'));
        expect(getText()).toBe('1');
        expect(container.querySelector('section').style.display).toBe('');
      });
      expect(getText()).toBe('1');
      expectNothingPending();
    });

    it('puts off an update in an Activity inside of another one', async () => {
      await mount(
        <App>
          <React.Activity mode="hidden">
            <Text />
          </React.Activity>
        </App>,
      );
      await act(() => ReactDOM.flushSync(() => setState(1)));
      expect(getText()).toBe('1');
      await act(() => {
        ReactDOM.flushSync(() => setState(2));
        // Only the outer one is shown.
        ReactDOM.flushSync(() => setMode('visible'));
      });
      expect(getText()).toBe('2');
      expectNothingPending();
    });

    it('still renders what is behind a fallback right away', async () => {
      const promise = new Promise(() => {});
      await mount(
        <React.Suspense fallback={<u>Loading</u>}>
          <Updated
            render={state => <i>{state === 1 ? React.use(promise) : state}</i>}
          />
        </React.Suspense>,
      );
      await act(() => ReactDOM.flushSync(() => setState(1)));
      expect(getHTML()).toContain('Loading');
      await act(() => {
        ReactDOM.flushSync(() => setState(2));
        expect(getText()).toBe('2');
        expect(getHTML()).not.toContain('Loading');
      });
      expectNothingPending();
    });

    it('renders a visible component that updates together with a hidden one', async () => {
      await mount(<App>{<Text />}</App>);
      await act(() => {
        ReactDOM.flushSync(() => {
          setVisible(1);
          setState(1);
        });
        expect(getHTML()).toContain('<b>1</b>');
        expect(getText()).toBe('0');
      });
      expect(getText()).toBe('1');
      expectNothingPending();
    });

    it('keeps a transition that waits in the same Activity', async () => {
      let setSibling;
      const Sibling = () => {
        const [value, set] = React.useState(0);
        setSibling = set;
        return <u>{value}</u>;
      };
      await mount(
        <App>
          <Text />
          <Sibling />
        </App>,
      );
      await act(() => {
        React.startTransition(() => {
          setSibling(1);
          setState(state => state + 10);
        });
        ReactDOM.flushSync(() => setState(state => state + 1));
        expect(getText()).toBe('0');
        ReactDOM.flushSync(() => setMode('visible'));
        expect(getText()).toBe('1');
        expect(container.querySelector('u').textContent).toBe('0');
      });
      expect(getText()).toBe('11');
      expect(container.querySelector('u').textContent).toBe('1');
      expectNothingPending();
    });

    it('has the update if an Activity in a hidden one is shown first', async () => {
      let setInnerMode;
      const Inner = () => {
        const [mode, set] = React.useState('hidden');
        setInnerMode = set;
        return (
          <React.Activity mode={mode}>
            <Text />
          </React.Activity>
        );
      };
      await mount(<App>{<Inner />}</App>);
      await act(() => {
        ReactDOM.flushSync(() => setState(1));
        ReactDOM.flushSync(() => setInnerMode('visible'));
        expect(getText()).toBe('0');
        ReactDOM.flushSync(() => setMode('visible'));
        expect(getText()).toBe('1');
      });
      expect(getText()).toBe('1');
      expectNothingPending();
    });
  });

  describe('a component that never mounted', () => {
    // Each time that React tries to mount it, it has another one. A request that started
    // while it rendered can have any of them.
    let setters;

    function Late() {
      const [state, set] = React.useState(0);
      setters.add(set);
      React.useLayoutEffect(() => {
        log.push('layout ' + state);
        return () => log.push('layout cleanup ' + state);
      });
      React.useEffect(() => {
        log.push('passive ' + state);
        return () => log.push('passive cleanup ' + state);
      });
      return 'late ' + state;
    }

    function updateEachAttempt(text) {
      expect(container.textContent).toBe(text);
      for (let i = 1; i < 4; i++) {
        setters.forEach(set => {
          ReactDOM.flushSync(() => set(i));
          expect(container.textContent).toBe(text);
        });
      }
    }

    function createRootThatLogsErrors() {
      setters = new Set();
      const onError = error => log.push(error.message);
      root.unmount();
      root = ReactDOMClient.createRoot(container, {
        onCaughtError() {},
        onRecoverableError: onError,
        onUncaughtError: onError,
      });
    }

    it('is not updated if something next to it threw', async () => {
      class Catch extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          const {error} = this.state;
          return error !== null ? error.message : this.props.children;
        }
      }
      const Next = () => {
        throw new Error('failed');
      };
      createRootThatLogsErrors();
      await act(() =>
        root.render(
          <Catch>
            <Late />
            <Next />
          </Catch>,
        ),
      );
      await act(() => updateEachAttempt('failed'));
      assertConsoleErrorDev([
        "Can't perform a React state update on a component that hasn't mounted yet. " +
          'This indicates that you have a side-effect in your render function that ' +
          'asynchronously tries to update the component. Move this work to useEffect instead.\n' +
          '    in Late (at **)',
      ]);
      expect(container.textContent).toBe('failed');
      expect(log).toEqual([]);
      expectNothingPending();
    });

    it('is not updated if it suspended and something else is shown now', async () => {
      const never = new Promise(() => {});
      const Next = () => React.use(never);
      let setPage;
      const App = () => {
        const [page, set] = React.useState('first');
        setPage = set;
        return (
          <React.Suspense fallback="loading">
            {page === 'first' ? (
              <p>
                <Late />
                <Next />
              </p>
            ) : (
              page
            )}
          </React.Suspense>
        );
      };
      createRootThatLogsErrors();
      await act(() => {
        // Before React tries it again.
        ReactDOM.flushSync(() => root.render(<App />));
        expect(container.textContent).toBe('loading');
        ReactDOM.flushSync(() => setPage('other page'));
        updateEachAttempt('other page');
      });
      expect(container.textContent).toBe('other page');
      expect(log).toEqual([]);
      expectNothingPending();
    });

    it('is updated once it did mount', async () => {
      let resolve;
      const promise = new Promise(r => {
        resolve = r;
      });
      let setMounted;
      const Mounted = () => {
        const [state, set] = React.useState(0);
        setMounted = set;
        return 'late ' + state;
      };
      const Next = () => React.use(promise);
      await mount(
        <React.Suspense fallback="loading">
          <Mounted />
          <Next />
        </React.Suspense>,
      );
      expect(getHTML()).toBe('loading');
      await act(() => resolve(' and data'));
      commitsOfRoot = 0;
      for (let i = 1; i < 4; i++) {
        await act(() => ReactDOM.flushSync(() => setMounted(i)));
        expect(container.textContent).toBe(`late ${i} and data`);
      }
      expectNoCommitOfRoot();
      expectNothingPending();
    });
  });
});

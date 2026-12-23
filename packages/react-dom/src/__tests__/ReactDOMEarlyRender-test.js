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
let assertLog;
let assertConsoleErrorDev;
let getFieldName;
let waitFor;
let waitForAll;

// Components that update together with what's around them: in which order they render, how often,
// and what happens if one of them pauses, waits or fails.
describe('ReactDOMEarlyRender', () => {
  jest.setTimeout(600000);

  let container;
  let root;
  let setApp;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({
      act,
      assertLog,
      assertConsoleErrorDev,
      getFieldName,
      waitFor,
      waitForAll,
    } = require('internal-test-utils'));
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container);
  });

  // Renders what the function returns for a value that `setApp` changes.
  async function mount(render, initial) {
    function App() {
      const [value, setValue] = React.useState(initial);
      setApp = setValue;
      return render(value);
    }
    await act(() => root.render(<App />));
  }

  it('finishes context effects before reusing their updates', async () => {
    const Context = React.createContext(0);
    function Reader({name}) {
      const value = React.useContext(Context);
      React.useEffect(() => {
        Scheduler.log('mount ' + name + value);
        if (name === 'a' && value === 1) {
          setApp(2);
        }
        return () => Scheduler.log('cleanup ' + name + value);
      }, [name, value]);
      return <b>{name + value}</b>;
    }
    const readers = (
      <>
        <Reader name="a" />
        <Reader name="b" />
      </>
    );
    await mount(value => <Context value={value}>{readers}</Context>, 0);
    assertLog(['mount a0', 'mount b0']);
    await act(() => setApp(1));
    assertLog([
      'cleanup a0',
      'cleanup b0',
      'mount a1',
      'mount b1',
      'cleanup a1',
      'cleanup b1',
      'mount a2',
      'mount b2',
    ]);
    expect(container.textContent).toBe('a2b2');
    await act(() => root.unmount());
    assertLog(['cleanup a2', 'cleanup b2']);
  });

  it('applies an update that a class made while it rendered', async () => {
    class Child extends React.Component {
      constructor(props) {
        super(props);
        this.state = {count: 0};
      }
      render() {
        if (this.props.value === 1 && !this.didUpdate) {
          this.didUpdate = true;
          this.setState({count: 5});
        }
        return <b>{this.state.count}</b>;
      }
    }
    const renderChild = value => (
      <div>
        <Child value={value} />
      </div>
    );
    await mount(renderChild, 0);
    await act(() => setApp(1));
    assertConsoleErrorDev([
      'Cannot update during an existing state transition (such as within `render`). ' +
        'Render methods should be a pure function of props and state.\n' +
        '    in renderChild (at **)\n' +
        '    in App (at **)',
    ]);
    expect(container.innerHTML).toBe('<div><b>5</b></div>');
  });

  it('keeps the state of an element that is added many times, in order', async () => {
    let mounted = 0;
    const Icon = () => React.useState(() => mounted++)[0] + ' ';
    const icon = <Icon />;
    const addRows = async count => {
      mounted = 0;
      await mount(
        isOpen => (
          <div>
            <ul>
              {isOpen
                ? Array.from({length: count}, (_, i) => (
                    <li key={i}>
                      {i === count - 1 ? <React.Suspense /> : icon}
                    </li>
                  ))
                : null}
            </ul>
          </div>
        ),
        false,
      );
      // How many fibers these have to look at or move.
      let entries = 0;
      const methods = ['includes', 'indexOf', 'shift'];
      const originals = methods.map(name => Array.prototype[name]);
      methods.forEach((name, i) => {
        // eslint-disable-next-line no-extend-native
        Array.prototype[name] = function (...args) {
          const first = this[0];
          if (
            typeof first === 'object' &&
            first !== null &&
            first[getFieldName(first, 'memoizedProps')]
          ) {
            entries += this.length;
          }
          return originals[i].apply(this, args);
        };
      });
      try {
        await act(() => ReactDOM.flushSync(() => setApp(true)));
      } finally {
        methods.forEach((name, i) => {
          // eslint-disable-next-line no-extend-native
          Array.prototype[name] = originals[i];
        });
      }
      const expected = Array.from({length: count - 1}, (_, i) => i + ' ');
      expect(container.textContent).toBe(expected.join(''));
      expect(mounted).toBe(count - 1);
      await act(() => root.render(null));
      return entries;
    };
    const entries = await addRows(50);
    expect(await addRows(100)).toBeLessThan(entries * 2.5 + 1);
  });

  it.each(['a component', 'an element'])(
    'renders the deferred value of a component that suspended before its boundary began, in %s',
    async parent => {
      const never = new Promise(() => {});
      function Preview({value}) {
        const shown = React.useDeferredValue(value, 'preview');
        return <b>{shown === 'preview' ? React.use(never) : shown}</b>;
      }
      let setValue;
      function Page() {
        const [value, _setValue] = React.useState(0);
        setValue = _setValue;
        const content = (
          <React.Suspense fallback={<i>Loading</i>}>
            <Preview key={value} value={value} />
          </React.Suspense>
        );
        // The component in there renders early if the boundary is in an element.
        return parent === 'an element' ? <div>{content}</div> : content;
      }
      await mount(
        mode => (
          <React.Activity mode={mode}>
            <Page />
          </React.Activity>
        ),
        'visible',
      );
      expect(container.textContent).toBe('0');

      // Nothing renders again behind a fallback that's hidden, so only the deferred
      // render can bring the content.
      await act(() => setApp('hidden'));
      await act(() => setValue(1));
      expect(container.querySelector('b').textContent).toBe('1');
      expect(container.textContent).toBe('1');
    },
  );

  // In a transition that waits for data next to it.
  describe('a component that changed before something suspended', () => {
    let Theme;
    let resolve;
    let setValue;
    // For a ref, an effect or a subscription.
    const log = name => () => {
      Scheduler.log(name);
      return () => Scheduler.log(name + ' cleanup');
    };

    async function changeAndSuspend(renderChild, WaitsIn = React.Fragment) {
      const promise = new Promise(r => (resolve = r));
      const Data = ({value}) => <i>{value === 1 ? React.use(promise) : ''}</i>;
      const Page = () => {
        const [value, _setValue] = React.useState(0);
        setValue = _setValue;
        return (
          <main>
            <div>{renderChild(value)}</div>
            <WaitsIn>
              <Data value={value} />
            </WaitsIn>
          </main>
        );
      };
      const page = <Page />;
      await mount(
        ({theme, isHidden, isRemoved}) => (
          <Theme value={theme}>
            <React.Activity mode={isHidden ? 'hidden' : 'visible'}>
              {isRemoved ? null : page}
            </React.Activity>
          </Theme>
        ),
        {theme: 'light'},
      );
      await act(() => React.startTransition(() => setValue(1)));
      expect(container.querySelector('i').textContent).toBe('');
      await act(() => resolve('!'));
      expect(container.querySelector('i').textContent).toBe('!');
    }

    beforeEach(() => {
      Theme = React.createContext('light');
    });

    it.each([
      'starts to read a context',
      'is added',
      'is added next to a boundary',
      'is an added class',
    ])('gets a context that changes later if it %s', async name => {
      class ThemedClass extends React.Component {
        static contextType = Theme;
        render() {
          return this.context;
        }
      }
      const Themed = ({value}) => (value === 1 ? React.use(Theme) : 'none');
      const ShownBoundary = ({children}) => (
        <React.Suspense fallback="loading">{children}</React.Suspense>
      );
      await changeAndSuspend(
        value =>
          name === 'starts to read a context' ? (
            <Themed value={value} />
          ) : value === 0 ? null : name === 'is an added class' ? (
            <ThemedClass />
          ) : (
            <Themed value={value} />
          ),
        name === 'is added next to a boundary' ? ShownBoundary : React.Fragment,
      );
      expect(container.textContent).toBe('light!');
      await act(() => setApp({theme: 'dark'}));
      expect(container.textContent).toBe('dark!');
    });

    it('cleans up its layout effects and refs when it is hidden', async () => {
      const refs = {panel: log('ref'), button: log('ref of a button')};
      const Panel = () => {
        React.useLayoutEffect(log('layout effect'), []);
        React.useEffect(log('effect'), []);
        return <p ref={refs.panel} />;
      };
      await changeAndSuspend(value => (
        <>
          {value === 1 ? <Panel /> : null}
          <button ref={value === 1 ? refs.button : null} />
        </>
      ));
      assertLog(['ref', 'layout effect', 'ref of a button', 'effect']);
      await act(() => setApp({theme: 'light', isHidden: true}));
      assertLog([
        'layout effect cleanup',
        'ref cleanup',
        'ref of a button cleanup',
        'effect cleanup',
      ]);
    });

    it.each(['is hidden', 'is removed', 'unmounts'])(
      'cleans up its effects when it %s',
      async name => {
        const subscribe = log('subscription');
        const Panel = () => {
          React.useEffect(log('effect'), []);
          return React.useSyncExternalStore(subscribe, () => 'panel');
        };
        await changeAndSuspend(value => (value === 1 ? <Panel /> : null));
        assertLog(['effect', 'subscription']);
        await act(() => {
          if (name === 'is hidden') {
            setApp({theme: 'light', isHidden: true});
          } else if (name === 'is removed') {
            setApp({theme: 'light', isRemoved: true});
          } else {
            root.unmount();
          }
        });
        assertLog(['effect cleanup', 'subscription cleanup']);
      },
    );

    it('calls getSnapshotBeforeUpdate', async () => {
      class List extends React.Component {
        getSnapshotBeforeUpdate() {
          return 'scroll position';
        }
        componentDidUpdate(prevProps, prevState, snapshot) {
          Scheduler.log(snapshot);
        }
        render() {
          return this.props.value;
        }
      }
      await changeAndSuspend(value => <List value={value} />);
      assertLog(['scroll position']);
    });
  });

  // React only goes through it when it compares the children of the element around it, and
  // another component can have rendered in the meantime.
  it.each(['next to a component', 'after data arrived', 'after a pause'])(
    'updates an iterable that reads a context, %s',
    async when => {
      const Theme = React.createContext('light');
      let resolve;
      const promise = new Promise(r => (resolve = r));
      const Other = () => {
        Scheduler.log('other');
        return <i />;
      };
      const Data = ({value}) => <i>{value === 1 ? React.use(promise) : ''}</i>;
      const Themed = ({value}) => {
        const items = {
          *[Symbol.iterator]() {
            yield <b key="1">{value === 1 ? React.use(Theme) : ''}</b>;
          },
        };
        return (
          <div>
            {when === 'after data arrived' ? <Data value={value} /> : <Other />}
            <p>{items}</p>
          </div>
        );
      };
      let setValue;
      const Page = () => {
        const [value, _setValue] = React.useState(0);
        setValue = _setValue;
        return <Themed value={value} />;
      };
      const page = <Page />;
      await mount(theme => <Theme value={theme}>{page}</Theme>, 'light');
      Scheduler.unstable_clearLog();

      if (when === 'after a pause') {
        React.startTransition(() => setValue(1));
        await waitFor(['other']);
        await waitForAll([]);
      } else {
        await act(() => React.startTransition(() => setValue(1)));
        Scheduler.unstable_clearLog();
        await act(() => resolve('data'));
      }
      Scheduler.unstable_clearLog();
      expect(container.querySelector('b').textContent).toBe('light');
      await act(() => setApp('dark'));
      expect(container.querySelector('b').textContent).toBe('dark');
      // Nothing else reads it.
      assertLog([]);
    },
  );

  // It can only be read once, so its component has to create another one.
  it.each(['an element', 'a fragment', 'a nested element', 'a provider'])(
    'updates a generator that reads a context and was added later to %s',
    async place => {
      const Theme = React.createContext('light');
      const Language = React.createContext('en');
      function* getItems() {
        yield <b key="1">{React.use(Theme)}</b>;
        yield <i key="2" />;
      }
      const After = () => {
        Scheduler.log('after');
        return <em>{React.useContext(Language)}</em>;
      };
      let didWarn = false;
      async function test(readsOther, hasAfter, isMemo, waits) {
        let resolve;
        const promise = new Promise(r => (resolve = r));
        const Data = ({isOpen}) => {
          Scheduler.log('data');
          return <s>{isOpen && waits !== 'no' ? React.use(promise) : ''}</s>;
        };
        let setIsOpen;
        const Holder = () => {
          const [isOpen, _setIsOpen] = React.useState(false);
          setIsOpen = _setIsOpen;
          const title = readsOther ? React.useContext(Language) : 'none';
          Scheduler.log('holder');
          let content = null;
          if (isOpen) {
            const items = getItems();
            content =
              place === 'an element' ? (
                <ul>{items}</ul>
              ) : place === 'a fragment' ? (
                <React.Fragment key="1">{items}</React.Fragment>
              ) : place === 'a nested element' ? (
                <div>
                  <p />
                  <ul>{items}</ul>
                </div>
              ) : (
                <Language value="de">{items}</Language>
              );
          }
          return (
            <section title={title}>
              {content}
              {hasAfter ? <After /> : null}
              {waits === 'no' ? null : <Data isOpen={isOpen} />}
            </section>
          );
        };
        const Content = isMemo ? React.memo(Holder) : Holder;
        const page = (
          <React.Suspense fallback="loading">
            <Content />
          </React.Suspense>
        );
        await mount(theme => <Theme value={theme}>{page}</Theme>, 'light');
        Scheduler.unstable_clearLog();

        React.startTransition(() => setIsOpen(true));
        if (waits === 'after a pause') {
          await waitFor(['holder']);
        }
        await act(() => {});
        Scheduler.unstable_clearLog();
        if (!didWarn) {
          didWarn = true;
          assertConsoleErrorDev([
            'Using Iterators as children is unsupported and will likely yield ' +
              'unexpected results because enumerating a generator mutates it. ' +
              'You may convert it to an array with `Array.from()` or the ' +
              '`[...spread]` operator before rendering. You can also use an ' +
              'Iterable that can iterate multiple times over the same items.' +
              (place === 'an element' || place === 'a nested element'
                ? '\n    in ul (at **)'
                : '') +
              '\n    in Holder (at **)',
          ]);
        }
        await act(() => resolve('data'));
        Scheduler.unstable_clearLog();
        const texts = [container.querySelector('b').textContent];
        await act(() => setApp('dark'));
        Scheduler.unstable_clearLog();
        texts.push(container.querySelector('b').textContent);
        await act(() => root.render(null));
        return texts.join();
      }

      const wrong = [];
      for (let i = 0; i < 24; i++) {
        const waits = ['no', 'for data', 'after a pause'][i >> 3];
        const texts = await test(!!(i & 1), !!(i & 2), !!(i & 4), waits);
        if (texts !== 'light,dark') {
          wrong.push(`${i}, waits ${waits}: ${texts}`);
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  it('renders a memo component once if it has a boundary in it', async () => {
    // Every other update is ignored.
    const compare = (prev, next) => next.value % 2 === 1;
    const Parent = React.memo(({value, children}) => {
      Scheduler.log('Parent ' + value);
      return children;
    }, compare);
    const Child = React.memo(({value}) => value, compare);
    await mount(
      value => (
        <div>
          <Parent value={value}>
            <React.Suspense>
              <i>{value}</i>
            </React.Suspense>
            <Child value={value} />
          </Parent>
        </div>
      ),
      0,
    );
    assertLog(['Parent 0']);
    await act(() => setApp(1));
    assertLog([]);
    await act(() => setApp(2));
    assertLog(['Parent 2']);
    expect(container.innerHTML).toBe('<div><i>2</i>2</div>');
  });

  it('calls the comparison of a memo component once', async () => {
    const Row = React.memo(
      ({value}) => value,
      (prev, next) => {
        Scheduler.log(`compare ${prev.value} with ${next.value}`);
        return prev.value === next.value;
      },
    );
    await mount(
      ({value, isLast}) => (
        <div>
          <Row value={value} />
          <p>text</p>
          {/* A list that changes is compared in another way. */}
          {isLast ? <React.Suspense key="last" /> : <u key="other" />}
        </div>
      ),
      {value: 0, isLast: false},
    );
    await act(() => setApp({value: 0, isLast: true}));
    assertLog(['compare 0 with 0']);
    await act(() => setApp({value: 1, isLast: false}));
    assertLog(['compare 0 with 1']);
    expect(container.innerHTML).toBe('<div>1<p>text</p><u></u></div>');
  });

  it('calls the comparison of a memo component inside of another one', async () => {
    const Row = React.memo(
      ({value}) => {
        Scheduler.log(`Row ${value}`);
        return value;
      },
      (prev, next) => prev.value === next.value,
    );
    const List = React.memo(({value, other}) => (
      <div>
        {/* This one has a new function each time, but its comparison ignores it. */}
        <Row value={value} onClick={() => {}} />
        {other}
      </div>
    ));
    await mount(props => <List {...props} />, {value: 0, other: 'a'});
    assertLog(['Row 0']);
    await act(() => setApp({value: 0, other: 'b'}));
    assertLog([]);
    expect(container.innerHTML).toBe('<div>0b</div>');
    await act(() => setApp({value: 1, other: 'b'}));
    assertLog(['Row 1']);
    expect(container.innerHTML).toBe('<div>1b</div>');
  });

  it('calls the comparison of memo components in the order of the page', async () => {
    const Text = ({value}) => {
      Scheduler.log(`Text ${value}`);
      return value;
    };
    const Row = React.memo(
      ({value}) => {
        Scheduler.log(`Row ${value}`);
        return value;
      },
      (prev, next) => {
        Scheduler.log(`compare ${prev.value} with ${next.value}`);
        return prev.value === next.value;
      },
    );
    await mount(
      value => (
        <div>
          <Text value={value} />
          <p>
            <Row value={value} />
          </p>
          <Row value="same" />
          {value === 1 ? <React.Suspense /> : null}
        </div>
      ),
      0,
    );
    assertLog(['Text 0', 'Row 0', 'Row same']);
    await act(() => setApp(1));
    assertLog([
      'Text 1',
      'compare 0 with 1',
      'Row 1',
      'compare same with same',
    ]);
    await act(() => setApp(2));
    assertLog([
      'Text 2',
      'compare 1 with 2',
      'Row 2',
      'compare same with same',
    ]);
    expect(container.innerHTML).toBe('<div>2<p>2</p>same</div>');
  });

  it('warns about the same key in every update', async () => {
    await mount(
      value => (
        <ul>
          {['a', 'b', 'a'].map(key => (
            <li key={key}>{value}</li>
          ))}
        </ul>
      ),
      0,
    );
    const warning =
      'Encountered two children with the same key, `a`. ' +
      'Keys should be unique so that components maintain their identity across updates. ' +
      'Non-unique keys may cause children to be duplicated and/or omitted — ' +
      'the behavior is unsupported and could change in a future version.\n' +
      '    in li (at **)\n' +
      '    in **/ReactDOMEarlyRender-test.js:**:** (at **)\n' +
      '    in Array.map (at **)\n' +
      '    in **/ReactDOMEarlyRender-test.js:**:** (at **)\n' +
      '    in App (at **)';
    assertConsoleErrorDev([warning]);
    await act(() => setApp(1));
    assertConsoleErrorDev([warning]);
    await act(() => setApp(2));
    assertConsoleErrorDev([warning]);
    expect(container.textContent).toBe('222');
  });

  it('updates elements inside of nested components', async () => {
    const Inner = ({value}) => (
      <b title={value}>
        {value}
        <i>same</i>
      </b>
    );
    const Outer = ({value}) => (
      <p>
        <Inner value={value} />
      </p>
    );
    await mount(value => <Outer value={value} />, 'a');
    const inner = container.querySelector('b');
    await act(() => setApp('b'));
    await act(() => setApp('c'));
    expect(container.innerHTML).toBe('<p><b title="c">c<i>same</i></b></p>');
    expect(container.querySelector('b')).toBe(inner);
  });

  it('keeps renders and effect order when a chain adds a boundary', async () => {
    let setCount;
    function Nested({depth, value, ref}) {
      Scheduler.log('render ' + depth);
      React.useLayoutEffect(() => {
        Scheduler.log('layout ' + depth);
      });
      const [count, set] = React.useState(0);
      if (depth === 0) {
        setCount = set;
        const child = <b ref={ref}>{value + count}</b>;
        return value === 2 ? <React.Suspense>{child}</React.Suspense> : child;
      }
      return <Nested depth={depth - 1} value={value} ref={ref} />;
    }
    const refs = [React.createRef(), React.createRef()];
    const log = [
      'render 2',
      'render 1',
      'render 0',
      'layout 0',
      'layout 1',
      'layout 2',
    ];
    await mount(
      value => <Nested depth={2} value={value} ref={refs[value % 2]} />,
      0,
    );
    assertLog(log);
    const first = refs[0].current;
    await act(() => {
      setCount(3);
      setApp(1);
    });
    assertLog(log);
    expect(refs[0].current).toBe(null);
    expect(refs[1].current).toBe(first);
    expect(first.textContent).toBe('4');
    // Add a boundary while preserving the order of the layout effects.
    await act(() => setApp(2));
    assertLog(log);
    expect(refs[1].current).toBe(null);
    expect(refs[0].current.textContent).toBe('5');
  });

  it('renders each component once in a deep chain of children', async () => {
    let renders = 0;
    function Child({depth, value}) {
      renders++;
      return depth === 0 ? (
        <b>{value}</b>
      ) : (
        <Child depth={depth - 1} value={value} />
      );
    }
    await mount(value => <Child depth={125} value={value} />, 'a');
    const first = container.firstChild;
    const values = ['b', 'c'];
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      renders = 0;
      await act(() => setApp(value));
      expect(renders).toBe(126);
      expect(container.firstChild).toBe(first);
      expect(container.textContent).toBe(value);
    }
  });

  it('updates a component that returns something else', async () => {
    const outputs = {
      nothing: null,
      text: 'text',
      number: 1,
      element: <b>element</b>,
      other: <i>other</i>,
      list: [<b key="1">1</b>, <i key="2">2</i>],
      reversed: [<i key="2">2</i>, <b key="1">1</b>],
      fragment: (
        <>
          <b>1</b>
          <i>2</i>
        </>
      ),
      keyed: <React.Fragment key="a">keyed</React.Fragment>,
    };
    const Output = ({name}) => {
      Scheduler.log(name);
      return outputs[name];
    };
    await mount(name => {
      return (
        <div>
          <Output name={name} />
          <u />
        </div>
      );
    }, 'nothing');
    assertLog(['nothing']);
    const names = Object.keys(outputs);
    let current = 'nothing';
    const update = async name => {
      const isSame = name === current;
      current = name;
      await act(() => setApp(name));
      // It's not called again if it turns out to need a fiber.
      assertLog(isSame ? [] : [name]);
      const expected = document.createElement('div');
      const other = ReactDOMClient.createRoot(expected);
      await act(() => other.render(outputs[name]));
      expect(container.innerHTML).toBe(
        '<div>' + expected.innerHTML + '<u></u></div>',
      );
    };
    for (let i = 0; i < names.length; i++) {
      for (let j = 0; j < names.length; j++) {
        await update(names[i]);
        await update(names[j]);
      }
    }
  });

  it('renders a component that starts to use a hook', async () => {
    const Context = React.createContext('default');
    const promise = Promise.resolve('data');
    let setState;
    const hooks = {
      none: () => 'none',
      state: () => {
        const [state, setValue] = React.useState('state');
        setState = setValue;
        return state;
      },
      context: () => React.useContext(Context),
      use: () => React.use(Context),
      promise: () => React.use(promise),
      caught: () => {
        try {
          return React.useContext(Context);
        } catch {
          return 'wrong';
        }
      },
    };
    const expected = {
      none: 'none',
      state: 'state',
      context: 'value',
      use: 'value',
      promise: 'data',
      caught: 'value',
    };
    for (const name in hooks) {
      // One for each, because using different hooks isn't allowed.
      const Component = ({isUsing}) => (
        <b>{isUsing ? hooks[name]() : 'before'}</b>
      );
      await mount(isUsing => {
        return (
          <Context value="value">
            <p>
              <Component isUsing={isUsing} />
            </p>
          </Context>
        );
      }, false);
      expect(container.textContent).toBe('before');
      if (__DEV__ && name !== 'none') {
        // It warns that the hooks changed. That's not what this is about.
        jest.spyOn(console, 'error').mockImplementation(() => {});
      }
      await act(() => setApp(true));
      expect(container.textContent).toBe(expected[name]);
      if (name === 'state') {
        await act(() => setState('changed'));
        expect(container.textContent).toBe('changed');
      }
      if (__DEV__ && name !== 'none') {
        console.error.mockRestore();
      }
      await act(() => root.render(null));
    }
  });

  it('suspends with several promises', async () => {
    const resolvers = {};
    const cache = {};
    const read = name => {
      if (cache[name] === undefined) {
        cache[name] = new Promise(resolve => (resolvers[name] = resolve));
      }
      return React.use(cache[name]);
    };
    const Component = ({names}) => {
      Scheduler.log(names.join(' '));
      return <b>{names.map(read).join(' ')}</b>;
    };
    const change = async callback => {
      await act(callback);
      return Scheduler.unstable_clearLog();
    };
    await mount(names => {
      return (
        <React.Suspense fallback="Loading">
          <p>
            <Component names={names} />
          </p>
        </React.Suspense>
      );
    }, []);
    assertLog(['']);
    // The second time is after the fallback is shown.
    expect(await change(() => setApp(['a']))).toEqual(['a', 'a']);
    expect(container.textContent).toBe('Loading');
    await change(() => resolvers.a('A'));
    expect(container.textContent).toBe('A');
    // The first one is there already, and the others aren't.
    await change(() => setApp(['a', 'b', 'c']));
    expect(container.textContent).toBe('ALoading');
    await change(() => resolvers.b('B'));
    expect(container.textContent).toBe('ALoading');
    await change(() => resolvers.c('C'));
    expect(container.textContent).toBe('A B C');
    expect(await change(() => setApp(['c', 'a']))).toEqual(['c a']);
    expect(container.textContent).toBe('C A');
    // This one doesn't show the fallback. It continues where it stopped, and then
    // each promise has to be the one that was used in that place before.
    cache.d = Promise.resolve('D');
    await change(() => React.startTransition(() => setApp(['a', 'd'])));
    expect(container.textContent).toBe('A D');
  });

  it('shows the error of a component in the nearest boundary', async () => {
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
    const Component = ({value}) => {
      if (value === 'throw') {
        throw new Error('Oops');
      }
      return <b>{value}</b>;
    };
    await mount(value => {
      return (
        <div>
          <Boundary>
            <p>
              <Component value={value} />
            </p>
          </Boundary>
          <p>
            <Component value={value === 'throw' ? 'outside' : value} />
          </p>
        </div>
      );
    }, 'a');
    await act(() => setApp('b'));
    expect(container.textContent).toBe('bb');
    await act(() => setApp('throw'));
    expect(container.textContent).toBe('Oopsoutside');
  });

  it('does not call a memoized component if its props are the same', async () => {
    const Memo = React.memo(({value}) => {
      Scheduler.log('Memo ' + value);
      return <b>{value}</b>;
    });
    const Outer = ({value}) => (
      <p title={value}>
        <Memo value={value > 1 ? 'big' : 'small'} />
      </p>
    );
    await mount(value => <Outer value={value} />, 0);
    assertLog(['Memo small']);
    await act(() => setApp(1));
    assertLog([]);
    await act(() => setApp(2));
    assertLog(['Memo big']);
    await act(() => setApp(3));
    assertLog([]);
    expect(container.innerHTML).toBe('<p title="3"><b>big</b></p>');
  });

  it('keeps the state of a component inside of one without hooks', async () => {
    let setCount;
    const Counter = ({value}) => {
      const [count, setValue] = React.useState(0);
      setCount = setValue;
      return <b>{value + count}</b>;
    };
    const Outer = ({value}) => (
      <p title={value}>
        <Counter value={value} />
      </p>
    );
    await mount(value => <Outer value={value} />, 'a');
    await act(() => setCount(1));
    await act(() => setApp('b'));
    expect(container.innerHTML).toBe('<p title="b"><b>b1</b></p>');
    await act(() => {
      setApp('c');
      setCount(2);
    });
    expect(container.innerHTML).toBe('<p title="c"><b>c2</b></p>');
  });

  it('keeps the state of a component that only updates elements', async () => {
    const set = {};
    const renders = [];
    const Counter = ({name, value}) => {
      const [count, setCount] = React.useState(0);
      const [log, dispatch] = React.useReducer((all, x) => all + x, '');
      const ref = React.useRef(0);
      const memo = React.useMemo(() => ({value}), [value]);
      const callback = React.useCallback(() => value, [value]);
      ref.current++;
      set[name] = {setCount, dispatch};
      renders.push(name);
      return (
        <b title={memo.value}>
          {name}:{count}
          {log}:{callback()}
        </b>
      );
    };
    await mount(value => {
      return (
        <div>
          <Counter name="a" value={value} />
          <p>
            <Counter name="b" value={value} />
          </p>
        </div>
      );
    }, 0);
    const setValue = setApp;
    await act(() => setValue(1));
    // Its queues still work after its state moved.
    await act(() => {
      set.b.setCount(c => c + 1);
      set.b.dispatch('x');
    });
    expect(container.textContent).toBe('a:0:1b:1x:1');
    await act(() => setValue(2));
    await act(() => {
      setValue(3);
      set.a.setCount(c => c + 5);
      set.b.dispatch('y');
    });
    expect(container.textContent).toBe('a:5:3b:1xy:3');
    expect(container.querySelectorAll('b')[1].title).toBe('3');
    // Setting the same state renders it at most once more, before it bails out.
    renders.length = 0;
    await act(() => set.a.setCount(5));
    expect(renders).not.toContain('b');
    expect(renders.length).toBeLessThan(2);
    // An update that isn't in the lanes of a render stays in the queue.
    React.startTransition(() => set.b.setCount(c => c + 10));
    ReactDOM.flushSync(() => setValue(4));
    expect(container.textContent).toBe('a:5:4b:1xy:4');
    await waitForAll([]);
    expect(container.textContent).toBe('a:5:4b:11xy:4');
  });

  it('names the component that updates another one while it renders', async () => {
    let setOther;
    const Other = () => {
      const [count, setCount] = React.useState(0);
      setOther = setCount;
      return count;
    };
    let didUpdate = false;
    const Culprit = ({value}) => {
      if (value === 1 && !didUpdate) {
        didUpdate = true;
        setOther(1);
      }
      return <b>{value}</b>;
    };
    await mount(value => {
      return (
        <div>
          <Other />
          <p>
            <Culprit value={value} />
          </p>
        </div>
      );
    }, 0);
    await act(() => setApp(1));
    assertConsoleErrorDev([
      'Cannot update a component (`Other`) while rendering a different component ' +
        '(`Culprit`). To locate the bad setState() call inside `Culprit`, ' +
        'follow the stack trace as described in ' +
        'https://react.dev/link/setstate-in-render\n' +
        '    in **/ReactDOMEarlyRender-test.js:**:** (at **)\n' +
        '    in App (at **)',
    ]);
    expect(container.textContent).toBe('11');
  });

  it('attaches and detaches inline refs in order', async () => {
    const log = [];
    const ref = name => node => {
      log.push((node === null ? '-' : '+') + name);
    };
    const refWithCleanup = name => () => {
      log.push('+' + name);
      return () => log.push('-' + name);
    };
    class Class extends React.Component {
      render() {
        return <i ref={ref('in class')}>{this.props.value}</i>;
      }
    }
    const Effect = ({value}) => {
      React.useLayoutEffect(() => {
        log.push('layout');
        return () => log.push('cleanup layout');
      }, [value]);
      return value;
    };
    const Forwarded = React.forwardRef(({value}, forwarded) => (
      <u ref={forwarded}>{value}</u>
    ));
    const object = React.createRef();
    await mount(value => {
      return (
        <div ref={ref('div')}>
          <p ref={refWithCleanup('p')}>
            <b ref={ref('b')}>{value}</b>
          </p>
          <Class ref={ref('class')} value={value} />
          <Effect value={value} />
          <Forwarded ref={ref('forwarded')} value={value} />
          <em ref={value % 2 === 0 ? object : ref('em')} />
        </div>
      );
    }, 0);
    const attached = '+b +p +in class +class layout +forwarded' + ' EM +div';
    expect(log.splice(0).join(' ')).toBe(attached.replace(' EM', ''));
    expect(object.current).toBe(container.querySelector('em'));
    for (let i = 1; i < 4; i++) {
      await act(() => setApp(i));
      const isObject = i % 2 === 0;
      expect(log.splice(0).join(' ')).toBe(
        [
          '-b -p -in class -class cleanup layout -forwarded',
          isObject ? '-em' : '',
          '-div',
          attached.replace(' EM', isObject ? '' : ' +em'),
        ]
          .filter(Boolean)
          .join(' '),
      );
      expect(object.current).toBe(
        isObject ? container.querySelector('em') : null,
      );
    }
    await act(() => root.unmount());
    expect(log.sort()).toEqual(
      ['-b', '-class', '-div', '-em', '-forwarded', '-in class', '-p']
        .concat('cleanup layout')
        .sort(),
    );
  });

  it('runs the insertion effect of an added component once it is on the page', async () => {
    document.body.appendChild(container);
    const Added = () => {
      React.useInsertionEffect(() => {
        Scheduler.log(document.querySelector('#added') !== null);
      }, []);
      return <b id="added" />;
    };
    await mount(
      isShown => (
        <div>
          <p>{isShown && <Added />}</p>
        </div>
      ),
      false,
    );
    await act(() => setApp(true));
    assertLog([true]);
    document.body.removeChild(container);
  });

  it('keeps the state and lifecycle of classes', async () => {
    const log = [];
    const instances = {};
    class Counter extends React.Component {
      state = {count: 0, derived: null};
      static getDerivedStateFromProps(props) {
        return {derived: 'd' + props.value};
      }
      render() {
        instances[this.props.name] = this;
        log.push('render ' + this.props.name);
        return (
          <b title={this.state.derived}>
            {this.props.name}
            {this.props.value}
            {this.state.count}
          </b>
        );
      }
    }
    class Pure extends React.PureComponent {
      render() {
        log.push('render pure');
        return <i>{this.props.value}</i>;
      }
    }
    class Updated extends React.Component {
      componentDidUpdate(prevProps) {
        log.push(`updated ${prevProps.value} ${this.props.value}`);
      }
      render() {
        return this.props.value;
      }
    }
    await mount(value => {
      return (
        <div>
          <Counter name="a" value={value} />
          <p>
            <Counter name="b" value={value} />
            <Pure value="same" />
          </p>
          <Updated value={value} />
        </div>
      );
    }, 0);
    log.length = 0;
    await act(() => setApp(1));
    expect(log.splice(0)).toEqual(['render a', 'render b', 'updated 0 1']);
    await act(() => instances.b.setState(s => ({count: s.count + 1})));
    expect(log.splice(0)).toEqual(['render b']);
    await act(() => {
      setApp(2);
      instances.a.setState(s => ({count: s.count + 5}));
    });
    expect(log.splice(0)).toEqual(['render a', 'render b', 'updated 1 2']);
    expect(container.innerHTML).toBe(
      '<div><b title="d2">a25</b><p><b title="d2">b21</b><i>same</i></p>2</div>',
    );
    expect(instances.b.props.value).toBe(2);
  });

  it('runs effects if they have new dependencies', async () => {
    const log = [];
    const Effects = ({value, dependency}) => {
      React.useInsertionEffect(() => {
        log.push('insertion ' + dependency);
        return () => log.push('cleanup insertion ' + dependency);
      }, [dependency]);
      React.useLayoutEffect(() => {
        log.push('layout ' + dependency);
        return () => log.push('cleanup layout ' + dependency);
      }, [dependency]);
      React.useEffect(() => {
        log.push('passive ' + dependency);
        return () => log.push('cleanup passive ' + dependency);
      }, [dependency]);
      return <b>{value}</b>;
    };
    await mount(value => {
      return value === null ? null : (
        <p>
          <Effects value={value} dependency={Math.floor(value / 2)} />
        </p>
      );
    }, 0);
    expect(log.splice(0)).toEqual(['insertion 0', 'layout 0', 'passive 0']);
    await act(() => setApp(1));
    expect(container.textContent).toBe('1');
    expect(log.splice(0)).toEqual([]);
    await act(() => setApp(2));
    expect(container.textContent).toBe('2');
    expect(log.splice(0)).toEqual([
      'cleanup insertion 0',
      'insertion 1',
      'cleanup layout 0',
      'layout 1',
      'cleanup passive 0',
      'passive 1',
    ]);
    await act(() => setApp(3));
    expect(container.textContent).toBe('3');
    expect(log.splice(0)).toEqual([]);
    // The ones from the last render that had some are still there to clean up.
    await act(() => setApp(null));
    expect(log.splice(0)).toEqual([
      'cleanup insertion 1',
      'cleanup layout 1',
      'cleanup passive 1',
    ]);
  });

  it('runs effects in the order of the tree', async () => {
    let seed = 1;
    const random = n => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    let log = [];
    const useEffects = (id, version) => {
      React.useInsertionEffect(() => {
        log.push('insertion ' + id);
        return () => log.push('cleanup insertion ' + id);
      }, [id, version]);
      React.useLayoutEffect(() => {
        log.push('layout ' + id);
        return () => log.push('cleanup layout ' + id);
      }, [id, version]);
      React.useEffect(() => {
        log.push('passive ' + id);
        return () => log.push('cleanup passive ' + id);
      }, [id, version]);
    };
    const Plain = ({id, version, children}) => {
      useEffects(id, version);
      return <b title={version}>{children}</b>;
    };
    const Memoized = React.memo(Plain, () => false);
    const Forwarded = React.forwardRef(({id, version, children}, ref) => {
      useEffects(id, version);
      React.useImperativeHandle(ref, () => id, [id]);
      return children;
    });
    const Reducer = ({id, version, children}) => {
      const [previous, setPrevious] = React.useState(version);
      if (previous !== version) {
        setPrevious(version);
      }
      useEffects(id, version);
      return <i>{children}</i>;
    };
    class NeedsFiber extends React.Component {
      getSnapshotBeforeUpdate() {
        return null;
      }
      componentDidUpdate() {}
      render() {
        return <u title={this.props.version}>{this.props.children}</u>;
      }
    }
    class Class extends React.Component {
      componentDidUpdate(previousProps) {
        if (previousProps.version !== this.props.version) {
          log.push('update ' + this.props.id);
        }
      }
      render() {
        return <em title={this.props.version}>{this.props.children}</em>;
      }
    }
    const types = [
      Plain,
      Memoized,
      Forwarded,
      Reducer,
      Class,
      NeedsFiber,
      'span',
    ];
    let nextId = 0;
    const createNode = depth => ({
      id: nextId++,
      type: types[random(types.length)],
      version: 0,
      children: Array.from({length: depth === 0 ? 0 : random(4)}, () =>
        createNode(depth - 1),
      ),
    });
    const toElement = node =>
      React.createElement(
        node.type,
        typeof node.type === 'string'
          ? {title: node.version}
          : {id: node.id, version: node.version},
        node.children.length === 0
          ? node.version
          : React.createElement(
              React.Fragment,
              null,
              ...node.children.map(toElement),
            ),
      );
    // The ones with effects that changed, with children before their parents.
    const update = (node, changed) => {
      node.children.forEach(child => update(child, changed));
      if (random(2) === 0) {
        node.version++;
        if (typeof node.type !== 'string' && node.type !== NeedsFiber) {
          changed.push({id: node.id, isClass: node.type === Class});
        }
      }
      return changed;
    };
    for (let i = 0; i < 40; i++) {
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
      const tree = {type: 'span', id: nextId++, version: 0, children: []};
      while (tree.children.length < 3) {
        tree.children.push(createNode(3));
      }
      await mount(() => toElement(tree), 0);
      for (let j = 1; j < 5; j++) {
        const changed = update(tree, []);
        log = [];
        await act(() => setApp(j));
        const expected = [];
        const hooks = changed.filter(node => !node.isClass);
        hooks.forEach(({id}) =>
          expected.push(
            'cleanup insertion ' + id,
            'insertion ' + id,
            'cleanup layout ' + id,
          ),
        );
        changed.forEach(({id, isClass}) =>
          expected.push((isClass ? 'update ' : 'layout ') + id),
        );
        hooks.forEach(({id}) => expected.push('cleanup passive ' + id));
        hooks.forEach(({id}) => expected.push('passive ' + id));
        expect(log).toEqual(expected);
      }
      await act(() => root.unmount());
    }
  });

  it('shows the error of an effect in the nearest boundary', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? 'Error: ' + this.state.error.message
          : this.props.children;
      }
    }
    const log = [];
    const phases = ['layout', 'passive', 'cleanup'];
    for (let i = 0; i < phases.length; i++) {
      const phase = phases[i];
      const Effect = ({value}) => {
        const useSomeEffect =
          phase === 'passive' ? React.useEffect : React.useLayoutEffect;
        useSomeEffect(() => {
          if (value === 1 && phase !== 'cleanup') {
            throw new Error(phase);
          }
          return () => {
            log.push('cleanup ' + phase + ' ' + value);
            if (value === 0 && phase === 'cleanup') {
              throw new Error(phase);
            }
          };
        }, [value]);
        return <b>{value}</b>;
      };
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
      await mount(
        value => (
          <div>
            <Boundary>
              <p>
                <Effect value={value} />
              </p>
            </Boundary>
            <i>{value}</i>
          </div>
        ),
        0,
      );
      await act(() => setApp(1));
      expect(container.innerHTML).toBe(
        '<div>Error: ' + phase + '<i>1</i></div>',
      );
      expect(log.splice(0)[0]).toBe('cleanup ' + phase + ' 0');
    }
  });

  it('runs effects that updated while they were hidden once they are shown', async () => {
    const log = [];
    const Effect = ({value}) => {
      React.useLayoutEffect(() => {
        log.push('layout ' + value);
        return () => log.push('cleanup layout ' + value);
      }, [value]);
      React.useEffect(() => {
        log.push('passive ' + value);
        return () => log.push('cleanup passive ' + value);
      }, [value]);
      return <b>{value}</b>;
    };
    await mount(
      ({value, mode}) => (
        <React.Activity mode={mode}>
          <p>
            <Effect value={value} />
          </p>
        </React.Activity>
      ),
      {value: 0, mode: 'visible'},
    );
    expect(log.splice(0)).toEqual(['layout 0', 'passive 0']);
    await act(() => setApp({value: 0, mode: 'hidden'}));
    expect(log.splice(0)).toEqual(['cleanup layout 0', 'cleanup passive 0']);
    await act(() => setApp({value: 1, mode: 'hidden'}));
    await act(() => setApp({value: 2, mode: 'hidden'}));
    expect(log.splice(0)).toEqual([]);
    expect(container.textContent).toBe('2');
    await act(() => setApp({value: 2, mode: 'visible'}));
    expect(log.splice(0)).toEqual(['layout 2', 'passive 2']);
    await act(() => setApp({value: 3, mode: 'visible'}));
    expect(log.splice(0)).toEqual([
      'cleanup layout 2',
      'layout 3',
      'cleanup passive 2',
      'passive 3',
    ]);
  });

  it('calls componentDidUpdate with the previous props and state', async () => {
    const log = [];
    class Class extends React.Component {
      state = {derived: null};
      static getDerivedStateFromProps(props) {
        return {derived: 'derived ' + props.value};
      }
      componentDidUpdate(previousProps, previousState) {
        log.push([
          previousProps.value,
          previousState.derived,
          this.props.value,
          this.state.derived,
          container.textContent,
        ]);
      }
      render() {
        return <b>{this.props.value}</b>;
      }
    }
    const refs = [];
    await mount(
      value => (
        <p>
          <Class
            value={value}
            ref={instance => {
              if (instance !== null) {
                refs.push(log.length);
              }
            }}
          />
        </p>
      ),
      0,
    );
    await act(() => setApp(1));
    await act(() => setApp(2));
    expect(log).toEqual([
      [0, 'derived 0', 1, 'derived 1', '1'],
      [1, 'derived 1', 2, 'derived 2', '2'],
    ]);
    // It's attached after the lifecycle.
    expect(refs).toEqual([0, 1, 2]);
  });

  it('updates effect events before the effects of what is next to it', async () => {
    const log = [];
    const Component = ({value, id}) => {
      const onEvent = React.useEffectEvent(phase =>
        log.push(phase + ' ' + id + value),
      );
      React.useLayoutEffect(() => {
        onEvent('layout');
        return () => onEvent('cleanup');
      }, [value]);
      return <b>{value}</b>;
    };
    await mount(
      value => (
        <p>
          <Component id="a" value={value} />
          <i>
            <Component id="b" value={value} />
          </i>
        </p>
      ),
      0,
    );
    log.length = 0;
    await act(() => setApp(1));
    expect(log).toEqual(['cleanup a1', 'cleanup b1', 'layout a1', 'layout b1']);
  });

  it('adds elements with components inside of them', async () => {
    let calls = 0;
    const Text = ({text}) => {
      calls++;
      return text;
    };
    const Nested = ({value}) => (
      <>
        <i>{value}</i>
        <Text text={'nested' + value} />
      </>
    );
    await mount(
      value => (
        <div>
          {value % 2 === 1 ? (
            <p>
              <Text text={'text' + value} />
              <Nested value={value} />
            </p>
          ) : null}
        </div>
      ),
      0,
    );
    await act(() => setApp(1));
    expect(container.innerHTML).toBe('<div><p>text1<i>1</i>nested1</p></div>');
    // It didn't start over.
    expect(calls).toBe(2);
    await act(() => setApp(2));
    expect(container.innerHTML).toBe('<div></div>');
  });

  it('adds and removes components', async () => {
    const Context = React.createContext('default');
    let update;
    const Child = ({value}) => {
      const [count, setCount] = React.useState(() => {
        Scheduler.log('init');
        return 0;
      });
      update = setCount;
      const context = React.useContext(Context);
      return (
        <b title={React.useMemo(() => value + 1, [value])}>
          {context}
          {count}
        </b>
      );
    };
    const Wrapper = ({value}) => (
      <>
        <i>{value}</i>
        <Child value={value} />
      </>
    );
    await mount(
      ({value, isOpen}) => (
        <Context value={'c' + value}>
          <p>
            {isOpen ? <Wrapper value={value} /> : null}
            <u>{value}</u>
          </p>
        </Context>
      ),
      {value: 0, isOpen: false},
    );
    for (let value = 1; value < 4; value++) {
      await act(() => setApp({value, isOpen: true}));
      assertLog(['init']);
      const html = count =>
        `<p><i>${value}</i><b title="${value + 1}">c${value}${count}</b><u>${value}</u></p>`;
      expect(container.innerHTML).toBe(html(0));
      await act(() => update(5));
      expect(container.innerHTML).toBe(html(5));
      await act(() => setApp({value, isOpen: false}));
      expect(container.innerHTML).toBe(`<p><u>${value}</u></p>`);
    }
  });

  it('calls an added component once', async () => {
    const Plain = ({name, children}) => {
      Scheduler.log(name);
      return <b>{children}</b>;
    };
    const Effect = () => {
      Scheduler.log('Effect');
      React.useEffect(() => {
        Scheduler.log('run');
        return () => Scheduler.log('cleanup');
      }, []);
      const [state] = React.useState('state');
      return state;
    };
    const same = <Plain name="same" />;
    await mount(
      isOpen => (
        <p>
          {isOpen ? (
            <Plain name="outer">
              {same}
              {same}
              <Plain name="inner">
                <Effect />
              </Plain>
              <Plain name="last" />
            </Plain>
          ) : null}
        </p>
      ),
      false,
    );
    await act(() => setApp(true));
    expect(container.innerHTML).toBe(
      '<p><b><b></b><b></b><b>state</b><b></b></b></p>',
    );
    assertLog(['outer', 'same', 'same', 'inner', 'Effect', 'last', 'run']);
    await act(() => setApp(false));
    expect(container.innerHTML).toBe('<p></p>');
    assertLog(['cleanup']);
  });

  it('changes what a component returns next to other nodes', async () => {
    const Toggle = ({show, name}) => (show ? <b title={name}>{name}</b> : null);
    const Switch = ({value}) =>
      value % 3 === 0 ? <i>i</i> : value % 3 === 1 ? 'text' : <u>u</u>;
    const Many = ({value}) => (
      <>
        {value % 2 === 1 ? <Toggle show={true} name="odd" /> : null}
        <Toggle show={value % 4 > 1} name="half" />
        {value > 4 ? 'big' : null}
      </>
    );
    const html = value =>
      '<div>' +
      (value % 2 === 1 ? '<b title="first">first</b>' : '') +
      ['<i>i</i>', 'text', '<u>u</u>'][value % 3] +
      '<p>same</p>' +
      (value % 2 === 1 ? '<b title="odd">odd</b>' : '') +
      (value % 4 > 1 ? '<b title="half">half</b>' : '') +
      (value > 4 ? 'big' : '') +
      (value % 2 === 1 ? '<b title="last">last</b>' : '') +
      '</div>';
    await mount(
      value => (
        <div>
          <Toggle show={value % 2 === 1} name="first" />
          <Switch value={value} />
          <p>same</p>
          <Many value={value} />
          <Toggle show={value % 2 === 1} name="last" />
        </div>
      ),
      0,
    );
    const same = container.querySelector('p');
    const values = [1, 2, 3, 4, 5, 6, 7, 5, 2, 0, 3, 1];
    for (let i = 0; i < values.length; i++) {
      await act(() => setApp(values[i]));
      expect(container.innerHTML).toBe(html(values[i]));
      expect(container.querySelector('p')).toBe(same);
    }
  });

  it('attaches and detaches refs that are added and removed', async () => {
    const log = [];
    const ref = name => node =>
      log.push(name + (node === null ? ' detached' : ' ' + node.nodeName));
    const element = ref('element');
    let mode = 'visible';
    let setMode;
    const Hidden = ({children}) => {
      [mode, setMode] = React.useState('visible');
      return <React.Activity mode={mode}>{children}</React.Activity>;
    };
    await mount(
      value => (
        <Hidden>
          <p>
            <b ref={value % 2 === 1 ? element : null}>{value}</b>
          </p>
        </Hidden>
      ),
      0,
    );
    expect(log.splice(0)).toEqual([]);
    await act(() => setApp(1));
    expect(log.splice(0)).toEqual(['element B']);
    // Everything around it knows that there's one now.
    await act(() => setMode('hidden'));
    expect(log.splice(0)).toEqual(['element detached']);
    await act(() => setMode('visible'));
    expect(log.splice(0)).toEqual(['element B']);
    await act(() => setApp(2));
    expect(log.splice(0)).toEqual(['element detached']);
    await act(() => setApp(3));
    expect(log.splice(0)).toEqual(['element B']);
    await act(() => root.unmount());
    expect(log.splice(0)).toEqual(['element detached']);
  });

  it('keeps updates to a component that updates itself while it renders', async () => {
    let update;
    const Derived = ({value}) => {
      const [previous, setPrevious] = React.useState(value);
      const [count, setCount] = React.useState(0);
      update = setCount;
      if (previous !== value) {
        setPrevious(value);
      }
      return (
        <b title={previous}>
          {value} {count}
        </b>
      );
    };
    await mount(
      value => (
        <p>
          <Derived value={value} />
        </p>
      ),
      0,
    );
    for (let value = 1; value < 5; value++) {
      await act(() => {
        setApp(value);
        update(count => count + 1);
      });
      expect(container.innerHTML).toBe(
        `<p><b title="${value}">${value} ${value * 2 - 1}</b></p>`,
      );
      await act(() => update(count => count + 1));
      expect(container.innerHTML).toBe(
        `<p><b title="${value}">${value} ${value * 2}</b></p>`,
      );
    }
  });

  it('updates through context providers inside of elements', async () => {
    const Context = React.createContext('default');
    let update;
    const Reader = () => {
      const [count, setCount] = React.useState(0);
      update = setCount;
      return (
        <b>
          {React.useContext(Context)} {count}
        </b>
      );
    };
    const Memoized = React.memo(() => <Reader />);
    const same = <Reader />;
    await mount(
      ({outer, inner}) => (
        <Context value={outer}>
          <p>
            <Reader />
            <Context value={inner}>
              <Reader />
              <i>
                <Memoized />
              </i>
              {same}
            </Context>
            <Reader />
          </p>
        </Context>
      ),
      {outer: 0, inner: 0},
    );
    const values = [
      [0, 1],
      [1, 1],
      [2, 2],
      [2, 2],
      [2, 3],
    ];
    for (let i = 0; i < values.length; i++) {
      const [outer, inner] = values[i];
      await act(() => setApp({outer, inner}));
      const read = value => '<b>' + value + ' 0</b>';
      expect(container.innerHTML).toBe(
        '<p>' +
          read(outer) +
          read(inner) +
          '<i>' +
          read(inner) +
          '</i>' +
          read(inner) +
          read(outer) +
          '</p>',
      );
    }
    await act(() => update(1));
    expect(container.querySelector('p').lastChild.textContent).toBe('2 1');
  });

  it('keeps a child and its layout effects across repeated reveals', async () => {
    function Result({data, suffix}) {
      const value = React.use(data);
      const [first] = React.useState(value);
      React.useLayoutEffect(() => {
        Scheduler.log('show ' + value);
        return () => Scheduler.log('hide ' + value);
      }, [value]);
      return <b title={first}>{value + suffix}</b>;
    }
    const values = ['a', 'b', 'c', 'd'];
    let data = Promise.resolve(values[0]);
    await mount(
      props => (
        <React.Suspense fallback={<i>Loading</i>}>
          <Result {...props} />
        </React.Suspense>
      ),
      {data, suffix: ''},
    );
    const result = container.querySelector('b');
    assertLog(['show a']);
    for (let i = 1; i < values.length; i++) {
      let resolve;
      data = new Promise(r => (resolve = r));
      await act(() => setApp({data, suffix: ''}));
      assertLog(['hide ' + values[i - 1]]);
      expect(result.style.display).toBe('none');
      expect(container.querySelector('i').textContent).toBe('Loading');
      await act(() => resolve(values[i]));
      assertLog(['show ' + values[i]]);
      expect(container.querySelector('b')).toBe(result);
      expect(container.querySelector('i')).toBe(null);
      expect(result.title).toBe('a');
      expect(result.textContent).toBe(values[i]);
    }
    await act(() => setApp({data, suffix: '!'}));
    expect(result.textContent).toBe('d!');
    assertLog([]);
  });

  it('shows the fallback of a boundary inside of elements', async () => {
    const promises = new Map();
    const Content = ({value}) => {
      const [first] = React.useState(value);
      if (value === 2) {
        if (!promises.has(value)) {
          let resolve;
          const promise = new Promise(r => (resolve = r));
          promises.set(value, {promise, resolve});
        }
        React.use(promises.get(value).promise);
      }
      return (
        <b title={first}>
          {value}
          {value % 2 === 1 ? <u>odd</u> : null}
        </b>
      );
    };
    await mount(
      value => (
        <p>
          <i>{value}</i>
          <React.Suspense fallback={<s>{'loading ' + value}</s>}>
            <Content value={value} />
          </React.Suspense>
        </p>
      ),
      0,
    );
    expect(container.innerHTML).toBe('<p><i>0</i><b title="0">0</b></p>');
    await act(() => setApp(1));
    expect(container.innerHTML).toBe(
      '<p><i>1</i><b title="0">1<u>odd</u></b></p>',
    );
    await act(() => setApp(2));
    expect(container.querySelector('i').textContent).toBe('2');
    expect(container.querySelector('s').textContent).toBe('loading 2');
    expect(container.querySelector('b').style.display).toBe('none');
    await act(() => promises.get(2).resolve());
    expect(container.innerHTML).toBe(
      '<p><i>2</i><b title="0" style="">2</b></p>',
    );
    await act(() => setApp(3));
    expect(container.innerHTML).toBe(
      '<p><i>3</i><b title="0" style="">3<u>odd</u></b></p>',
    );
  });

  // An element with a key can have moved, so adding or removing it always takes the normal
  // way. The effects and the page have to be the same as without keys.
  it('updates through Activity inside of elements', async () => {
    const Row = ({name, value}) => {
      Scheduler.log(name + value);
      React.useLayoutEffect(() => {
        Scheduler.log(`mount ${name}`);
        return () => Scheduler.log(`unmount ${name}`);
      }, [name]);
      return <b>{name + value}</b>;
    };
    await mount(
      ({value, mode}) => (
        <div title={value}>
          <Row name="before" value={value} />
          <p>
            <React.Activity mode={mode}>
              <i>
                <Row name="inside" value={value} />
              </i>
              {value > 1 && <u>added</u>}
            </React.Activity>
          </p>
        </div>
      ),
      {value: 0, mode: 'visible'},
    );
    assertLog(['before0', 'inside0', 'mount before', 'mount inside']);
    const inside = container.querySelector('i');

    // Nothing in it needs a fiber.
    const update = async (value, mode) => {
      await act(() => setApp({value, mode}));
      expect(container.querySelector('i')).toBe(inside);
      return container.querySelector('p').innerHTML;
    };
    expect(await update(1, 'visible')).toBe('<i><b>inside1</b></i>');
    assertLog(['before1', 'inside1']);
    expect(await update(2, undefined)).toBe(
      '<i><b>inside2</b></i><u>added</u>',
    );
    assertLog(['before2', 'inside2']);

    // It hides first, and renders what's in it later.
    expect(await update(3, 'hidden')).toBe(
      '<i style="display: none;"><b>inside3</b></i>' +
        '<u style="display: none;">added</u>',
    );
    assertLog(['before3', 'unmount inside', 'inside3']);
    expect(await update(4, 'visible')).toBe(
      '<i style=""><b>inside4</b></i><u style="">added</u>',
    );
    assertLog(['before4', 'inside4', 'mount inside']);
    expect(await update(1, 'visible')).toBe('<i style=""><b>inside1</b></i>');
    assertLog(['before1', 'inside1']);
  });

  it('adds and removes components with effects in the same order as with keys', async () => {
    let log = [];
    const useEffects = (id, version) => {
      React.useInsertionEffect(() => {
        log.push('insertion ' + id);
        return () => log.push('cleanup insertion ' + id);
      }, [version]);
      React.useLayoutEffect(() => {
        log.push('layout ' + id);
        return () => log.push('cleanup layout ' + id);
      }, [version]);
      React.useEffect(() => {
        log.push('passive ' + id);
        return () => log.push('cleanup passive ' + id);
      }, [version]);
    };
    const Effects = ({id, version, children}) => {
      log.push('render ' + id);
      useEffects(id, version);
      return <b title={version}>{children}</b>;
    };
    const Memoized = React.memo(Effects);
    const Forwarded = React.forwardRef(({id, version, children}, ref) => {
      log.push('render ' + id);
      useEffects(id, version);
      return children;
    });
    const Plain = ({id, version, children}) => {
      log.push('render ' + id);
      return children;
    };
    class Class extends React.Component {
      componentDidMount() {
        log.push('mount ' + this.props.id);
      }
      componentDidUpdate() {
        log.push('update ' + this.props.id);
      }
      componentWillUnmount() {
        log.push('unmount ' + this.props.id);
      }
      render() {
        log.push('render ' + this.props.id);
        return <u>{this.props.children}</u>;
      }
    }
    const types = [Effects, Memoized, Forwarded, Plain, Class, 'i', 'i'];
    const refs = new Map();
    const getRef = id => {
      if (!refs.has(id)) {
        refs.set(id, node =>
          log.push((node === null ? 'detach ' : 'attach ') + id),
        );
      }
      return refs.get(id);
    };
    const run = async (seed, withKeys) => {
      const random = n => {
        seed = (seed * 48271) % 2147483647;
        return seed % n;
      };
      let nextId = 0;
      const createNode = depth => ({
        id: nextId++,
        type: types[random(types.length)],
        hasRef: random(3) === 0,
        isVisible: random(3) !== 0,
        version: 0,
        children: Array.from({length: depth === 0 ? 0 : random(4)}, () =>
          createNode(depth - 1),
        ),
      });
      const toElement = (node, index) => {
        if (!node.isVisible) {
          return null;
        }
        const {type, id, version} = node;
        const props =
          type === 'i'
            ? {title: version, ref: node.hasRef ? getRef(id) : undefined}
            : type === Class && node.hasRef
              ? {id, version, ref: getRef(id)}
              : {id, version};
        if (withKeys) {
          props.key = index;
        }
        const children = node.children.map(toElement);
        // Without an array around them, they don't need keys.
        return React.createElement(
          type,
          props,
          React.createElement('s', {title: id}, ...children, 'x'),
        );
      };
      const update = node => {
        if (random(4) === 0) {
          node.isVisible = !node.isVisible;
        }
        if (random(3) === 0) {
          node.version++;
        }
        node.children.forEach(update);
      };
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
      const nodes = [createNode(3), createNode(3), createNode(3)];
      const results = [];
      log = [];
      const app = () =>
        React.createElement('div', null, ...nodes.map(toElement));
      await mount(app, 0);
      for (let i = 1; i < 8; i++) {
        nodes.forEach(update);
        await act(() => setApp(i));
        results.push(container.innerHTML, log);
        log = [];
      }
      await act(() => root.unmount());
      results.push(log);
      return results;
    };
    for (let seed = 1; seed <= 40; seed++) {
      const expected = await run(seed, true);
      expect(await run(seed, false)).toEqual(expected);
    }
  });

  it('can pause while it adds components', async () => {
    const Item = ({index}) => {
      Scheduler.log(index);
      return <b>{index}</b>;
    };
    const Page = () => (
      <div>
        {[0, 1, 2, 3].map(index => (
          <Item key={index} index={index} />
        ))}
      </div>
    );
    await mount(isOpen => <main>{isOpen ? <Page /> : null}</main>, false);
    React.startTransition(() => setApp(true));
    await waitFor([0, 1]);
    expect(container.innerHTML).toBe('<main></main>');
    await waitForAll([2, 3]);
    expect(container.textContent).toBe('0123');
  });

  it('reads contexts and stores', async () => {
    const Context = React.createContext('default');
    let data = 'store 0';
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const Reader = ({value}) => {
      const context = React.useContext(Context);
      const stored = React.useSyncExternalStore(subscribe, () => data);
      return <b>{[value, context, stored].join()}</b>;
    };
    let setContext;
    const Provider = ({children}) => {
      const [context, _setContext] = React.useState('context 0');
      setContext = _setContext;
      return <Context value={context}>{children}</Context>;
    };
    await mount(value => {
      return (
        <Provider>
          <p>
            <Reader value={value} />
          </p>
        </Provider>
      );
    }, 0);
    for (let i = 0; i < 2; i++) {
      const isTransition = i === 1;
      const update = callback =>
        act(() =>
          isTransition ? React.startTransition(callback) : callback(),
        );
      await update(() => setApp(isTransition ? 2 : 1));
      const value = isTransition ? 2 : 1;
      expect(container.textContent).toContain(value + ',');
      await update(() => setContext('context ' + value));
      expect(container.textContent).toContain(',context ' + value);
      await act(() => {
        data = 'store ' + value;
        listeners.forEach(listener => listener());
      });
      expect(container.textContent).toBe(
        `${value},context ${value},store ${value}`,
      );
    }
    await act(() => root.unmount());
    expect(listeners.size).toBe(0);
  });

  it('keeps what the React Compiler memoized', async () => {
    const {c: useMemoCache} = require('react/compiler-runtime');
    let created = 0;
    const Compiled = ({value, same}) => {
      const cache = useMemoCache(2);
      let child;
      if (cache[0] !== same) {
        created++;
        child = <i>{same}</i>;
        cache[0] = same;
        cache[1] = child;
      } else {
        child = cache[1];
      }
      return (
        <b>
          {value}
          {child}
        </b>
      );
    };
    await mount(value => {
      return (
        <p>
          <Compiled value={value} same="same" />
        </p>
      );
    }, 0);
    for (let i = 1; i < 4; i++) {
      await act(() => setApp(i));
      expect(container.textContent).toBe(i + 'same');
    }
    expect(created).toBe(1);
  });

  it('can pause between components', async () => {
    const Row = ({value, index}) => {
      Scheduler.log(value + index);
      return <b>{value + index}</b>;
    };
    await mount(value => {
      return (
        <p>
          {[0, 1, 2, 3, 4].map(index => (
            <Row key={index} index={index} value={value} />
          ))}
        </p>
      );
    }, 'a');
    assertLog(['a0', 'a1', 'a2', 'a3', 'a4']);
    React.startTransition(() => setApp('b'));
    await waitFor(['b0', 'b1']);
    expect(container.textContent).toBe('a0a1a2a3a4');
    // The ones before the pause aren't called again.
    await waitForAll(['b2', 'b3', 'b4']);
    expect(container.textContent).toBe('b0b1b2b3b4');
  });

  it('pauses between nested components without repeating their renders', async () => {
    function Nested({depth, value}) {
      Scheduler.log(value + depth);
      return depth === 0 ? (
        <b>{value}</b>
      ) : (
        <Nested depth={depth - 1} value={value} />
      );
    }
    await mount(value => <Nested depth={3} value={value} />, 'a');
    assertLog(['a3', 'a2', 'a1', 'a0']);
    React.startTransition(() => setApp('b'));
    await waitFor(['b3', 'b2']);
    expect(container.textContent).toBe('a');
    await waitForAll(['b1', 'b0']);
    expect(container.textContent).toBe('b');
  });

  it('keeps paused context readers separate from work on another root', async () => {
    const Context = React.createContext('default');
    const other = document.createElement('div');
    const otherRoot = ReactDOMClient.createRoot(other);
    const Reader = ({name}) => {
      const label = React.useContext(Context) + name;
      Scheduler.log(label);
      return <b>{label}</b>;
    };
    const readers = (
      <>
        <Reader name="1" />
        <Reader name="2" />
        <Reader name="3" />
      </>
    );
    const page = value => <Context value={value}>{readers}</Context>;
    await mount(page, 'a');
    assertLog(['a1', 'a2', 'a3']);
    await act(() => setApp('b'));
    assertLog(['b1', 'b2', 'b3']);

    React.startTransition(() => setApp('c'));
    await waitFor(['c1']);
    const labels = ['x', 'y', 'z'];
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i];
      ReactDOM.flushSync(() => otherRoot.render(page(label)));
      assertLog([label + '1', label + '2', label + '3']);
      expect(other.textContent).toBe(label + '1' + label + '2' + label + '3');
    }
    expect(container.textContent).toBe('b1b2b3');
    await waitForAll(['c2', 'c3']);
    expect(container.textContent).toBe('c1c2c3');
    expect(other.textContent).toBe('z1z2z3');
    await act(() => otherRoot.unmount());
  });

  it.each([3, 250])(
    'pauses in a chain of depth %i without repeating renders',
    async chainDepth => {
      function Nested({depth, value}) {
        Scheduler.log(value + depth);
        return depth === 0 ? (
          <b>{value}</b>
        ) : (
          <Nested depth={depth - 1} value={value} />
        );
      }
      const values = value =>
        Array.from(
          {length: chainDepth + 1},
          (_, i) => value + (chainDepth - i),
        );
      await mount(value => <Nested depth={chainDepth} value={value} />, 'a');
      assertLog(values('a'));
      const node = container.firstChild;
      const next = values('b');
      // Pause the longer chain past the limit for recursive comparisons.
      const pause = Math.ceil(chainDepth / 2);
      React.startTransition(() => setApp('b'));
      await waitFor(next.slice(0, pause));
      expect(container.textContent).toBe('a');
      await waitForAll(next.slice(pause));
      expect(container.firstChild).toBe(node);
      expect(container.textContent).toBe('b');
    },
  );

  it('commits a long chain and preserves the leaf across a fallback', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    const events = [];
    function Leaf({value}) {
      React.useLayoutEffect(() => {
        events.push('show ' + value);
        return () => events.push('hide ' + value);
      }, [value]);
      React.useEffect(() => {
        events.push('mount');
        return () => events.push('unmount');
      }, []);
      if (value === 'b') {
        React.use(data);
      }
      return <b>{value}</b>;
    }
    function Link({remaining, value}) {
      return remaining === 0 ? (
        <Leaf value={value} />
      ) : (
        <Link remaining={remaining - 1} value={value} />
      );
    }
    // Profiling visits each component to record its duration.
    const depth = gate(flags => flags.enableProfilerTimer) ? 100 : 2800;
    await mount(
      value => (
        <React.Suspense fallback={<i>waiting</i>}>
          <Link remaining={depth} value={value} />
        </React.Suspense>
      ),
      'a',
    );
    const node = container.firstChild;
    expect(node.textContent).toBe('a');
    await act(() => ReactDOM.flushSync(() => setApp('b')));
    expect(container.querySelector('i').textContent).toBe('waiting');
    expect(node.style.display).toBe('none');
    await act(() => resolve());
    expect(container.firstChild).toBe(node);
    expect(container.textContent).toBe('b');
    await act(() => setApp('c'));
    expect(container.firstChild).toBe(node);
    expect(node.textContent).toBe('c');
    await act(() => root.unmount());
    expect(container.firstChild).toBe(null);
    expect(events).toEqual([
      'show a',
      'mount',
      'hide a',
      'show b',
      'hide b',
      'show c',
      'hide c',
      'unmount',
    ]);
  });

  it('continues a paused render after a component in it was removed', async () => {
    let setRows;
    const Row = ({value}) => {
      const [state, setState] = React.useState('');
      return (
        <li>
          <b>{value + state}</b>
          <i onClick={setState} />
        </li>
      );
    };
    const Rows = React.memo(({value}) => {
      const [rows, _setRows] = React.useState(['a', 'b']);
      setRows = _setRows;
      return rows.map(row => <Row key={row} value={row + value} />);
    });
    const Later = () => {
      Scheduler.log('Later');
      return null;
    };
    await mount(
      value => (
        <>
          <div>
            <ul>
              <Rows value={value} />
            </ul>
          </div>
          <Later />
          <Later />
        </>
      ),
      0,
    );
    assertLog(['Later', 'Later']);
    React.startTransition(() => setApp(1));
    await waitFor(['Later']);
    ReactDOM.flushSync(() => setRows(['b']));
    assertLog([]);
    expect(container.textContent).toBe('b0');
    await waitForAll(['Later']);
    expect(container.textContent).toBe('b1');
  });

  it('attaches the next ref of an element after something in it was updated', async () => {
    let setChild;
    const Child = () => {
      const [state, setState] = React.useState(0);
      setChild = setState;
      return <b>{state}</b>;
    };
    const Later = () => {
      Scheduler.log('Later');
      return null;
    };
    await mount(
      value => (
        <>
          <div
            title={value}
            ref={node => {
              Scheduler.log((node ? 'attach ' : 'detach ') + value);
            }}>
            <Child />
          </div>
          <Later />
          <Later />
        </>
      ),
      0,
    );
    assertLog(['Later', 'Later', 'attach 0']);
    React.startTransition(() => setApp(1));
    await waitFor(['Later']);
    ReactDOM.flushSync(() => setChild(1));
    assertLog([]);
    await waitForAll(['Later', 'detach 0', 'attach 1']);
    expect(container.innerHTML).toBe('<div title="1"><b>1</b></div>');
  });

  it('continues with the next props if another transition updated something inside', async () => {
    let setInner;
    let setShared;
    let setUrgent;
    const Inner = () => {
      const [state, setState] = React.useState(0);
      setInner = setState;
      return <i>{state}</i>;
    };
    // The transition that waits removes what the other one updates.
    const Outer = ({value}) => (
      <b title={value}>
        {value === 0 ? (
          <p>
            <Inner />
          </p>
        ) : null}
        <s>{value}</s>
      </b>
    );
    // Both transitions update this, so they have to commit together.
    const Shared = () => {
      const [state, setState] = React.useState(0);
      setShared = setState;
      return <u>{state}</u>;
    };
    const Urgent = () => {
      const [state, setState] = React.useState(0);
      setUrgent = setState;
      return <em>{state}</em>;
    };
    let resolve;
    const promise = new Promise(r => (resolve = r));
    const Data = ({value}) => {
      if (value === 1) {
        React.use(promise);
      }
      return null;
    };
    const Page = ({value}) => (
      <>
        <Outer value={value} />
        <Shared />
      </>
    );
    await mount(
      value => (
        <>
          <Page value={value} />
          <Urgent />
          <Data value={value} />
        </>
      ),
      0,
    );
    await act(() => {
      React.startTransition(() => {
        setApp(1);
        setShared(1);
      });
    });
    await act(() => {
      React.startTransition(() => {
        setInner(1);
        setShared(2);
      });
    });
    await act(() => setUrgent(1));
    expect(container.innerHTML).toBe(
      '<b title="0"><p><i>0</i></p><s>0</s></b><u>0</u><em>1</em>',
    );
    await act(() => resolve());
    expect(container.innerHTML).toBe(
      '<b title="1"><s>1</s></b><u>2</u><em>1</em>',
    );
  });

  // Two transitions that have to commit together, because both update `Shared`. The first
  // one waits for data, and the second one updates `Inner`, which the first one rendered
  // around already.
  async function updateInsideOfWaitingTransition(renderPage, expected) {
    let setInner;
    let setShared;
    const Inner = () => {
      const [state, setState] = React.useState(0);
      setInner = setState;
      return <i>{state}</i>;
    };
    const Shared = ({renderMore}) => {
      const [state, setState] = React.useState(0);
      setShared = setState;
      React.useLayoutEffect(() => {
        Scheduler.log('commit ' + container.textContent);
      }, [state]);
      return (
        <>
          <u>{state}</u>
          {renderMore && renderMore(state)}
        </>
      );
    };
    let resolve;
    const promise = new Promise(r => (resolve = r));
    const Data = ({value}) => {
      if (value === 1) {
        React.use(promise);
      }
      return null;
    };
    const Page = ({value}) => renderPage({value, Inner, Shared, Data});
    await mount(value => <Page value={value} />, 0);
    assertLog(['commit 000']);
    await act(() => {
      React.startTransition(() => {
        setApp(1);
        setShared(1);
      });
    });
    await act(() => {
      React.startTransition(() => {
        setInner(1);
        setShared(2);
      });
    });
    assertLog([]);
    await act(() => resolve());
    assertLog(['commit ' + expected]);
  }

  it('commits an update inside of a component that renders the same together with its transition', async () => {
    let Outer = null;
    await updateInsideOfWaitingTransition(({value, Inner, Shared, Data}) => {
      Outer =
        Outer ||
        class extends React.PureComponent {
          render() {
            return (
              <p>
                <Inner />
              </p>
            );
          }
        };
      return (
        <>
          <b title={value}>
            <s>{value}</s>
            <Outer />
          </b>
          <Shared />
          <Data value={value} />
        </>
      );
    }, '112');
  });

  it('commits an update inside of a boundary that suspended together with its transition', async () => {
    let Outer = null;
    await updateInsideOfWaitingTransition(({value, Inner, Shared, Data}) => {
      Outer =
        Outer ||
        (props => (
          <p>
            <s>{props.value}</s>
            <Inner />
          </p>
        ));
      return (
        <>
          <Shared
            renderMore={state =>
              // If a new boundary suspends first, what's next to `Data` below is left
              // for later.
              state === 2 && (
                <React.Suspense fallback="loading">
                  <Data value={1} />
                </React.Suspense>
              )
            }
          />
          <React.Suspense fallback="loading">
            <Data value={value} />
            <Outer value={value} />
          </React.Suspense>
        </>
      );
    }, '211');
  });

  it('continues to add portals and other nodes with their own instance', async () => {
    const recovered = [];
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container, {
      onRecoverableError: error => recovered.push(error.cause || error),
    });
    const portalContainer = document.createElement('div');
    const Transition = React.ViewTransition || React.Fragment;
    let setUrgent;
    const Urgent = () => {
      const [state, setState] = React.useState(0);
      setUrgent = setState;
      return <b>{state}</b>;
    };
    const Later = ({name}) => {
      Scheduler.log(name);
      return null;
    };
    const onRender = jest.fn();
    await mount(
      isShown => (
        <>
          <Urgent />
          {isShown && <Later key="1" name="first" />}
          {isShown && <Later key="2" name="second" />}
          {isShown &&
            ReactDOM.createPortal(<i>portal</i>, portalContainer, 'portal')}
          {isShown && (
            <React.Profiler key="3" id="profiler" onRender={onRender}>
              <i>profiler</i>
            </React.Profiler>
          )}
          {isShown && (
            <Transition key="4">
              <i>transition</i>
            </Transition>
          )}
        </>
      ),
      false,
    );
    React.startTransition(() => setApp(true));
    await waitFor(['first']);
    ReactDOM.flushSync(() => setUrgent(1));
    expect(container.innerHTML).toBe('<b>1</b>');
    await waitForAll(['second']);
    expect(recovered).toEqual([]);
    expect(portalContainer.innerHTML).toBe('<i>portal</i>');
    expect(container.textContent).toBe('1profilertransition');
  });

  it('does not call a component again because of one next to it', async () => {
    const Named = ({name}) => {
      Scheduler.log(name);
      return <b>{name}</b>;
    };
    const Changing = ({value}) => {
      Scheduler.log('Changing');
      return value % 2 === 0 ? <i>{value}</i> : <u>{value}</u>;
    };
    await mount(value => {
      return (
        <div>
          <p>
            <Named name={'first' + value} />
            <Named name={'second' + value} />
            <Changing value={value} />
          </p>
          <Named name={'last' + value} />
        </div>
      );
    }, 0);
    assertLog(['first0', 'second0', 'Changing', 'last0']);
    for (let i = 1; i < 4; i++) {
      await act(() => setApp(i));
      // The order may be different, but it's once for each.
      expect(Scheduler.unstable_clearLog().sort()).toEqual(
        ['Changing', 'first' + i, 'last' + i, 'second' + i].sort(),
      );
      expect(container.textContent).toBe(`first${i}second${i}${i}last${i}`);
    }
  });

  it('does not call a component again if the children around it moved', async () => {
    const Named = ({name}) => {
      Scheduler.log(name);
      return <b>{name}</b>;
    };
    await mount(value => {
      return (
        <p>
          <Named name={'first' + value} />
          {value % 2 === 0 ? <i /> : null}
          <Named name={'last' + value} />
        </p>
      );
    }, 0);
    assertLog(['first0', 'last0']);
    await act(() => setApp(1));
    assertLog(['first1', 'last1']);
    await act(() => setApp(2));
    assertLog(['first2', 'last2']);
    expect(container.innerHTML).toBe('<p><b>first2</b><i></i><b>last2</b></p>');
  });

  describe('a component that had nothing to keep', () => {
    let resolve;
    let promise;
    let Theme;
    // What it starts to do when the value is 1. The others stay as simple as they are.
    const changes = {
      'uses state': () => React.useState('state')[0],
      'uses an effect': () => {
        React.useLayoutEffect(() => {
          Scheduler.log('effect');
          return () => Scheduler.log('cleanup');
        }, []);
        return 'effect';
      },
      'reads a context': () => React.use(Theme),
      suspends: () => React.use(promise),
      throws: () => {
        throw new Error('error');
      },
      'renders itself again': () => {
        const [count, setCount] = React.useState(0);
        if (count < 2) {
          setCount(count + 1);
        }
        return 'count ' + count;
      },
    };

    it.each([
      ['uses state', 'state', []],
      ['uses an effect', 'effect', ['effect']],
      ['reads a context', 'light', []],
      ['suspends', 'data', []],
      ['throws', null, []],
      ['renders itself again', 'count 2', []],
    ])('is right if it %s', async (name, content, effects) => {
      promise = new Promise(r => (resolve = r));
      Theme = React.createContext('light');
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
      const Simple = ({value}) => <b title={value} />;
      const Changing = ({value}) => (
        <p>{value === 1 ? changes[name]() : 'none'}</p>
      );
      let setTheme;
      function Themed({children}) {
        const [theme, set] = React.useState('light');
        setTheme = set;
        return <Theme value={theme}>{children}</Theme>;
      }
      const Content = () => {
        const [value, setValue] = React.useState(0);
        setApp = setValue;
        return (
          <Catch>
            <React.Suspense fallback="loading">
              <Simple value={value} />
              <Changing value={value} />
              <Simple value={value} />
            </React.Suspense>
          </Catch>
        );
      };
      const content0 = <Content />;
      root.unmount();
      root = ReactDOMClient.createRoot(container, {onCaughtError() {}});
      await act(() => root.render(<Themed>{content0}</Themed>));
      expect(container.innerHTML).toBe(
        '<b title="0"></b><p>none</p><b title="0"></b>',
      );
      await act(() => setApp(1));
      if (name === 'uses an effect') {
        assertConsoleErrorDev([
          'React has detected a change in the order of Hooks called by Changing. ' +
            'This will lead to bugs and errors if not fixed. For more information, ' +
            'read the Rules of Hooks: https://react.dev/link/rules-of-hooks\n\n' +
            '   Previous render            Next render\n' +
            '   ------------------------------------------------------\n' +
            '1. undefined                  useLayoutEffect\n' +
            '   ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^\n' +
            '\n    in Content (at **)',
        ]);
      }
      if (name === 'suspends') {
        expect(container.lastChild.textContent).toBe('loading');
        await act(() => resolve('data'));
        container.querySelectorAll('*').forEach(node => {
          node.removeAttribute('style');
        });
      }
      assertLog(effects);
      expect(container.innerHTML).toBe(
        content === null
          ? 'error'
          : `<b title="1"></b><p>${content}</p><b title="1"></b>`,
      );
      if (name === 'reads a context') {
        await act(() => setTheme('dark'));
        expect(container.querySelector('p').textContent).toBe('dark');
      }
    });

    // React only does these when it compares what the component returned.
    it.each(['an iterable', 'a comparison'])(
      'is right if %s that it returned reads a context',
      async name => {
        Theme = React.createContext('light');
        const Row = React.memo(
          ({value}) => <i>{value}</i>,
          () => {
            Scheduler.log('compare ' + React.use(Theme));
            return false;
          },
        );
        const Changing = ({value}) => {
          const items = {
            *[Symbol.iterator]() {
              yield <b key="1">{value === 1 ? React.use(Theme) : 'none'}</b>;
            },
          };
          return (
            <p>{name === 'an iterable' ? items : <Row value={value} />}</p>
          );
        };
        const Content = () => {
          const [value, setValue] = React.useState(0);
          setApp = setValue;
          return (
            <div>
              <Changing value={value} />
            </div>
          );
        };
        const content = <Content />;
        let setTheme;
        await mount(theme => {
          setTheme = setApp;
          return <Theme value={theme}>{content}</Theme>;
        }, 'light');
        await act(() => setApp(1));
        const isIterable = name === 'an iterable';
        assertLog(isIterable ? [] : ['compare light']);
        expect(container.textContent).toBe(isIterable ? 'light' : '1');
        await act(() => setTheme('dark'));
        assertLog(isIterable ? [] : ['compare dark']);
        expect(container.textContent).toBe(isIterable ? 'dark' : '1');
      },
    );

    it('shows the right content if a comparison that it returned decides by a context', async () => {
      Theme = React.createContext('light');
      const Row = React.memo(
        ({value}) => <b>{value}</b>,
        () => React.use(Theme) === 'light',
      );
      const Changing = ({value}) => (
        <p>
          <Row value={value} />
        </p>
      );
      const Content = () => {
        const [value, setValue] = React.useState(0);
        setApp = setValue;
        return (
          <div>
            <Changing value={value} />
          </div>
        );
      };
      const content = <Content />;
      let setTheme;
      await mount(theme => {
        setTheme = setApp;
        return <Theme value={theme}>{content}</Theme>;
      }, 'light');
      await act(() => setApp(1));
      expect(container.textContent).toBe('0');
      await act(() => setTheme('dark'));
      expect(container.textContent).toBe('1');
    });

    it('keeps what it returned if it moves', async () => {
      const Row = ({id, value}) => {
        Scheduler.log(id + value);
        return <b>{id + value}</b>;
      };
      await mount(
        value => (
          <div>
            {(value === 0 ? ['a', 'b', 'c'] : ['c', 'a', 'b']).map(id => (
              <Row key={id} id={id} value={value} />
            ))}
            {value === 1 && (
              <React.Suspense fallback="loading">
                <i />
              </React.Suspense>
            )}
          </div>
        ),
        0,
      );
      assertLog(['a0', 'b0', 'c0']);
      await act(() => setApp(1));
      assertLog(['c1', 'a1', 'b1']);
      expect(container.innerHTML).toBe(
        '<div><b>c1</b><b>a1</b><b>b1</b><i></i></div>',
      );
    });

    it('does not change if its render is thrown away', async () => {
      // It uses a hook in a render that never commits. If its own fiber had that, it would
      // have fewer hooks the next time, and that's an error.
      const never = new Promise(() => {});
      const Changing = ({value}) => (
        <p>{value === 1 ? React.useState('state')[0] : 'none'}</p>
      );
      const Next = ({value}) =>
        value === 1 ? React.use(never) : <i>{value}</i>;
      await mount(
        value => (
          <div>
            <Changing value={value} />
            <Next value={value} />
          </div>
        ),
        0,
      );
      await act(() => React.startTransition(() => setApp(1)));
      expect(container.innerHTML).toBe('<div><p>none</p><i>0</i></div>');
      await act(() => setApp(2));
      expect(container.innerHTML).toBe('<div><p>none</p><i>2</i></div>');
    });
  });

  it('shows an update of a PureComponent next to something that waits', async () => {
    const {flushSync} = require('react-dom');
    const waits = new Promise(() => {});
    const Waits = ({value}) => (value === 0 ? 'ready' : React.use(waits));
    let row;
    class Row extends React.PureComponent {
      state = {count: 0};
      render() {
        row = this;
        return <b>{this.state.count}</b>;
      }
    }
    await mount(
      value => (
        <div>
          <Waits value={value} />
          <Row />
        </div>
      ),
      0,
    );
    expect(container.textContent).toBe('ready0');
    await act(async () => {
      flushSync(() => setApp(1));
      await null;
      await null;
      row.setState({count: 1});
    });
    expect(container.textContent).toBe('ready1');
  });

  it('updates random apps to what a new root renders', async () => {
    const Context = React.createContext(0);
    const Plain = ({node}) => create(node);
    const Memo = React.memo(({node}) => create(node));
    const WithHook = ({node}) => {
      const first = React.useMemo(() => node.text, [node.text]);
      return [first, <section key="a">{create(node)}</section>];
    };
    const WithContext = ({node}) => [
      React.useContext(Context),
      <section key="a">{create(node)}</section>,
    ];
    const WithEffects = ({node}) => {
      const [previous, setPrevious] = React.useState(node.text);
      React.useEffect(() => setPrevious(node.text), [node.text]);
      React.useLayoutEffect(() => {}, [node.isOdd]);
      return (
        <section title={previous}>
          {create(node)}
          {previous}
        </section>
      );
    };
    const WithDerivedState = ({node}) => {
      const [text, setText] = React.useState(node.text);
      if (text !== node.text) {
        setText(node.text);
      }
      const id = React.useId();
      return (
        <div data-has-id={id !== ''}>
          {text}
          {create(node)}
        </div>
      );
    };
    class Class extends React.Component {
      state = {previous: null};
      static getDerivedStateFromProps(props) {
        return {previous: props.node.text};
      }
      render() {
        return (
          <div title={this.state.previous} ref={() => {}}>
            {create(this.props.node)}
          </div>
        );
      }
    }
    const Forwarded = React.forwardRef(({node}, ref) => (
      <section ref={ref}>{create(node)}</section>
    ));
    const Compared = React.memo(
      ({node}) => create(node),
      (a, b) => a.node === b.node,
    );
    const types = [
      'div',
      'section',
      'article',
      Plain,
      Plain,
      Memo,
      WithHook,
      WithContext,
      WithEffects,
      WithDerivedState,
      Class,
      Forwarded,
      Compared,
    ];

    function create(node) {
      const children = node.children.map(toElement);
      switch (node.shape) {
        case 0:
          return <>{children}</>;
        case 1:
          return children.length > 0 ? children : node.text;
        case 2:
          return children.length > 0 ? children[0] : null;
        default:
          return React.createElement(
            'div',
            {title: node.text},
            node.text,
            ...children,
            node.isOdd ? <u>{node.text}</u> : null,
          );
      }
    }

    function toElement(node) {
      const Type = types[node.type];
      return typeof Type === 'string' ? (
        <Type key={node.key} title={node.text}>
          {node.children.length > 0 ? node.children.map(toElement) : node.text}
        </Type>
      ) : (
        <Type
          key={node.key}
          node={node}
          ref={Type === Class || Type === Forwarded ? () => {} : undefined}
        />
      );
    }

    const seeds = +(process.env.EARLY_RENDER_SEEDS || 30);
    for (let seed = 1; seed <= seeds; seed++) {
      let state = seed;
      const random = max => {
        state = (state * 48271) % 2147483647;
        return state % max;
      };
      let nextKey = 0;
      const createNode = depth => ({
        key: nextKey++,
        type: random(types.length),
        shape: random(6),
        isOdd: random(2) === 0,
        text: 't' + random(4),
        children:
          depth > 4
            ? []
            : Array.from({length: random(4)}, () => createNode(depth + 1)),
      });
      // Returns a new tree. Some nodes stay the same object.
      const change = (node, depth) => {
        if (random(4) === 0) {
          return node;
        }
        const children = node.children.map(child => change(child, depth + 1));
        switch (random(12)) {
          case 0:
            children.reverse();
            break;
          case 1:
            children.pop();
            break;
          case 2:
            children.push(createNode(depth + 1));
            break;
          default:
            break;
        }
        return {
          ...node,
          shape: random(10) === 0 ? random(6) : node.shape,
          isOdd: random(6) === 0 ? !node.isOdd : node.isOdd,
          text: random(2) === 0 ? 't' + random(4) : node.text,
          children,
        };
      };
      const toApp = ({tree, context}) => (
        <Context value={context}>
          <main>{toElement(tree)}</main>
        </Context>
      );
      let app = {tree: {...createNode(0), type: 3}, context: 0};
      await mount(toApp, app);
      for (let step = 0; step < 6; step++) {
        app = {
          tree: change(app.tree, 0),
          context: random(5) === 0 ? app.context + 1 : app.context,
        };
        const next = app;
        await act(() => {
          if (random(2) === 0) {
            React.startTransition(() => setApp(next));
          } else {
            setApp(next);
          }
        });
        const expected = document.createElement('div');
        const other = ReactDOMClient.createRoot(expected);
        await act(() => other.render(toApp(next)));
        if (container.innerHTML !== expected.innerHTML) {
          throw new Error(
            `Seed ${seed}, step ${step}:\n${container.innerHTML}\n${expected.innerHTML}`,
          );
        }
        await act(() => other.unmount());
      }
      await act(() => root.render(null));
    }
  });

  // React tries everything that waits at once if something throws. What rendered in that try
  // can be used in a commit that finishes less, and then the rest still has to follow.
  it('does not lose an update inside of a component that was kept from a larger render', async () => {
    const setters = {};
    function useValue(name, initial) {
      const [value, setValue] = React.useState(initial);
      setters[name] = setValue;
      return value;
    }
    class ErrorBoundary extends React.Component {
      state = {didFail: false};
      static getDerivedStateFromError() {
        return {didFail: true};
      }
      render() {
        return this.state.didFail ? 'failed ' : this.props.children;
      }
    }
    function Fails() {
      if (useValue('shouldFail', false)) {
        throw new Error('on purpose');
      }
      return 'fine ';
    }
    function Section() {
      return (
        <section key={useValue('section', 0)}>
          <ErrorBoundary>
            <Fails />
          </ErrorBoundary>
        </section>
      );
    }
    let resolveData;
    const data = new Promise(resolve => {
      resolveData = resolve;
    });
    function Data({isNew}) {
      return isNew ? React.use(data) : 'old data ';
    }
    function Waits() {
      const isNew = useValue('isNew', false);
      return (
        <React.Suspense fallback="loading ">
          <Data isNew={isNew} />
        </React.Suspense>
      );
    }
    function Inner() {
      return <b>inner {useValue('inner', 0)}</b>;
    }
    function Outer() {
      return (
        <p>
          outer {useValue('outer', 0)} <Inner />
        </p>
      );
    }
    // What's between the list and the component has to know that something waits in it.
    function Row() {
      return (
        <article>
          <Outer />
        </article>
      );
    }
    const rows = {
      section: () => <Section key="section" />,
      waits: () => <Waits key="waits" />,
      outer: () => (
        <div key="outer">
          <Row />
        </div>
      ),
    };
    function App() {
      const order = useValue('order', ['section', 'waits', 'outer']);
      return <main>{order.map(name => rows[name]())}</main>;
    }
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container, {
      onCaughtError() {},
      onRecoverableError() {},
    });
    await act(() => root.render(<App />));

    const updates = [
      () => {
        setters.shouldFail(true);
        setters.order(['outer', 'section', 'waits']);
      },
      () => {
        setters.order(['waits', 'outer', 'section']);
        setters.outer(1);
      },
      () => setters.section(1),
      () => {
        setters.inner(1);
        setters.isNew(true);
      },
    ];
    await act(async () => {
      for (let i = 0; i < updates.length; i++) {
        React.startTransition(updates[i]);
        // Like in different events, so each one is a transition of its own.
        await null;
        await null;
      }
    });
    expect(container.textContent).toBe('old data outer 1 inner 0fine ');

    await act(() => resolveData('new data '));
    expect(container.textContent).toBe('new data outer 1 inner 1fine ');
  });

  // Outer has updates in two transitions, so they finish together. Its children have to
  // render with both, also if its data arrives while it renders.
  it.each([1, 2, 3, 4])(
    'does not lose an update inside of a component whose data arrives in try %s',
    async tryWithData => {
      const setters = {};
      function useValue(name) {
        const [value, setValue] = React.useState(0);
        setters[name] = setValue;
        return value;
      }
      let resolveData;
      const data = new Promise(resolve => {
        resolveData = resolve;
      });
      let tries = 0;
      function Inner() {
        return <b>inner {useValue('inner')}</b>;
      }
      function Middle() {
        return (
          <p>
            middle {useValue('middle')} <Inner />
          </p>
        );
      }
      function Outer() {
        const value = useValue('outer');
        if (value === 2 && ++tries === tryWithData) {
          resolveData('new data');
        }
        return (
          <div>
            {value === 2 ? React.use(data) : 'old data'} <Middle />
          </div>
        );
      }
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <React.Suspense fallback="loading">
            <Outer />
          </React.Suspense>,
        ),
      );

      const updates = [
        () => setters.outer(1),
        () => setters.inner(1),
        () => {
          setters.middle(1);
          setters.outer(2);
        },
      ];
      await act(async () => {
        for (let i = 0; i < updates.length; i++) {
          React.startTransition(updates[i]);
          // Like in different events, so each one is a transition of its own.
          await null;
          await null;
        }
      });
      // If it wasn't tried that often.
      await act(() => resolveData('new data'));
      expect(container.textContent).toBe('new data middle 1 inner 1');
    },
  );

  // Each of these is a page that a transition changes. While it's paused, `interrupt` changes
  // something else, and only the components that depend on that render again.
  const interruptedPages = {
    'what was added next to a component that got an update': {
      render: ({page}, Row, Counter) => (
        <section>
          <ul>
            <Counter />
            {page === 1 ? <Row text="new" /> : null}
          </ul>
        </section>
      ),
      interrupt: ({setCount}) => React.startTransition(() => setCount(1)),
      rows: 'new',
      html: '<section><ul><li>1</li><li>new</li></ul></section>',
    },
    'what is in an added component that got other props': {
      render: ({page, label}, Row, Counter, Frame) => (
        <section>{page === 1 ? <Frame label={label} /> : null}</section>
      ),
      interrupt: ({setLabel}) => setLabel('b'),
      rows: 'inside',
      html: '<section><div title="b"><li>inside</li></div></section>',
    },
    'what was added in an element that got other props': {
      render: ({page, label}, Row) => (
        <section title={label}>
          <ul>{page === 1 ? <Row text="new" /> : null}</ul>
        </section>
      ),
      interrupt: ({setLabel}) => setLabel('b'),
      rows: 'new',
      html: '<section title="b"><ul><li>new</li></ul></section>',
    },
  };

  Object.keys(interruptedPages).forEach(name => {
    it(`does not render ${name} again after a pause`, async () => {
      const {render, interrupt, rows, html} = interruptedPages[name];
      const Row = React.memo(function Row({text}) {
        Scheduler.log(text);
        return <li>{text}</li>;
      });
      // Enough for only some of the children to get a fiber.
      const others = Array.from({length: 40}, (_, i) => <i key={i} />);
      const inside = <Row text="inside" />;
      const Frame = ({label}) => <div title={label}>{inside}</div>;
      let setCount;
      let setText;
      function Input() {
        const [text, _setText] = React.useState('');
        setText = _setText;
        return <b>{text}</b>;
      }
      function Counter() {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return <li>{count}</li>;
      }
      const setLabel = label => setApp(app => ({...app, label}));
      await mount(
        app => (
          <>
            <main>
              {render(app, Row, Counter, Frame)}
              {others}
            </main>
            <p>
              <Row text={'A' + app.page} />
              <Row text={'B' + app.page} />
              <Row text={'C' + app.page} />
            </p>
            <Input />
          </>
        ),
        {page: 0, label: 'a'},
      );
      Scheduler.unstable_clearLog();
      await act(async () => {
        React.startTransition(() => setApp(app => ({...app, page: 1})));
        await waitFor([rows, 'A1']);
        await waitFor(['B1']);
        ReactDOM.flushSync(() => {
          interrupt({setCount, setLabel});
          setText('typed');
        });
        await waitForAll(['C1']);
      });
      expect(container.innerHTML).toBe(
        `<main>${html}${'<i></i>'.repeat(40)}</main><p><li>A1</li><li>B1</li><li>C1</li></p><b>typed</b>`,
      );
    });
  });

  it('keeps the state of an added component whose key changed during a pause', async () => {
    let setKey;
    let setCount;
    const Row = React.memo(function Row() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      Scheduler.log('Row');
      return <b>{count}</b>;
    });
    function Page({page}) {
      const [key, _setKey] = React.useState('a');
      setKey = _setKey;
      return <p>{page > 0 ? <Row key={key} /> : null}</p>;
    }
    function Text({text}) {
      Scheduler.log(text);
      return text;
    }
    await mount(
      page => (
        <main>
          <Page page={page} />
          <Text text={'A' + page} />
          <Text text={'B' + page} />
        </main>
      ),
      0,
    );
    assertLog(['A0', 'B0']);
    await act(async () => {
      React.startTransition(() => setApp(1));
      await waitFor(['Row', 'A1']);
      ReactDOM.flushSync(() => setKey('b'));
      // It's another component now.
      await waitForAll(['Row', 'B1']);
    });
    await act(() => setCount(5));
    assertLog(['Row']);
    expect(container.innerHTML).toBe('<main><p><b>5</b></p>A1B1</main>');
    await act(() => setApp(2));
    assertLog(['A2', 'B2']);
    expect(container.innerHTML).toBe('<main><p><b>5</b></p>A2B2</main>');
  });

  ['flushSync', 'an update', 'a transition'].forEach(priority => {
    ['alone', 'next to others', 'next to what waits too'].forEach(place => {
      it(`shows a deferred value of what is added if its first value waits, with ${priority}, ${place}`, async () => {
        const never = new Promise(() => {});
        const Wait = () => React.use(never);
        function Preview() {
          const text = React.useDeferredValue('full', 'preview');
          return <p>{text === 'preview' ? <Wait /> : text}</p>;
        }
        const Next = ({isWaiting}) => (isWaiting ? <Wait /> : 'next');
        await mount(
          isNew => (
            <React.Suspense fallback="loading">
              {place === 'alone' ? null : (
                <Next isWaiting={isNew && place === 'next to what waits too'} />
              )}
              {isNew ? <Preview /> : null}
            </React.Suspense>
          ),
          false,
        );
        await act(() => {
          if (priority === 'flushSync') {
            ReactDOM.flushSync(() => setApp(true));
            expect(container.textContent).toContain('loading');
          } else if (priority === 'an update') {
            setApp(true);
          } else {
            React.startTransition(() => setApp(true));
          }
        });
        if (place === 'next to what waits too') {
          expect(container.textContent).toBe(
            priority === 'a transition' ? 'next' : 'loading',
          );
        } else {
          expect(container.innerHTML).toBe(
            place === 'alone' ? '<p>full</p>' : 'next<p>full</p>',
          );
        }
      });
    });
  });

  it('creates a page with a form, an SVG and a portal in it, and focuses its field', async () => {
    const other = document.createElement('div');
    document.body.append(container, other);
    const Icon = () => (
      <svg>
        <title>icon</title>
        <foreignObject>
          <i />
        </foreignObject>
      </svg>
    );
    const Page = () => (
      <main>
        <Icon />
        <form>
          <p>
            <input autoFocus={true} name="first" />
          </p>
        </form>
        {ReactDOM.createPortal(
          <b>
            <Icon />
          </b>,
          other,
        )}
      </main>
    );
    await mount(isOpen => <div>{isOpen ? <Page /> : null}</div>, false);
    await act(() => setApp(true));
    expect(document.activeElement).toBe(container.querySelector('input'));
    [container, other].forEach(parent => {
      const namespaces = Array.from(
        parent.querySelectorAll('svg, svg *'),
        node => node.namespaceURI.slice(-4),
      );
      expect(namespaces).toEqual(['/svg', '/svg', '/svg', 'html']);
    });
    expect(other.innerHTML).toBe(
      '<b><svg><title>icon</title><foreignObject><i></i></foreignObject></svg></b>',
    );
    await act(() => setApp(false));
    expect(other.innerHTML).toBe('');
    container.remove();
    other.remove();
  });

  it('leaves the error of a constructor of a custom element to the browser', async () => {
    let calls = 0;
    customElements.define(
      'throws-in-constructor',
      class extends HTMLElement {
        constructor() {
          super();
          if (calls++ === 0) {
            throw new Error('Oops');
          }
        }
      },
    );
    const onRecoverableError = jest.fn();
    const render = isOpen => <p>{isOpen ? <throws-in-constructor /> : null}</p>;
    // React never hears of it, also not when a page mounts. The browser reports it, and
    // `act` throws that.
    for (let isMount = 0; isMount < 2; isMount++) {
      calls = 0;
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container, {onRecoverableError});
      if (isMount === 1) {
        await expect(mount(render, true)).rejects.toThrow('Oops');
      } else {
        await mount(render, false);
        await expect(act(() => setApp(true))).rejects.toThrow('Oops');
      }
      expect(calls).toBe(1);
      expect(container.innerHTML).toBe(
        '<p><throws-in-constructor></throws-in-constructor></p>',
      );
    }
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  [1, 9].forEach(times => {
    it(`reports the error of a custom element that throws ${times === 1 ? 'once' : 'each time'}`, async () => {
      let calls = 0;
      const name = 'throws-' + times;
      customElements.define(
        name,
        class extends HTMLElement {
          set data(value) {
            if (calls++ < times) {
              throw new Error('Oops');
            }
          }
          get data() {
            return null;
          }
        },
      );
      class Boundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          return this.state.error !== null ? 'failed' : this.props.children;
        }
      }
      container = document.createElement('div');
      root = ReactDOMClient.createRoot(container, {
        onCaughtError: error => Scheduler.log('caught ' + error.message),
        onRecoverableError: error =>
          Scheduler.log('recovered from ' + error.cause.message),
      });
      const Tag = name;
      await mount(
        isOpen => (
          <Boundary>
            <main>
              <p>{isOpen ? <Tag data={{}} /> : null}</p>
            </main>
          </Boundary>
        ),
        false,
      );
      await act(() => setApp(true));
      // The same as when the whole page mounts.
      expect(calls).toBe(2);
      assertLog([times === 1 ? 'recovered from Oops' : 'caught Oops']);
      expect(container.innerHTML).toBe(
        times === 1 ? `<main><p><${name}></${name}></p></main>` : 'failed',
      );
    });
  });

  it('does not render what comes after an element that cannot be created', async () => {
    class Boundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null ? 'failed' : this.props.children;
      }
    }
    function Row({text}) {
      Scheduler.log(text);
      return <i>{text}</i>;
    }
    const Invalid = 'not a name';
    const page = Name => (
      <main>
        <Row text="A" />
        <p>
          <Name>
            <Row text="B" />
          </Name>
        </p>
        <Row text="C" />
      </main>
    );
    await mount(
      name => <Boundary>{name !== null ? page(name) : null}</Boundary>,
      null,
    );
    await act(() => setApp('b'));
    assertLog(['A', 'B', 'C']);
    await act(() => setApp(null));
    await act(() => setApp(Invalid));
    expect(container.innerHTML).toBe('failed');
    // React tries again without pausing before it reports the error.
    assertLog(['A', 'B', 'A', 'B']);
  });

  // An element remembers its owner in development. If that's the fiber of only one render, it
  // keeps the props and state from then in memory.
  it('has the same owner for elements from different renders', async () => {
    const owners = new Set();
    function getOwner(node) {
      const key = Object.keys(node).find(name =>
        name.startsWith('__reactFiber'),
      );
      return node[key]._debugOwner;
    }
    const Row = React.memo(({index}) => <b>{index}</b>);
    function List({count}) {
      return (
        <ul>
          {Array.from({length: count}, (_, index) => (
            <li key={index}>
              {index}
              <Row index={index} />
            </li>
          ))}
        </ul>
      );
    }
    await mount(
      count => (
        <div title={count}>
          <section title={count}>
            <List count={count} />
          </section>
        </div>
      ),
      1,
    );
    for (let count = 2; count < 8; count++) {
      await act(() => {
        if (count % 2 === 0) {
          setApp(count);
        } else {
          React.startTransition(() => setApp(count));
        }
      });
    }
    container
      .querySelectorAll('ul > li')
      .forEach(node => owners.add(getOwner(node)));
    expect(container.textContent).toBe('00112233445566');
    if (__DEV__) {
      expect(owners.size).toBe(1);
    }
  });

  it('does not render a component again because it got an update while it rendered', async () => {
    let setRow;
    let setNext;
    let updateApp;
    let renders = 0;
    let didUpdate = false;
    const Row = React.memo(() => {
      const [value, setValue] = React.useState(0);
      setRow = setValue;
      renders++;
      return <b>{value}</b>;
    });
    function Next() {
      const [value, setValue] = React.useState(0);
      setNext = setValue;
      if (value === 1 && !didUpdate) {
        didUpdate = true;
        // Like an event that comes while the transition is paused.
        queueMicrotask(() => setRow(2));
        React.use(Promise.resolve());
      }
      return <i>{value}</i>;
    }
    function App() {
      const [value, setValue] = React.useState(0);
      updateApp = setValue;
      return (
        <p>
          {value} <Row /> <Next />
        </p>
      );
    }
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() =>
      React.startTransition(() => {
        setRow(1);
        setNext(1);
      }),
    );
    expect(container.textContent).toBe('0 2 1');

    renders = 0;
    // Enough of them to use the lane of the first one again.
    for (let i = 1; i <= 30; i++) {
      await act(() => React.startTransition(() => updateApp(i)));
    }
    expect(container.textContent).toBe('30 2 1');
    expect(renders).toBe(0);
  });

  // Like a request that starts while a component renders. React today starts such a component
  // again, so this may show the row of another try. But it must not show one that got an
  // update without that update.
  describe('if a component gets an update before it is on the page', () => {
    it.each([
      [1, true, false],
      [2, true, false],
      [3, true, false],
      [1, true, true],
      [2, true, true],
      [3, true, true],
      [1, false, false],
      [2, false, false],
      [3, false, false],
      [1, false, true],
      [2, false, true],
      [3, false, true],
    ])(
      'shows it (stops after %s, in the list: %s, with a ref: %s)',
      async (count, isInList, hasRef) => {
        spyOnDev(console, 'error').mockImplementation(() => {});
        const setters = [];
        function Row() {
          const [id] = React.useState(() => setters.length);
          const [value, setValue] = React.useState('old');
          const ref = React.useRef(null);
          setters[id] = setValue;
          Scheduler.log('row');
          return (
            <b data-id={id} ref={hasRef ? ref : null}>
              {value}
            </b>
          );
        }
        function Slow() {
          Scheduler.log('slow');
          return null;
        }
        let setShown;
        function App() {
          const [isShown, _setShown] = React.useState(false);
          setShown = _setShown;
          const slow = [1, 2, 3].map(key => (
            <Slow key={key} isShown={isShown} />
          ));
          return (
            <main>
              <ul>
                <li>first</li>
                {isShown ? (
                  <li>
                    <Row />
                  </li>
                ) : null}
                {isInList ? slow : null}
              </ul>
              {isInList ? null : slow}
            </main>
          );
        }
        container = document.createElement('div');
        root = ReactDOMClient.createRoot(container);
        await act(() => root.render(<App />));
        Scheduler.unstable_clearLog();
        await act(async () => {
          React.startTransition(() => setShown(true));
          await waitFor(['row', 'slow', 'slow'].slice(0, count));
          expect(container.querySelector('b')).toBe(null);
          ReactDOM.flushSync(() => setters[0]('new'));
        });
        Scheduler.unstable_clearLog();
        const {textContent, dataset} = container.querySelector('b');
        expect({id: dataset.id, textContent}).toEqual({
          id: dataset.id,
          textContent: dataset.id === '0' ? 'new' : 'old',
        });
      },
    );
  });

  // A paused render keeps the fibers that it created before the urgent commit.
  it('updates a component that first read a context while a render was paused', async () => {
    const Theme = React.createContext('light');
    let resolve;
    const data = new Promise(r => (resolve = r));
    let setTheme;
    let setIsThemed;
    let setPage;
    const Panel = React.memo(() => {
      const [isThemed, _setIsThemed] = React.useState(false);
      setIsThemed = _setIsThemed;
      return isThemed ? React.use(Theme) : 'no theme';
    });
    const Data = ({page}) => (page === 1 ? React.use(data) : null);
    function Page() {
      const [page, _setPage] = React.useState(0);
      setPage = _setPage;
      return (
        <React.Suspense fallback="loading">
          <Panel />
          <Data page={page} />
        </React.Suspense>
      );
    }
    const page = <Page />;
    function App() {
      const [theme, _setTheme] = React.useState('light');
      setTheme = _setTheme;
      return <Theme value={theme}>{page}</Theme>;
    }
    await act(() => root.render(<App />));
    expect(container.textContent).toBe('no theme');

    await act(() => React.startTransition(() => setPage(1)));
    ReactDOM.flushSync(() => setIsThemed(true));
    expect(container.textContent).toBe('light');
    await act(() => resolve(' with data'));
    expect(container.textContent).toBe('light with data');

    await act(() => setTheme('dark'));
    expect(container.textContent).toBe('dark with data');
  });
});

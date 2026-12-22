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
let ReactDOMServer;
let Scheduler;
let Activity;
let act;
let assertLog;
let container;

// <Activity unstable_lazyHydration>
describe('ReactDOMLazyHydration', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    Activity = React.Activity;
    ({act, assertLog} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function Counter({name}) {
    const [count, setCount] = React.useState(0);
    const id = React.useId();
    Scheduler.log('render ' + name + ' ' + count);
    React.useEffect(() => {
      Scheduler.log('effect ' + name);
      return () => Scheduler.log('cleanup ' + name);
    }, [name]);
    return (
      <button id={id} data-name={name} onClick={() => setCount(count + 1)}>
        {name + ' ' + count}
      </button>
    );
  }

  const button = name => container.querySelector(`[data-name="${name}"]`);

  async function hydrate(element) {
    container.innerHTML = ReactDOMServer.renderToString(element);
    Scheduler.unstable_clearLog();
    const errors = [];
    let root;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, element, {
        onRecoverableError: error => errors.push(error.message),
      });
    });
    return {root, errors};
  }

  // @gate enableLazyHydration
  it('only renders once it is used, and handles that event', async () => {
    const {errors} = await hydrate(
      <div>
        <Counter name="now" />
        <Activity unstable_lazyHydration={true}>
          <Counter name="lazy" />
        </Activity>
        <Activity unstable_lazyHydration={true}>
          <Counter name="unused" />
        </Activity>
      </div>,
    );
    assertLog(['render now 0', 'effect now']);
    const node = button('lazy');
    const id = node.id;

    await act(() => node.click());
    assertLog(['render lazy 0', 'effect lazy', 'render lazy 1']);
    expect(node.textContent).toBe('lazy 1');
    expect(button('lazy')).toBe(node);
    expect(node.id).toBe(id);
    expect(errors).toEqual([]);
  });

  // @gate enableLazyHydration
  it('hydrates everything around what is used', async () => {
    await hydrate(
      <Activity unstable_lazyHydration={true}>
        <Counter name="outer" />
        <Activity unstable_lazyHydration={true}>
          <Counter name="inner" />
        </Activity>
        <Activity unstable_lazyHydration={true}>
          <Counter name="sibling" />
        </Activity>
      </Activity>,
    );
    assertLog([]);
    await act(() => button('inner').click());
    assertLog([
      'render outer 0',
      'effect outer',
      'render inner 0',
      'effect inner',
      'render inner 1',
    ]);
    expect(button('inner').textContent).toBe('inner 1');
  });

  // @gate enableLazyHydration
  it('hydrates before an update or a context change', async () => {
    const Theme = React.createContext('light');
    let setTheme;
    let setName;
    function Themed() {
      const theme = React.useContext(Theme);
      Scheduler.log('render ' + theme);
      return <i>{theme}</i>;
    }
    function ThemeProvider({children}) {
      const [theme, set] = React.useState('light');
      setTheme = set;
      return <Theme value={theme}>{children}</Theme>;
    }
    function Name() {
      const [name, set] = React.useState('a');
      setName = set;
      return (
        <Activity unstable_lazyHydration={true}>
          <b>{name}</b>
        </Activity>
      );
    }
    const {errors} = await hydrate(
      <div>
        <ThemeProvider>
          <Activity unstable_lazyHydration={true}>
            <Themed />
          </Activity>
        </ThemeProvider>
        <Name />
      </div>,
    );
    const [i, b] = [container.querySelector('i'), container.querySelector('b')];
    await act(() => setTheme('dark'));
    assertLog(['render light', 'render dark']);
    await act(() => React.startTransition(() => setName('z')));
    // The same nodes, so it hydrated instead of rendering again.
    expect(container.querySelector('i')).toBe(i);
    expect(container.querySelector('b')).toBe(b);
    expect(i.textContent + b.textContent).toBe('darkz');
    expect(errors).toEqual([]);
  });

  // @gate enableLazyHydration
  it('hydrates a list in one pass if all of it changes', async () => {
    let setVersion;
    const names = ['a', 'b', 'c', 'd'];
    function List() {
      const [version, set] = React.useState(0);
      setVersion = set;
      return names.map(name => (
        <Activity key={name} unstable_lazyHydration={true}>
          <Counter name={name} />
          {version}
        </Activity>
      ));
    }
    const {errors} = await hydrate(<List />);
    assertLog([]);
    const nodes = names.map(button);
    await act(() => setVersion(1));
    assertLog([
      // If they hydrated one after the other, the effects would be in between.
      ...names.map(name => 'render ' + name + ' 0'),
      ...names.map(name => 'effect ' + name),
      ...names.map(name => 'render ' + name + ' 0'),
    ]);
    expect(names.map(button)).toEqual(nodes);
    expect(container.textContent).toBe('a 01b 01c 01d 01');
    expect(errors).toEqual([]);
  });

  // @gate enableLazyHydration
  it('can be removed without ever rendering', async () => {
    const {root} = await hydrate(
      <div>
        <Activity unstable_lazyHydration={true}>
          <Counter name="lazy" />
        </Activity>
      </div>,
    );
    await act(() => root.render(<div />));
    assertLog([]);
    expect(container.querySelector('button')).toBe(null);
  });

  // @gate enableLazyHydration
  it('can be hydrated early, for example once it is visible', async () => {
    const {root} = await hydrate(
      <div>
        <Activity unstable_lazyHydration={true}>
          <Counter name="lazy" />
        </Activity>
      </div>,
    );
    assertLog([]);
    await act(() => root.unstable_scheduleHydration(button('lazy')));
    assertLog(['render lazy 0', 'effect lazy']);
  });

  // @gate enableLazyHydration
  it('keeps what was typed before it was used', async () => {
    function Field() {
      const [value, setValue] = React.useState('');
      Scheduler.log('value ' + value);
      return <input value={value} onChange={e => setValue(e.target.value)} />;
    }
    await hydrate(
      <Activity unstable_lazyHydration={true}>
        <Field />
      </Activity>,
    );
    assertLog([]);
    const input = container.querySelector('input');
    const setNativeValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    ).set;
    await act(() => {
      setNativeValue.call(input, 'x');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(input.value).toBe('x');
    assertLog(['value ', 'value x']);
  });

  // The same as today, for a boundary whose code hasn't loaded yet.
  // @gate enableLazyHydration
  it('loses a click if the code still has to load, and hydrates after', async () => {
    let load;
    const Lazy = React.lazy(
      () => new Promise(resolve => (load = () => resolve({default: Counter}))),
    );
    const getApp = Component => (
      <Activity unstable_lazyHydration={true}>
        <Component name="lazy" />
      </Activity>
    );
    container.innerHTML = ReactDOMServer.renderToString(getApp(Counter));
    Scheduler.unstable_clearLog();
    await act(() => ReactDOMClient.hydrateRoot(container, getApp(Lazy)));
    // Nobody needs it yet.
    expect(load).toBe(undefined);
    await act(() => button('lazy').click());
    assertLog([]);
    await act(() => load());
    assertLog(['render lazy 0', 'effect lazy']);
    await act(() => button('lazy').click());
    assertLog(['render lazy 1']);
  });

  it('hydrates right away without the option', async () => {
    await hydrate(
      <Activity>
        <Counter name="normal" />
      </Activity>,
    );
    assertLog(['render normal 0', 'effect normal']);
  });
});

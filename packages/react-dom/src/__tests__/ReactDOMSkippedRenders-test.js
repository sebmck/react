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
let ReactDOMClient;
let act;
let container;
let root;

// Components that depend on being rendered again, although their props, or what's in
// their context, are the same as before. If React skips one of these by itself, an app
// that works today shows something outdated.
describe('ReactDOMSkippedRenders', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    root = ReactDOMClient.createRoot(container);
  });

  async function renderTwice(App, change) {
    await act(() => root.render(<App step={0} />));
    change();
    await act(() => root.render(<App step={1} />));
  }

  it('shows a prop that was mutated', async () => {
    const person = {name: 'A'};
    function Name({value}) {
      return value.name;
    }
    await renderTwice(
      () => <Name value={person} />,
      () => (person.name = 'B'),
    );
    expect(container.textContent).toBe('B');
  });

  it('shows a variable from outside of the component', async () => {
    let language = 'en';
    function Language() {
      return language;
    }
    await renderTwice(
      () => <Language />,
      () => (language = 'fr'),
    );
    expect(container.textContent).toBe('fr');
  });

  it('shows a ref that a parent wrote to while it rendered', async () => {
    function Latest({latest}) {
      return latest.current;
    }
    function App({step}) {
      const latest = React.useRef(null);
      latest.current = step;
      return <Latest latest={latest} />;
    }
    await renderTwice(App, () => {});
    expect(container.textContent).toBe('1');
  });

  it('runs an effect without dependencies after every render of a parent', async () => {
    let runs = 0;
    function Measure() {
      React.useLayoutEffect(() => {
        runs++;
      });
      return null;
    }
    await renderTwice(
      () => <Measure />,
      () => {},
    );
    expect(runs).toBe(2);
  });

  it('runs an effect that depends on a context value with the same content', async () => {
    const Context = React.createContext(null);
    const log = [];
    function Reader() {
      const value = React.useContext(Context);
      React.useEffect(() => {
        log.push(value);
      }, [value]);
      return null;
    }
    const reader = <Reader />;
    await renderTwice(
      () => <Context value={{theme: 'light'}}>{reader}</Context>,
      () => {},
    );
    expect(log).toEqual([{theme: 'light'}, {theme: 'light'}]);
  });

  it('shows what a context value with the same content has inside', async () => {
    const Context = React.createContext(null);
    const items = ['a'];
    function Reader() {
      return React.useContext(Context).items.join();
    }
    const reader = <Reader />;
    await renderTwice(
      () => <Context value={{items}}>{reader}</Context>,
      () => items.push('b'),
    );
    expect(container.textContent).toBe('a,b');
  });

  it('shows an object in a memo component that was changed and then copied', async () => {
    // The previous object has the same content by now, but the page doesn't show it.
    let person = {name: 'A'};
    const Name = React.memo(function Name({value}) {
      return value.name;
    });
    const App = () => <Name value={person} />;
    await renderTwice(App, () => {
      person.name = 'B';
      person = {...person};
    });
    expect(container.textContent).toBe('B');
  });

  it('shows an item in a memo component that was changed before its list was copied', async () => {
    const List = React.memo(function List({items}) {
      return items.map(item => (item.isDone ? 'x' : '-')).join('');
    });
    let items = [{isDone: false}, {isDone: false}];
    const App = () => <List items={items} />;
    await renderTwice(App, () => {
      items[0].isDone = true;
      items = [...items];
    });
    expect(container.textContent).toBe('x-');
  });

  it('runs an effect in a memo component that depends on elements', async () => {
    let runs = 0;
    const Panel = React.memo(function Panel({children}) {
      React.useEffect(() => {
        runs++;
      }, [children]);
      return children;
    });
    await renderTwice(
      () => (
        <Panel>
          <b>Same</b>
        </Panel>
      ),
      () => {},
    );
    expect(runs).toBe(2);
  });

  it('renders a component inside of elements that are equal to the previous ones', async () => {
    let now = 1;
    function Clock() {
      return now;
    }
    function Page() {
      return (
        <p>
          <Clock />
        </p>
      );
    }
    await renderTwice(
      () => <Page />,
      () => now++,
    );
    expect(container.textContent).toBe('2');
  });
});

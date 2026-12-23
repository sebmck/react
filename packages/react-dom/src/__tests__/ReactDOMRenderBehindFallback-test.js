/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// If something suspends, React shows the fallback and renders the content once more behind it.
// That looks like a waste if nothing comes after what suspended. But the second render has the
// new deferred values, and the first one had the old or initial ones. So it can need other data,
// or none. We tried to leave it out, see Lessons in BRANCH.md.
describe('ReactDOMRenderBehindFallback', () => {
  let React;
  let ReactDOM;
  let act;
  let container;
  let root;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    root = require('react-dom/client').createRoot(container);
  });

  const never = new Promise(() => {});

  // The preview needs data, and what comes after it doesn't.
  function Preview() {
    const value = React.useDeferredValue('content', 'preview');
    return value === 'preview' ? React.use(never) : value;
  }

  // The same with the tab that was open before.
  function OldTab({tab}) {
    const deferredTab = React.useDeferredValue(tab);
    return deferredTab !== tab ? React.use(never) : 'content';
  }

  const priorities = {
    'an urgent update': update => ReactDOM.flushSync(update),
    'an update': update => update(),
  };
  Object.keys(priorities).forEach(priority => {
    [false, true].forEach(hasSibling => {
      const where = hasSibling ? 'after something else' : 'alone';

      it(`shows the content if only its preview waits: ${priority}, ${where}`, async () => {
        let setIsOpen;
        function App() {
          const [isOpen, _setIsOpen] = React.useState(false);
          setIsOpen = _setIsOpen;
          return (
            <React.Suspense fallback="Loading">
              {hasSibling && 'Title: '}
              {isOpen ? <Preview /> : 'closed'}
            </React.Suspense>
          );
        }
        await act(() => root.render(<App />));
        await act(() => priorities[priority](() => setIsOpen(true)));
        expect(container.textContent).toBe(
          (hasSibling ? 'Title: ' : '') + 'content',
        );
      });

      it(`shows the new tab if only the old one waits: ${priority}, ${where}`, async () => {
        const App = ({tab}) => (
          <React.Suspense fallback="Loading">
            {hasSibling && 'Title: '}
            <OldTab tab={tab} />
          </React.Suspense>
        );
        await act(() => root.render(<App tab="a" />));
        await act(() =>
          priorities[priority](() => root.render(<App tab="b" />)),
        );
        expect(container.textContent).toBe(
          (hasSibling ? 'Title: ' : '') + 'content',
        );
      });
    });
  });

  // When React goes on with the list, this row has finished, but only with its initial value. It
  // still has a deferred render to do, although nothing in it has changed since.
  // @gate enableSuspenseList
  it('shows the real value of a row that was done before the others in its list', async () => {
    const Scheduler = require('scheduler');
    const Theme = React.createContext('light');
    const resolvers = new Map();
    const requests = new Map();
    function load(name) {
      if (!requests.has(name)) {
        requests.set(
          name,
          new Promise(resolve => resolvers.set(name, resolve)),
        );
      }
      return requests.get(name);
    }
    function Row({name, value, isWaiting}) {
      React.useContext(Theme);
      const shown = React.useDeferredValue(value, 'initial');
      if (isWaiting) {
        React.use(load(`${name} ${shown}`));
      }
      return `${name} ${shown} `;
    }
    function Waits() {
      React.use(load('next to the list'));
      return null;
    }
    const App = ({second, third}) => (
      <React.Suspense fallback="Loading">
        <React.unstable_SuspenseList revealOrder="together">
          <React.Suspense fallback="Loading">
            <Row name="first" value={0} isWaiting={true} />
            <Row name="second" value={second} isWaiting={true} />
          </React.Suspense>
          <Row name="third" value={third} isWaiting={false} />
        </React.unstable_SuspenseList>
        <Waits />
      </React.Suspense>
    );
    // Only what React has to do now. With act, it would never have to go on with something.
    async function runTasks() {
      for (let i = 0; i < 20; i++) {
        await null;
      }
      Scheduler.unstable_flushAllWithoutAsserting();
    }
    ReactDOM.flushSync(() => root.render(<App second={0} third={0} />));
    root.render(<App second={0} third={0} />);
    await runTasks();
    root.render(<App second={0} third={0} />);
    await runTasks();
    root.render(<App second={1} third={0} />);
    await runTasks();
    root.render(<App second={1} third={1} />);
    // What arrives asks for more.
    for (let i = 0; i < 4; i++) {
      resolvers.forEach(resolve => resolve(null));
      for (let j = 0; j < 4; j++) {
        await runTasks();
        Scheduler.unstable_advanceTime(1000);
        jest.advanceTimersByTime(1000);
      }
    }
    expect(container.textContent).toBe('first 0 second 1 third 1 ');
  });

  // After the fallback is there, React renders the content behind it once. If something in there
  // still has a lane of that render, it isn't done yet, or it would all happen again.
  it('only renders once more behind a fallback next to something that reads a context', async () => {
    const Scheduler = require('scheduler');
    const Theme = React.createContext('none');
    const resolvers = [];
    const requests = new Map();
    const Reader = React.memo(() => React.useContext(Theme));
    let renderCount = 0;
    function Data({version}) {
      renderCount++;
      if (!requests.has(version)) {
        requests.set(
          version,
          new Promise(resolve => resolvers.push(() => resolve(version))),
        );
      }
      return React.use(requests.get(version));
    }
    const App = ({version}) => (
      <Theme value={Math.floor(version / 2)}>
        <React.Suspense fallback="Loading">
          <p>
            <Reader />
          </p>
          <Data version={version} />
        </React.Suspense>
      </Theme>
    );
    async function runTasks() {
      for (let i = 0; i < 20; i++) {
        await null;
      }
      Scheduler.unstable_flushAllWithoutAsserting();
    }
    async function settle() {
      for (let i = 0; i < 4; i++) {
        await runTasks();
        Scheduler.unstable_advanceTime(1000);
        jest.advanceTimersByTime(1000);
      }
    }
    root.render(<App version={1} />);
    await settle();
    resolvers.forEach(resolve => resolve());
    await settle();
    React.startTransition(() => root.render(<App version={2} />));
    resolvers.forEach(resolve => resolve());
    await runTasks();
    resolvers.forEach(resolve => resolve());
    await settle();
    expect(container.textContent).toBe('12');
    ReactDOM.flushSync(() => root.render(<App version={3} />));
    expect(container.textContent).toBe('1Loading');
    renderCount = 0;
    await settle();
    expect(renderCount).toBe(1);
    resolvers.forEach(resolve => resolve());
    await settle();
    expect(container.textContent).toBe('13');
  });
});

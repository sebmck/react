/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

let React;
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let waitFor;
let waitForPaint;
let startTransition;
let use;
let useState;
let Suspense;
let Version;
let requests;

// A component that suspends during an update still has the children of the last time.
// If what they read changed, their requests don't have to wait for the parent.
describe('ReactSpeculativeChildren', () => {
  beforeEach(() => {
    jest.resetModules();
    const ReactFeatureFlags = require('shared/ReactFeatureFlags');
    ReactFeatureFlags.enableSpeculativeChildren = true;
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({act, assertLog, waitFor, waitForPaint} = require('internal-test-utils'));
    ({startTransition, use, useState, Suspense} = React);
    Version = React.createContext(0);
    requests = new Map();
  });

  function read(name) {
    const key = name + use(Version);
    let request = requests.get(key);
    if (request === undefined) {
      Scheduler.log('Request ' + key);
      let finish;
      const promise = new Promise(r => (finish = r));
      request = {promise, finish: () => finish(key)};
      requests.set(key, request);
    }
    return use(request.promise);
  }

  async function resolve(...keys) {
    await act(() => keys.forEach(key => requests.get(key).finish()));
  }

  // Shows an app for the first time. Its requests finish one after another.
  async function mount(root, element, keys) {
    await act(() => root.render(element));
    for (let i = 0; i < keys.length; i++) {
      Scheduler.unstable_clearLog();
      await resolve(keys[i]);
    }
  }

  function Data({name, children}) {
    const text = read(name);
    Scheduler.log('Render ' + text);
    return (
      <>
        {text}
        {children}
      </>
    );
  }

  function App({version, children}) {
    return (
      <Version value={version}>
        <Suspense fallback="Loading">{children}</Suspense>
      </Version>
    );
  }

  it('starts the requests of all levels at once in a refresh', async () => {
    function Level({n}) {
      return (
        <Data name={'level' + n + '-'}>{n < 3 && <Level n={n + 1} />}</Data>
      );
    }
    const root = ReactNoop.createRoot();
    await mount(root, <App version={0} children={<Level n={1} />} />, [
      'level1-0',
      'level2-0',
      'level3-0',
    ]);
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('level1-0level2-0level3-0');

    await act(() =>
      startTransition(() =>
        root.render(<App version={1} children={<Level n={1} />} />),
      ),
    );
    assertLog(['Request level1-1', 'Request level2-1', 'Request level3-1']);
    expect(root).toMatchRenderedOutput('level1-0level2-0level3-0');

    // The data of a child doesn't make it render again. Only the parent's does.
    await resolve('level3-1', 'level2-1');
    assertLog([]);
    await resolve('level1-1');
    // Each of them renders once with its data.
    assertLog(['Render level1-1', 'Render level2-1', 'Render level3-1']);
    expect(root).toMatchRenderedOutput('level1-1level2-1level3-1');
  });

  it('does not render children that would render the same', async () => {
    function Child() {
      Scheduler.log('Child');
      return null;
    }
    function Parent() {
      return (
        <Data name="parent">
          <Child />
        </Data>
      );
    }
    const root = ReactNoop.createRoot();
    await mount(root, <App version={0} children={<Parent />} />, ['parent0']);
    assertLog(['Render parent0', 'Child']);
    await act(() =>
      startTransition(() =>
        root.render(<App version={1} children={<Parent />} />),
      ),
    );
    assertLog(['Request parent1']);
  });

  it('renders children only once, however often the parent suspends', async () => {
    function Child() {
      Scheduler.log('Child ' + use(Version));
      return null;
    }
    const app = version => (
      <App version={version}>
        <Data name="a">
          <Child />
        </Data>
        <Data name="b" />
        <Data name="c" />
      </App>
    );
    const root = ReactNoop.createRoot();
    await mount(root, app(0), ['a0', 'b0', 'c0']);
    Scheduler.unstable_clearLog();
    await act(() => startTransition(() => root.render(app(1))));
    assertLog(['Request a1', 'Child 1', 'Request b1', 'Request c1']);
    await resolve('b1');
    assertLog(['Render b1']);
    await resolve('c1');
    assertLog(['Render c1']);
    await resolve('a1');
    assertLog(['Render a1', 'Child 1', 'Render b1', 'Render c1']);
    expect(root).toMatchRenderedOutput('a1b1c1');
  });

  it('does not report errors of children that the parent removes', async () => {
    function Parent() {
      return read('parent') === 'parent0' ? <Child /> : 'signed out';
    }
    function Child() {
      const version = use(Version);
      Scheduler.log('Child ' + version);
      if (version === 1) {
        throw new Error('There is no user');
      }
      return 'child';
    }
    const errors = [];
    const root = ReactNoop.createRoot({
      onUncaughtError: error => errors.push(error.message),
      onRecoverableError: error => errors.push(error.message),
    });
    await mount(root, <App version={0} children={<Parent />} />, ['parent0']);
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('child');
    await act(() =>
      startTransition(() =>
        root.render(<App version={1} children={<Parent />} />),
      ),
    );
    assertLog(['Request parent1', 'Child 1']);
    await resolve('parent1');
    assertLog([]);
    expect(root).toMatchRenderedOutput('signed out');
    expect(errors).toEqual([]);
  });

  it('shows the error if the parent does render the child', async () => {
    class ErrorBoundary extends React.Component {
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
    function Parent() {
      read('parent');
      return (
        <ErrorBoundary>
          <Child />
        </ErrorBoundary>
      );
    }
    function Child() {
      if (use(Version) === 1) {
        throw new Error('Oops');
      }
      return 'child';
    }
    const root = ReactNoop.createRoot();
    await mount(root, <App version={0} children={<Parent />} />, ['parent0']);
    await act(() =>
      startTransition(() =>
        root.render(<App version={1} children={<Parent />} />),
      ),
    );
    assertLog(['Request parent1']);
    expect(root).toMatchRenderedOutput('child');
    await resolve('parent1');
    expect(root).toMatchRenderedOutput('Oops');
  });

  it('continues with the siblings of the parent', async () => {
    function Parent({name}) {
      return (
        <Data name={name}>
          <Suspense fallback="Loading child">
            <Data name={name + '-child'} />
          </Suspense>
        </Data>
      );
    }
    const children = [<Parent key="a" name="a" />, <Parent key="b" name="b" />];
    const root = ReactNoop.createRoot();
    await mount(root, <App version={0} children={children} />, [
      'a0',
      'b0',
      'a-child0',
      'b-child0',
    ]);
    Scheduler.unstable_clearLog();
    const next = [<Parent key="a" name="a" />, <Parent key="b" name="b" />];
    await act(() =>
      startTransition(() => root.render(<App version={1} children={next} />)),
    );
    assertLog([
      'Request a1',
      'Request a-child1',
      'Request b1',
      'Request b-child1',
    ]);
    // Only what the parent shows has a fallback.
    await resolve('a1', 'b1', 'a-child1');
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('a0a-child0b0b-child0');
    await resolve('b-child1');
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('a1a-child1b1b-child1');
  });

  it('can be interrupted by an update to a child', async () => {
    let setCount;
    function Counter() {
      const [count, set] = useState(0);
      setCount = set;
      const version = use(Version);
      Scheduler.log(`Counter ${version} ${count}`);
      React.useLayoutEffect(() => {
        Scheduler.log(`Effect ${version} ${count}`);
      }, [version, count]);
      return `(${version} ${count})`;
    }
    function Last() {
      Scheduler.log('Last ' + use(Version));
      return null;
    }
    const app = version => (
      <App version={version}>
        <Data name="parent">
          <Counter />
          <Last />
        </Data>
      </App>
    );
    const root = ReactNoop.createRoot();
    await mount(root, app(0), ['parent0']);
    Scheduler.unstable_clearLog();
    await act(async () => {
      startTransition(() => root.render(app(1)));
      await waitFor(['Request parent1', 'Counter 1 0']);
      ReactNoop.flushSync(() => setCount(1));
      assertLog(['Counter 0 1', 'Effect 0 1']);
      expect(root).toMatchRenderedOutput('parent0(0 1)');
    });
    Scheduler.unstable_clearLog();
    await resolve('parent1');
    assertLog(['Render parent1', 'Counter 1 1', 'Last 1', 'Effect 1 1']);
    expect(root).toMatchRenderedOutput('parent1(1 1)');
  });

  it('starts requests after the fallback if the update is urgent', async () => {
    const app = version => (
      <App version={version}>
        <Data name="parent">
          <Data name="child" />
        </Data>
      </App>
    );
    const root = ReactNoop.createRoot();
    await mount(root, app(0), ['parent0', 'child0']);
    Scheduler.unstable_clearLog();
    await act(async () => {
      root.render(app(1));
      await waitForPaint(['Request parent1']);
    });
    assertLog(['Request child1']);
    await resolve('child1', 'parent1');
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('parent1child1');
  });
});

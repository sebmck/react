/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// In development, React describes its tree to DevTools without giving them a fiber.
describe('connecting to React', () => {
  let React;
  let act;
  let container;
  let render;
  let hook;
  let renderers;
  let roots;

  function install(changeRenderer = renderer => renderer, filters = []) {
    delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    jest.resetModules();
    const {installHook} = require('react-devtools-shared/src/hook');
    hook = installHook(global, filters);
    renderers = [];
    roots = new Set();
    const connect = hook.connect;
    hook.connect = renderer => {
      renderers.push(renderer);
      const listener = connect(changeRenderer(renderer));
      return (
        listener && {
          ...listener,
          onCommit(root, ...args) {
            roots.add(root);
            listener.onCommit(root, ...args);
          },
        }
      );
    };
    React = require('react');
    act = require('./utils').act;
    container = document.createElement('div');
    // React looks for DevTools when it's loaded.
    const root = require('react-dom/client').createRoot(container);
    render = element => root.render(element);
  }

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
  });

  // @reactVersion >= 19.3
  it('hides what filters say if those arrive after the app', async () => {
    let resolve;
    const filters = new Promise(resolvePromise => {
      resolve = resolvePromise;
    });
    install(undefined, filters);
    const App = () => <p>text</p>;
    act(() => render(<App />));
    const [rendererInterface] = Array.from(hook.rendererInterfaces.values());
    const getName = () =>
      rendererInterface.getDisplayNameForElementID(
        rendererInterface.getElementIDForHostInstance(container.firstChild),
      );
    expect(getName()).toBe('p');

    const {
      getDefaultComponentFilters,
    } = require('react-devtools-shared/src/utils');
    resolve(getDefaultComponentFilters());
    await filters;
    expect(getName()).toBe('App');
  });

  // @reactVersion >= 19.3
  it('forgets what production builds removed', () => {
    delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    jest.resetModules();
    const known: Map<any, Set<any>> = new Map();
    class NodeMap extends Map<any, any> {
      set(key, value) {
        known.set(this, (known.get(this) || new Set()).add(key));
        return super.set(key, value);
      }
      delete(key) {
        (known.get(this) || new Set()).delete(key);
        return super.delete(key);
      }
    }
    const NativeMap = global.Map;
    let tree = null;
    const {
      readTreeOfFibers,
    } = require('react-devtools-shared/src/backend/fiber/connectRenderer');
    // Without connect(), React gives this the same as a production build.
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      checkDCE() {},
      inject(internals) {
        global.Map = NodeMap;
        tree = readTreeOfFibers(internals);
        global.Map = NativeMap;
        return 1;
      },
      onScheduleFiberRoot() {},
      onCommitFiberRoot(id, root) {
        tree.commit(root);
      },
      onPostCommitFiberRoot() {},
    };
    const {act: actInReact} = require('react');
    const ReactDOMClient = require('react-dom/client');
    const root = ReactDOMClient.createRoot(document.createElement('div'));
    const Item = ({children}) => <b>{children}</b>;
    const App = ({ids}) => (
      <ul>
        {ids.map(id => (
          <li key={id}>
            <Item>{id}</Item>
          </li>
        ))}
      </ul>
    );
    const countAfter = element => {
      actInReact(() => root.render(element));
      return Array.from(known.values()).reduce((sum, {size}) => sum + size, 0);
    };
    const one = countAfter(<App ids={[1]} />);
    expect(one).toBeGreaterThan(2);
    const three = countAfter(<App ids={[1, 2, 3]} />);
    expect(three).toBeGreaterThan(one);
    expect(countAfter(<App ids={[3, 4, 1]} />)).toBe(three);
    expect(countAfter(<App ids={[4]} />)).toBe(one);
    expect(countAfter(null)).toBe(0);
  });

  // @reactVersion >= 19.3
  it('never gives a fiber to DevTools', () => {
    install();
    let update;
    const Child = ({value}) => <i>{value}</i>;
    class Class extends React.Component<any> {
      render() {
        return <Child value={this.props.value} />;
      }
    }
    const Context = React.createContext(null);
    function App() {
      const [value, setValue] = React.useState(0);
      update = update || setValue;
      return (
        <Context.Provider value={value}>
          <p>
            <b title={value} />
          </p>
          <Class value={value} />
          {value > 0 ? <Child value={value} /> : null}
        </Context.Provider>
      );
    }
    act(() => render(<App />));
    act(() => update(1));

    const isFiber = value =>
      typeof value === 'object' &&
      value !== null &&
      'memoizedProps' in value &&
      'return' in value;
    let nodeCount = 0;
    roots.forEach(root => {
      renderers.forEach(({readTree, readParents}) => {
        let last = root;
        const check = info => {
          nodeCount++;
          // There's only what DevTools keep in there.
          expect(Object.keys(info.node)).toEqual(['data']);
          expect(isFiber(info.node)).toBe(false);
          // Printing a fiber takes minutes, so this only has the names.
          expect(Object.keys(info).filter(name => isFiber(info[name]))).toEqual(
            [],
          );
          expect((info.children || []).some(isFiber)).toBe(false);
          last = info.node;
        };
        const tree = [];
        try {
          readTree(root, null, info => tree.push({...info}));
        } catch (error) {
          // It's a root of the other renderer.
          return;
        }
        // Not in there, because that would also catch what this finds. And React uses the same
        // object for each of them.
        tree.forEach(check);
        readParents(last, check);
      });
    });
    expect(nodeCount).toBeGreaterThan(8);
    // What DevTools have is their own.
    hook.renderers.forEach((_, id) => {
      hook.getFiberRoots(id).forEach(root => {
        expect(root.current.constructor.name).not.toContain('Fiber');
      });
    });
  });

  // @reactVersion >= 19.3
  it("doesn't attach if React has another version of this", () => {
    install(renderer => ({...renderer, apiVersion: 1000}));
    const errors = [];
    global.console.error = (...args) => errors.push(args);
    act(() => render(<p>text</p>));
    expect(container.textContent).toBe('text');
    expect(hook.renderers.size).toBeGreaterThan(0);
    expect(hook.rendererInterfaces.size).toBe(0);
    // They tell people about it.
    expect(hook.hasUnsupportedRendererAttached).toBe(true);
  });

  // @reactVersion >= 19.3
  it('only attaches to a production build of the same release', () => {
    const previousVersion = process.env.DEVTOOLS_VERSION;
    process.env.DEVTOOLS_VERSION = '8.0.1-2076715a04';
    try {
      const injectVersion = (version, hasPermanentFibers = true) => {
        delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
        jest.resetModules();
        const {installHook} = require('react-devtools-shared/src/hook');
        hook = installHook(global, []);
        const id = hook.inject({
          bundleType: 0,
          version,
          reconcilerVersion: version,
          rendererPackageName: 'react-dom',
          dispatcherRef: {H: null},
          hasPermanentFibers,
        });
        return hook.rendererInterfaces.has(id);
      };
      expect(injectVersion('19.3.0+2076715a04')).toBe(true);
      expect(hook.hasUnsupportedRendererAttached).toBe(false);
      expect(injectVersion('19.3.0')).toBe(true);
      expect(injectVersion('19.3.0+91a3473402')).toBe(false);
      // They tell people about it.
      expect(hook.hasUnsupportedRendererAttached).toBe(true);
      // Its fibers aren't what DevTools would read.
      expect(injectVersion('19.3.0+2076715a04', false)).toBe(false);
      expect(hook.hasUnsupportedRendererAttached).toBe(true);
    } finally {
      if (previousVersion === undefined) {
        delete process.env.DEVTOOLS_VERSION;
      } else {
        process.env.DEVTOOLS_VERSION = previousVersion;
      }
    }
  });

  // @reactVersion >= 19.3
  it('inspects what is around a form after its action', async () => {
    install();
    // Browsers only submit a form that's in the page.
    document.body.appendChild(container);
    let finish;
    const action = () =>
      new Promise(resolve => {
        finish = resolve;
      });
    act(() =>
      render(
        <React.Suspense name="around">
          <form action={action}>
            <button />
          </form>
        </React.Suspense>,
      ),
    );
    await React.act(async () => container.querySelector('button').click());
    await React.act(async () => finish());
    const [rendererInterface] = Array.from(hook.rendererInterfaces.values());
    const types = [];
    for (let id = 1; id < 20; id++) {
      if (rendererInterface.hasElementWithId(id)) {
        types.push(rendererInterface.inspectElement(1, id, null, true).type);
      }
    }
    container.remove();
    expect(types.length).toBeGreaterThan(3);
    expect(new Set(types)).toEqual(new Set(['full-data']));
  });

  // @reactVersion >= 19.3
  it("uses inject() if connect() isn't the one from DevTools", () => {
    delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    jest.resetModules();
    const inject = jest.fn(() => 1);
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      checkDCE() {},
      connect() {},
      inject,
    };
    require('react-dom/client');
    expect(inject).toHaveBeenCalled();
  });
});

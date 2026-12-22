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
          expect(Object.values(info).filter(isFiber)).toEqual([]);
          expect((info.children || []).filter(isFiber)).toEqual([]);
          last = info.node;
        };
        try {
          readTree(root, null, true, check);
        } catch (error) {
          // It's a root of the other renderer.
          return;
        }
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
});

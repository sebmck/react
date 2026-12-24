/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
let ReactDOMServer;
let ReactDOMServerBrowser;
let waitForAll;
let act;
let assertConsoleErrorDev;
let assertConsoleWarnDev;

// These tests rely both on ReactDOMServer and ReactDOM.
// If a test only needs ReactDOMServer, put it in ReactServerRendering-test instead.
describe('ReactDOMServerHydration', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    ReactDOMServerBrowser = require('react-dom/server.browser');

    const InternalTestUtils = require('internal-test-utils');
    waitForAll = InternalTestUtils.waitForAll;
    act = InternalTestUtils.act;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
    assertConsoleWarnDev = InternalTestUtils.assertConsoleWarnDev;
  });

  it('should have the correct mounting behavior', async () => {
    let mountCount = 0;
    let numClicks = 0;

    class TestComponent extends React.Component {
      spanRef = React.createRef();

      componentDidMount() {
        mountCount++;
      }

      click = () => {
        numClicks++;
      };

      render() {
        return (
          <span ref={this.spanRef} onClick={this.click}>
            Name: {this.props.name}
          </span>
        );
      }
    }

    const element = document.createElement('div');
    document.body.appendChild(element);
    try {
      let root = ReactDOMClient.createRoot(element);
      await act(() => {
        root.render(<TestComponent />);
      });

      let lastMarkup = element.innerHTML;

      // Exercise the update path. Markup should not change,
      // but some lifecycle methods should be run again.
      await act(() => {
        root.render(<TestComponent name="x" />);
      });
      expect(mountCount).toEqual(1);

      // Unmount and remount. We should get another mount event and
      // we should get different markup, as the IDs are unique each time.
      root.unmount();
      expect(element.innerHTML).toEqual('');
      root = ReactDOMClient.createRoot(element);
      await act(() => {
        root.render(<TestComponent name="x" />);
      });

      expect(mountCount).toEqual(2);
      expect(element.innerHTML).not.toEqual(lastMarkup);

      // Now kill the node and render it on top of server-rendered markup, as if
      // we used server rendering. We should mount again, but the markup should
      // be unchanged. We will append a sentinel at the end of innerHTML to be
      // sure that innerHTML was not changed.
      await act(() => {
        root.unmount();
      });
      expect(element.innerHTML).toEqual('');

      lastMarkup = ReactDOMServer.renderToString(<TestComponent name="x" />);
      element.innerHTML = lastMarkup;

      let instance;

      root = await act(() => {
        return ReactDOMClient.hydrateRoot(
          element,
          <TestComponent name="x" ref={current => (instance = current)} />,
        );
      });
      expect(mountCount).toEqual(3);
      expect(element.innerHTML).toBe(lastMarkup);

      // Ensure the events system works after mount into server markup
      expect(numClicks).toEqual(0);
      instance.spanRef.current.click();
      expect(numClicks).toEqual(1);

      await act(() => {
        root.unmount();
      });
      expect(element.innerHTML).toEqual('');

      // Now simulate a situation where the app is not idempotent. React should
      // warn but do the right thing.
      element.innerHTML = lastMarkup;
      root = await act(() => {
        return ReactDOMClient.hydrateRoot(
          element,
          <TestComponent
            name="y"
            ref={current => {
              instance = current;
            }}
          />,
          {
            onRecoverableError: error => {},
          },
        );
      });

      expect(mountCount).toEqual(4);
      expect(element.innerHTML.length > 0).toBe(true);
      expect(element.innerHTML).not.toEqual(lastMarkup);

      // Ensure the events system works after markup mismatch.
      expect(numClicks).toEqual(1);
      instance.spanRef.current.click();
      expect(numClicks).toEqual(2);
    } finally {
      document.body.removeChild(element);
    }
  });

  // We have a polyfill for autoFocus on the client, but we intentionally don't
  // want it to call focus() when hydrating because this can mess up existing
  // focus before the JS has loaded.
  it('should emit autofocus on the server but not focus() when hydrating', async () => {
    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(
      <input autoFocus={true} />,
    );
    expect(element.firstChild.autofocus).toBe(true);

    // It should not be called on mount.
    element.firstChild.focus = jest.fn();
    const root = await act(() =>
      ReactDOMClient.hydrateRoot(element, <input autoFocus={true} />),
    );
    expect(element.firstChild.focus).not.toHaveBeenCalled();

    // Or during an update.
    await act(() => {
      root.render(<input autoFocus={true} />);
    });
    expect(element.firstChild.focus).not.toHaveBeenCalled();
  });

  it('should not focus on either server or client with autofocus={false}', async () => {
    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(
      <input autoFocus={false} />,
    );
    expect(element.firstChild.autofocus).toBe(false);

    element.firstChild.focus = jest.fn();
    const root = await act(() =>
      ReactDOMClient.hydrateRoot(element, <input autoFocus={false} />),
    );

    expect(element.firstChild.focus).not.toHaveBeenCalled();

    await act(() => {
      root.render(<input autoFocus={false} />);
    });
    expect(element.firstChild.focus).not.toHaveBeenCalled();
  });

  // Regression test for https://github.com/react/react/issues/11726
  it('should not focus on either server or client with autofocus={false} even if there is a markup mismatch', async () => {
    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(
      <button autoFocus={false}>server</button>,
    );
    expect(element.firstChild.autofocus).toBe(false);
    const onFocusBeforeHydration = jest.fn();
    const onFocusAfterHydration = jest.fn();
    element.firstChild.focus = onFocusBeforeHydration;

    await act(() => {
      ReactDOMClient.hydrateRoot(
        element,
        <button autoFocus={false} onFocus={onFocusAfterHydration}>
          client
        </button>,
        {onRecoverableError: error => {}},
      );
    });

    expect(onFocusBeforeHydration).not.toHaveBeenCalled();
    expect(onFocusAfterHydration).not.toHaveBeenCalled();
  });

  it('should warn when the style property differs', async () => {
    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(
      <div style={{textDecoration: 'none', color: 'black', height: '10px'}} />,
    );
    expect(element.firstChild.style.textDecoration).toBe('none');
    expect(element.firstChild.style.color).toBe('black');

    await act(() => {
      ReactDOMClient.hydrateRoot(
        element,
        <div
          style={{textDecoration: 'none', color: 'white', height: '10px'}}
        />,
      );
    });
    assertConsoleErrorDev([
      "A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. " +
        "This won't be patched up. This can happen if a SSR-ed Client Component used:\n" +
        '\n' +
        "- A server/client branch `if (typeof window !== 'undefined')`.\n" +
        "- Variable input such as `Date.now()` or `Math.random()` which changes each time it's called.\n" +
        "- Date formatting in a user's locale which doesn't match the server.\n" +
        '- External changing data without sending a snapshot of it along with the HTML.\n' +
        '- Invalid HTML tag nesting.\n\nIt can also happen if the client has a browser extension ' +
        'installed which messes with the HTML before React loaded.\n' +
        '\n' +
        'https://react.dev/link/hydration-mismatch\n' +
        '\n' +
        '  <div\n    style={{\n+     textDecoration: "none"\n' +
        '+     color: "white"\n' +
        '-     color: "black"\n' +
        '+     height: "10px"\n' +
        '-     height: "10px"\n' +
        '-     text-decoration: "none"\n' +
        '    }}\n' +
        '  >\n' +
        '\n    in div (at **)',
    ]);
  });

  it('should not warn when the style property differs on whitespace or order in IE', async () => {
    document.documentMode = 11;
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    try {
      const element = document.createElement('div');

      // Simulate IE normalizing the style attribute. IE makes it equal to
      // what's available under `node.style.cssText`.
      element.innerHTML =
        '<div style="height: 10px; color: black; text-decoration: none;"></div>';

      await act(() => {
        ReactDOMClient.hydrateRoot(
          element,
          <div
            style={{textDecoration: 'none', color: 'black', height: '10px'}}
          />,
        );
      });
    } finally {
      delete document.documentMode;
    }
  });

  it('should warn when the style property differs on whitespace in non-IE browsers', async () => {
    const element = document.createElement('div');

    element.innerHTML =
      '<div style="text-decoration: none; color: black; height: 10px;"></div>';

    await act(() => {
      ReactDOMClient.hydrateRoot(
        element,
        <div
          style={{textDecoration: 'none', color: 'black', height: '10px'}}
        />,
      );
    });
    assertConsoleErrorDev([
      "A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. " +
        "This won't be patched up. This can happen if a SSR-ed Client Component used:\n" +
        '\n' +
        "- A server/client branch `if (typeof window !== 'undefined')`.\n" +
        "- Variable input such as `Date.now()` or `Math.random()` which changes each time it's called.\n" +
        "- Date formatting in a user's locale which doesn't match the server.\n" +
        '- External changing data without sending a snapshot of it along with the HTML.\n' +
        '- Invalid HTML tag nesting.\n\nIt can also happen if the client has a browser extension ' +
        'installed which messes with the HTML before React loaded.\n' +
        '\n' +
        'https://react.dev/link/hydration-mismatch\n' +
        '\n' +
        '  <div\n' +
        '    style={{\n' +
        '+     textDecoration: "none"\n' +
        '+     color: "black"\n' +
        '-     color: "black"\n' +
        '+     height: "10px"\n' +
        '-     height: "10px"\n' +
        '-     text-decoration: "none"\n' +
        '    }}\n' +
        '  >\n' +
        '\n    in div (at **)',
    ]);
  });

  it('should throw rendering portals on the server', () => {
    const div = document.createElement('div');
    expect(() => {
      ReactDOMServer.renderToString(
        <div>{ReactDOM.createPortal(<div />, div)}</div>,
      );
    }).toThrow(
      'Portals are not currently supported by the server renderer. ' +
        'Render them conditionally so that they only appear on the client render.',
    );
  });

  it('should be able to render and hydrate Mode components', async () => {
    class ComponentWithWarning extends React.Component {
      componentWillMount() {
        // Expected warning
      }
      render() {
        return 'Hi';
      }
    }

    const markup = (
      <React.StrictMode>
        <ComponentWithWarning />
      </React.StrictMode>
    );

    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(markup);
    assertConsoleWarnDev([
      'componentWillMount has been renamed, and is not recommended for use. ' +
        'See https://react.dev/link/unsafe-component-lifecycles for details.\n' +
        '\n' +
        '* Move code from componentWillMount to componentDidMount (preferred in most cases) or the constructor.\n' +
        '\n' +
        'Please update the following components: ComponentWithWarning\n' +
        '    in ComponentWithWarning (at **)',
    ]);
    expect(element.textContent).toBe('Hi');

    await act(() => {
      ReactDOMClient.hydrateRoot(element, markup);
    });
    assertConsoleWarnDev([
      'componentWillMount has been renamed, and is not recommended for use. ' +
        'See https://react.dev/link/unsafe-component-lifecycles for details.\n' +
        '\n' +
        '* Move code with side effects to componentDidMount, and set initial state in the constructor.\n' +
        '* Rename componentWillMount to UNSAFE_componentWillMount to suppress this warning in non-strict mode. ' +
        'In React 18.x, only the UNSAFE_ name will work. ' +
        'To rename all deprecated lifecycles to their new names, ' +
        'you can run `npx react-codemod rename-unsafe-lifecycles` in your project source folder.\n' +
        '\n' +
        'Please update the following components: ComponentWithWarning',
    ]);
    expect(element.textContent).toBe('Hi');
  });

  it('replays effects when hydrating a StrictMode subtree', async () => {
    const log = [];
    function Child() {
      React.useLayoutEffect(() => {
        log.push('layout mount');
        return () => log.push('layout unmount');
      }, []);
      React.useEffect(() => {
        log.push('effect mount');
        return () => log.push('effect unmount');
      }, []);
      return <span>Hello</span>;
    }

    function App() {
      return (
        <div>
          <Child />
        </div>
      );
    }

    const markup = (
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );

    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(markup);
    expect(element.textContent).toBe('Hello');

    await act(() => {
      ReactDOMClient.hydrateRoot(element, markup);
    });

    if (__DEV__) {
      expect(log).toEqual([
        'layout mount',
        'effect mount',
        'layout unmount',
        'effect unmount',
        'layout mount',
        'effect mount',
      ]);
    } else {
      expect(log).toEqual(['layout mount', 'effect mount']);
    }
  });

  it('should be able to render and hydrate forwardRef components', async () => {
    const FunctionComponent = ({label, forwardedRef}) => (
      <div ref={forwardedRef}>{label}</div>
    );
    const WrappedFunctionComponent = React.forwardRef((props, ref) => (
      <FunctionComponent {...props} forwardedRef={ref} />
    ));

    const ref = React.createRef();
    const markup = <WrappedFunctionComponent ref={ref} label="Hi" />;

    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(markup);
    expect(element.textContent).toBe('Hi');
    expect(ref.current).toBe(null);

    await act(() => {
      ReactDOMClient.hydrateRoot(element, markup);
    });
    expect(element.textContent).toBe('Hi');
    expect(ref.current.tagName).toBe('DIV');
  });

  it('should be able to render and hydrate Profiler components', async () => {
    const callback = jest.fn();
    const markup = (
      <React.Profiler id="profiler" onRender={callback}>
        <div>Hi</div>
      </React.Profiler>
    );

    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(markup);
    expect(element.textContent).toBe('Hi');
    expect(callback).not.toHaveBeenCalled();

    await act(() => {
      ReactDOMClient.hydrateRoot(element, markup);
    });
    expect(element.textContent).toBe('Hi');
    if (__DEV__) {
      expect(callback).toHaveBeenCalledTimes(1);
      const [id, phase] = callback.mock.calls[0];
      expect(id).toBe('profiler');
      expect(phase).toBe('mount');
    } else {
      expect(callback).toHaveBeenCalledTimes(0);
    }
  });

  // Regression test for https://github.com/react/react/issues/11423
  it('should ignore noscript content on the client and not warn about mismatches', async () => {
    const callback = jest.fn();
    const TestComponent = ({onRender}) => {
      onRender();
      return <div>Enable JavaScript to run this app.</div>;
    };
    const markup = (
      <noscript>
        <TestComponent onRender={callback} />
      </noscript>
    );

    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(markup);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(element.textContent).toBe(
      '<div>Enable JavaScript to run this app.</div>',
    );

    await act(() => {
      ReactDOMClient.hydrateRoot(element, markup);
    });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(element.textContent).toBe(
      '<div>Enable JavaScript to run this app.</div>',
    );
  });

  it('should be able to use lazy components after hydrating', async () => {
    let resolveLazy;
    const Lazy = React.lazy(
      () =>
        new Promise(resolve => {
          resolveLazy = () => {
            resolve({
              default: function World() {
                return 'world';
              },
            });
          };
        }),
    );
    class HelloWorld extends React.Component {
      state = {isClient: false};
      componentDidMount() {
        this.setState({
          isClient: true,
        });
      }
      render() {
        return (
          <div>
            Hello{' '}
            {this.state.isClient && (
              <React.Suspense fallback="loading">
                <Lazy />
              </React.Suspense>
            )}
          </div>
        );
      }
    }

    const element = document.createElement('div');
    element.innerHTML = ReactDOMServer.renderToString(<HelloWorld />);
    expect(element.textContent).toBe('Hello ');

    await act(() => {
      ReactDOMClient.hydrateRoot(element, <HelloWorld />);
    });
    expect(element.textContent).toBe('Hello loading');

    // Resolve Lazy component
    await act(() => resolveLazy());
    expect(element.textContent).toBe('Hello world');
  });

  it('does not re-enter hydration after committing the first one', async () => {
    const finalHTML = ReactDOMServer.renderToString(<div />);
    const container = document.createElement('div');
    container.innerHTML = finalHTML;
    const root = await act(() =>
      ReactDOMClient.hydrateRoot(container, <div />),
    );
    await act(() => root.render(null));
    // This should not reenter hydration state and therefore not trigger hydration
    // warnings.
    await act(() => root.render(<div />));
  });

  // regression test for https://github.com/react/react/issues/17170
  it('should not warn if dangerouslySetInnerHtml=undefined', async () => {
    const domElement = document.createElement('div');
    const reactElement = (
      <div dangerouslySetInnerHTML={undefined}>
        <p>Hello, World!</p>
      </div>
    );
    const markup = ReactDOMServer.renderToStaticMarkup(reactElement);
    domElement.innerHTML = markup;

    await act(() => {
      ReactDOMClient.hydrateRoot(domElement, reactElement);
    });

    expect(domElement.innerHTML).toEqual(markup);
  });

  it('should warn if innerHTML mismatches with dangerouslySetInnerHTML=undefined and children on the client', async () => {
    const domElement = document.createElement('div');
    const markup = ReactDOMServer.renderToStaticMarkup(
      <div dangerouslySetInnerHTML={{__html: '<p>server</p>'}} />,
    );
    domElement.innerHTML = markup;

    await act(() => {
      ReactDOMClient.hydrateRoot(
        domElement,
        <div dangerouslySetInnerHTML={undefined}>
          <p>client</p>
        </div>,
        {onRecoverableError: error => {}},
      );
    });

    expect(domElement.innerHTML).not.toEqual(markup);
  });

  it('should warn if innerHTML mismatches with dangerouslySetInnerHTML=undefined on the client', async () => {
    const domElement = document.createElement('div');
    const markup = ReactDOMServer.renderToStaticMarkup(
      <div dangerouslySetInnerHTML={{__html: '<p>server</p>'}} />,
    );
    domElement.innerHTML = markup;

    await act(() => {
      ReactDOMClient.hydrateRoot(
        domElement,
        <div dangerouslySetInnerHTML={undefined} />,
        {onRecoverableError: error => {}},
      );
    });

    expect(domElement.innerHTML).not.toEqual(markup);
  });

  it('should warn when hydrating read-only properties', async () => {
    const readOnlyProperties = [
      'offsetParent',
      'offsetTop',
      'offsetLeft',
      'offsetWidth',
      'offsetHeight',
      'isContentEditable',
      'outerText',
      'outerHTML',
    ];
    // eslint-disable-next-line no-for-of-loops/no-for-of-loops
    for (const readOnlyProperty of readOnlyProperties) {
      const props = {};
      props[readOnlyProperty] = 'hello';
      const jsx = React.createElement('my-custom-element', props);
      const element = document.createElement('div');
      element.innerHTML = ReactDOMServer.renderToString(jsx);
      await act(() => {
        ReactDOMClient.hydrateRoot(element, jsx);
      });
      assertConsoleErrorDev([
        `Assignment to read-only property will result in a no-op: \`${readOnlyProperty}\`
            in my-custom-element (at **)`,
      ]);
    }
  });

  it('should only assign properties on hydration that are not in the HTML', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const jsx = React.createElement('my-custom-element', {
      str: 'string',
      obj: {foo: 'bar'},
    });

    container.innerHTML = ReactDOMServer.renderToString(jsx);
    const customElement = container.querySelector('my-custom-element');

    // Install setters to activate `in` check
    Object.defineProperty(customElement, 'str', {
      set: function (x) {
        this._str = x;
      },
      get: function () {
        return this._str;
      },
    });
    Object.defineProperty(customElement, 'obj', {
      set: function (x) {
        this._obj = x;
      },
      get: function () {
        return this._obj;
      },
    });

    await act(() => {
      ReactDOMClient.hydrateRoot(container, jsx);
    });

    expect(customElement.getAttribute('str')).toBe('string');
    expect(customElement.getAttribute('obj')).toBe(null);
    expect(customElement.str).toBe(undefined);
    expect(customElement.obj).toBe(jsx.props.obj);
  });

  it('refers users to apis that support Suspense when something suspends', async () => {
    const theInfinitePromise = new Promise(() => {});
    function InfiniteSuspend() {
      throw theInfinitePromise;
    }

    function App({isClient}) {
      return (
        <div>
          <React.Suspense fallback={'fallback'}>
            {isClient ? 'resolved' : <InfiniteSuspend />}
          </React.Suspense>
        </div>
      );
    }
    const container = document.createElement('div');
    container.innerHTML = ReactDOMServer.renderToString(
      <App isClient={false} />,
    );

    const errors = [];
    ReactDOMClient.hydrateRoot(container, <App isClient={true} />, {
      onRecoverableError(error, errorInfo) {
        errors.push(error.message);
      },
    });

    await waitForAll([]);
    expect(errors.length).toBe(1);
    if (__DEV__) {
      expect(errors[0]).toBe(
        'Switched to client rendering because the server rendering aborted due to:\n\n' +
          'The server used "renderToString" ' +
          'which does not support Suspense. If you intended for this Suspense boundary to render ' +
          'the fallback content on the server consider throwing an Error somewhere within the ' +
          'Suspense boundary. If you intended to have the server wait for the suspended component ' +
          'please switch to "renderToPipeableStream" which supports Suspense on the server',
      );
    } else {
      expect(errors[0]).toBe(
        'The server could not finish this Suspense boundary, likely due to ' +
          'an error during server rendering. Switched to client rendering.',
      );
    }
  });

  it('refers users to apis that support Suspense when something suspends (browser)', async () => {
    const theInfinitePromise = new Promise(() => {});
    function InfiniteSuspend() {
      throw theInfinitePromise;
    }

    function App({isClient}) {
      return (
        <div>
          <React.Suspense fallback={'fallback'}>
            {isClient ? 'resolved' : <InfiniteSuspend />}
          </React.Suspense>
        </div>
      );
    }
    const container = document.createElement('div');
    container.innerHTML = ReactDOMServerBrowser.renderToString(
      <App isClient={false} />,
    );

    const errors = [];
    ReactDOMClient.hydrateRoot(container, <App isClient={true} />, {
      onRecoverableError(error, errorInfo) {
        errors.push(error.message);
      },
    });

    await waitForAll([]);
    expect(errors.length).toBe(1);
    if (__DEV__) {
      expect(errors[0]).toBe(
        'Switched to client rendering because the server rendering aborted due to:\n\n' +
          'The server used "renderToString" ' +
          'which does not support Suspense. If you intended for this Suspense boundary to render ' +
          'the fallback content on the server consider throwing an Error somewhere within the ' +
          'Suspense boundary. If you intended to have the server wait for the suspended component ' +
          'please switch to "renderToReadableStream" which supports Suspense on the server',
      );
    } else {
      expect(errors[0]).toBe(
        'The server could not finish this Suspense boundary, likely due to ' +
          'an error during server rendering. Switched to client rendering.',
      );
    }
  });

  it('allows rendering extra hidden inputs in a form', async () => {
    const element = document.createElement('div');
    element.innerHTML =
      '<form>' +
      '<input type="hidden" /><input type="hidden" name="a" value="A" />' +
      '<input type="hidden" /><input type="submit" name="b" value="B" />' +
      '<input type="hidden" /><button name="c" value="C"></button>' +
      '<input type="hidden" />' +
      '</form>';
    const form = element.firstChild;
    const ref = React.createRef();
    const a = React.createRef();
    const b = React.createRef();
    const c = React.createRef();
    await act(async () => {
      ReactDOMClient.hydrateRoot(
        element,
        <form ref={ref}>
          <input type="hidden" name="a" value="A" ref={a} />
          <input type="submit" name="b" value="B" ref={b} />
          <button name="c" value="C" ref={c} />
        </form>,
      );
    });

    // The content should not have been client rendered.
    expect(ref.current).toBe(form);

    expect(a.current.name).toBe('a');
    expect(a.current.value).toBe('A');
    expect(b.current.name).toBe('b');
    expect(b.current.value).toBe('B');
    expect(c.current.name).toBe('c');
    expect(c.current.value).toBe('C');
  });

  // Browser extensions and servers add them. In the container, other rules apply than in it.
  it.each([
    ['the container', '<input type="hidden">', <input name="b" />],
    ['the container', '<input type="hidden" name="x">', <input name="b" />],
    ['the container', '<input type="hidden" name="b">', <input name="b" />],
    [
      'the container',
      '<input type="hidden"><input type="hidden">',
      <input name="b" />,
    ],
    [
      'the container',
      '<input type="hidden" name="x">',
      <input type="hidden" name="b" />,
    ],
    ['an element', '<input type="hidden" name="x">', <input name="b" />],
    [
      'an element',
      '<input type="hidden" name="x">',
      <input type="hidden" name="b" />,
    ],
  ])(
    'skips past extra hidden inputs in front of an input in %s: %s',
    async (place, extra, element) => {
      const ref = React.createRef();
      const input = React.cloneElement(element, {ref});
      const content = (
        <>
          <p>a</p>
          {input}
          <p>z</p>
        </>
      );
      const container = document.createElement('div');
      container.innerHTML = ReactDOMServer.renderToString(
        place === 'the container' ? content : <main>{content}</main>,
      );
      const field = container.querySelector('input');
      field.insertAdjacentHTML('beforebegin', extra);
      const html = container.innerHTML;
      const errors = [];
      await act(() =>
        ReactDOMClient.hydrateRoot(
          container,
          place === 'the container' ? content : <main>{content}</main>,
          {onRecoverableError: error => errors.push(error.message)},
        ),
      );
      expect(errors).toEqual([]);
      expect(ref.current).toBe(field);
      expect(container.innerHTML).toBe(html);
    },
  );

  // Password managers and other extensions often add them after everything else.
  it.each([
    ['an element', '<div><p>a</p>', '</div>', () => <p>a</p>],
    ['an empty element', '<div>', '</div>', () => null],
    [
      'a boundary',
      '<div><!--$--><p>a</p>',
      '<!--/$--></div>',
      () => (
        <React.Suspense fallback="b">
          <p>a</p>
        </React.Suspense>
      ),
    ],
  ])(
    'skips past extra hidden inputs at the end of %s',
    async (place, start, end, render) => {
      const content = render();
      const hidden = '<input type="hidden" name="x" value="X">';
      async function hydrate(html) {
        const container = document.createElement('div');
        container.innerHTML = html;
        const element = container.firstChild;
        const errors = [];
        const root = await act(() =>
          ReactDOMClient.hydrateRoot(container, <div>{content}</div>, {
            onRecoverableError: error => errors.push(error.message),
          }),
        );
        const isKept =
          container.firstChild === element && container.innerHTML === html;
        // An update still finds its place.
        await act(() =>
          root.render(
            <div>
              {content}
              <b>c</b>
            </div>,
          ),
        );
        expect(container.querySelector('b').textContent).toBe('c');
        return {errors: errors.length, isKept};
      }
      expect(await hydrate(start + hidden + end)).toEqual({
        errors: 0,
        isKept: true,
      });
      expect(await hydrate(start + hidden + hidden + end)).toEqual({
        errors: 0,
        isKept: true,
      });

      // Anything else that's left still doesn't match, also next to one.
      const mismatch = {errors: 1, isKept: false};
      expect(await hydrate(start + '<i></i>' + end)).toEqual(mismatch);
      expect(await hydrate(start + hidden + '<i></i>' + end)).toEqual(mismatch);
      expect(await hydrate(start + '<i></i>' + hidden + end)).toEqual(mismatch);
    },
  );

  it.each([
    ['in the middle', '<p>a</p><p>b</p>', ''],
    ['at the end', '<p>a</p><p>b</p>', 'end'],
    [
      'in the middle, with an extra one',
      '<p>a</p><input type="hidden" name="x"><p>b</p>',
      '',
    ],
    [
      'at the end, with an extra one',
      '<p>a</p><p>b</p><input type="hidden" name="x">',
      'end',
    ],
  ])(
    'reports a hidden input that is missing in the HTML %s',
    async (name, html, place) => {
      const container = document.createElement('div');
      container.innerHTML = '<div>' + html + '</div>';
      const field = <input type="hidden" name="b" defaultValue="B" />;
      const errors = [];
      await act(() =>
        ReactDOMClient.hydrateRoot(
          container,
          <div>
            <p>a</p>
            {place === 'end' ? null : field}
            <p>b</p>
            {place === 'end' ? field : null}
          </div>,
          {onRecoverableError: error => errors.push(error.message)},
        ),
      );
      expect(errors.length).toBe(1);
      if (__DEV__) {
        expect(errors[0]).toMatch(/\+ +<input type="hidden" name="b"/);
      }
      expect(container.querySelector('[name=b]').value).toBe('B');
      expect(container.querySelector('[name=x]')).toBe(null);
    },
  );

  it('allows rendering extra hidden inputs immediately before a text instance', async () => {
    const element = document.createElement('div');
    element.innerHTML =
      '<button><input name="a" value="A" type="hidden" />Click <!-- -->me</button>';
    const button = element.firstChild;
    const ref = React.createRef();
    const extraText = 'me';

    await act(() => {
      ReactDOMClient.hydrateRoot(
        element,
        <button ref={ref}>Click {extraText}</button>,
      );
    });

    expect(ref.current).toBe(button);
  });

  // https://github.com/react/react/issues/35446
  it('should listen to custom events of a custom element', async () => {
    const log = [];
    function myEvent() {
      const event = document.createEvent('Event');
      event.initEvent('my-event', false, false);
      return event;
    }
    function App({count}) {
      return (
        <my-custom-element
          onmy-event={() => log.push('my-event ' + count)}
          onmy-eventCapture={() => log.push('capture ' + count)}
          onClick={() => log.push('click ' + count)}
        />
      );
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    try {
      container.innerHTML = ReactDOMServer.renderToString(<App count={1} />);
      const element = container.firstChild;
      const root = await act(() =>
        ReactDOMClient.hydrateRoot(container, <App count={1} />),
      );
      expect(container.firstChild).toBe(element);

      element.dispatchEvent(myEvent());
      element.click();
      expect(log).toEqual(['capture 1', 'my-event 1', 'click 1']);

      log.length = 0;
      await act(() => root.render(<App count={2} />));
      element.dispatchEvent(myEvent());
      element.click();
      expect(log).toEqual(['capture 2', 'my-event 2', 'click 2']);
    } finally {
      document.body.removeChild(container);
    }
  });

  it('hydrates a <noscript> with text that the server has to escape', async () => {
    const App = ({text}) => (
      <div>
        <noscript>{"It's <off> & on"}</noscript>
        <i>{text}</i>
      </div>
    );
    const container = document.createElement('div');
    container.innerHTML = ReactDOMServer.renderToString(<App text="a" />);
    // Browsers that run scripts don't parse it.
    const noscript = container.querySelector('noscript');
    noscript.textContent = 'It&#x27;s &lt;off&gt; &amp; on';
    const errors = [];
    await act(() =>
      ReactDOMClient.hydrateRoot(container, <App text="a" />, {
        onRecoverableError: error => errors.push(error.message),
      }),
    );
    expect(errors).toEqual([]);
    expect(container.querySelector('noscript')).toBe(noscript);

    // It isn't in the description of another difference either.
    const other = document.createElement('div');
    other.innerHTML = ReactDOMServer.renderToString(<App text="a" />);
    other.querySelector('noscript').textContent = 'It&#x27;s';
    await act(() =>
      ReactDOMClient.hydrateRoot(other, <App text="b" />, {
        onRecoverableError: error => errors.push(error.message),
      }),
    );
    expect(errors.length).toBe(1);
    expect(errors[0]).not.toContain('off');
  });

  // Another render can hide it if hydrating changed something, so there's none.
  it.each([
    ['a textarea with a text', () => <textarea>text</textarea>],
    ['a textarea with a number', () => <textarea>{0}</textarea>],
    ['a textarea with an empty text', () => <textarea>{''}</textarea>],
    ['a textarea with an array', () => <textarea>{['text']}</textarea>],
    ['a textarea with a line break', () => <textarea>{'\n\na\n'}</textarea>],
    ['a textarea with defaultValue', () => <textarea defaultValue={'\na'} />],
    [
      'a textarea without a value',
      () => <textarea value={null}>text</textarea>,
    ],
    [
      'a select with a selected option',
      () => (
        <select>
          <option>a</option>
          <option selected={true}>b</option>
        </select>
      ),
    ],
    [
      'a select with defaultValue',
      () => (
        <select defaultValue="b 1">
          <option>a</option>
          <option>b {1}</option>
        </select>
      ),
    ],
    [
      'a select with several values',
      () => (
        <select multiple={true} value={['a', 'c']} readOnly={true}>
          <option>a</option>
          <option>b</option>
          <option value="c">{['c', 'd']}</option>
        </select>
      ),
    ],
    [
      'an option with HTML',
      () => (
        <select defaultValue="b">
          <option>a</option>
          <option value="b" dangerouslySetInnerHTML={{__html: 'raw'}} />
        </select>
      ),
    ],
    [
      'a checkbox with checked',
      () => <input type="checkbox" checked={true} readOnly={true} />,
    ],
    [
      'a checkbox with defaultChecked',
      () => <input type="checkbox" defaultChecked={true} />,
    ],
    [
      'radio buttons',
      () => (
        <p>
          <input type="radio" name="a" value="b" />
          <input type="radio" name="a" value="c" defaultChecked={true} />
        </p>
      ),
    ],
    ['a field with value', () => <input value="a" readOnly={true} />],
    ['a number', () => <input type="number" defaultValue={0} />],
    ['a date', () => <input type="date" defaultValue="2020-01-02" />],
    ['a button', () => <input type="submit" />],
    ['a style', () => <style>{'a > b {}'}</style>],
    [
      'a script',
      () => (
        <script type="text/plain" dangerouslySetInnerHTML={{__html: 'a < b'}} />
      ),
    ],
    ['HTML', () => <pre dangerouslySetInnerHTML={{__html: '\n<b>a</b>'}} />],
    ['a line break', () => <pre>{'\na'}</pre>],
  ])('leaves %s as it was in the HTML', async (name, render) => {
    spyOnDev(console, 'error').mockImplementation(() => {});
    const form = document.createElement('form');
    form.innerHTML = ReactDOMServer.renderToString(render());
    const getState = () =>
      Array.from(form.querySelectorAll('*')).map(node => [
        node,
        node.value,
        node.defaultValue,
        node.checked,
        node.defaultChecked,
        node.selected,
        node.textContent,
      ]);
    const state = getState();
    const onError = jest.fn();
    await act(() => {
      ReactDOMClient.hydrateRoot(form, render(), {onRecoverableError: onError});
    });
    expect(onError).not.toHaveBeenCalled();
    expect(getState()).toEqual(state);
    form.reset();
    expect(getState()).toEqual(state);
  });

  // Hydration looks at the name of each element. These are the special ones.
  it.each([
    [
      'input',
      '<input type="hidden" name="a" value="A">',
      () => <input type="hidden" name="a" defaultValue="A" />,
    ],
    [
      'INPUT',
      '<INPUT TYPE="hidden" NAME="a" VALUE="A">',
      () => <input type="hidden" name="a" defaultValue="A" />,
    ],
    [
      'input',
      '<input name="b"><input type="hidden">',
      () => <input name="b" />,
    ],
    [
      'input',
      '<input type="hidden"><input name="b">',
      () => <input name="b" />,
    ],
    ['div', '<input type="hidden"><DIV>b</DIV>', () => <div>b</div>],
    [
      'my-element',
      '<my-element>b</my-element>',
      () => <my-element>b</my-element>,
    ],
    [
      'my-element',
      '<MY-ELEMENT>b</MY-ELEMENT>',
      () => <my-element>b</my-element>,
    ],
    [
      'button',
      '<button is="my-button">b</button>',
      () => <button is="my-button">b</button>,
    ],
    [
      'foreignObject',
      '<svg><foreignObject><p>b</p></foreignObject></svg>',
      () => (
        <svg>
          <foreignObject>
            <p>b</p>
          </foreignObject>
        </svg>
      ),
    ],
    [
      'font-face',
      '<svg><font-face></font-face></svg>',
      () => (
        <svg>
          <font-face />
        </svg>
      ),
    ],
    [
      'annotation-xml',
      '<math><annotation-xml>b</annotation-xml></math>',
      () => (
        <math>
          <annotation-xml>b</annotation-xml>
        </math>
      ),
    ],
  ])('hydrates <%s> from %s', async (name, html, render) => {
    const container = document.createElement('div');
    container.innerHTML = '<main><p>before</p>' + html + '<p>after</p></main>';
    const nodes = Array.from(container.querySelectorAll('*')).filter(
      node => node.outerHTML !== '<input type="hidden">',
    );
    const errors = [];
    await act(() =>
      ReactDOMClient.hydrateRoot(
        container,
        <main>
          <p>before</p>
          {render()}
          <p>after</p>
        </main>,
        {onRecoverableError: error => errors.push(error.message)},
      ),
    );
    expect(errors).toEqual([]);
    // None of them was created again.
    nodes.forEach(node => expect(container.contains(node)).toBe(true));
    expect(
      nodes.some(node => node.nodeName.toLowerCase() === name.toLowerCase()),
    ).toBe(true);
  });

  it('only listens to custom events of elements with a custom name after hydration', async () => {
    const events = [];
    const listen = name => () => events.push(name);
    function App() {
      return (
        <>
          <my-element onmy-event={listen('my-element')} />
          <annotation-xml onmy-event={listen('annotation-xml')} />
        </>
      );
    }
    const container = document.createElement('div');
    container.innerHTML =
      '<my-element></my-element><annotation-xml></annotation-xml>';
    spyOnDev(console, 'error').mockImplementation(() => {});
    await act(() => ReactDOMClient.hydrateRoot(container, <App />));
    Array.from(container.children).forEach(node => {
      const event = document.createEvent('Event');
      event.initEvent('my-event', true, true);
      node.dispatchEvent(event);
    });
    expect(events).toEqual(['my-element']);
  });

  it('#15446: loads an image again if it failed before React was there', async () => {
    const App = ({src}) => (
      <div>
        <img id="failed" src={src} onError={() => {}} />
        <img id="loaded" src={src} onError={() => {}} />
        <img id="loading" src={src} onError={() => {}} />
        <img id="unused" src={src} />
      </div>
    );
    const container = document.createElement('div');
    container.innerHTML = ReactDOMServer.renderToString(<App src="/a.png" />);
    const loadedAgain = [];
    container.querySelectorAll('img').forEach(image => {
      const {id} = image;
      const src = image.src;
      Object.defineProperties(image, {
        complete: {value: id !== 'loading'},
        naturalWidth: {value: id === 'loaded' ? 5 : 0},
        src: {get: () => src, set: value => loadedAgain.push([id, value])},
      });
    });
    await act(() =>
      ReactDOMClient.hydrateRoot(container, <App src="/a.png" />),
    );
    expect(loadedAgain).toEqual([['failed', 'http://localhost/a.png']]);
  });

  it('#25038: removes the HTML if the app renders nothing', async () => {
    const App = ({isEmpty}) => (isEmpty ? null : <p>new</p>);
    async function hydrate(html, element = <App isEmpty={true} />) {
      const container = document.createElement('div');
      container.innerHTML = html;
      const errors = [];
      let root;
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, element, {
          onRecoverableError: error => errors.push(error.message),
        });
      });
      return {container, errors, root};
    }
    const {container, errors, root} = await hydrate('<p>old</p>');
    expect(container.innerHTML).toBe('');
    expect(errors.length).toBe(1);
    // The second one is for builds.
    expect(errors[0]).toMatch(/didn't match the client|error #418/);
    await act(() => root.render(<App isEmpty={false} />));
    expect(container.innerHTML).toBe('<p>new</p>');

    // Text, and a boundary.
    const contents = ['old', '<!--$--><p>old</p><!--/$-->'];
    for (let i = 0; i < contents.length; i++) {
      const removed = await hydrate(contents[i]);
      expect(removed.container.innerHTML).toBe('');
      expect(removed.errors.length).toBe(1);
    }

    // Nothing in these could have come from the app.
    const others = ['', '\n  ', '<script></script>'];
    for (let i = 0; i < others.length; i++) {
      const kept = await hydrate(others[i]);
      expect(kept.container.innerHTML).toBe(others[i]);
      expect(kept.errors).toEqual([]);
    }

    // If something hydrated, what comes after it stays, as before.
    const result = await hydrate('<p>new</p><i>other</i>', <App />);
    expect(result.container.innerHTML).toBe('<p>new</p><i>other</i>');
    expect(result.errors).toEqual([]);
  });

  it('does not warn about defaultChecked on an element that is not an input', async () => {
    const element = (
      <div defaultChecked={true}>
        <p defaultChecked={false}>text</p>
      </div>
    );
    const container = document.createElement('div');
    container.innerHTML = ReactDOMServer.renderToString(element);
    expect(container.innerHTML).toBe('<div><p>text</p></div>');
    // Fails if there's a warning.
    await act(() => ReactDOMClient.hydrateRoot(container, element));
  });
});

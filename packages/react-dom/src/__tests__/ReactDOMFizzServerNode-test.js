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

let Stream;
let React;
let ReactDOMFizzServer;
let Suspense;
let act;

describe('ReactDOMFizzServerNode', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMFizzServer = require('react-dom/server');
    Stream = require('stream');
    Suspense = React.Suspense;
    act = require('internal-test-utils').act;
  });

  function getTestWritable() {
    const writable = new Stream.PassThrough();
    writable.setEncoding('utf8');
    const output = {result: '', error: undefined};
    writable.on('data', chunk => {
      output.result += chunk;
    });
    writable.on('error', error => {
      output.error = error;
    });
    const completed = new Promise(resolve => {
      writable.on('finish', () => {
        resolve();
      });
      writable.on('error', () => {
        resolve();
      });
    });
    return {writable, completed, output};
  }

  const theError = new Error('This is an error');
  function Throw() {
    throw theError;
  }
  const theInfinitePromise = new Promise(() => {});
  function InfiniteSuspend() {
    throw theInfinitePromise;
  }

  async function readContentWeb(stream) {
    const reader = stream.getReader();
    let content = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        return content;
      }
      content += Buffer.from(value).toString('utf8');
    }
  }

  it('should call renderToPipeableStream', async () => {
    const {writable, output} = getTestWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>hello world</div>,
      );
      pipe(writable);
    });
    expect(output.result).toMatchInlineSnapshot(`"<div>hello world</div>"`);
  });

  it('should support web streams', async () => {
    const stream = await act(() =>
      ReactDOMFizzServer.renderToReadableStream(<div>hello world</div>),
    );
    const result = await readContentWeb(stream);
    expect(result).toMatchInlineSnapshot(`"<div>hello world</div>"`);
  });

  it('flush fully if piping in on onShellReady', async () => {
    const {writable, output} = getTestWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>hello world</div>,
        {
          onShellReady() {
            pipe(writable);
          },
        },
      );
    });
    expect(output.result).toMatchInlineSnapshot(`"<div>hello world</div>"`);
  });

  it('should emit DOCTYPE at the root of the document', async () => {
    const {writable, output} = getTestWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <html>
          <body>hello world</body>
        </html>,
      );
      pipe(writable);
    });
    // with Float, we emit empty heads if they are elided when rendering <html>
    if (gate(flags => flags.enableFizzBlockingRender)) {
      expect(output.result).toMatchInlineSnapshot(
        `"<!DOCTYPE html><html><head><link rel="expect" href="#_R_" blocking="render"/></head><body>hello world<template id="_R_"></template></body></html>"`,
      );
    } else {
      expect(output.result).toMatchInlineSnapshot(
        `"<!DOCTYPE html><html><head></head><body>hello world</body></html>"`,
      );
    }
  });

  it('should emit bootstrap script src at the end', async () => {
    const {writable, output} = getTestWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>hello world</div>,
        {
          bootstrapScriptContent: 'INIT();',
          bootstrapScripts: ['init.js'],
          bootstrapModules: ['init.mjs'],
        },
      );
      pipe(writable);
    });
    expect(output.result).toMatchInlineSnapshot(
      `"<link rel="preload" as="script" fetchPriority="low" href="init.js"/><link rel="modulepreload" fetchPriority="low" href="init.mjs"/><div>hello world</div><script id="_R_">INIT();</script><script src="init.js" async=""></script><script type="module" src="init.mjs" async=""></script>"`,
    );
  });

  it('should start writing after pipe', async () => {
    const {writable, output} = getTestWritable();
    let pipe;
    await act(() => {
      pipe = ReactDOMFizzServer.renderToPipeableStream(
        <div>hello world</div>,
      ).pipe;
    });
    // First we write our header.
    output.result +=
      '<!doctype html><html><head><title>test</title><head><body>';
    // Then React starts writing.
    pipe(writable);
    expect(output.result).toMatchInlineSnapshot(
      `"<!doctype html><html><head><title>test</title><head><body><div>hello world</div>"`,
    );
  });

  it('emits all HTML as one unit if we wait until the end to start', async () => {
    let hasLoaded = false;
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Wait() {
      if (!hasLoaded) {
        throw promise;
      }
      return 'Done';
    }
    let isCompleteCalls = 0;
    const {writable, output} = getTestWritable();
    const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
      <div>
        <Suspense fallback="Loading">
          <Wait />
        </Suspense>
      </div>,

      {
        onAllReady() {
          isCompleteCalls++;
        },
      },
    );
    await jest.runAllTimers();
    expect(output.result).toBe('');
    expect(isCompleteCalls).toBe(0);
    // Resolve the loading.
    hasLoaded = true;
    await resolve();

    await jest.runAllTimers();

    expect(output.result).toBe('');
    expect(isCompleteCalls).toBe(1);

    // First we write our header.
    output.result +=
      '<!doctype html><html><head><title>test</title><head><body>';
    // Then React starts writing.
    pipe(writable);
    expect(output.result).toMatchInlineSnapshot(
      `"<!doctype html><html><head><title>test</title><head><body><div><!--$-->Done<!-- --><!--/$--></div>"`,
    );
  });

  it('should error the stream when an error is thrown at the root', async () => {
    const reportedErrors = [];
    const reportedShellErrors = [];
    let shellReadyCalls = 0;
    let allReadyCalls = 0;
    const {writable, output, completed} = getTestWritable();
    const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
      <div>
        <Throw />
      </div>,
      {
        onError(x) {
          reportedErrors.push(x);
        },
        onShellError(x) {
          reportedShellErrors.push(x);
        },
        onShellReady() {
          shellReadyCalls++;
        },
        onAllReady() {
          allReadyCalls++;
        },
      },
    );

    // The stream is errored once we start writing.
    pipe(writable);

    await completed;

    expect(output.error).toBe(theError);
    expect(output.result).toBe('');
    // This type of error is reported to the error callback too.
    expect(reportedErrors).toEqual([theError]);
    expect(reportedShellErrors).toEqual([theError]);
    expect(shellReadyCalls).toBe(0);
    expect(allReadyCalls).toBe(0);
  });

  it('should not report aborts after the shell has fatally errored', async () => {
    const reportedErrors = [];
    const reportedShellErrors = [];
    const {abort} = ReactDOMFizzServer.renderToPipeableStream(
      <div>
        <Suspense fallback="Loading">
          <InfiniteSuspend />
        </Suspense>
        <Throw />
      </div>,
      {
        onError(x) {
          reportedErrors.push(x);
        },
        onShellError(x) {
          reportedShellErrors.push(x);
        },
      },
    );

    await jest.runAllTimers();

    expect(reportedErrors).toEqual([theError]);
    expect(reportedShellErrors).toEqual([theError]);

    abort(new Error('too late'));

    expect(reportedErrors).toEqual([theError]);
    expect(reportedShellErrors).toEqual([theError]);
  });

  it('should error the stream when an error is thrown inside a fallback', async () => {
    const reportedErrors = [];
    const reportedShellErrors = [];
    const {writable, output, completed} = getTestWritable();
    const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
      <div>
        <Suspense fallback={<Throw />}>
          <InfiniteSuspend />
        </Suspense>
      </div>,

      {
        onError(x) {
          reportedErrors.push(x.message);
        },
        onShellError(x) {
          reportedShellErrors.push(x);
        },
      },
    );
    pipe(writable);

    await completed;

    expect(output.error).toBe(theError);
    expect(output.result).toBe('');
    expect(reportedErrors).toEqual([theError.message]);
    expect(reportedShellErrors).toEqual([theError]);
  });

  it('should not error the stream when an error is thrown inside suspense boundary', async () => {
    const reportedErrors = [];
    const reportedShellErrors = [];
    let allReadyCalls = 0;
    const {writable, output, completed} = getTestWritable();
    const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
      <div>
        <Suspense fallback={<div>Loading</div>}>
          <Throw />
        </Suspense>
      </div>,
      {
        onError(x) {
          reportedErrors.push(x);
        },
        onShellError(x) {
          reportedShellErrors.push(x);
        },
        onAllReady() {
          allReadyCalls++;
        },
      },
    );
    pipe(writable);

    await completed;

    expect(output.error).toBe(undefined);
    expect(output.result).toContain('Loading');
    // While no error is reported to the stream, the error is reported to the callback.
    expect(reportedErrors).toEqual([theError]);
    expect(reportedShellErrors).toEqual([]);
    // The shell stays valid, the boundary client-renders, and the render
    // completes, so onAllReady fires. This is documented behavior.
    expect(allReadyCalls).toBe(1);
  });

  it('should not attempt to render the fallback if the main content completes first', async () => {
    const {writable, output, completed} = getTestWritable();

    let renderedFallback = false;
    function Fallback() {
      renderedFallback = true;
      return 'Loading...';
    }
    function Content() {
      return 'Hi';
    }
    const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
      <Suspense fallback={<Fallback />}>
        <Content />
      </Suspense>,
    );
    pipe(writable);

    await completed;

    expect(output.result).toContain('Hi');
    expect(output.result).not.toContain('Loading');
    expect(renderedFallback).toBe(false);
  });

  it('should be able to complete by aborting even if the promise never resolves', async () => {
    let isCompleteCalls = 0;
    const errors = [];
    const {writable, output, completed} = getTestWritable();
    let abort;
    await act(() => {
      const pipeable = ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <Suspense fallback={<div>Loading</div>}>
            <InfiniteSuspend />
          </Suspense>
        </div>,
        {
          onError(x) {
            errors.push(x.message);
          },
          onAllReady() {
            isCompleteCalls++;
          },
        },
      );
      pipeable.pipe(writable);
      abort = pipeable.abort;
    });

    expect(output.result).toContain('Loading');
    expect(isCompleteCalls).toBe(0);

    abort(new Error('uh oh'));
    await jest.runAllTimers();

    await completed;

    expect(errors).toEqual(['uh oh']);
    expect(output.error).toBe(undefined);
    expect(output.result).toContain('Loading');
    expect(isCompleteCalls).toBe(1);
  });

  it('should fail the shell if you abort before work has begun', async () => {
    let isCompleteCalls = 0;
    const errors = [];
    const shellErrors = [];
    const {writable, output, completed} = getTestWritable();
    const {pipe, abort} = ReactDOMFizzServer.renderToPipeableStream(
      <div>
        <Suspense fallback={<div>Loading</div>}>
          <InfiniteSuspend />
        </Suspense>
      </div>,
      {
        onError(x) {
          errors.push(x.message);
        },
        onShellError(x) {
          shellErrors.push(x.message);
        },
        onAllReady() {
          isCompleteCalls++;
        },
      },
    );
    pipe(writable);

    // Currently we delay work so if we abort, we abort the remaining CPU
    // work as well.

    // Abort before running the timers that perform the work
    const theReason = new Error('uh oh');
    abort(theReason);

    jest.runAllTimers();

    await completed;

    expect(errors).toEqual(['uh oh']);
    expect(shellErrors).toEqual(['uh oh']);
    expect(output.error).toBe(theReason);
    expect(output.result).toBe('');
    expect(isCompleteCalls).toBe(0);
  });

  it('should report abort errors for every suspended task but fail the shell only once', async () => {
    const promise = new Promise(() => {});
    const rendered = [];
    function Suspend({label}) {
      rendered.push(label);
      React.use(promise);
      return null;
    }

    const errors = [];
    const shellErrors = [];
    const {abort} = ReactDOMFizzServer.renderToPipeableStream(
      <>
        <Suspense fallback="Loading...">
          <Suspend label="boundary" />
        </Suspense>
        <Suspend label="root one" />
        <Suspend label="root two" />
      </>,
      {
        onError(error) {
          errors.push(error.message);
        },
        onShellError(error) {
          shellErrors.push(error);
        },
      },
    );

    await jest.runAllTimers();
    expect(rendered).toEqual(['boundary', 'root one', 'root two']);

    const reason = new Error('abort reason');
    abort(reason);
    await jest.runAllTimers();

    expect(shellErrors).toEqual([reason]);
    expect(errors).toEqual(['abort reason', 'abort reason', 'abort reason']);
  });

  it('should be able to complete by abort when the fallback is also suspended', async () => {
    let isCompleteCalls = 0;
    const errors = [];
    const {writable, output, completed} = getTestWritable();
    let abort;
    await act(() => {
      const pipeable = ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <Suspense fallback="Loading">
            <Suspense fallback={<InfiniteSuspend />}>
              <InfiniteSuspend />
            </Suspense>
          </Suspense>
        </div>,
        {
          onError(x) {
            errors.push(x.message);
          },
          onAllReady() {
            isCompleteCalls++;
          },
        },
      );
      pipeable.pipe(writable);
      abort = pipeable.abort;
    });

    expect(output.result).toContain('Loading');
    expect(isCompleteCalls).toBe(0);

    abort();
    await jest.runAllTimers();

    await completed;

    expect(errors).toEqual([
      // There are two boundaries that abort
      'The render was aborted by the server without a reason.',
      'The render was aborted by the server without a reason.',
    ]);
    expect(output.error).toBe(undefined);
    expect(output.result).toContain('Loading');
    expect(isCompleteCalls).toBe(1);
  });

  it('should be able to get context value when promise resolves', async () => {
    class DelayClient {
      get() {
        if (this.resolved) return this.resolved;
        if (this.pending) return this.pending;
        return (this.pending = new Promise(resolve => {
          setTimeout(() => {
            delete this.pending;
            this.resolved = 'OK';
            resolve();
          }, 500);
        }));
      }
    }

    const DelayContext = React.createContext(undefined);
    const Component = () => {
      const client = React.useContext(DelayContext);
      if (!client) {
        return 'context not found.';
      }
      const result = client.get();
      if (typeof result === 'string') {
        return result;
      }
      throw result;
    };

    const client = new DelayClient();
    const {writable, output, completed} = getTestWritable();
    await act(() => {
      ReactDOMFizzServer.renderToPipeableStream(
        <DelayContext.Provider value={client}>
          <div>
            <Suspense fallback="loading">
              <Component />
            </Suspense>
          </div>
        </DelayContext.Provider>,
      ).pipe(writable);
    });

    expect(output.error).toBe(undefined);
    expect(output.result).toContain('loading');

    await completed;

    expect(output.error).toBe(undefined);
    expect(output.result).not.toContain('context never found');
    expect(output.result).toContain('OK');
  });

  it('should be able to get context value when calls renderToPipeableStream twice at the same time', async () => {
    class DelayClient {
      get() {
        if (this.resolved) return this.resolved;
        if (this.pending) return this.pending;
        return (this.pending = new Promise(resolve => {
          setTimeout(() => {
            delete this.pending;
            this.resolved = 'OK';
            resolve();
          }, 500);
        }));
      }
    }
    const DelayContext = React.createContext(undefined);
    const Component = () => {
      const client = React.useContext(DelayContext);
      if (!client) {
        return 'context never found';
      }
      const result = client.get();
      if (typeof result === 'string') {
        return result;
      }
      throw result;
    };

    const client0 = new DelayClient();
    const {
      writable: writable0,
      output: output0,
      completed: completed0,
    } = getTestWritable();
    const client1 = new DelayClient();
    const {
      writable: writable1,
      output: output1,
      completed: completed1,
    } = getTestWritable();
    await act(() => {
      ReactDOMFizzServer.renderToPipeableStream(
        <DelayContext.Provider value={client0}>
          <div>
            <Suspense fallback="loading">
              <Component />
            </Suspense>
          </div>
        </DelayContext.Provider>,
      ).pipe(writable0);
      ReactDOMFizzServer.renderToPipeableStream(
        <DelayContext.Provider value={client1}>
          <div>
            <Suspense fallback="loading">
              <Component />
            </Suspense>
          </div>
        </DelayContext.Provider>,
      ).pipe(writable1);
    });

    expect(output0.error).toBe(undefined);
    expect(output0.result).toContain('loading');

    expect(output1.error).toBe(undefined);
    expect(output1.result).toContain('loading');

    await Promise.all([completed0, completed1]);

    expect(output0.error).toBe(undefined);
    expect(output0.result).not.toContain('context never found');
    expect(output0.result).toContain('OK');

    expect(output1.error).toBe(undefined);
    expect(output1.result).not.toContain('context never found');
    expect(output1.result).toContain('OK');
  });

  it('should be able to pop context after suspending', async () => {
    class DelayClient {
      get() {
        if (this.resolved) return this.resolved;
        if (this.pending) return this.pending;
        return (this.pending = new Promise(resolve => {
          setTimeout(() => {
            delete this.pending;
            this.resolved = 'OK';
            resolve();
          }, 500);
        }));
      }
    }

    const DelayContext = React.createContext(undefined);
    const Component = () => {
      const client = React.useContext(DelayContext);
      if (!client) {
        return 'context not found.';
      }
      const result = client.get();
      if (typeof result === 'string') {
        return result;
      }
      throw result;
    };

    const client = new DelayClient();
    const {writable, output, completed} = getTestWritable();
    await act(() => {
      ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <DelayContext.Provider value={client}>
            <Suspense fallback="loading">
              <Component />
            </Suspense>
          </DelayContext.Provider>
          <DelayContext.Provider value={client}>
            <Suspense fallback="loading">
              <Component />
            </Suspense>
          </DelayContext.Provider>
        </div>,
      ).pipe(writable);
    });

    expect(output.error).toBe(undefined);
    expect(output.result).toContain('loading');

    await completed;

    expect(output.error).toBe(undefined);
    expect(output.result).not.toContain('context never found');
    expect(output.result).toContain('OK');
  });

  it('should not continue rendering after the writable ends unexpectedly', async () => {
    let hasLoaded = false;
    let resolve;
    let isComplete = false;
    let rendered = false;
    const promise = new Promise(r => (resolve = r));
    function Wait({prop}) {
      if (!hasLoaded) {
        throw promise;
      }
      rendered = true;
      return 'Done';
    }
    const errors = [];
    const {writable, completed} = getTestWritable();
    const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
      <div>
        <Suspense fallback={<div>Loading</div>}>
          <Wait />
        </Suspense>
      </div>,
      {
        onError(x) {
          errors.push(x.message);
        },
        onAllReady() {
          isComplete = true;
        },
      },
    );
    pipe(writable);

    expect(rendered).toBe(false);
    expect(isComplete).toBe(false);

    writable.end();

    await jest.runAllTimers();

    hasLoaded = true;
    resolve();

    await completed;
    await jest.runAllTimers();

    expect(errors).toEqual([
      'The destination stream errored while writing data.',
    ]);
    expect(rendered).toBe(false);
    expect(isComplete).toBe(true);
  });

  // @gate !disableClientCache
  it('shares a cached promise across siblings and retries, but not requests', async () => {
    let calls = 0;
    let release;
    const gate = new Promise(resolve => (release = resolve));
    const load = React.cache(async () => {
      const id = ++calls;
      await gate;
      return id;
    });
    function Child() {
      return <b>{React.use(load())}</b>;
    }
    function render() {
      const stream = getTestWritable();
      ReactDOMFizzServer.renderToPipeableStream(
        <Suspense fallback="Loading">
          <Child />
          <Child />
        </Suspense>,
      ).pipe(stream.writable);
      return stream;
    }
    const a = render();
    const b = render();
    await new Promise(resolve => setImmediate(resolve));
    expect(calls).toBe(2);
    release();
    await Promise.all([a.completed, b.completed]);
    expect(a.output.result).toContain('<b>1</b><b>1</b>');
    expect(b.output.result).toContain('<b>2</b><b>2</b>');
    expect(calls).toBe(2);
  });

  it('does not leak across Edge requests after an await without async storage', async () => {
    jest.resetModules();
    const previous = global.AsyncLocalStorage;
    global.AsyncLocalStorage = undefined;
    try {
      React = require('react');
      const Edge = require('react-dom/server.edge');
      // Without a DOM, headless renderers skip registering an outside-render
      // cache, so calls after an await without async storage run uncached
      // instead of sharing a process-wide cache across requests.
      require('react-noop-renderer');
      const {AsyncLocalStorage} = require('async_hooks');
      const user = new AsyncLocalStorage();
      const read = React.cache(() => user.getStore());
      let release;
      const gate = new Promise(resolve => (release = resolve));
      const load = React.cache(async () => {
        await gate;
        return read();
      });
      const App = () => React.use(load());
      const render = id =>
        user.run(id, async () =>
          readContentWeb(await Edge.renderToReadableStream(<App />)),
        );
      const results = Promise.all([render('A'), render('B')]);
      await new Promise(resolve => setImmediate(resolve));
      release();
      expect(await results).toEqual(['A', 'B']);
    } finally {
      global.AsyncLocalStorage = previous;
    }
  });

  // In build tests, Node and Edge are separate copies of Fizz sharing React.
  // A nested Edge render must shadow the outer Node request rather than
  // reading from it.
  // @gate !disableClientCache
  it('scopes cache calls after an await to the innermost nested render', async () => {
    const previous = global.AsyncLocalStorage;
    // Edge reuses Node's shared async context even without a global
    // AsyncLocalStorage constructor.
    global.AsyncLocalStorage = undefined;
    try {
      const innerRenderer = gate(flags => flags.source)
        ? ReactDOMFizzServer
        : require('react-dom/server.edge');
      let count = 0;
      const read = React.cache(() => ++count);
      const inner = React.cache(async () => {
        const before = read();
        await 0;
        return before + ':' + read();
      });
      const Inner = () => React.use(inner());
      const outer = React.cache(async () => {
        const before = read();
        const stream = await innerRenderer.renderToReadableStream(<Inner />);
        const html = await readContentWeb(stream);
        return before + '/' + html + '/' + read();
      });
      const Outer = () => React.use(outer());
      const result = await ReactDOMFizzServer.renderToReadableStream(<Outer />);
      expect(await readContentWeb(result)).toBe('1/2:2/1');
    } finally {
      global.AsyncLocalStorage = previous;
    }
  });

  // The source tests share a Fizz implementation. The builds load two.
  it('does not inherit the pinging request when async storage loads late', async () => {
    if (gate(flags => flags.source || flags.disableClientCache)) {
      // Source tests cannot switch stream configs during an active render.
      return;
    }
    jest.resetModules();
    const previous = global.AsyncLocalStorage;
    global.AsyncLocalStorage = undefined;
    try {
      React = require('react');
      const Edge = require('react-dom/server.edge');
      const listeners = [];
      const gateThenable = {
        then(resolve) {
          listeners.push(resolve);
        },
      };
      let calls = 0;
      const read = React.cache(() => ++calls);
      const load = React.cache(async () => {
        const before = read();
        await 0;
        return before + ':' + read();
      });
      const First = () => {
        read();
        React.use(gateThenable);
        return React.use(load());
      };
      const Second = () => {
        const result = read();
        gateThenable.status = 'fulfilled';
        gateThenable.value = null;
        listeners.forEach(resolve => resolve());
        return result;
      };
      const first = Edge.renderToReadableStream(<First />);
      await new Promise(resolve => setImmediate(resolve));
      expect(listeners.length).toBeGreaterThan(0);
      const NodeServer = require('react-dom/server.node');
      const second = await NodeServer.renderToReadableStream(<Second />);
      expect(await readContentWeb(second)).toBe('2');
      expect(await readContentWeb(await first)).toBe('1:1');
    } finally {
      global.AsyncLocalStorage = previous;
    }
  });

  it('retries pinged work in the async context the request was created in', async () => {
    const {AsyncLocalStorage} = require('async_hooks');
    const storage = new AsyncLocalStorage();

    // Unlike a native promise, a custom thenable calls its listeners in the
    // context of whoever resolves it.
    const listeners = [];
    const thenable = {
      then(resolve) {
        listeners.push(resolve);
      },
    };

    function Component() {
      React.use(thenable);
      return <span>{storage.getStore()}</span>;
    }

    const {writable, output, completed} = getTestWritable();
    storage.run('request', () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <Suspense fallback="Loading">
            <Component />
          </Suspense>
        </div>,
      );
      pipe(writable);
    });

    await new Promise(resolve => setImmediate(resolve));
    expect(listeners.length).toBeGreaterThan(0);
    storage.run('other', () => {
      thenable.status = 'fulfilled';
      thenable.value = undefined;
      listeners.forEach(listener => listener());
    });

    await completed;
    expect(output.error).toBe(undefined);
    expect(output.result).toContain('<span>request</span>');
    expect(output.result).not.toContain('other');
  });

  it('reports abort errors in the async context the request was created in', async () => {
    const {AsyncLocalStorage} = require('async_hooks');
    const storage = new AsyncLocalStorage();

    const stores = [];
    const {writable, completed} = getTestWritable();
    let abort;
    storage.run('request', () => {
      const result = ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <Suspense fallback="Loading">
            <InfiniteSuspend />
          </Suspense>
        </div>,
        {
          onError() {
            stores.push(storage.getStore());
          },
        },
      );
      abort = result.abort;
      result.pipe(writable);
    });

    await new Promise(resolve => setImmediate(resolve));
    storage.run('other', () => abort());

    await completed;
    expect(stores).toEqual(['request']);
  });

  it('retries pinged work in the async context the request was created in without AsyncLocalStorage.snapshot', async () => {
    const {AsyncLocalStorage} = require('async_hooks');
    const storage = new AsyncLocalStorage();

    const listeners = [];
    const thenable = {
      then(resolve) {
        listeners.push(resolve);
      },
    };

    function Component() {
      React.use(thenable);
      return <span>{storage.getStore()}</span>;
    }

    const snapshot = AsyncLocalStorage.snapshot;
    AsyncLocalStorage.snapshot = undefined;
    try {
      const {writable, output, completed} = getTestWritable();
      storage.run('request', () => {
        const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
          <div>
            <Suspense fallback="Loading">
              <Component />
            </Suspense>
          </div>,
        );
        pipe(writable);
      });

      await new Promise(resolve => setImmediate(resolve));
      expect(listeners.length).toBeGreaterThan(0);
      storage.run('other', () => {
        thenable.status = 'fulfilled';
        thenable.value = undefined;
        listeners.forEach(listener => listener());
      });

      await completed;
      expect(output.error).toBe(undefined);
      expect(output.result).toContain('<span>request</span>');
      expect(output.result).not.toContain('other');
    } finally {
      AsyncLocalStorage.snapshot = snapshot;
    }
  });

  it('should encode multibyte characters correctly without nulls (#24985)', async () => {
    const {writable, output} = getTestWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>{Array(700).fill('ののの')}</div>,
      );
      pipe(writable);
    });
    expect(output.result.indexOf('\u0000')).toBe(-1);
    expect(output.result).toEqual(
      '<div>' + Array(700).fill('ののの').join('<!-- -->') + '</div>',
    );
  });

  it('can error in a boundary while its content waits for a slow destination', async () => {
    let resolve;
    const slow = new Promise(r => {
      resolve = r;
    });
    let reject;
    const failing = new Promise((_, r) => {
      reject = r;
    });
    function Use({promise}) {
      return React.use(promise);
    }

    let result = '';
    let onDrain = null;
    const writable = new Stream.Writable({
      highWaterMark: 1,
      write(chunk, encoding, callback) {
        result += chunk;
        onDrain = callback;
      },
    });
    const failures = [];
    writable.on('error', error => failures.push(error));

    const errors = [];
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <Suspense fallback="Loading">
            <p>
              {'x'.repeat(5000)}
              <Use promise={slow} />
            </p>
          </Suspense>
          <Suspense fallback="Loading">
            <p>
              <Use promise={failing} />
            </p>
          </Suspense>
        </div>,
        {
          onError(error) {
            errors.push(error.message);
          },
        },
      );
      pipe(writable);
    });
    expect(result).toContain('Loading');

    // The connection only took the first boundary. The second one fails before
    // it can be written.
    await act(() => reject(theError));
    await act(() => resolve('Done'));

    while (onDrain !== null) {
      const callback = onDrain;
      onDrain = null;
      await act(() => callback());
    }

    expect(errors).toEqual([theError.message]);
    expect(failures).toEqual([]);
    expect(writable.writableFinished).toBe(true);
    expect(result).toContain('Done');
    expect(result).toContain('$RX("B:1"');
  });

  it('can preload something that is named like a method of an object', async () => {
    const ReactDOM = require('react-dom');
    function App() {
      ReactDOM.preload('hasOwnProperty', {as: 'image'});
      ReactDOM.preload('other', {as: 'image'});
      ReactDOM.preinit('hasOwnProperty', {as: 'script'});
      ReactDOM.preinit('other', {as: 'script'});
      ReactDOM.preinit('hasOwnProperty', {as: 'style'});
      ReactDOM.preinit('other', {as: 'style'});
      return 'Hello';
    }
    const {writable, output} = getTestWritable();
    const errors = [];
    await act(() => {
      ReactDOMFizzServer.renderToPipeableStream(<App />, {
        onError(error) {
          errors.push(error.message);
        },
      }).pipe(writable);
    });
    expect(errors).toEqual([]);
    expect(output.result).toContain('Hello');
    expect(output.result).toContain('<script src="hasOwnProperty"');
    expect(output.result).toContain('<script src="other"');
  });

  it('can render useActionState in FIPS mode', async () => {
    jest.resetModules();
    jest.doMock('crypto', () => {
      const crypto = jest.requireActual('crypto');
      return {
        ...crypto,
        getFips: () => 1,
        createHash(algorithm) {
          if (algorithm === 'md5') {
            throw new Error('digital envelope routines::unsupported');
          }
          return crypto.createHash(algorithm);
        },
      };
    });
    React = require('react');
    ReactDOMFizzServer = require('react-dom/server');

    async function action() {}
    action.$$FORM_ACTION = identifierPrefix => ({
      name: '$ACTION_REF_' + identifierPrefix,
      action: '',
      method: 'POST',
      encType: 'multipart/form-data',
      data: new FormData(),
    });
    action.bind = () => action;
    function App() {
      const [state, dispatch] = React.useActionState(action, 'state');
      return <form action={dispatch}>{state}</form>;
    }
    const {writable, output, completed} = getTestWritable();
    ReactDOMFizzServer.renderToPipeableStream(<App />).pipe(writable);
    await completed;
    jest.dontMock('crypto');
    expect(output.error).toBe(undefined);
    expect(output.result).toContain('$ACTION_KEY');
  });

  it('does not keep the callbacks of a finished render while async work from it is pending', async () => {
    const {AsyncResource} = require('async_hooks');
    const refs = [];
    let resource;
    function App() {
      // Keeps the async context of the render, like a timer does.
      resource = new AsyncResource('test');
      return 'hi';
    }
    // This loads the renderer. Errors that it creates while it loads keep the
    // functions that are being called, so that can't be the ones below.
    ReactDOMFizzServer.renderToPipeableStream('');
    const element = <App />;
    async function render() {
      const options = {};
      [
        'onError',
        'onShellReady',
        'onShellError',
        'onAllReady',
        'onHeaders',
      ].forEach(name => {
        options[name] = () => {};
        refs.push([name, new WeakRef(options[name])]);
      });
      const {writable, completed, output} = getTestWritable();
      await act(() => {
        ReactDOMFizzServer.renderToPipeableStream(element, options).pipe(
          writable,
        );
      });
      await completed;
      expect(output.result).toBe('hi');
    }
    await render();

    require('v8').setFlagsFromString('--expose-gc');
    const gc = require('vm').runInNewContext('gc');
    for (let i = 0; i < 3; i++) {
      await require('timers/promises').setImmediate();
      gc();
    }
    expect(
      refs.filter(([, ref]) => ref.deref() !== undefined).map(([name]) => name),
    ).toEqual([]);
    expect(resource).not.toBe(undefined);
  });

  it('keeps everything in a deep tree if the stack overflows several times', async () => {
    if (__DEV__) {
      // Reading __DEV__ throws a ReferenceError in Jest if the stack is full.
      return;
    }
    // Overflows at a different place every time, also while React handles one.
    function Leaf({id}) {
      function recurse(depth) {
        return depth === 0 ? id : recurse(depth - 1);
      }
      return <i>{recurse(id % 50)}</i>;
    }
    const count = 3000;
    let tree = null;
    for (let i = count - 1; i >= 0; i--) {
      tree = (
        <div>
          <Leaf id={i} />
          {tree}
          <b>{i}</b>
        </div>
      );
    }
    const errors = [];
    const {writable, output, completed} = getTestWritable();
    await act(() => {
      ReactDOMFizzServer.renderToPipeableStream(tree, {
        onError(error) {
          errors.push(error.message);
        },
      }).pipe(writable);
    });
    await completed;
    expect(errors).toEqual([]);
    const ids = Array.from({length: count}, (_, i) => i);
    // A comment can follow the text if the stack overflowed there.
    const getIds = regex =>
      Array.from(output.result.matchAll(regex), match => +match[1]);
    expect(getIds(/<i>(\d+)/g)).toEqual(ids);
    expect(getIds(/<b>(\d+)/g)).toEqual(ids.reverse());
  });

  it('calls onAllReady if onShellReady sends a page that is already complete', async () => {
    const calls = [];
    const {writable, output, completed} = getTestWritable();
    await act(() => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<div>hi</div>, {
        onShellReady() {
          calls.push('onShellReady');
          pipe(writable);
        },
        onAllReady() {
          calls.push('onAllReady');
        },
      });
    });
    await completed;
    expect(output.result).toBe('<div>hi</div>');
    expect(calls).toEqual(['onShellReady', 'onAllReady']);
  });

  describe('with a fallback that waits for data', () => {
    async function render(element, {after, abort} = {}) {
      const calls = [];
      const {writable, output, completed} = getTestWritable();
      let isCompleted = false;
      completed.then(() => (isCompleted = true));
      let stream;
      await act(() => {
        stream = ReactDOMFizzServer.renderToPipeableStream(element, {
          onShellReady() {
            calls.push('onShellReady');
            stream.pipe(writable);
          },
          onShellError() {
            calls.push('onShellError');
          },
          onAllReady() {
            calls.push('onAllReady');
          },
          onError(error) {
            calls.push(error.message);
          },
        });
      });
      if (after) {
        await act(after);
      }
      if (abort) {
        await act(() => stream.abort(new Error('aborted')));
      }
      return {calls, html: output.result, isCompleted};
    }

    it('completes the boundary around it if the content is done, even if it is large', async () => {
      // https://github.com/react/react/issues/37178
      let resolve;
      const promise = new Promise(r => (resolve = r));
      function Content() {
        React.use(promise);
        return <main>{'x'.repeat(1000)}</main>;
      }
      const {calls, html, isCompleted} = await render(
        <div>
          <Suspense fallback="outer">
            <Suspense fallback={<InfiniteSuspend />}>
              <Content />
            </Suspense>
          </Suspense>
        </div>,
        {after: () => resolve()},
      );
      expect(calls).toEqual(['onShellReady', 'onAllReady']);
      expect(html).toContain('$RC("B:0","S:0")');
      expect(html.match(/<main>/g).length).toBe(1);
      expect(isCompleted).toBe(true);
    });

    it('sends the shell if large content of a boundary is done', async () => {
      const {calls, html, isCompleted} = await render(
        <div>
          <Suspense fallback={<InfiniteSuspend />}>
            <main>{'x'.repeat(1000)}</main>
          </Suspense>
        </div>,
      );
      expect(calls).toEqual(['onShellReady', 'onAllReady']);
      expect(html).toBe(
        `<div><!--$--><main>${'x'.repeat(1000)}</main><!--/$--></div>`,
      );
      expect(isCompleted).toBe(true);
    });

    it('can be aborted if the content failed', async () => {
      expect(
        await render(
          <div>
            <Suspense fallback={<InfiniteSuspend />}>
              <Throw />
            </Suspense>
          </div>,
          {abort: true},
        ),
      ).toEqual({
        calls: ['This is an error', 'aborted', 'onShellError'],
        html: '',
        isCompleted: false,
      });

      const {calls, html, isCompleted} = await render(
        <div>
          <Suspense fallback="outer">
            <Suspense fallback={<InfiniteSuspend />}>
              <Throw />
            </Suspense>
          </Suspense>
        </div>,
        {abort: true},
      );
      expect(calls).toEqual([
        'This is an error',
        'onShellReady',
        'aborted',
        'onAllReady',
      ]);
      expect(html).toContain('$RX("B:0"');
      expect(isCompleted).toBe(true);
    });

    it('is dropped with the fallback around it', async () => {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      function Content() {
        return React.use(promise);
      }
      const {calls, isCompleted} = await render(
        <div>
          <Suspense
            fallback={
              <p>
                <Suspense fallback={<InfiniteSuspend />}>
                  <Throw />
                </Suspense>
              </p>
            }>
            <Content />
          </Suspense>
        </div>,
        {after: () => resolve('content')},
      );
      expect(calls).toEqual(['This is an error', 'onShellReady', 'onAllReady']);
      expect(isCompleted).toBe(true);
    });
  });

  describe('details that a page shows', () => {
    // Renders until it's done, or until onWaiting stops it.
    async function render(element, onWaiting) {
      const {writable, completed, output} = getTestWritable();
      const errors = [];
      const {pipe, abort} = ReactDOMFizzServer.renderToPipeableStream(element, {
        onError(error) {
          errors.push(error);
        },
      });
      await new Promise(resolve => setImmediate(resolve));
      pipe(writable);
      if (onWaiting) {
        await new Promise(resolve => setImmediate(resolve));
        await onWaiting(abort, output);
      }
      await completed;
      return {html: output.result, errors};
    }

    function createWait() {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      return {promise, resolve};
    }

    it('only sends the function for boundaries that failed once', async () => {
      const {promise, resolve} = createWait();
      function Fails() {
        React.use(promise);
        throw theError;
      }
      const {html, errors} = await render(
        <main>
          <Suspense fallback="First">
            <Fails />
          </Suspense>
          <Suspense fallback="Second">
            <Fails />
          </Suspense>
        </main>,
        () => resolve(),
      );
      expect(errors).toEqual([theError, theError]);
      expect(html.split('$RX=function').length - 1).toBe(1);
      expect(html).toContain('$RX("B:0"');
      expect(html).toContain('$RX("B:1"');
    });

    it('restores the context after a provider in a boundary that failed', async () => {
      const Theme = React.createContext('light');
      const {promise, resolve} = createWait();
      function Reader() {
        const theme = React.useContext(Theme);
        React.use(promise);
        return 'Theme: ' + theme;
      }
      const {html, errors} = await render(
        <main>
          <Suspense fallback="Fallback">
            <Theme value="dark">
              <Throw />
            </Theme>
          </Suspense>
          <Suspense fallback="Loading">
            <Reader />
          </Suspense>
        </main>,
        () => resolve(),
      );
      expect(errors).toEqual([theError]);
      expect(html).toContain('Theme: light');
      expect(html).not.toContain('Theme: dark');
    });

    it('reports undefined if a promise was rejected with that', async () => {
      const {errors} = await render(
        <Suspense fallback="Fallback">
          <Uses />
        </Suspense>,
      );
      function Uses() {
        return React.use(rejected);
      }
      expect(errors).toEqual([undefined]);
    });
    const rejected = {status: 'rejected', reason: undefined, then() {}};

    it('writes the HTML that an app sets for a title and a style', async () => {
      const {html} = await render(
        <svg>
          <title dangerouslySetInnerHTML={{__html: 'a &amp; b'}} />
          <style dangerouslySetInnerHTML={{__html: 'a > b {}'}} />
        </svg>,
      );
      expect(html).toBe(
        '<svg><title>a &amp; b</title><style>a > b {}</style></svg>',
      );
    });

    it('writes a style that comes with a stylesheet of the same precedence', async () => {
      const {html} = await render(
        <html>
          <body>
            <link rel="stylesheet" href="/a.css" precedence="default" />
            <style href="b" precedence="default">
              {'p {}'}
            </style>
          </body>
        </html>,
      );
      expect(html).toContain('href="/a.css"');
      expect(html).toContain('>p {}</style>');
    });

    it('writes all of a text that only fits partly into what is sent next', async () => {
      const texts = [];
      for (let i = 10; i < 50; i++) {
        texts.push(String(i).repeat(150));
      }
      const {html} = await render(
        <main>
          {texts.map(text => (
            // Each is written by itself.
            <Suspense key={text} fallback="Loading">
              {text}
            </Suspense>
          ))}
        </main>,
      );
      expect(html).toBe(
        `<main>${texts.map(text => `<!--$-->${text}<!--/$-->`).join('')}</main>`,
      );
    });

    it('uses the state that replaced another one before the first render', async () => {
      class Legacy extends React.Component {
        state = {name: 'first'};
        UNSAFE_componentWillMount() {
          // This is what create-react-class calls for replaceState.
          this.updater.enqueueReplaceState(this, {name: 'second'});
        }
        render() {
          return this.state.name;
        }
      }
      expect((await render(<Legacy />)).html).toBe('second');
    });

    it('writes the target of a button', async () => {
      const {html} = await render(<button formTarget="_blank">Open</button>);
      expect(html).toBe('<button formTarget="_blank">Open</button>');
    });

    it('can replay a button with an action in a form without one', async () => {
      const {html} = await render(
        <form action="/save">
          <button formAction={() => {}}>Save</button>
        </form>,
      );
      // This keeps what's submitted until the page has hydrated.
      expect(html).toContain('addEventListener("submit"');
    });

    it('does not preload an image that is in its own address', async () => {
      const {html} = await render(
        <main>
          <img src="data:image/png;base64,a" />
          <img src="DATA:image/png;base64,b" />
          <img src="/c.png" />
        </main>,
      );
      expect(html.match(/<link rel="preload"[^>]*>/g)).toEqual([
        '<link rel="preload" as="image" href="/c.png"/>',
      ]);
    });

    // @gate enableSuspenseList
    it('does not wait for a boundary inside of an earlier row', async () => {
      const {SuspenseList} = React;
      const rows = createWait();
      const nested = createWait();
      function Wait({promise, children}) {
        React.use(promise);
        return children;
      }
      let before;
      const {html} = await render(
        <main>
          <SuspenseList revealOrder="forwards" tail="visible">
            <Suspense fallback="First loads">
              <Wait promise={rows.promise}>First</Wait>
              <Suspense fallback="Nested loads">
                <Wait promise={nested.promise}>Nested</Wait>
              </Suspense>
            </Suspense>
            <Suspense fallback="Second loads">
              <Wait promise={rows.promise}>Second</Wait>
            </Suspense>
          </SuspenseList>
        </main>,
        async (abort, output) => {
          rows.resolve();
          await new Promise(resolve => setImmediate(resolve));
          await new Promise(resolve => setImmediate(resolve));
          before = output.result;
          nested.resolve();
        },
      );
      expect(before).toContain('$RC("B:0"');
      expect(before).toContain('$RC("B:1"');
      expect(before).not.toContain('Nested<');
      expect(html).toContain('Nested<');
    });
  });
});

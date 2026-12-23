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
import {
  insertNodesAndExecuteScripts,
  getVisibleChildren,
} from '../test-utils/FizzTestUtils';

let JSDOM;
let React;
let Suspense;
let SuspenseList;
let assertLog;
let Scheduler;
let ReactDOMFizzServer;
let Stream;
let document;
let writable;
let container;
let buffer = '';
let hasErrored = false;
let hasCompleted = false;
let fatalError = undefined;

describe('ReactDOMFizzSuspenseList', () => {
  beforeEach(() => {
    jest.resetModules();
    JSDOM = require('jsdom').JSDOM;
    React = require('react');
    assertLog = require('internal-test-utils').assertLog;
    ReactDOMFizzServer = require('react-dom/server');
    Stream = require('stream');

    Suspense = React.Suspense;
    SuspenseList = React.SuspenseList;

    Scheduler = require('scheduler');

    // Test Environment
    const jsdom = new JSDOM(
      '<!DOCTYPE html><html><head></head><body><div id="container">',
      {
        runScripts: 'dangerously',
      },
    );
    document = jsdom.window.document;
    container = document.getElementById('container');
    global.window = jsdom.window;
    // The Fizz runtime assumes requestAnimationFrame exists so we need to polyfill it.
    global.requestAnimationFrame = global.window.requestAnimationFrame = cb =>
      setTimeout(cb);

    buffer = '';
    hasErrored = false;
    hasCompleted = false;

    writable = new Stream.PassThrough();
    writable.setEncoding('utf8');
    writable.on('data', chunk => {
      buffer += chunk;
    });
    writable.on('error', error => {
      hasErrored = true;
      fatalError = error;
    });
    writable.on('finish', () => {
      hasCompleted = true;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function serverAct(callback) {
    await callback();
    // Await one turn around the event loop.
    // This assumes that we'll flush everything we have so far.
    await new Promise(resolve => {
      setImmediate(resolve);
    });
    if (hasErrored) {
      throw fatalError;
    }
    // JSDOM doesn't support stream HTML parser so we need to give it a proper fragment.
    // We also want to execute any scripts that are embedded.
    // We assume that we have now received a proper fragment of HTML.
    const bufferedContent = buffer;
    buffer = '';
    const temp = document.createElement('body');
    temp.innerHTML = bufferedContent;
    await insertNodesAndExecuteScripts(temp, container, null);
    jest.runAllTimers();
  }

  function Text(props) {
    Scheduler.log(props.text);
    return <span>{props.text}</span>;
  }

  function createAsyncText(text) {
    let resolved = false;
    let error = undefined;
    const Component = function () {
      if (error !== undefined) {
        Scheduler.log('Error! [' + error.message + ']');
        throw error;
      }
      if (!resolved) {
        Scheduler.log('Suspend! [' + text + ']');
        throw promise;
      }
      return <Text text={text} />;
    };
    const promise = new Promise(resolve => {
      Component.resolve = function () {
        resolved = true;
        return resolve();
      };
      Component.reject = function (e) {
        error = e;
        return resolve();
      };
    });
    return Component;
  }

  // @gate enableSuspenseList
  it('shows content forwards by default', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList>
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <B />
            </Suspense>
            <Suspense fallback={<Text text="Loading C" />}>
              <C />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    await C.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'Suspend! [A]',
      'Suspend! [B]', // TODO: Defer rendering the content after fallback if previous suspended,
      'C',
      'Loading A',
      'Loading B',
      'Loading C',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => A.resolve());
    assertLog(['A']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('shows rows that are in an iterable', async () => {
    // "backwards" expects its rows in reverse, as in an array.
    const rows = new Set([<b key="A">A</b>, <b key="B">B</b>]);
    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <div>
          <SuspenseList revealOrder="forwards" tail="visible">
            {rows}
          </SuspenseList>
          <SuspenseList revealOrder="backwards" tail="visible">
            {rows}
          </SuspenseList>
        </div>,
      );
      pipe(writable);
    });
    expect(getVisibleChildren(container)).toEqual(
      <div>
        <b>A</b>
        <b>B</b>
        <b>B</b>
        <b>A</b>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('independently with revealOrder="independent"', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="independent">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <B />
            </Suspense>
            <Suspense fallback={<Text text="Loading C" />}>
              <C />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    await A.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog(['A', 'Suspend! [B]', 'Suspend! [C]', 'Loading B', 'Loading C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => C.resolve());
    assertLog(['C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>Loading B</span>
        <span>C</span>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('displays all "together"', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="together">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <B />
            </Suspense>
            <Suspense fallback={<Text text="Loading C" />}>
              <C />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    await A.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'A',
      'Suspend! [B]',
      'Suspend! [C]',
      'Loading A',
      'Loading B',
      'Loading C',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => C.resolve());
    assertLog(['C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('displays all "together" in a single pass', async () => {
    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="together">
            <Suspense fallback={<Text text="Loading A" />}>
              <Text text="A" />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <Text text="B" />
            </Suspense>
            <Suspense fallback={<Text text="Loading C" />}>
              <Text text="C" />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
    pipe(writable);
    await 0;
    const bufferedContent = buffer;
    buffer = '';

    // All of it is ready right away, so no fallback is rendered.
    assertLog(['A', 'B', 'C']);

    expect(bufferedContent).toMatchInlineSnapshot(
      `"<div><!--$--><span>A</span><!--/$--><!--$--><span>B</span><!--/$--><!--$--><span>C</span><!--/$--></div>"`,
    );
  });

  // @gate enableSuspenseList
  it('displays all "together" even when nested as siblings', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="together">
            <div>
              <Suspense fallback={<Text text="Loading A" />}>
                <A />
              </Suspense>
              <Suspense fallback={<Text text="Loading B" />}>
                <B />
              </Suspense>
            </div>
            <div>
              <Suspense fallback={<Text text="Loading C" />}>
                <C />
              </Suspense>
            </div>
          </SuspenseList>
        </div>
      );
    }

    await A.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'A',
      'Suspend! [B]',
      'Suspend! [C]',
      'Loading A',
      'Loading B',
      'Loading C',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <div>
          <span>Loading A</span>
          <span>Loading B</span>
        </div>
        <div>
          <span>Loading C</span>
        </div>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <div>
          <span>Loading A</span>
          <span>Loading B</span>
        </div>
        <div>
          <span>Loading C</span>
        </div>
      </div>,
    );

    await serverAct(() => C.resolve());
    assertLog(['C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <div>
          <span>A</span>
          <span>B</span>
        </div>
        <div>
          <span>C</span>
        </div>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('displays all "together" in nested SuspenseLists', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="together">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <SuspenseList revealOrder="together">
              <Suspense fallback={<Text text="Loading B" />}>
                <B />
              </Suspense>
              <Suspense fallback={<Text text="Loading C" />}>
                <C />
              </Suspense>
            </SuspenseList>
          </SuspenseList>
        </div>
      );
    }

    await A.resolve();
    await B.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'A',
      'B',
      'Suspend! [C]',
      'Loading A',
      'Loading B',
      'Loading C',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => C.resolve());
    assertLog(['C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('displays all "together" in nested SuspenseLists where the inner is "independent"', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="together">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <SuspenseList revealOrder="independent">
              <Suspense fallback={<Text text="Loading B" />}>
                <B />
              </Suspense>
              <Suspense fallback={<Text text="Loading C" />}>
                <C />
              </Suspense>
            </SuspenseList>
          </SuspenseList>
        </div>
      );
    }

    await A.resolve();
    await B.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'A',
      'B',
      'Suspend! [C]',
      'Loading A',
      'Loading B',
      'Loading C',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => C.resolve());
    assertLog(['C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('displays each items in "forwards" order', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="forwards" tail="visible">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <B />
            </Suspense>
            <Suspense fallback={<Text text="Loading C" />}>
              <C />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    await C.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'Suspend! [A]',
      'Suspend! [B]', // TODO: Defer rendering the content after fallback if previous suspended,
      'C',
      'Loading A',
      'Loading B',
      'Loading C',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => A.resolve());
    assertLog(['A']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('displays each items in "backwards" mount order', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="backwards" tail="visible">
            <Suspense fallback={<Text text="Loading C" />}>
              <C />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <B />
            </Suspense>
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    await A.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'Suspend! [C]',
      'Suspend! [B]', // TODO: Defer rendering the content after fallback if previous suspended,
      'A',
      'Loading C',
      'Loading B',
      'Loading A',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => C.resolve());
    assertLog(['C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>C</span>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('displays each items in "backwards" order in legacy mode', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="unstable_legacy-backwards" tail="visible">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <B />
            </Suspense>
            <Suspense fallback={<Text text="Loading C" />}>
              <C />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    await A.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'Suspend! [C]',
      'Suspend! [B]', // TODO: Defer rendering the content after fallback if previous suspended,
      'A',
      'Loading C',
      'Loading B',
      'Loading A',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => C.resolve());
    assertLog(['C']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>C</span>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('waits for a nested SuspenseList to complete before resolving "forwards"', async () => {
    const A = createAsyncText('A');
    const B = createAsyncText('B');
    const C = createAsyncText('C');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="forwards" tail="visible">
            <SuspenseList revealOrder="backwards" tail="visible">
              <Suspense fallback={<Text text="Loading B" />}>
                <B />
              </Suspense>
              <Suspense fallback={<Text text="Loading A" />}>
                <A />
              </Suspense>
            </SuspenseList>
            <Suspense fallback={<Text text="Loading C" />}>
              <C />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    await C.resolve();

    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />);
      pipe(writable);
    });

    assertLog([
      'Suspend! [B]',
      'Suspend! [A]',
      'C',
      'Loading B',
      'Loading A',
      'Loading C',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => A.resolve());
    assertLog(['A']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
        <span>Loading C</span>
      </div>,
    );

    await serverAct(() => B.resolve());
    assertLog(['B']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>A</span>
        <span>B</span>
        <span>C</span>
      </div>,
    );
  });

  // @gate enableSuspenseList
  it('can abort a pending SuspenseList', async () => {
    const A = createAsyncText('A');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="forwards" tail="visible">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <Text text="B" />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    const errors = [];
    let abortStream;
    await serverAct(async () => {
      const {pipe, abort} = ReactDOMFizzServer.renderToPipeableStream(<Foo />, {
        onError(error) {
          errors.push(error.message);
        },
      });
      pipe(writable);
      abortStream = abort;
    });

    assertLog([
      'Suspend! [A]',
      'B', // TODO: Defer rendering the content after fallback if previous suspended,
      'Loading A',
      'Loading B',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
      </div>,
    );

    await serverAct(() => {
      abortStream();
    });

    expect(hasCompleted).toBe(true);
    expect(errors).toEqual([
      'The render was aborted by the server without a reason.',
    ]);
  });

  // @gate enableSuspenseList
  it('can error a pending SuspenseList', async () => {
    const A = createAsyncText('A');

    function Foo() {
      return (
        <div>
          <SuspenseList revealOrder="forwards" tail="visible">
            <Suspense fallback={<Text text="Loading A" />}>
              <A />
            </Suspense>
            <Suspense fallback={<Text text="Loading B" />}>
              <Text text="B" />
            </Suspense>
          </SuspenseList>
        </div>
      );
    }

    const errors = [];
    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(<Foo />, {
        onError(error) {
          errors.push(error.message);
        },
      });
      pipe(writable);
    });

    assertLog([
      'Suspend! [A]',
      'B', // TODO: Defer rendering the content after fallback if previous suspended,
      'Loading A',
      'Loading B',
    ]);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>Loading B</span>
      </div>,
    );

    await serverAct(async () => {
      A.reject(new Error('hi'));
    });

    assertLog(['Error! [hi]']);

    expect(getVisibleChildren(container)).toEqual(
      <div>
        <span>Loading A</span>
        <span>B</span>
      </div>,
    );

    expect(errors).toEqual(['hi']);
    expect(hasErrored).toBe(false);
    expect(hasCompleted).toBe(true);
  });

  describe('with large rows', () => {
    const filler = '.'.repeat(20000);
    const never = new Promise(() => {});
    let stage;
    let allReady;
    let errors;
    let ReactDOMFizzStatic;

    beforeEach(() => {
      stage = 0;
      allReady = 0;
      errors = [];
      ReactDOMFizzStatic = require('react-dom/static');
    });

    function Row({name, readyAt = 0}) {
      if (stage < readyAt) {
        React.use(never);
      }
      return <p title={name}>{filler}</p>;
    }

    const row = (name, readyAt) => (
      <Suspense key={name} fallback={<i title={'Loading ' + name} />}>
        <Row name={name} readyAt={readyAt} />
      </Suspense>
    );

    function getShown() {
      return Array.from(container.querySelectorAll('[title]'))
        .filter(node => !node.closest('[hidden]'))
        .map(node => node.title);
    }

    async function waitForEnd() {
      for (let i = 0; i < 100 && !hasCompleted; i++) {
        await new Promise(resolve => setImmediate(resolve));
      }
      expect(hasCompleted).toBe(true);
    }

    // The order of the elements, which isn't the one in which they show.
    const sort = (revealOrder, names) =>
      revealOrder === 'backwards' ? names.slice().reverse() : names;

    // Waits until everything is ready before it sends anything.
    async function renderAll(element) {
      await serverAct(async () => {
        const {pipe} = ReactDOMFizzServer.renderToPipeableStream(element, {
          onAllReady() {
            allReady++;
            pipe(writable);
          },
        });
        await waitForEnd();
      });
      expect(allReady).toBe(1);
    }

    function restartStream() {
      hasCompleted = false;
      writable = new Stream.PassThrough();
      writable.setEncoding('utf8');
      writable.on('data', chunk => (buffer += chunk));
      writable.on('finish', () => (hasCompleted = true));
    }

    async function prerender(element, postponed, shouldAbort) {
      restartStream();
      const controller = new AbortController();
      const options = {
        signal: controller.signal,
        onError(error) {
          errors.push(error);
        },
      };
      let result = null;
      const pending = postponed
        ? ReactDOMFizzStatic.resumeAndPrerenderToNodeStream(
            element,
            postponed,
            options,
          )
        : ReactDOMFizzStatic.prerenderToNodeStream(element, options);
      pending.then(value => (result = value));
      await new Promise(resolve => setImmediate(resolve));
      if (shouldAbort) {
        expect(result).toBe(null);
        controller.abort('aborted');
        await new Promise(resolve => setImmediate(resolve));
      }
      expect(result).not.toBe(null);
      // An app can store this before it reads the prelude.
      const stored = JSON.parse(JSON.stringify(result.postponed));
      await serverAct(async () => {
        result.prelude.pipe(writable);
        await waitForEnd();
      });
      return stored;
    }

    // @gate enableSuspenseList
    it('shows a "together" list in another one if the connection is slow', async () => {
      const app = (
        <div>
          <SuspenseList revealOrder="forwards" tail="visible">
            {[
              row('A'),
              <SuspenseList key="together" revealOrder="together">
                {[row('B'), row('C')]}
              </SuspenseList>,
              row('D'),
              row('E'),
            ]}
          </SuspenseList>
          <SuspenseList revealOrder="together">
            {[row('F'), row('G'), row('H')]}
          </SuspenseList>
        </div>
      );
      const destination = new Stream.Writable({
        write(chunk, encoding, callback) {
          buffer += chunk;
          setImmediate(callback);
        },
      });
      destination.on('finish', () => (hasCompleted = true));
      await serverAct(async () => {
        ReactDOMFizzServer.renderToPipeableStream(app).pipe(destination);
        await waitForEnd();
      });
      expect(getShown()).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    });

    async function renderAndStop(element, when, stop) {
      let abort;
      await serverAct(async () => {
        const result = ReactDOMFizzServer.renderToPipeableStream(element, {
          onError(error) {
            errors.push(error.message || error);
          },
          [when]() {
            result.pipe(writable);
          },
        });
        abort = result.abort;
      });
      expect(hasCompleted).toBe(false);
      await serverAct(async () => {
        stop(abort);
        await waitForEnd();
      });
    }

    ['onShellReady', 'onAllReady'].forEach(when => {
      // @gate enableSuspenseList
      it(`ends if a part of a "together" list is aborted (${when})`, async () => {
        const app = (
          <div>
            <SuspenseList revealOrder="together">
              {[
                row('A'),
                <Suspense key="B" fallback={<i title="Loading B" />}>
                  <div>
                    <Row name="B" readyAt={1} />
                    <Row name="C" readyAt={1} />
                  </div>
                </Suspense>,
              ]}
            </SuspenseList>
          </div>
        );
        // It has one error for each of the two parts that weren't ready.
        await renderAndStop(app, when, abort => abort('aborted'));
        expect(getShown()).toEqual(['A', 'Loading B']);
      });

      // @gate enableSuspenseList
      it(`ends if a part of a "together" list fails (${when})`, async () => {
        let reject;
        const promise = new Promise((_, rej) => (reject = rej));
        function Fails() {
          return React.use(promise);
        }
        const app = (
          <div>
            <SuspenseList revealOrder="together">
              {[
                row('A'),
                <Suspense key="B" fallback={<i title="Loading B" />}>
                  <Fails />
                </Suspense>,
              ]}
            </SuspenseList>
          </div>
        );
        await renderAndStop(app, when, () => reject(new Error('failed')));
        expect(errors).toEqual(['failed']);
        expect(getShown()).toEqual(['A', 'Loading B']);
      });

      // @gate enableSuspenseList
      it(`ends if a list is in a boundary that is aborted (${when})`, async () => {
        const app = (
          <div>
            <Suspense fallback={<i title="Loading" />}>
              <SuspenseList revealOrder="forwards" tail="visible">
                {[row('A'), row('B')]}
              </SuspenseList>
              <Row name="C" readyAt={1} />
            </Suspense>
          </div>
        );
        await renderAndStop(app, when, abort => abort('aborted'));
        expect(errors).toEqual(['aborted']);
        expect(getShown()).toEqual(['Loading']);
      });
    });

    // @gate enableSuspenseList
    it('ends a prerender that is aborted before the shell is ready', async () => {
      const app = (
        <div>
          <SuspenseList revealOrder="forwards" tail="visible">
            {[row('A'), row('B')]}
          </SuspenseList>
          <Row name="C" readyAt={1} />
        </div>
      );
      const postponed = await prerender(app, null, true);
      expect(postponed).not.toBe(null);
      expect(buffer).toBe('');
      stage = 1;
      expect(await prerender(app, postponed)).toBe(null);
      expect(getShown()).toEqual(['A', 'B', 'C']);
    });

    // @gate enableSuspenseList
    it('ends if the fallback of a row that is done still waits', async () => {
      function Waits() {
        return React.use(never);
      }
      const app = (
        <div>
          <Suspense fallback={<i title="Loading" />}>
            <SuspenseList revealOrder="forwards" tail="visible">
              {[
                row('A'),
                <Suspense key="B" fallback={<Waits />}>
                  <Row name="B" />
                </Suspense>,
              ]}
            </SuspenseList>
          </Suspense>
        </div>
      );
      await serverAct(async () => {
        const {pipe} = ReactDOMFizzServer.renderToPipeableStream(app, {
          onAllReady() {
            allReady++;
          },
        });
        pipe(writable);
        await waitForEnd();
      });
      expect(allReady).toBe(1);
      expect(getShown()).toEqual(['A', 'B']);
    });

    // @gate enableSuspenseList
    it.each([
      ['forwards', 'at the root'],
      ['forwards', 'in an element'],
      ['backwards', 'at the root'],
      ['backwards', 'in an element'],
      ['together', 'at the root'],
      ['together', 'in an element'],
    ])(
      'shows the next rows if one fails right away (%s, %s)',
      async (revealOrder, place) => {
        function Fails() {
          throw new Error('failed');
        }
        const list = (
          <SuspenseList
            revealOrder={revealOrder}
            tail={revealOrder === 'together' ? undefined : 'visible'}>
            {[
              <Suspense key="A" fallback={<i title="Loading A" />}>
                <Fails />
              </Suspense>,
              <Suspense key="B" fallback={<i title="Loading B" />}>
                <p title="B" />
              </Suspense>,
            ]}
          </SuspenseList>
        );
        await serverAct(async () => {
          ReactDOMFizzServer.renderToPipeableStream(
            place === 'at the root' ? list : <div>{list}</div>,
            {
              onError(error) {
                errors.push(error.message);
              },
            },
          ).pipe(writable);
          await waitForEnd();
        });
        expect(errors).toEqual(['failed']);
        expect(getShown()).toEqual(sort(revealOrder, ['Loading A', 'B']));
      },
    );

    // @gate enableSuspenseList
    it('is sent if a part of a "together" list at the root fails', async () => {
      let reject;
      const promise = new Promise((_, rej) => (reject = rej));
      function Fails() {
        return React.use(promise);
      }
      // Without a parent, each part could contain the <html>, so nothing is sent
      // before all of them are done.
      const app = (
        <SuspenseList revealOrder="together">
          {[
            <Suspense key="A" fallback={<i title="Loading A" />}>
              <p title="A" />
            </Suspense>,
            <Suspense key="B" fallback={<i title="Loading B" />}>
              <Fails />
            </Suspense>,
          ]}
        </SuspenseList>
      );
      await serverAct(async () => {
        ReactDOMFizzServer.renderToPipeableStream(app, {
          onError(error) {
            errors.push(error.message);
          },
        }).pipe(writable);
      });
      await serverAct(async () => {
        reject(new Error('failed'));
        await waitForEnd();
      });
      expect(errors).toEqual(['failed']);
      expect(getShown()).toEqual(['A', 'Loading B']);
    });

    // @gate enableSuspenseList
    it('waits for all of a "together" list if another list in it is done', async () => {
      const app = (
        <div>
          <SuspenseList revealOrder="together">
            {[
              row('A', 1),
              <Suspense key="B" fallback={<i title="Loading B" />}>
                <p title="B" />
              </Suspense>,
              <SuspenseList key="inner" revealOrder="together">
                {[
                  <Suspense key="C" fallback={<i title="Loading C" />}>
                    <p title="C" />
                  </Suspense>,
                ]}
              </SuspenseList>,
            ]}
          </SuspenseList>
        </div>
      );
      await serverAct(async () => {
        ReactDOMFizzServer.renderToPipeableStream(app).pipe(writable);
      });
      expect(getShown().slice(0, 2)).toEqual(['Loading A', 'Loading B']);
    });

    // @gate enableSuspenseList
    it('is ready only once all of a "together" list is', async () => {
      let resolve;
      const promise = new Promise(res => (resolve = res));
      function Waits() {
        return <p title={React.use(promise)} />;
      }
      const app = (
        <div>
          <p>{filler}</p>
          <SuspenseList revealOrder="together">
            {[
              <Suspense key="A" fallback={<i title="Loading A" />}>
                <Waits />
              </Suspense>,
              <Suspense key="B" fallback={<i title="Loading B" />}>
                <p title="B" />
              </Suspense>,
            ]}
          </SuspenseList>
        </div>
      );
      const rendered = renderAll(app);
      await new Promise(res => setImmediate(res));
      resolve('A');
      await rendered;
      expect(getShown()).toEqual(['A', 'B']);
    });

    const orders = [
      'forwards',
      'backwards',
      'unstable_legacy-backwards',
      'together',
    ];
    orders.forEach(revealOrder => {
      const tail = revealOrder === 'together' ? undefined : 'visible';
      const list = children => (
        <SuspenseList revealOrder={revealOrder} tail={tail}>
          {children}
        </SuspenseList>
      );

      // @gate enableSuspenseList
      it(`is ready before it is sent (${revealOrder})`, async () => {
        await renderAll(<div>{list([row('A'), row('B'), row('C')])}</div>);
        // Whoever waits for everything gets it in order.
        expect(buffer).not.toContain('<script');
        expect(buffer).not.toContain('Loading');
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));
        expect(container.querySelector('template')).toBe(null);
      });

      // @gate enableSuspenseList
      it(`can be prerendered (${revealOrder})`, async () => {
        const postponed = await prerender(
          <div>{list([row('A'), row('B'), row('C')])}</div>,
        );
        expect(postponed).toBe(null);
        expect(errors).toEqual([]);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));
        expect(container.querySelector('template')).toBe(null);
      });

      // @gate enableSuspenseList
      it(`can have another list in it (${revealOrder})`, async () => {
        const app = (
          <div>
            {list([
              row('A'),
              <SuspenseList key="inner" revealOrder="forwards" tail="visible">
                {[row('B'), row('C')]}
              </SuspenseList>,
              <SuspenseList key="together" revealOrder="together">
                {[row('D'), row('E')]}
              </SuspenseList>,
              row('F'),
            ])}
          </div>
        );
        const expected =
          revealOrder === 'backwards'
            ? ['F', 'D', 'E', 'B', 'C', 'A']
            : ['A', 'B', 'C', 'D', 'E', 'F'];
        await renderAll(app);
        expect(getShown()).toEqual(expected);
        container.innerHTML = '';
        expect(await prerender(app)).toBe(null);
        expect(getShown()).toEqual(expected);

        // The destination is full in between.
        container.innerHTML = '';
        restartStream();
        await serverAct(async () => {
          ReactDOMFizzServer.renderToPipeableStream(app).pipe(writable);
          await waitForEnd();
        });
        expect(getShown()).toEqual(expected);
      });

      // @gate enableSuspenseList
      it(`can continue an aborted prerender (${revealOrder})`, async () => {
        const app = (
          <div>{list([row('A'), row('B', 1), row('C'), row('D', 2)])}</div>
        );
        const first = await prerender(app, null, true);
        expect(first).not.toBe(null);
        expect(getShown().length).toBe(4);
        expect(new Set(errors)).toEqual(new Set(['aborted']));

        stage = 1;
        const second = await prerender(app, first, true);
        expect(second).not.toBe(null);
        expect(getShown().length).toBe(4);

        stage = 2;
        errors = [];
        expect(await prerender(app, second)).toBe(null);
        expect(errors).toEqual([]);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C', 'D']));
        expect(container.querySelector('template')).toBe(null);
      });

      // @gate enableSuspenseList
      it(`can be at the root with a large row in an element (${revealOrder})`, async () => {
        // The second row could contain the <html>, so nothing is sent without it.
        const app = list([<div key="A">{row('A')}</div>, row('B'), row('C')]);
        await serverAct(async () => {
          const {pipe} = ReactDOMFizzServer.renderToPipeableStream(app, {
            onShellReady() {
              pipe(writable);
            },
            onAllReady() {
              allReady++;
            },
          });
          await waitForEnd();
        });
        expect(allReady).toBe(1);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));

        container.innerHTML = '';
        expect(await prerender(app, null)).toBe(null);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));
      });

      // @gate enableSuspenseList
      it(`doesn't wait for a boundary in a fallback that isn't used (${revealOrder})`, async () => {
        const app = (
          <div>
            {list([
              <Suspense key="A" fallback={row('Loading A')}>
                <p title="A" />
              </Suspense>,
              row('B'),
              row('C', 1),
            ])}
          </div>
        );
        const postponed = await prerender(app, null, true);
        expect(postponed).not.toBe(null);
        stage = 1;
        expect(await prerender(app, postponed)).toBe(null);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));

        container.innerHTML = '';
        expect(await prerender(app, null)).toBe(null);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));

        container.innerHTML = '';
        restartStream();
        await renderAll(app);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));
      });

      // @gate enableSuspenseList
      it(`can prerender nothing in a boundary at the root (${revealOrder})`, async () => {
        const app = (
          <Suspense fallback={<i title="Loading" />}>
            <div>
              {list([row('A'), row('B'), <Row key="C" name="C" readyAt={1} />])}
            </div>
          </Suspense>
        );
        // The boundary could contain the <html>, so nothing can be written yet.
        const postponed = await prerender(app, null, true);
        expect(postponed).not.toBe(null);
        expect(getShown()).toEqual([]);

        stage = 1;
        errors = [];
        expect(await prerender(app, postponed)).toBe(null);
        expect(errors).toEqual([]);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));
      });

      // @gate enableSuspenseList
      it(`isn't complete if only the list in it is (${revealOrder})`, async () => {
        const small = name => (
          <Suspense key={name} fallback={<i title={'Loading ' + name} />}>
            <p title={name} />
          </Suspense>
        );
        let resolve;
        const promise = new Promise(r => (resolve = r));
        function Data() {
          React.use(promise);
          return <p title="C" />;
        }
        const Outer = () => (
          <Suspense fallback={<i title="Loading" />}>
            {list([small('A'), small('B')])}
            <Data />
          </Suspense>
        );
        const app = (
          <div>
            <Outer />
          </div>
        );
        await serverAct(async () => {
          ReactDOMFizzServer.renderToPipeableStream(app).pipe(writable);
        });
        expect(getShown()).toEqual(['Loading']);
        await serverAct(async () => {
          resolve();
          await waitForEnd();
        });
        expect(getShown()).toEqual([...sort(revealOrder, ['A', 'B']), 'C']);
      });

      // @gate enableSuspenseList
      it.each(['right away', 'later', 'in a component'])(
        `shows the next rows if one fails %s when it resumes (${revealOrder})`,
        async when => {
          let reject;
          const promise = new Promise((_, rej) => (reject = rej));
          promise.catch(() => {});
          function Fails() {
            if (stage === 0) {
              React.use(never);
            }
            if (when === 'later') {
              React.use(promise);
            }
            throw new Error('failed');
          }
          function Component() {
            return <Fails />;
          }
          const app = (
            <div>
              {list([
                <Suspense key="A" fallback={<i title="Loading A" />}>
                  {when === 'in a component' ? <Component /> : <Fails />}
                </Suspense>,
                <Suspense key="B" fallback={<i title="Loading B" />}>
                  <p title="B" />
                </Suspense>,
                row('C'),
              ])}
            </div>
          );
          const postponed = await prerender(app, null, true);
          expect(postponed).not.toBe(null);
          stage = 1;
          errors = [];
          restartStream();
          await serverAct(async () => {
            ReactDOMFizzServer.resumeToPipeableStream(app, postponed, {
              onError(error) {
                errors.push(error.message);
              },
            }).pipe(writable);
            await new Promise(resolve => setImmediate(resolve));
            reject(new Error('failed'));
            await waitForEnd();
          });
          expect(errors).toEqual(['failed']);
          expect(getShown()).toEqual(
            sort(revealOrder, ['Loading A', 'B', 'C']),
          );
        },
      );

      // @gate enableSuspenseList
      it(`can resume an aborted prerender (${revealOrder})`, async () => {
        const app = (
          <div>{list([row('A'), row('B', 1), row('C'), row('D')])}</div>
        );
        const postponed = await prerender(app, null, true);
        expect(postponed).not.toBe(null);
        stage = 1;
        errors = [];
        restartStream();
        await serverAct(async () => {
          const result = ReactDOMFizzServer.resumeToPipeableStream(
            app,
            postponed,
            {
              onError(error) {
                errors.push(error);
              },
              onAllReady() {
                allReady++;
                result.pipe(writable);
              },
            },
          );
          await waitForEnd();
        });
        expect(allReady).toBe(1);
        expect(errors).toEqual([]);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C', 'D']));
        expect(container.querySelector('template')).toBe(null);
      });

      if (revealOrder === 'forwards' || revealOrder === 'backwards') {
        // @gate enableSuspenseList
        it(`keeps the order when it resumes (${revealOrder})`, async () => {
          let resolve;
          const promise = new Promise(res => (resolve = res));
          let data = never;
          function Waits() {
            return <p title={React.use(data)}>{filler}</p>;
          }
          const app = (
            <div>
              {list([
                row('A'),
                <Suspense key="B" fallback={<i title="Loading B" />}>
                  <Waits />
                </Suspense>,
                row('C'),
                row('D'),
              ])}
            </div>
          );
          const postponed = await prerender(app, null, true);
          const expected = ['A', 'Loading B', 'Loading C', 'Loading D'];
          expect(getShown()).toEqual(sort(revealOrder, expected));

          data = promise;
          restartStream();
          await serverAct(() => {
            ReactDOMFizzServer.resumeToPipeableStream(app, postponed).pipe(
              writable,
            );
          });
          expect(getShown()).toEqual(sort(revealOrder, expected));

          await serverAct(async () => {
            resolve('B');
            await waitForEnd();
          });
          expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C', 'D']));
        });
      }

      // @gate enableSuspenseList
      it(`is ready after it is aborted (${revealOrder})`, async () => {
        let abort;
        await serverAct(async () => {
          const result = ReactDOMFizzServer.renderToPipeableStream(
            <div>{list([row('A'), row('B', 1), row('C')])}</div>,
            {
              onError(error) {
                errors.push(error);
              },
              onAllReady() {
                allReady++;
                result.pipe(writable);
              },
            },
          );
          abort = result.abort;
        });
        expect(allReady).toBe(0);
        await serverAct(async () => {
          abort('aborted');
          await waitForEnd();
        });
        expect(allReady).toBe(1);
        expect(errors).toEqual(['aborted']);
        const shown = getShown();
        expect(shown.length).toBe(3);
        expect(shown).toContain('Loading B');
      });

      // @gate enableSuspenseList
      it(`is ready once if it streams (${revealOrder})`, async () => {
        await serverAct(async () => {
          const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
            <div>{list([row('A'), row('B'), row('C')])}</div>,
            {
              onAllReady() {
                allReady++;
              },
            },
          );
          pipe(writable);
          await waitForEnd();
        });
        expect(allReady).toBe(1);
        expect(getShown()).toEqual(sort(revealOrder, ['A', 'B', 'C']));
      });
    });
  });

  it('calls onAllReady if a "together" row no longer needs a boundary in a fallback', async () => {
    const Content = createAsyncText('content');
    const Never = createAsyncText('never');
    const calls = [];
    await serverAct(async () => {
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(
        <SuspenseList revealOrder="together">
          <div>
            <Suspense
              fallback={
                <Suspense>
                  <Never />
                </Suspense>
              }>
              <Content />
            </Suspense>
          </div>
        </SuspenseList>,
        {onAllReady: () => calls.push('all ready')},
      );
      pipe(writable);
    });
    expect(calls).toEqual([]);

    // The rest isn't needed anymore, but React only finds that out while it writes this.
    await serverAct(() => Content.resolve());
    expect(calls).toEqual(['all ready']);
  });
});

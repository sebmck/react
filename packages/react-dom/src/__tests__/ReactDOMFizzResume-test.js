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
let ReactDOMFizzServer;
let ReactDOMFizzStatic;
let Suspense;

// A page that's prerendered, saved as JSON, and continued. What's in a Hole is only there
// from that pass on.
describe('ReactDOMFizzResume', () => {
  let pass;
  let controller;
  const never = new Promise(() => {});

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMFizzServer = require('react-dom/server');
    ReactDOMFizzStatic = require('react-dom/static');
    Suspense = React.Suspense;
  });

  function Hole({from, children}) {
    if (pass < from) {
      React.use(never);
    }
    return children;
  }

  function nextTask() {
    return new Promise(resolve => setImmediate(resolve));
  }

  async function readContent(stream) {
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

  // Returns what each pass wrote, and all errors.
  async function renderInPasses(renderApp, count) {
    const pages = [];
    const errors = [];
    let postponed = null;
    for (pass = 0; pass < count; pass++) {
      controller = new AbortController();
      const options = {
        signal: controller.signal,
        onError(error) {
          errors.push(error.message);
        },
      };
      if (pass === count - 1) {
        const stream = await ReactDOMFizzServer.resume(
          renderApp(),
          postponed,
          options,
        );
        pages.push(await readContent(stream));
        break;
      }
      const pending =
        pass === 0
          ? ReactDOMFizzStatic.prerender(renderApp(), options)
          : ReactDOMFizzStatic.resumeAndPrerender(
              renderApp(),
              postponed,
              options,
            );
      await nextTask();
      await nextTask();
      controller.abort(new Error('stopped'));
      const result = await pending;
      pages.push(await readContent(result.prelude));
      postponed = JSON.parse(JSON.stringify(result.postponed));
    }
    return {pages, errors: errors.filter(message => message !== 'stopped')};
  }

  it('shows the fallback of a boundary if that is ready first', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Content() {
      if (pass === 0) {
        React.use(never);
      }
      setImmediate(() => setImmediate(() => resolve('Content')));
      return React.use(promise);
    }
    const {pages, errors} = await renderInPasses(
      () => (
        <main>
          <Suspense fallback="Outer fallback">
            <p>
              <Suspense fallback={<Hole from={1}>Fallback</Hole>}>
                <Content />
              </Suspense>
            </p>
          </Suspense>
        </main>
      ),
      2,
    );
    expect(errors).toEqual([]);
    expect(pages[1]).toContain('>Fallback<');
    expect(pages[1]).toContain('>Content<');
  });

  it('reports what an array inside of another one throws, and leaves its boundary to the client', async () => {
    function Fails() {
      if (pass === 0) {
        React.use(never);
      }
      throw new Error('failed');
    }
    const {pages, errors} = await renderInPasses(
      () => (
        <main>
          <Suspense fallback="Fallback">
            {[<Fails key="a" />, <Hole key="b" from={1} />]}
            <Hole from={1} />
          </Suspense>
        </main>
      ),
      2,
    );
    expect(errors).toEqual(['failed']);
    // This is what shows the fallback until the client has rendered it.
    expect(pages[1]).toContain('$RX("B:0"');
  });

  it('keeps every hole of an array inside of another one if it is aborted again', async () => {
    function Aborts({children}) {
      if (pass === 1) {
        controller.abort(new Error('stopped'));
      }
      return children;
    }
    const {pages, errors} = await renderInPasses(
      () => (
        <main>
          <Suspense fallback="Fallback">
            {[
              <Aborts key="a">
                <p>
                  <Hole from={1}>First</Hole>
                </p>
              </Aborts>,
              <Hole key="b" from={1}>
                Second
              </Hole>,
              <p key="c">
                <Hole from={1}>Third</Hole>
              </p>,
            ]}
            <p>
              <Hole from={1}>Fourth</Hole>
            </p>
          </Suspense>
        </main>
      ),
      3,
    );
    expect(errors).toEqual([]);
    const content = pages.join('');
    expect(content).toContain('>First<');
    expect(content).toContain('>Second<');
    expect(content).toContain('>Third<');
    expect(content).toContain('>Fourth<');
  });

  it('preloads images again if nothing was written before', async () => {
    const {pages} = await renderInPasses(
      () => (
        <html>
          <body>
            <img src="/image.png" />
            <Hole from={1}>Content</Hole>
          </body>
        </html>
      ),
      2,
    );
    expect(pages[0]).toBe('');
    expect(pages[1]).toContain(
      '<link rel="preload" as="image" href="/image.png"/>',
    );
  });

  it('writes a whole page in order if the app waited for all of it', async () => {
    const text = 'x'.repeat(20000);
    const app = (
      <main>
        <Suspense fallback="Fallback">
          <p>{text}</p>
        </Suspense>
        <Hole from={1}>Content</Hole>
      </main>
    );
    pass = 0;
    controller = new AbortController();
    const pending = ReactDOMFizzStatic.prerender(app, {
      signal: controller.signal,
      onError() {},
    });
    await nextTask();
    controller.abort();
    const {postponed} = await pending;

    pass = 1;
    const resume = () =>
      ReactDOMFizzServer.resume(app, JSON.parse(JSON.stringify(postponed)));
    const stream = await resume();
    await stream.allReady;
    expect((await readContent(stream)).includes('Fallback')).toBe(false);

    // Otherwise it comes after what's around it.
    const other = await resume();
    await nextTask();
    expect((await readContent(other)).includes('Fallback')).toBe(true);
  });
});

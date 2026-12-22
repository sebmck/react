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
let Stream;
let Suspense;
let Server;
let Static;

describe('ReactDOMFizzWholePage', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    Suspense = React.Suspense;
    Stream = require('stream');
    Server = require('react-dom/server.node');
    Static = require('react-dom/static.node');
  });

  const text = 'large '.repeat(5000);
  const large = <p>{text}</p>;

  function Page({children = large}) {
    return (
      <html>
        <body>
          <Suspense fallback="Loading">
            <main>{children}</main>
          </Suspense>
          <footer>footer</footer>
        </body>
      </html>
    );
  }

  function lazy(content) {
    return React.lazy(async () => ({default: () => content}));
  }

  function pipeInto(resolve, reject, pipe) {
    const destination = new Stream.PassThrough();
    let html = '';
    destination.setEncoding('utf8');
    destination.on('data', chunk => (html += chunk));
    destination.on('end', () => resolve(html));
    destination.on('error', reject);
    pipe(destination);
  }

  function render(element, when, options) {
    return new Promise((resolve, reject) => {
      const {pipe} = Server.renderToPipeableStream(element, {
        [when]: () => pipeInto(resolve, reject, pipe),
        onError: reject,
        ...options,
      });
    });
  }

  async function read(stream) {
    const reader = stream.getReader();
    let html = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) {
        return html;
      }
      html += Buffer.from(value).toString('utf8');
    }
  }

  function expectWholePage(html) {
    expect(html).toContain(
      '<!--$--><main><p>' +
        text +
        '</p></main><!--/$--><footer>footer</footer>',
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('Loading');
    // It would show nothing until the end of the page.
    expect(html).not.toContain('rel="expect"');
  }

  function expectLargePartsLast(html) {
    expect(html).toContain('Loading');
    expect(html).toContain('$RC(');
    expect(html.indexOf('footer')).toBeLessThan(html.indexOf('large'));
  }

  it('is only HTML if onAllReady starts the stream', async () => {
    const Content = lazy(large);
    expectWholePage(
      await render(
        <Page>
          <Content />
        </Page>,
        'onAllReady',
      ),
    );
    expectWholePage(await render(<Page />, 'onAllReady'));
  });

  it('is only HTML if it is prerendered', async () => {
    const Content = lazy(large);
    const page = (
      <Page>
        <Content />
      </Page>
    );
    const node = await Static.prerenderToNodeStream(page);
    expectWholePage(
      await new Promise((resolve, reject) =>
        pipeInto(resolve, reject, destination =>
          node.prelude.pipe(destination),
        ),
      ),
    );
    const web = await Static.prerender(page);
    expectWholePage(await read(web.prelude));
  });

  it('is only HTML if allReady is read before the stream', async () => {
    const stream = await Server.renderToReadableStream(<Page />);
    await stream.allReady;
    expectWholePage(await read(stream));
  });

  it('still shows large parts last if nobody waited for them', async () => {
    expectLargePartsLast(await render(<Page />, 'onShellReady'));
    expectLargePartsLast(
      await read(await Server.renderToReadableStream(<Page />)),
    );
    const html = await new Promise((resolve, reject) => {
      const {pipe} = Server.renderToPipeableStream(<Page />, {onError: reject});
      pipeInto(resolve, reject, pipe);
    });
    expectLargePartsLast(html);
  });

  it('still shows large parts last if a prerender will continue', async () => {
    const controller = new AbortController();
    const Never = React.lazy(() => new Promise(() => {}));
    const pending = Static.prerender(
      <Page>
        {large}
        <Suspense fallback="Waiting">
          <Never />
        </Suspense>
      </Page>,
      {signal: controller.signal, onError() {}},
    );
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    const {prelude, postponed} = await pending;
    expect(postponed).not.toBe(null);
    expectLargePartsLast(await read(prelude));
  });

  it('keeps the content of a boundary that failed for the browser', async () => {
    function Fail() {
      throw new Error('Oops');
    }
    const html = await render(
      <Page>
        <Fail />
      </Page>,
      'onAllReady',
      {onError() {}},
    );
    expect(html).toContain('<!--$!-->');
    expect(html).toContain('Loading');
    expect(html).not.toContain('<script');
  });

  ['forwards', 'backwards', 'together'].forEach(revealOrder => {
    // @gate enableSuspenseList
    it(`is only HTML with a SuspenseList that reveals ${revealOrder}`, async () => {
      const SuspenseList = React.unstable_SuspenseList || React.SuspenseList;
      const page = (
        <html>
          <body>
            <SuspenseList
              revealOrder={revealOrder}
              tail={revealOrder === 'together' ? undefined : 'visible'}>
              <Suspense key="a" fallback="Loading A">
                <p>{'a'.repeat(20000)}</p>
              </Suspense>
              <Suspense key="b" fallback="Loading B">
                <p>{'b'.repeat(20000)}</p>
              </Suspense>
            </SuspenseList>
          </body>
        </html>
      );
      const html = await render(page, 'onAllReady');
      expect(html).not.toContain('Loading');
      expect(html).not.toContain('<script');
      expect(html.indexOf('aaa')).toBeLessThan(html.indexOf('bbb'));
      expect(await read((await Static.prerender(page)).prelude)).toBe(html);
    });
  });

  // @gate __EXPERIMENTAL__
  it('is only HTML with images in a view transition', async () => {
    const html = await render(
      <html>
        <body>
          <React.ViewTransition>
            <Suspense fallback="Loading">
              <img src="a.png" />
              <p>text</p>
            </Suspense>
          </React.ViewTransition>
        </body>
      </html>,
      'onAllReady',
    );
    expect(html).not.toContain('Loading');
    expect(html).not.toContain('<script');
  });
});

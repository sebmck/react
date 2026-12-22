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
let Stream;

describe('ReactDOMFizzServerBun', () => {
  beforeEach(() => {
    jest.resetModules();
    global.Bun = {hash: input => input.length};
    React = require('react');
    ReactDOMFizzServer = require('react-dom/server.bun');
    Stream = require('stream');
  });

  afterEach(() => {
    delete global.Bun;
  });

  function render(element, highWaterMark) {
    return new Promise((resolve, reject) => {
      const writes = [];
      const destination = new Stream.Writable({
        highWaterMark,
        write(chunk, encoding, callback) {
          writes.push(chunk.toString('utf8'));
          setImmediate(callback);
        },
      });
      destination.on('finish', () => resolve(writes));
      destination.on('error', reject);
      const {pipe} = ReactDOMFizzServer.renderToPipeableStream(element, {
        onAllReady() {
          pipe(destination);
        },
      });
    });
  }

  it('does not write every string to the destination by itself', async () => {
    const rows = [];
    let expected = '';
    for (let i = 0; i < 100; i++) {
      rows.push(
        <React.Suspense key={i}>
          <li>{'Zeile für ' + i}</li>
        </React.Suspense>,
      );
      expected += '<!--$--><li>Zeile für ' + i + '</li><!--/$-->';
    }
    const writes = await render(<ul>{rows}</ul>);
    expect(writes.join('')).toBe('<ul>' + expected + '</ul>');
    expect(writes.length).toBeLessThan(5);
  });

  it('waits for a slow destination', async () => {
    const rows = [];
    for (let i = 0; i < 100; i++) {
      rows.push(
        <React.Suspense key={i} fallback={null}>
          <p>{'a'.repeat(1000)}</p>
        </React.Suspense>,
      );
    }
    const writes = await render(<div>{rows}</div>, 1);
    expect(writes.join('').match(/<p>/g).length).toBe(100);
  });
});

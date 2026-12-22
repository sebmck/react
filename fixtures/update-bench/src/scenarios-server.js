// Renders the ordinary page to a stream, like a server does for each request. The
// process of scenarios.js that starts this gets the times as JSON.

import {createHash} from 'crypto';
import {Writable} from 'stream';
import {renderToPipeableStream} from 'react-dom/server.node';
import {App, createDataCache} from './realistic-app';

const MS_TO_WARM_UP = 1500;
const MS_TO_MEASURE = 1500;

function renderOnce() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const start = performance.now();
    let firstByte = null;
    const response = new Writable({
      write(chunk, encoding, callback) {
        firstByte ??= performance.now() - start;
        chunks.push(chunk);
        callback();
      },
      final(callback) {
        callback();
        resolve({
          html: Buffer.concat(chunks),
          firstByte,
          complete: performance.now() - start,
        });
      },
    });
    const stream = renderToPipeableStream(
      <App firstPage="tasks" data={createDataCache('done')} />,
      {
        onShellReady: () => stream.pipe(response),
        onError: reject,
      }
    );
  });
}

async function main() {
  const first = await renderOnce();
  const warmUntil = performance.now() + MS_TO_WARM_UP;
  while (performance.now() < warmUntil) {
    await renderOnce();
  }
  const firstBytes = [];
  const start = performance.now();
  while (performance.now() < start + MS_TO_MEASURE) {
    firstBytes.push((await renderOnce()).firstByte);
  }
  const perPage = (performance.now() - start) / firstBytes.length;
  firstBytes.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      results: {
        'Server: first page of a new process': first.complete,
        'Server: first page of a new process, first byte': first.firstByte,
        'Server: each page after that': perPage,
        'Server: each page after that, first byte':
          firstBytes[firstBytes.length >> 1],
      },
      html: createHash('sha1').update(first.html).digest('hex'),
    })
  );
}

main();

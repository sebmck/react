import {renderToPipeableStream} from 'react-dom/server';
import {browser} from 'react-dom';
import {Writable} from 'stream';
import {App} from './fallback-app';

export function render(kind) {
  return new Promise((resolve, reject) => {
    let html = '';
    const {pipe, abort} = renderToPipeableStream(
      <App kind={kind} promise={new Promise(() => {})} />,
      {
        onShellReady() {
          pipe(
            new Writable({
              write(chunk, encoding, callback) {
                html += chunk;
                callback();
              },
              final(callback) {
                callback();
                resolve(html);
              },
            })
          );
          if (kind === 'abort') {
            setTimeout(() => abort(browser()));
          }
        },
        onShellError: reject,
        onError() {},
      }
    );
  });
}

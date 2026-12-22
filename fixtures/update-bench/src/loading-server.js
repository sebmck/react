import {renderToPipeableStream} from 'react-dom/server';
import {Writable} from 'stream';
import {Page} from './loading-app';

// Returns the HTML in two parts: what's there first, and what the server finishes later.
export function render(props, bootstrapScriptContent) {
  return new Promise((resolve, reject) => {
    const parts = ['', ''];
    let part = 0;
    let finish;
    const promise = new Promise(r => (finish = r));
    const {pipe} = renderToPipeableStream(
      <Page {...props} promise={promise} />,
      {
        bootstrapScriptContent,
        onShellReady() {
          pipe(
            new Writable({
              write(chunk, encoding, callback) {
                parts[part] += chunk;
                callback();
              },
              final(callback) {
                callback();
                resolve(parts);
              },
            })
          );
          setTimeout(() => {
            part = 1;
            finish();
          }, 20);
        },
        onError: reject,
      }
    );
  });
}

import {renderToPipeableStream} from 'react-dom/server';
import {Writable} from 'stream';
import {UsedPage} from './used-page-app';

// Returns the HTML in parts: the shell, and then what each boundary adds, in this order.
export function render(isDocument, order) {
  return new Promise((resolve, reject) => {
    const parts = [''];
    const finish = {};
    const data = {lazy: Promise.resolve()};
    for (const id of order) {
      data[id] = new Promise(done => (finish[id] = done));
    }
    const {pipe} = renderToPipeableStream(
      <UsedPage isDocument={isDocument} data={data} />,
      {
        onShellReady() {
          pipe(
            new Writable({
              write(chunk, encoding, callback) {
                parts[parts.length - 1] += chunk;
                callback();
              },
              final(callback) {
                callback();
                resolve(parts);
              },
            })
          );
          let i = 0;
          const next = () => {
            if (i < order.length) {
              parts.push('');
              finish[order[i++]]();
              setTimeout(next, 30);
            }
          };
          setTimeout(next, 30);
        },
        onError: reject,
      }
    );
  });
}

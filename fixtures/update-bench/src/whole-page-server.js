import {PassThrough} from 'stream';
import {createPage, names} from './whole-page-app';
import {renderToPipeableStream} from 'react-dom/server';

export {names};

// Renders one page, and starts to send it at one of these moments.
export function render(name, when, options) {
  return new Promise((resolve, reject) => {
    const destination = new PassThrough({highWaterMark: 1e9});
    const chunks = [];
    destination.on('data', chunk => chunks.push(chunk));
    destination.on('end', () => resolve(Buffer.concat(chunks)));
    const {pipe} = renderToPipeableStream(createPage(name), {
      onError: reject,
      [when]: () => pipe(destination),
      ...options,
    });
  });
}

import {renderToPipeableStream} from 'react-dom/server';
import {PassThrough} from 'node:stream';
import {RestoredFields} from './restored-fields';

export async function render() {
  globalThis.calls = [];
  const stream = new PassThrough();
  renderToPipeableStream(
    <RestoredFields isRejected={false} waitFor={null} portal={null} />
  ).pipe(stream);
  let html = '';
  for await (const chunk of stream) {
    html += chunk;
  }
  return html;
}

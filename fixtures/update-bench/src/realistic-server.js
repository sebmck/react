// Renders a page of the realistic app to HTML. Bundle it for Node, with a build that
// has react-dom/server (SERVER=1).

import {PassThrough} from 'stream';
import {renderToPipeableStream} from 'react-dom/server.node';
import {App, createDataCache} from './realistic-app';

export async function renderPage(page) {
  const output = new PassThrough();
  const data = createDataCache('done');
  const stream = renderToPipeableStream(<App firstPage={page} data={data} />, {
    // Otherwise the parts that waited can come later, with a script that moves them.
    progressiveChunkSize: Infinity,
    onAllReady: () => stream.pipe(output),
    onError(error) {
      output.destroy(error);
    },
  });
  let html = '';
  for await (const chunk of output) {
    html += chunk;
  }
  return html;
}

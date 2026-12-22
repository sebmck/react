import {renderToPipeableStream} from 'react-dom/server';
import {StreamedApp} from './browser-stream-page';

globalThis.log ??= [];

const wait = (ms, value) =>
  new Promise(resolve => setTimeout(resolve, ms, value));

export function sendPage(response, client) {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  const {pipe} = renderToPipeableStream(
    <html>
      <head>
        <title>Stream</title>
      </head>
      <body>
        <div id="app">
          <StreamedApp promises={[wait(500, 'late'), wait(900, 'last')]} />
        </div>
      </body>
    </html>,
    {
      bootstrapScriptContent:
        'window.log = []; window.earlyNode = document.getElementById("early")',
      bootstrapScripts: [client],
      onShellReady() {
        pipe(response);
      },
    }
  );
}

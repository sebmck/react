import {hydrateRoot} from 'react-dom/client';
import {StreamedApp} from './browser-stream-page';

const wait = (ms, value) =>
  new Promise(resolve => setTimeout(resolve, ms, value));

hydrateRoot(
  document,
  <html>
    <head>
      <title>Stream</title>
    </head>
    <body>
      <div id="app">
        <StreamedApp promises={[wait(50, 'late'), wait(50, 'last')]} />
      </div>
    </body>
  </html>,
  {
    onRecoverableError(error) {
      window.log.push(`recoverable ${error.message}`);
    },
  }
);
setTimeout(() => {
  window.isHydrated = true;
}, 1200);

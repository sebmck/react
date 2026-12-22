import {startTransition} from 'react';
import {hydrateRoot} from 'react-dom/client';
import {UsedPage} from './used-page-app';

const {isDocument, isTransition} = window.options;
const ready = Promise.resolve();

// The page is checked in steps, so it says when React starts, and when the code of a part
// of the page has loaded.
const loading = {};
const load = id => new Promise(resolve => (loading[id] = resolve));
const data = {outer: ready, inner: ready, other: ready, lazy: load('lazy')};
window.finishLoading = id => loading[id]();

window.startReact = () => {
  window.startedAt = performance.now();
  const hydrate = () =>
    hydrateRoot(
      isDocument ? document : document.getElementById('root'),
      <UsedPage isDocument={isDocument} data={data} />,
      {
        onRecoverableError(error) {
          window.problems.push(
            `${error.message.split(';')[0]}, ${Math.round((performance.now() - window.startedAt) / 1000)} s after React started`
          );
        },
        onUncaughtError(error) {
          window.problems.push('uncaught ' + error.message);
        },
      }
    );
  if (isTransition) {
    startTransition(hydrate);
  } else {
    hydrate();
  }
};

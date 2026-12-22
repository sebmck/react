import {startTransition} from 'react';
import {hydrateRoot} from 'react-dom/client';
import {Page} from './loading-app';

const {isDocument, missing, isTransition} = window.options;
window.log = [];
window.errors = [];
const promise = Promise.resolve();
const onRecoverableError = error => {
  window.errors.push({
    message: error.message.split('.')[0].slice(0, 90),
    time: performance.now(),
    readyState: document.readyState,
  });
};

function hydrate() {
  const container = isDocument ? document : document.getElementById('root');
  window.startedAt = document.readyState;
  hydrateRoot(
    container,
    <Page isDocument={isDocument} missing={missing} promise={promise} />,
    {onRecoverableError}
  );
}

// The container has to be there, but not what's in it.
function start() {
  if (isDocument ? document.documentElement : document.getElementById('root')) {
    isTransition ? startTransition(hydrate) : hydrate();
  } else {
    setTimeout(start, 1);
  }
}
start();

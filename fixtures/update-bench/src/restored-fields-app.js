import {flushSync} from 'react-dom';
import {createRoot, hydrateRoot} from 'react-dom/client';
import {RestoredFields} from './restored-fields';

// check-restored-fields.js opens this page, and says in the address when React starts.
const container = document.getElementById('root');
const [, , when, kind] = location.pathname.split('/');

const lateContent =
  kind === 'late' ? new Promise(resolve => setTimeout(resolve, 600)) : null;
const app = (
  <RestoredFields
    isRejected={kind === 'rejected'}
    waitFor={lateContent}
    portal={kind === 'portal' ? document.getElementById('portal') : null}
  />
);
const start = () => {
  if (container.firstChild !== null) {
    hydrateRoot(container, app);
  } else {
    flushSync(() => createRoot(container).render(app));
  }
};
if (when === 'early') {
  start();
} else {
  addEventListener('load', () => setTimeout(start, 200));
}

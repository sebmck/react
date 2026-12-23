import {hydrateRoot} from 'react-dom/client';
import {App} from './fallback-app';

const promise = new Promise(resolve => {
  window.showContent = () => resolve('content');
});
window.hydrate = () =>
  hydrateRoot(
    document.getElementById('root'),
    <App kind={window.kind} promise={promise} />,
    {onRecoverableError() {}}
  );

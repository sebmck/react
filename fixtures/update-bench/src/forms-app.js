import {flushSync} from 'react-dom';
import {createRoot, hydrateRoot} from 'react-dom/client';
import {cases} from './forms-cases';

const container = document.getElementById('root');

window.mount = name => {
  const App = cases[name];
  flushSync(() => createRoot(container).render(<App />));
};

window.mountInShadowRoot = name => {
  const App = cases[name];
  const shadowRoot = container.attachShadow({mode: 'open'});
  flushSync(() => createRoot(shadowRoot).render(<App />));
  return shadowRoot;
};

window.hydrate = name => {
  const App = cases[name];
  hydrateRoot(container, <App />);
};

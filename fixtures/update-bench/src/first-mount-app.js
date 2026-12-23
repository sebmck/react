import {createRoot, hydrateRoot} from 'react-dom/client';
import {PAGES} from './first-mount-pages';

// Effects run after the browser has painted, so there's time for them.
window.openPage = async (name, isFromServer) => {
  const container = document.getElementById('root');
  if (isFromServer) {
    hydrateRoot(container, PAGES[name]);
  } else {
    createRoot(container).render(PAGES[name]);
  }
  await new Promise(resolve => setTimeout(resolve, 60));
  return container.innerHTML;
};

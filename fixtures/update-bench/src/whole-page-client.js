import {hydrateRoot} from 'react-dom/client';
import {createPage} from './whole-page-app';

window.hydrate = name => {
  window.hydrationErrors = [];
  hydrateRoot(document, createPage(name), {
    onRecoverableError: error => window.hydrationErrors.push(error.message),
  });
};

// The app in realistic-app.js, which needs no packages.
import {openApp, waitUntil} from '../realistic-app';
import {defineApp} from './define-app';

let app;

defineApp({
  open(container) {
    app = openApp(container, {page: 'tasks'});
    return waitUntil(app.isOpen);
  },
  actions: {
    typing: i => waitUntil(app.search(i % 2 === 0 ? 'fo' : '')),
    'checkbox in a card': () => waitUntil(app.toggleStep(3)),
    'checkbox for all': () => waitUntil(app.toggleNames()),
    theme: () => waitUntil(app.changeTheme()),
    'open and close a dialog': i =>
      waitUntil(i % 2 === 0 ? app.openDialog(3) : app.closeDialog()),
    navigation: i => waitUntil(app.goTo(i % 2 === 0 ? 'page-3' : 'tasks')),
  },
});

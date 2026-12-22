import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';

window.version = {
  React,
  ReactDOMClient,
  flushSync: ReactDOM.flushSync,
  // The priority that an update has if a listener makes one now.
  getPriority: () =>
    ReactDOM.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.p,
};

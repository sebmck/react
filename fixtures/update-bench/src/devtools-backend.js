'use strict';

const fs = require('fs');

const INSPECTED_PER_STEP = 4;

// Installs the part of DevTools that runs in the page, and connects it to nothing.
// `file` is the backend.js of react-devtools-core, of any version.
function installDevTools(window, file) {
  // Its own copy for each app, like in a new page.
  const module = {exports: {}};
  // It expects to be in a browser.
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  new Function(
    'module',
    'exports',
    'self',
    'window',
    'global',
    readBackend(file)
  )(module, module.exports, window, window, window);
  const {initialize, connectWithCustomMessagingProtocol} = module.exports;
  initialize({
    appendComponentStack: false,
    breakOnConsoleErrors: false,
    showInlineWarningsAndErrors: true,
    hideConsoleLogsInStrictMode: false,
  });
  const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  // It complains about builds that aren't minified, like these.
  hook.checkDCE = () => {};

  const devTools = {hook, errors: [], updateCount: 0, inspectedCount: 0};
  // React catches errors of DevTools, so they wouldn't be noticed.
  for (const name of [
    'onCommitFiberRoot',
    'onPostCommitFiberRoot',
    'onCommitFiberUnmount',
  ]) {
    const callback = hook[name];
    hook[name] = (...args) => {
      try {
        return callback(...args);
      } catch (error) {
        devTools.errors.push(`${name}: ${error.message}`);
      }
    };
  }
  connectWithCustomMessagingProtocol({
    onSubscribe() {},
    onUnsubscribe() {},
    onMessage(event) {
      if (event === 'operations') {
        devTools.updateCount++;
      }
    },
  });
  return devTools;
}

const sources = new Map();
function readBackend(file) {
  if (!sources.has(file)) {
    sources.set(file, fs.readFileSync(file, 'utf8'));
  }
  return sources.get(file);
}

// Does what the Components panel does when someone selects or hovers something. The
// numbers don't come from the app's random ones, so that its steps stay the same.
function inspectComponents(devTools, random) {
  const report = (action, error) =>
    devTools.errors.push(`${action}: ${error.message}`);
  for (const renderer of devTools.hook.rendererInterfaces.values()) {
    const ids = [];
    // DevTools numbers elements from 1, and doesn't have a list of them.
    for (let id = 1; id < 4000; id++) {
      if (renderer.hasElementWithId(id)) {
        ids.push(id);
      }
    }
    for (let i = 0; i < INSPECTED_PER_STEP && ids.length > 0; i++) {
      const id = ids[random(ids.length)];
      devTools.inspectedCount++;
      try {
        renderer.findHostInstancesForElementID(id);
      } catch (error) {
        report('highlight', error);
      }
      try {
        const result = renderer.inspectElement(1, id, null, true);
        if (/error/.test(result.type)) {
          report('inspect', result);
        }
      } catch (error) {
        report('inspect', error);
      }
    }
  }
}

module.exports = {installDevTools, inspectComponents};

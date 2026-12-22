'use strict';

const fs = require('fs');
const {createDevToolsWindow, HIDE_ELEMENTS} = require('./devtools-window');

const INSPECTED_PER_STEP = 4;

// Which components are hidden. DevTools hide elements like <div> if nobody changes that.
// `none` shows everything, and `change` changes it while the app runs.
const {FILTERS} = process.env;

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
  const filters = FILTERS === 'none' ? [] : HIDE_ELEMENTS;
  const settings = {
    appendComponentStack: false,
    breakOnConsoleErrors: false,
    showInlineWarningsAndErrors: true,
    hideConsoleLogsInStrictMode: false,
  };
  initialize(settings, false, undefined, filters);
  const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  // It complains about builds that aren't minified, like these.
  hook.checkDCE = () => {};

  const devTools = {
    hook,
    errors: [],
    updateCount: 0,
    inspectedCount: 0,
    filters,
    window: createDevToolsWindow(error =>
      devTools.errors.push(`window: ${error}`)
    ),
    // What React gave to connect(), and the roots that it told us about.
    renderers: [],
  };
  if (hook.connect) {
    const {connect} = hook;
    hook.connect = renderer => {
      const listener = connect(renderer);
      const roots = new Set();
      devTools.renderers.push({id: hook.renderers.size, renderer, roots});
      return {
        ...listener,
        onCommit(root, ...args) {
          roots.add(root);
          try {
            listener.onCommit(root, ...args);
          } catch (error) {
            devTools.errors.push(`onCommit: ${error.message}`);
          }
        },
      };
    };
  }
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
  // Messages to the window wait for a microtask, but checkWindow can't.
  hook.sub('operations', operations => devTools.window.update(operations));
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

// React doesn't tell if an element only got another object with the same props. What's in
// it is compared by itself.
function hasSameValues(a, b) {
  if (a === b || !a || !b || typeof a !== 'object' || typeof b !== 'object') {
    return a === b;
  }
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  names.delete('children');
  return [...names].every(name => Object.is(a[name], b[name]));
}

// Whether there's nothing but elements and text in an element.
function hasOnlyElements(info, infos) {
  return (
    info.kind === 5 &&
    info.children.every(child => {
      const {kind, children} = infos.get(child);
      return kind === 6 || children.length === 0
        ? kind === 5 || kind === 6
        : hasOnlyElements(infos.get(child), infos);
    })
  );
}

// DevTools only hear about what changed. This compares the tree that they made of that
// with all of React's tree.
function checkTree(devTools) {
  for (const {id, renderer, roots} of devTools.renderers) {
    const trees = new Map();
    for (const root of devTools.hook.getFiberRoots(id)) {
      trees.set(root.node, root.current);
    }
    for (const root of roots) {
      const infos = new Map();
      // DevTools leave out what's in elements if those are hidden.
      const hasElements = devTools.filters.length === 0;
      renderer.readTree(root, null, hasElements, info =>
        infos.set(info.node, {...info})
      );
      if (!trees.has(root)) {
        if (infos.get(root).state.element) {
          devTools.errors.push('tree: a root is missing');
        }
        continue;
      }
      const pending = [trees.get(root)];
      while (pending.length > 0) {
        const version = pending.pop();
        const info = infos.get(version.node);
        const children = [];
        for (let child = version.child; child !== null; child = child.sibling) {
          children.push(child.node);
          pending.push(child);
          if (child.return.node !== version.node) {
            devTools.errors.push('tree: a child has another parent');
          }
        }
        if (
          !hasElements &&
          children.length === 0 &&
          hasOnlyElements(info, infos)
        ) {
          // Later on, those can have fibers. DevTools still don't know about them then.
          continue;
        }
        const difference = [
          ['children', children.length !== info.children.length],
          ['order', children.some((child, i) => child !== info.children[i])],
          ['kind', version.tag !== info.kind],
          ['type', version.type !== info.type],
          ['key', version.key !== info.key],
          ['props', !hasSameValues(version.memoizedProps, info.props)],
          // React changes the one of a view transition after the commit, and the one of a
          // form when someone submits it. DevTools don't show those.
          [
            'state',
            version.memoizedState !== info.state &&
              info.kind !== 30 &&
              info.kind !== 5,
          ],
        ].find(([, isDifferent]) => isDifferent);
        if (difference !== undefined) {
          const name = info.type && (info.type.name || info.type);
          devTools.errors.push(
            `tree: ${String(name)} (${info.kind}) has other ${difference[0]}: ` +
              `${children.length} instead of ${info.children.length}`
          );
          return;
        }
      }
    }
  }
}

// Changing the filters sends the whole tree again. Without a change, it has to be the one
// that the window already has.
function checkWindow(devTools, random) {
  const setFilters = filters => {
    devTools.filters = filters;
    for (const renderer of devTools.hook.rendererInterfaces.values()) {
      renderer.updateComponentFilters(filters);
    }
  };
  const before = devTools.window.print();
  setFilters(devTools.filters);
  const after = devTools.window.print();
  const at = after.findIndex((line, i) => line !== before[i]);
  if (at !== -1 || before.length !== after.length) {
    devTools.errors.push(
      `window: it has "${before[at]}" instead of "${after[at]}", ` +
        `and ${before.length} instead of ${after.length} components`
    );
  }
  if (FILTERS === 'change') {
    setFilters(random(2) === 0 ? HIDE_ELEMENTS : []);
  }
}

// Does what the Components panel does when someone selects or hovers something. The
// numbers don't come from the app's random ones, so that its steps stay the same.
function inspectComponents(devTools, random) {
  checkTree(devTools);
  const report = (action, error) =>
    devTools.errors.push(`${action}: ${error.message}`);
  // Not each time, because it makes DevTools forget what they had.
  if (random(3) === 0) {
    try {
      checkWindow(devTools, random);
    } catch (error) {
      report('filters', error);
    }
  }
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

'use strict';

// Runs the apps of slow-apps.js, in jsdom or in a browser.

const {createClock} = require('./clock');
const {EVENTS, createComponents} = require('./slow-apps');

const ignoreError = () => {};

const PAGE = '<!doctype html><body><main></main><div id="portal"></div></body>';
const EVENTS_THAT_STAY = [
  'scroll',
  'scrollend',
  'load',
  'error',
  'play',
  'toggle',
];

async function finishAllWork(Scheduler, clock, scheduleTask) {
  for (let i = 0; i < 6; i++) {
    Scheduler.unstable_flushAllWithoutAsserting();
    Scheduler.unstable_clearLog();
    await new Promise(resolve => scheduleTask(resolve));
    Scheduler.unstable_advanceTime(600);
    clock.runDueTimers();
  }
}

function dispatchEvent(window, {name, at}) {
  const elements = window.document.querySelectorAll('main, main *, #portal *');
  // A whole document is empty before it mounts and after it unmounts.
  const element = elements[at % elements.length] ?? window.document.body;
  if (name === 'input' && typeof element.value === 'string') {
    // React ignores the event if it knows the value already.
    const {set} = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(element),
      'value'
    );
    set.call(element, element.value + 'a');
  }
  // jsdom has no PointerEvent. A MouseEvent has what React reads from it.
  const Type = window[EVENTS[name][0]] ?? window.MouseEvent;
  element.dispatchEvent(
    new Type(name, {
      bubbles: !EVENTS_THAT_STAY.includes(name),
      cancelable: true,
      ...(/(over|out)$/.test(name) && {
        relatedTarget: elements[(at * 7 + 1) % elements.length],
      }),
    })
  );
}

// Replaces what depends on the real time. React keeps `setTimeout` when it's loaded, so
// this has to come before.
function installClock(getTime) {
  const clock = createClock(getTime);
  globalThis.setTimeout = clock.setTimeout;
  globalThis.clearTimeout = clock.clearTimeout;
  globalThis.reportError = ignoreError;
  return clock;
}

// Returns a function that does a step. `window` has to have PAGE, and `scheduleTask` has to
// call something after the microtasks.
function startApp(
  instance,
  {tree},
  {window, clock, scheduleTask, html, onRecoverableError}
) {
  const {React, ReactDOM, ReactDOMClient, Scheduler} = instance;
  const {createElement: h} = React;
  const {document} = window;
  let isHydrating = html !== undefined;
  const {flushSync} = ReactDOM;
  const {Node, setters, requests, store, add} = createComponents(
    instance,
    document,
    () => isHydrating
  );
  const isDocument = tree.kind === 'document';
  const container = isDocument ? document : document.querySelector('main');
  const portal = document.getElementById('portal');
  const rootOptions = {
    onCaughtError: ignoreError,
    onUncaughtError: ignoreError,
    onRecoverableError,
  };
  const createRoot = element => ReactDOMClient.createRoot(element, rootOptions);
  if (html !== undefined) {
    container.innerHTML = html;
  }
  let root = null;
  let value = 0;
  const render = () => {
    root ??= createRoot(container);
    root.render(h(Node, {node: tree, value}));
  };
  const unmount = () => {
    if (root !== null) {
      root.unmount();
      root = null;
    }
  };
  const update = (ids, change) =>
    ids.forEach(id => setters.has(id) && setters.get(id)(change));

  const actions = {
    mount: render,
    hydrate() {
      root = ReactDOMClient.hydrateRoot(
        container,
        h(Node, {node: tree, value}),
        rootOptions
      );
    },
    event: step => dispatchEvent(window, step),
    focus({at}) {
      const elements = document.querySelectorAll(
        'input, textarea, select, a, button'
      );
      if (elements.length > 0) {
        elements[at % elements.length].focus();
      }
    },
    list: ({id, operation}) => flushSync(() => update([id], operation)),
    same: ({ids}) => flushSync(() => update(ids, count => count)),
    loop({ids}) {
      for (let i = 0; i < 10; i++) {
        flushSync(() => update(ids, add));
      }
    },
    update({ids, how}) {
      const change = () => update(ids, add);
      if (how === 'sync') {
        flushSync(change);
      } else if (how === 'transition') {
        React.startTransition(change);
      } else if (how === 'event') {
        // React asks the window which event it is.
        window.addEventListener('click', change, {once: true});
        window.dispatchEvent(new window.MouseEvent('click'));
      } else {
        change();
      }
    },
    resolve: () =>
      requests.forEach(request => request.isDone || request.resolve()),
    root() {
      value++;
      render();
    },
    store: () => flushSync(() => store.set(store.get() + 1)),
    roots() {
      for (let i = 0; i < 5; i++) {
        const element = document.createElement('div');
        if (isDocument) {
          document.body.append(element);
        } else {
          container.after(element);
        }
        createRoot(element).render(h('p', null, h('b', null, i)));
      }
    },
    remount() {
      unmount();
      render();
    },
    unmount,
    nothing() {},
  };
  return async step => {
    actions[step.do](step);
    await finishAllWork(Scheduler, clock, scheduleTask);
    if (!portal.isConnected) {
      // React removes what's in a document when it mounts there.
      document.body.append(portal);
    }
    isHydrating = false;
  };
}

module.exports = {PAGE, installClock, startApp};

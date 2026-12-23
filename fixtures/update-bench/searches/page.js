'use strict';

// What each search gets: a page with a fresh copy of one version of React. It writes down
// what the page looks like after each step, and what was called until then.

const {JSDOM} = require('jsdom');
const {createClock, installGlobals} = require('../src/compare-runs');

const nextTask = () => new Promise(resolve => setImmediate(resolve));

// How often it may still have something to do after it had time for everything.
const MAX_ROUNDS = 40;

let window = null;

// Without what React writes to hide something, because that makes the lines long.
function getHTML(node) {
  return node.innerHTML
    .replace(/ style="display: none;"/g, ' hidden')
    .replace(/ style=""/g, '')
    .replace(/ action="javascript:[^"]*"/g, '');
}

function getFocus(document) {
  const element = document.activeElement;
  if (element === null || element === document.body) {
    return [];
  }
  return [
    `focus: ${element.outerHTML.slice(0, 100)} ` +
      `${element.value} ${element.selectionStart} to ${element.selectionEnd}`,
  ];
}

const isPassiveEffect = call => /^(clean up )?effect /.test(call);

// The effects of each commit, and its passive effects, which run after it. Without what was
// rendered, and without commits that had no effects, because those can be different.
function splitIntoCommits(calls, renders, commits) {
  const rendered = new Set(renders);
  const committed = new Set(commits);
  const parts = [[]];
  calls.forEach((call, i) => {
    const part = parts.at(-1);
    if (
      committed.has(i) ||
      // Those of the last commit are done, so this is the next one.
      (part.length > 0 &&
        isPassiveEffect(part.at(-1)) &&
        !isPassiveEffect(call))
    ) {
      parts.push([]);
    }
    if (!rendered.has(i)) {
      parts.at(-1).push(call);
    }
  });
  return parts.filter(part => part.length > 0).map(part => part.join(' | '));
}

function createPage(version, options) {
  if (window === null) {
    ({window} = new JSDOM('<!doctype html><head></head><body></body>', {
      pretendToBeVisual: true,
    }));
  }
  const {document} = window;
  const {isDocument} = options;
  document.head.innerHTML = document.body.innerHTML = '';
  // Without what the app before it had next to these.
  document.documentElement.replaceChildren(document.head, document.body);

  let Scheduler = null;
  const clock = createClock(() =>
    Scheduler === null ? 0 : Scheduler.unstable_now()
  );
  const errors = [];
  let calls = [];
  const restoreGlobals = installGlobals({
    onReactCommit: () => commits.push(calls.length),
    window,
    document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    HTMLIFrameElement: window.HTMLIFrameElement,
    HTMLFormElement: window.HTMLFormElement,
    FormData: window.FormData,
    Node: window.Node,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    reportError: error => errors.push(`reported: ${error && error.message}`),
    // Development warns about some of these apps, and that's not what they are for.
    console: {...console, error() {}, warn() {}},
  });
  const react = version.createReact();
  const {ReactDOM, ReactDOMClient} = react;
  let {React} = react;
  if (options.exportNames !== undefined) {
    // Some features are in only one of the versions.
    React = Object.fromEntries(
      options.exportNames.map(name => [name, react.React[name]])
    );
  }
  Scheduler = react.Scheduler;

  const containers = [];
  const roots = [];
  const steps = [];
  const wrong = [];
  const promises = new Map();
  const activeEffects = new Map();
  let effectCount = 0;
  let pauseCount = 0;
  let updateCount = 0;
  // What `rendered` has logged. Another version can call components more or less often.
  let renders = [];
  // How much was called before each commit was done, except for its passive effects.
  let commits = [];
  const keys = new Set();

  const page = {
    React,
    ReactDOM,
    Scheduler,
    document,
    steps,
    wrong,
    isDevelopment: options.isDevelopment,

    // Whether this is compared with React today. Then nothing may depend on how far a
    // version is, like picking from what's mounted.
    isForToday: options.pauses !== undefined,

    // Parts of an app can be left out, to find the smallest one that's different.
    has(key) {
      keys.add(key);
      return !options.without?.has(key);
    },

    // Something of the app was called.
    log(name) {
      // An app can go on forever, for example if two components always update each other.
      if (calls.length < 1000) {
        calls.push(name);
      }
    },

    // An effect or a ref that has to be cleaned up. Returns the function for that.
    effect(name) {
      page.log(name);
      const number = ++effectCount;
      activeEffects.set(number, name);
      return () => {
        page.log(`clean up ${name}`);
        if (!activeEffects.delete(number)) {
          page.fail(`cleaned up twice: ${name}`);
        }
      };
    },

    // For searches that know what the page has to look like.
    fail(message) {
      wrong.push({step: steps.length, message});
    },

    createContainer() {
      const container = document.createElement('div');
      // In a document, <body> is only for the app that's in it.
      (isDocument ? document.documentElement : document.body).append(container);
      containers.push(container);
      return container;
    },

    createRoot(givenContainer, rootOptions) {
      // Many apps render <html> too. Only one can.
      const isWholeDocument =
        isDocument && givenContainer === undefined && roots.length === 0;
      if (isWholeDocument) {
        containers.push(document.body);
      }
      const container = isWholeDocument
        ? document.body
        : (givenContainer ?? page.createContainer());
      const root = ReactDOMClient.createRoot(
        isWholeDocument ? document : container,
        {
          ...rootOptions,
          onCaughtError: error => page.log(`caught ${error.message}`),
          onUncaughtError: error => page.log(`uncaught ${error.message}`),
          onRecoverableError: error => page.log(`recovered ${error.message}`),
        }
      );
      roots.push(root);
      return {
        container,
        unmount: () => root.unmount(),
        render(element) {
          const app = isWholeDocument
            ? React.createElement(
                'html',
                null,
                React.createElement('head', null),
                React.createElement('body', null, element)
              )
            : element;
          root.render(
            options.isStrict
              ? React.createElement(React.StrictMode, null, app)
              : app
          );
        },
      };
    },

    hydrateRoot(container, element) {
      roots.push(
        ReactDOMClient.hydrateRoot(
          container,
          options.isStrict
            ? React.createElement(React.StrictMode, null, element)
            : element,
          {
            onCaughtError: error => page.log(`caught ${error.message}`),
            onUncaughtError: error => page.log(`uncaught ${error.message}`),
            onRecoverableError: error => page.log(`recovered ${error.message}`),
          }
        )
      );
    },

    // Updates in one of the ways that an app has.
    update(priority, callback) {
      const key = `update ${updateCount++}`;
      if (!page.has(key)) {
        return;
      }
      if (options.pauses !== undefined) {
        page.rendered(`[${priority} ${key}]`);
      }
      try {
        if (priority === 'urgent') {
          ReactDOM.flushSync(callback);
        } else if (priority === 'transition') {
          React.startTransition(callback);
        } else {
          callback();
        }
      } catch (error) {
        page.log(`thrown ${error.message}`);
      }
    },

    // The same promise for the same name. `resolve` is for one of them, or for all, and then
    // also for stylesheets. A transition that adds one waits for it before it commits.
    load(name) {
      let entry = promises.get(name);
      if (entry === undefined) {
        entry = {};
        entry.promise = new Promise(resolve => (entry.resolve = resolve));
        promises.set(name, entry);
      }
      return entry.promise;
    },
    // Also if nothing asked for it yet, so that it's the same in each version.
    resolveName(name) {
      page.load(name);
      promises.get(name).resolve();
    },
    resolve(index) {
      const entries = Array.from(promises.values());
      if (index === undefined) {
        entries.forEach(entry => entry.resolve());
        document
          .querySelectorAll('link[rel=stylesheet]')
          .forEach(link => link.dispatchEvent(new window.Event('load')));
      } else if (entries.length > 0) {
        entries[index % entries.length].resolve();
      }
    },

    // What React does in microtasks, but none of its tasks.
    microtasks: nextTask,

    // A component that calls this can be where a render pauses, see `renderUntil`.
    rendered(name) {
      renders.push(calls.length);
      page.log(name);
      Scheduler.log(name);
    },
    async renderUntil(count) {
      await nextTask();
      Scheduler.unstable_clearLog();
      const pause = options.neverPauses
        ? Infinity
        : (options.pauses?.[pauseCount++] ?? count);
      if (pause === Infinity) {
        Scheduler.unstable_flushAllWithoutAsserting();
      } else if (pause > 0) {
        Scheduler.unstable_flushNumberOfYields(Math.floor(pause));
        if (pause % 1 !== 0) {
          // And until it commits.
          Scheduler.unstable_flushUntilNextPaint();
        }
      }
      Scheduler.unstable_clearLog();
    },

    async tasks() {
      await nextTask();
      Scheduler.unstable_flushAllWithoutAsserting();
      Scheduler.unstable_clearLog();
    },

    letTimePass(milliseconds) {
      Scheduler.unstable_advanceTime(milliseconds);
      clock.runDueTimers();
    },

    // Fails if React always finds something to do, although nothing happens. While data is
    // missing, the page looks right then, but takes all of the processor.
    async comeToRest() {
      await nextTask();
      for (let i = 0; Scheduler.unstable_hasPendingWork(); i++) {
        if (i === MAX_ROUNDS) {
          page.fail('it renders again and again');
          return;
        }
        await page.tasks();
        await nextTask();
      }
    },

    // Until there's nothing left to do.
    async settle() {
      for (let i = 0; i < 4; i++) {
        await page.tasks();
        if (clock.hasTimers()) {
          page.letTimePass(1000);
        }
      }
      // `renderUntil` would never end if a task that's too late is left.
      await page.tasks();
      await page.comeToRest();
    },

    step(description) {
      for (const container of containers) {
        if (!container.isConnected) {
          // React removes what's in a document when it mounts there.
          document.documentElement.append(container);
        }
      }
      steps.push({
        description,
        pauseCount,
        renders,
        commits: splitIntoCommits(calls, renders, commits),
        html: [document.head, ...containers].map(getHTML).join('\n'),
        elements: [],
        inputs: getFocus(document),
        errors: errors.splice(0),
        log: calls,
      });
      calls = [];
      renders = [];
      commits = [];
    },
  };

  return {
    page,
    keys,
    async unmount() {
      page.update('urgent', () => roots.forEach(root => root.unmount()));
      await page.settle();
      page.step('unmount everything');
      activeEffects.forEach(name => page.fail(`never cleaned up: ${name}`));
    },
    restoreGlobals,
  };
}

// Runs a random app of a search. Returns its steps, and what's wrong without comparing it.
async function runApp(search, version, random, options) {
  const {page, keys, unmount, restoreGlobals} = createPage(version, options);
  try {
    await search.run(page, random);
    await unmount();
  } catch (error) {
    page.fail(`The search itself failed: ${error.stack}`);
  } finally {
    restoreGlobals();
  }
  return {
    steps: page.steps,
    wrong: page.wrong,
    keys,
    exportNames: Object.keys(page.React),
  };
}

module.exports = {runApp};

'use strict';

// What each search gets: a page with a fresh copy of one version of React. It writes down
// what the page looks like after each step, and what was called until then.

const {JSDOM} = require('jsdom');
const errorCodes = require('../../../scripts/error-codes/codes.json');
const {checkTree} = require('../src/check-tree');
const {createClock, installGlobals} = require('../src/compare-runs');
const {changeValue, findMissing, getSetters} = require('../src/final-check');

const queueRealMicrotask = queueMicrotask;

const FAILED_COMMIT = 'This commit fails';

// What React puts on the container of a root.
function getFiberOfContainer(container) {
  const key = Object.keys(container).find(name =>
    name.startsWith('__reactContainer$')
  );
  return key === undefined ? null : container[key];
}

const nextTask = () => new Promise(resolve => setImmediate(resolve));

// How often it may still have something to do after it had time for everything.
const MAX_ROUNDS = 40;
const MAX_COMMITS = 1000;

let window = null;

// Without what React writes to hide something, because that makes the lines long.
function getHTML(node) {
  return (
    node.innerHTML
      // jsdom only writes that it's important once the style changes again.
      .replace(/ style="display: none( !important)?;"/g, ' hidden')
      .replace(/ style=""/g, '')
      .replace(/ action="javascript:[^"]*"/g, '')
  );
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
      // This allows `window.eval`, for the scripts in HTML from a server.
      runScripts: 'outside-only',
    }));
    // Only elements of HTML, SVG and MathML have a style in browsers, and jsdom has none for MathML.
    // React needs one to hide something, so the others have one here too.
    const styles = new WeakMap();
    Object.defineProperty(window.Element.prototype, 'style', {
      configurable: true,
      get() {
        if (!styles.has(this)) {
          styles.set(this, window.document.createElement('i').style);
        }
        return styles.get(this);
      },
    });
  }
  const {document} = window;
  const {isDocument} = options;
  document.head.innerHTML = document.body.innerHTML = '';
  // What the scripts in the HTML of the app before it left behind.
  Object.keys(window)
    .filter(name => name.startsWith('$R'))
    .forEach(name => delete window[name]);
  // Without what the app before it had next to these.
  document.documentElement.replaceChildren(document.head, document.body);

  let Scheduler = null;
  const clock = createClock(() =>
    Scheduler === null ? 0 : Scheduler.unstable_now()
  );
  const errors = [];
  let calls = [];
  const restoreGlobals = installGlobals({
    onReactCommit() {
      commitCount++;
      commits.push(calls.length);
    },
    window,
    document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    HTMLIFrameElement: window.HTMLIFrameElement,
    HTMLFormElement: window.HTMLFormElement,
    FormData: window.FormData,
    getComputedStyle: window.getComputedStyle,
    // jsdom doesn't have it, and React gives names to view transitions with it.
    CSS: {escape: name => name},
    // React creates these when it replays an event.
    Event: window.Event,
    InputEvent: window.InputEvent,
    PointerEvent: window.PointerEvent,
    self: window,
    Node: window.Node,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    queueMicrotask: callback =>
      queueRealMicrotask(() => ignoreFailedCommits(callback)),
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
  const {counter} = options;
  // For yarn count-pairs. Data and an update count as at once if nothing waits in between.
  let didReceiveData = false;
  if (counter !== undefined) {
    React = counter.wrapReact(React);
    counter.connect({
      getContainers: () => [document, ...containers],
      getAppFeatures: () => [
        ...(roots.length > 1 ? ['several roots'] : []),
        ...(isHydrated ? ['hydrated'] : []),
      ],
    });
  }
  let isHydrated = false;

  // Half of the apps are in something that can hide them, and change the default of each
  // context. The others have nothing around them, because React does less then.
  const contexts = new Map();
  const wrappers = [];
  // Those of the app itself. Hooks like useOptimistic have some too.
  const setters = new WeakSet();
  const {createContext, useReducer, useState} = React;
  const rememberSetter = result => {
    setters.add(result[1]);
    return result;
  };
  React = {
    ...React,
    createContext(defaultValue) {
      const context = createContext(defaultValue);
      contexts.set(context, defaultValue);
      return context;
    },
    useReducer: (...args) => rememberSetter(useReducer(...args)),
    useState: (...args) => rememberSetter(useState(...args)),
  };
  function Wrapper({children, initialValues}) {
    const [isHidden, setHidden] = useState(false);
    const [values, setValues] = useState(initialValues);
    wrappers.push({setHidden, setValues});
    let app = children;
    values.forEach((value, context) => {
      app = React.createElement(context.Provider, {value}, app);
    });
    return React.createElement(
      React.Activity,
      {mode: isHidden ? 'hidden' : 'visible'},
      app
    );
  }

  const containers = [];
  const roots = [];
  const steps = [];
  const wrong = [];
  const promises = new Map();
  const activeEffects = new Map();
  let effectCount = 0;
  let pauseCount = 0;
  let updateCount = 0;
  let checkCount = 0;
  let commitCount = 0;
  // How many of the next commits of a root throw, see `failCommits`.
  const failuresLeft = new Map();
  // What `rendered` has logged. Another version can call components more or less often.
  let renders = [];
  // How much was called before each commit was done, except for its passive effects.
  let commits = [];
  const keys = new Set();

  function onData() {
    if (counter !== undefined) {
      counter.onData(updateCount <= 1);
      didReceiveData = true;
    }
  }

  // Returns whether one failed.
  function ignoreFailedCommits(callback) {
    try {
      callback();
      return false;
    } catch (error) {
      if (error.message !== FAILED_COMMIT) {
        throw error;
      }
      page.log(FAILED_COMMIT);
      return true;
    }
  }
  // An error ends what runs right now. A browser goes on with the next task.
  function runUntilDone(callback) {
    for (let i = 0; ignoreFailedCommits(callback); i++) {
      if (i === MAX_ROUNDS) {
        page.fail('it commits again and again');
        return;
      }
    }
  }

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
      if (isOwnError(name, options.canAppFail)) {
        page.fail(`React failed: ${name}`);
      }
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
      let initialValues = null;
      return {
        container,
        unmount: () => root.unmount(),
        render(givenElement) {
          initialValues ??= new Map(contexts);
          const element = options.hasWrapper
            ? React.createElement(Wrapper, {initialValues}, givenElement)
            : givenElement;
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

    // Puts HTML from a server at the end of an element, like a browser that still loads the page.
    receiveHTML(parent, html) {
      const template = document.createElement('template');
      template.innerHTML = html;
      const scripts = [...template.content.querySelectorAll('script')];
      scripts.forEach(script => script.remove());
      parent.append(template.content);
      Object.assign(window, {
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        requestAnimationFrame: callback => clock.setTimeout(callback, 16),
      });
      Object.defineProperty(window.performance, 'now', {
        value: () => Scheduler.unstable_now(),
        configurable: true,
      });
      scripts.forEach(script => window.eval(script.textContent));
    },

    hydrateRoot(container, element) {
      isHydrated = true;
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

    // For each state in the tree, a function that changes it. They're in the order of the page.
    getSetters: () =>
      [document, ...containers].flatMap(container =>
        getSetters(container, setters)
      ),

    // The next commits of a root throw before they change the page. That can happen if other
    // code changed the page, or replaced a method of an element. React doesn't handle that error,
    // so it gets to the browser. The updates aren't lost: the next one shows them too.
    failCommits(container, count) {
      const fiber = getFiberOfContainer(container);
      if (fiber === null) {
        return;
      }
      const root = fiber.stateNode;
      if (!failuresLeft.has(root)) {
        const {containerInfo} = root;
        let hasThrown = false;
        Object.defineProperty(root, 'containerInfo', {
          get() {
            if (hasThrown) {
              // React cleans up after the commit that failed.
              hasThrown = false;
              return containerInfo;
            }
            const left = failuresLeft.get(root);
            // The first thing that a commit asks for. Renders do too.
            if (left > 0 && /commitBeforeMutation/.test(new Error().stack)) {
              failuresLeft.set(root, left - 1);
              hasThrown = true;
              throw new Error(FAILED_COMMIT);
            }
            return containerInfo;
          },
        });
      }
      failuresLeft.set(root, count);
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
      const run = () => {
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
      };
      if (counter !== undefined) {
        counter.onUpdate(priority, didReceiveData, run);
      } else {
        run();
      }
    },

    // The same promise for the same name. `resolveName` is for one of them, and `resolve` for all
    // that something asked for, and for stylesheets. A transition that adds one waits for it
    // before it commits.
    load(name) {
      let entry = promises.get(name);
      if (entry === undefined) {
        entry = {};
        entry.isDone = false;
        entry.promise = new Promise(resolve => {
          entry.resolve = () => {
            entry.isDone = true;
            resolve();
          };
        });
        promises.set(name, entry);
      }
      return entry.promise;
    },
    isDataMissing: () => [...promises.values()].some(({isDone}) => !isDone),
    // Also if nothing asked for it yet. One version can ask for more than another, so choose from
    // all names that there can be, and not from those that something asked for.
    resolveName(name) {
      page.load(name);
      onData();
      promises.get(name).resolve();
    },
    resolve() {
      onData();
      promises.forEach(entry => entry.resolve());
      document
        .querySelectorAll('link[rel=stylesheet]')
        .forEach(link => link.dispatchEvent(new window.Event('load')));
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
      didReceiveData = false;
      Scheduler.unstable_clearLog();
      const pause = options.neverPauses
        ? Infinity
        : (options.pauses?.[pauseCount++] ?? count);
      if (pause === Infinity) {
        runUntilDone(Scheduler.unstable_flushAllWithoutAsserting);
      } else if (pause > 0) {
        ignoreFailedCommits(() => {
          Scheduler.unstable_flushNumberOfYields(Math.floor(pause));
          if (pause % 1 !== 0) {
            // And until it commits.
            Scheduler.unstable_flushUntilNextPaint();
          }
        });
      }
      if (counter !== undefined && Scheduler.unstable_hasPendingWork()) {
        counter.onPause();
      }
      Scheduler.unstable_clearLog();
    },

    // `renderUntil` can do one more task before that.
    async renderUntilCommit() {
      await nextTask();
      ignoreFailedCommits(Scheduler.unstable_flushUntilNextPaint);
      Scheduler.unstable_clearLog();
    },

    // Like in a browser, React lets it paint after each commit, and promises call back then. A
    // component only knows that its data is there once they did.
    async tasks() {
      await nextTask();
      didReceiveData = false;
      let failureCount = 0;
      for (let i = 0; Scheduler.unstable_hasPendingWork(); i++) {
        if (i === MAX_COMMITS) {
          page.fail('it renders again and again');
          break;
        }
        if (
          ignoreFailedCommits(Scheduler.unstable_flushUntilNextPaint) &&
          ++failureCount > MAX_ROUNDS
        ) {
          // React has a limit too, but then a promise throws, and that ends the whole search.
          page.fail('it commits again and again');
          break;
        }
        await nextTask();
      }
      counter?.onWorkDone();
      Scheduler.unstable_clearLog();
    },

    letTimePass(milliseconds) {
      Scheduler.unstable_advanceTime(milliseconds);
      runUntilDone(clock.runDueTimers);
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
        page.letTimePass(1000);
      }
      // `renderUntil` would never end if a task that's too late is left.
      await page.tasks();
      await page.comeToRest();
    },

    // Each step does this already.
    checkTrees() {
      for (const container of [document, ...containers]) {
        const messages = checkTree(container, options.isChangedOutside);
        if (messages !== null) {
          checkCount++;
          messages.forEach(message => page.fail(`React's tree: ${message}`));
        }
      }
    },

    step(description) {
      counter?.onStep();
      for (const container of containers) {
        if (!container.isConnected) {
          // React removes what's in a document when it mounts there.
          document.documentElement.append(container);
        }
      }
      page.checkTrees();
      const missing = [document, ...containers].flatMap(findMissing);
      if (missing.length > 0) {
        page.fail(`React forgot something in its tree: ${missing[0]}`);
      }
      steps.push({
        description,
        pauseCount,
        renders,
        commits: splitIntoCommits(calls, renders, commits),
        html: [document.head, ...containers].map(getHTML).join('\n'),
        // One for each root, to find out which one a component is in.
        roots: containers.map(getHTML),
        elements: [],
        inputs: getFocus(document),
        // Then it's also different from React today.
        errors: [...errors.splice(0), ...missing],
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
    getCheckCount: () => checkCount,
    getCommitCount: () => commitCount,
    // The page can look right although React's tree isn't. Then something of this is missing.
    async checkEverything() {
      const finish = async description => {
        await page.settle();
        // What arrives can be what asks for more, but not forever. Stylesheets don't count as
        // missing data, so it's never less than three times.
        for (let i = 0; i < 3 || page.isDataMissing(); i++) {
          if (i === MAX_ROUNDS) {
            page.fail('it asks for more data again and again');
            break;
          }
          page.resolve();
          await page.settle();
        }
        page.step(description);
      };
      const changeStates = async description => {
        page.update('urgent', () =>
          page.getSetters().forEach(change => change())
        );
        await finish(description);
      };
      const forEachWrapper = async (priority, callback, description) => {
        // Each of them has the same setters every time that it renders.
        const setters = new Map(wrappers.map(w => [w.setHidden, w.setValues]));
        page.update(priority, () =>
          setters.forEach((setValues, setHidden) =>
            callback(setHidden, setValues)
          )
        );
        await finish(description);
      };
      const changeContexts = (_, setValues) =>
        setValues(
          values =>
            new Map(
              Array.from(values, ([context, value]) => [
                context,
                changeValue(value),
              ])
            )
        );
      await finish('at the end');
      if (options.hasWrapper) {
        await forEachWrapper(
          'transition',
          changeContexts,
          'change every context'
        );
        await forEachWrapper(
          'urgent',
          setHidden => setHidden(true),
          'hide everything'
        );
        await changeStates('change every state while it is hidden');
        await forEachWrapper(
          'urgent',
          changeContexts,
          'change every context while they are hidden'
        );
        await forEachWrapper(
          'transition',
          setHidden => setHidden(false),
          'show everything'
        );
      }
      await changeStates('change every state');
      for (const change of page.getSetters()) {
        page.update('default', change);
        await page.tasks();
      }
      await finish('change one state after the other');
    },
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
  const {
    page,
    keys,
    checkEverything,
    unmount,
    restoreGlobals,
    getCheckCount,
    getCommitCount,
  } = createPage(version, {
    ...options,
    // Code of the app reads what isn't there, or jsdom doesn't have something.
    canAppFail: search.canAppFail,
    // Something else moves or removes what React made, so the page isn't like its tree.
    isChangedOutside: search.isChangedOutside,
  });
  // A browser reports an error in a promise and goes on. Node would end this process, and with it
  // all other apps.
  const onRejection = error =>
    page.fail(`An error in a promise: ${error?.stack || error}`);
  process.on('unhandledRejection', onRejection);
  let searchError = null;
  try {
    await search.run(page, random);
    options.counter?.end();
    await checkEverything();
    await unmount();
  } catch (error) {
    searchError = error;
    page.fail(`The search itself failed: ${error.stack}`);
  } finally {
    // Node only says it once all promises had their turn.
    await nextTask();
    process.off('unhandledRejection', onRejection);
    restoreGlobals();
  }
  if (searchError === null && getCommitCount() === 0) {
    // Then effects could move into another commit, and nothing here would notice.
    throw new Error("The app is done, but it wasn't told about any commit.");
  }
  return {
    steps: page.steps,
    wrong: page.wrong,
    searchError,
    checkCount: getCheckCount(),
    keys,
    exportNames: Object.keys(page.React),
  };
}

// React has messages for mistakes of the app, and for its own. Production builds only have the
// number of one. Code of it that fails has none, but looks like code of an app that does.
function isOwnError(message, canAppFail) {
  const [, code] = /Minified React error #(\d+)/.exec(message) ?? [];
  return (
    /bug in React/.test(code === undefined ? message : errorCodes[code]) ||
    (!canAppFail &&
      /Cannot (read|set) propert|is not a function|is not iterable/.test(
        message
      ))
  );
}

module.exports = {runApp};

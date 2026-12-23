'use strict';

/**
 * Checks that two builds of React hydrate HTML from a server in the same way.
 *
 * It makes up random apps, and renders each of them to HTML once. Then it
 * hydrates that HTML with both builds. Some of the HTML, and some of what the
 * client has to load, comes later. Meanwhile hydration is stopped after a number
 * of components, and there are updates, clicks and other events. After every
 * step it compares:
 *
 * - the DOM, the state of form fields, and which elements are still the ones from
 *   the server
 * - the order in which effects, cleanups, refs, class lifecycles, setState
 *   callbacks and event handlers ran, and when recoverable errors were reported
 * - the errors that were thrown
 *
 * How to run it
 *
 *   yarn compare-hydration <build a> <build b> [first seed] [last seed] [features]
 *
 *   yarn compare-hydration --alone <build> [first seed] [last seed] [features]
 *
 *   Only checks what can be wrong in one build: it never comes to rest, something
 *   is there twice or still waits when everything is loaded, or an effect isn't
 *   cleaned up exactly once. That's for a SuspenseList, because React today often
 *   doesn't end or shows rows twice if one hydrates.
 *
 *   yarn compare-hydration --mistakes
 *
 *   Checks that this still finds something. It builds the current commit with and
 *   without each patch in hydration-mistakes, compares the two, and fails if they look
 *   the same. The folder of a patch says which features the apps need for it.
 *
 *   A seed is one app with everything that happens to it, and it's always the
 *   same one. The default is seeds 1 to 70. `features` adds more to the apps,
 *   some of these with commas in between: children, editable, forms, throws, inputs,
 *   controls, fallbacks, slow and suspenselist. `all` is only the first five, so that
 *   its seeds stay the same apps. The top of compare-apps.js says what those are, and
 *   random-hydration-app.js what the others are. More features also change what the app of each seed is.
 *
 *   One of the builds needs react-dom/server for Node. If both have it, the HTML
 *   comes from the first one.
 *
 *   SERVER=<build>  Render the HTML with another build.
 *   SHOW=10         Print the first 10 differences, instead of 3.
 *   MAX_ATTEMPTS=50 Try at most 50 places to stop for each step that's different, instead of
 *                   500.
 *   PAUSES=40       If an app is still different, run it 40 more times with each build, and
 *                   stop all renders at other places. If the first build then does what
 *                   the second one did, it doesn't count as different. See below.
 *   VERBOSE=1       Print every step of every app, and which decision explains a
 *                   difference.
 *   DECISIONS=<folder>
 *                   Some differences are on purpose, see Decisions in BRANCH.md.
 *                   This has builds of the first version with those changes, made
 *                   by `yarn build-decisions`. If an app is the same with the
 *                   build that has all of them, it's only counted.
 *
 *   It exits with 1 if anything was different.
 *
 * How to read a difference
 *
 *   It shows the first step of an app that was different, because what's after
 *   it is often a result of it. Components have paths: r/2/5 is node 5, in node
 *   2, in the root. r/2/5#1 is what's in row 1 of the list r/2/5, and r/2! is the
 *   content of the boundary r/2. The numbers after a path are the state or props
 *   that the component had.
 *
 * What isn't a difference
 *
 *   A build that has less left to render after an interruption can commit a
 *   boundary before the next click or update, when the other build does it after.
 *   Both are right, but then the same things happen in another order, and a click
 *   can find something hydrated that wasn't yet in the other build. So if an app
 *   is different, it runs again with the first build, which is stopped a bit
 *   earlier or later. If the first build can do the same as the second one, it's
 *   only counted. That's why the first build has to be the one that is known to
 *   be right.
 *
 *   It finds all places where a step can be stopped, and tries up to MAX_ATTEMPTS of them. If
 *   there are more, it says so. After the first app that's different, it only tries 60 for
 *   each of the next ones.
 *   If only one build has an uncaught error, it doesn't search.
 *
 *   React today sometimes enters an element twice if what the mouse was over is gone.
 *   So "entered r/2 twice" is only a bug if the second build does it. With DECISIONS,
 *   that's explained. It also misses some elements, and that isn't compared.
 *
 *   The search moves the stops of one step, so it misses what depends on several steps.
 *   PAUSES=40 is for that. Only the first build can show that a difference is fine, by
 *   doing the same as the second one. If the second one can also do what the first one
 *   did, that proves nothing, because every bug that needs a pause looks like that. If
 *   the first build does it much less often than the second one, it still counts.
 *   Keep the usual MAX_ATTEMPTS with it. With few, some apps are reported that the search
 *   would have explained.
 *
 *   What's left can still be fine, for example if one build does in one commit
 *   what the other one does in two. So look at each difference before you call it
 *   a bug.
 *
 * If an app never ends
 *
 *   After 60 seconds in one step, it says which app and which build are stuck, and stops.
 *
 * What it can't check
 *
 *   - Bugs that both builds have.
 *   - The server renderer. Both builds get the same HTML.
 *   - Anything jsdom doesn't have, like layout, painting and view transitions.
 *   - Resources like stylesheets, hydrating a whole document, and the warnings of
 *     development builds.
 *   - How long anything takes. Time only passes when the test says so.
 */

const {execFile, execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {Worker} = require('worker_threads');
// This comes from the root of the repository.
const {JSDOM, VirtualConsole} = require('jsdom');
const {findBuilds} = require('./builds');
const {
  OTHER_PAUSES,
  isOnlyTiming,
  workUntil,
  createClock,
  createRandom,
  loadVersion,
  loadDecisions,
  installGlobals,
  compareStep,
  findDifference,
  findOtherDifferences,
  printDifferences,
  printEveryStep,
} = require('./src/compare-runs');
const {findMissing} = require('./src/final-check');
const {checkLoadedFiles} = require('./src/loaded-files');
const {
  EXTRA_FEATURES,
  FEATURES_OF_ALL,
  createRandomTree,
  createAppState,
  createComponents,
  getRequest,
} = require('./src/random-hydration-app');
const {usesForms, pickFormStep} = require('./src/random-components');
const {loadServer, renderPage} = require('./src/render-page');

const STEPS_PER_APP = 12;
const TIME_BETWEEN_ATTEMPTS = 600;
// Where the first build can be stopped if there's a difference. This has to be more than what's
// left to render in most apps, for a build that had almost nothing left.
const MAX_STOP = 215;
// How often it runs an app again for one step that's different. Of 1,800 apps that turned out
// to be the same, only one needed more than 60.
const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 500);
const FIRST_ATTEMPTS = Math.min(60, MAX_ATTEMPTS);
// If one step of an app takes this long, it never ends.
const MAX_STEP_TIME = 60 * 1000;
// Apps with the feature 'slow' need up to 150 tasks for a step.
const MAX_TASKS = 600;
const NEVER_ENDS = 'the work never ends';

const ERROR_MESSAGES = require('../../scripts/error-codes/codes.json');

// -----------------------------------------------------------------------------
// The browser
// -----------------------------------------------------------------------------

async function openBrowser() {
  const {window} = new JSDOM('<!doctype html><body></body>', {
    // This allows `window.eval`, for the scripts in the HTML.
    runScripts: 'outside-only',
    // It doesn't submit forms, and would say so each time.
    virtualConsole: new VirtualConsole(),
  });
  await new Promise(resolve => window.addEventListener('load', resolve));
  return window;
}

// Gives React and the scripts of the page the same browser. Returns a function
// that puts back the globals that were there before.
function installBrowser(window, clock, getTime, reportError) {
  const timers = {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    requestAnimationFrame: callback => clock.setTimeout(callback, 16),
    cancelAnimationFrame: clock.clearTimeout,
  };
  Object.assign(window, timers, {reportError});
  Object.defineProperty(window.performance, 'now', {value: getTime});
  return installGlobals({
    ...timers,
    window,
    self: window,
    document: window.document,
    navigator: window.navigator,
    // React creates these when it replays an event.
    Event: window.Event,
    InputEvent: window.InputEvent,
    PointerEvent: window.PointerEvent,
    FormData: window.FormData,
    HTMLFormElement: window.HTMLFormElement,
    Node: window.Node,
    reportError,
  });
}

// Puts HTML from the server at the end of an element, like a browser that is
// still loading the page.
function receiveHTML(session, parent, html) {
  const {window, serverElements, reportedErrors} = session;
  const template = window.document.createElement('template');
  template.innerHTML = html;
  const scripts = [...template.content.querySelectorAll('script')];
  scripts.forEach(script => script.remove());
  for (const element of template.content.querySelectorAll('*')) {
    serverElements.add(element);
  }
  parent.appendChild(template.content);
  for (const script of scripts) {
    try {
      window.eval(script.textContent);
    } catch (error) {
      // A browser reports this and continues with the next script.
      reportedErrors.push('in a script of the page: ' + error.message);
    }
  }
}

function finishLoading(session) {
  const {window} = session;
  if (session.isLoading) {
    session.isLoading = false;
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  }
}

// -----------------------------------------------------------------------------
// Doing work
// -----------------------------------------------------------------------------

// React schedules its work in microtasks. This waits until none are left.
function waitForMicrotasks() {
  return new Promise(resolve => setImmediate(resolve));
}

// Does all the work that's left, including what's started by promises and what
// waits for a while, like retries of Suspense boundaries.
async function finishAllWork({Scheduler, clock, app, features}) {
  if (features.includes('slow')) {
    // A page that never comes to rest can still end each of its tasks.
    for (let i = 0; Scheduler.unstable_hasPendingWork(); i++) {
      if (i === MAX_TASKS) {
        app.log.push(NEVER_ENDS);
        break;
      }
      Scheduler.unstable_flushUntilNextPaint();
      Scheduler.unstable_advanceTime(6);
      await waitForMicrotasks();
      clock.runDueTimers();
      await waitForMicrotasks();
    }
  }
  let idleCount = 0;
  for (let i = 0; i < 100; i++) {
    Scheduler.unstable_flushAllWithoutAsserting();
    Scheduler.unstable_clearLog();
    await waitForMicrotasks();
    clock.runDueTimers();
    await waitForMicrotasks();
    Scheduler.unstable_advanceTime(TIME_BETWEEN_ATTEMPTS);
    const isIdle = !Scheduler.unstable_hasPendingWork() && !clock.hasTimers();
    idleCount = isIdle ? idleCount + 1 : 0;
    if (idleCount === 2) {
      return;
    }
  }
  app.log.push(NEVER_ENDS);
}

// Lets the browser show HTML that just arrived, and React schedule its work, but
// doesn't start that work.
async function startWork({Scheduler, clock}) {
  for (let i = 0; i < 3; i++) {
    await waitForMicrotasks();
    Scheduler.unstable_advanceTime(TIME_BETWEEN_ATTEMPTS);
    clock.runDueTimers();
  }
  await waitForMicrotasks();
}

function isHydrating({app, root, serverElements}) {
  const id = app.lastRenderedPath;
  if (id === null || app.setters.has(id)) {
    return false;
  }
  const element = root.querySelector(`[data-path="${id}"]`);
  return element !== null && serverElements.has(element);
}

function workOnTask(Scheduler) {
  Scheduler.unstable_flushUntilNextPaint();
  Scheduler.unstable_advanceTime(6);
}

// Finds all places where this work can stop. Each has a number for workOnComponents, and what
// had happened until then. Many numbers stop in the same place, for example all that are
// larger than what's left to do. So this saves running the app for each of them.
function findStops({Scheduler, app, features}, isUntilCommit) {
  const renderCountBefore = app.renderCount;
  const stops = [];
  const addStop = componentCount =>
    stops.push({componentCount, log: app.log.join('\n')});
  const getCount = () => app.renderCount - renderCountBefore;
  Scheduler.unstable_clearLog();
  if (features.includes('slow')) {
    if (isUntilCommit) {
      // These stop after a number of tasks, so a half makes no difference.
      return [];
    }
    addStop(0);
    while (stops.length <= MAX_STOP && Scheduler.unstable_hasPendingWork()) {
      workOnTask(Scheduler);
      addStop(stops.length);
    }
  } else if (isUntilCommit) {
    // Between two commits, all numbers with a half stop at the second one.
    let nextNumber = 0.5;
    while (getCount() < MAX_STOP && Scheduler.unstable_hasPendingWork()) {
      const countBefore = getCount();
      Scheduler.unstable_flushUntilNextPaint();
      if (stops.length === 0 || getCount() > countBefore) {
        addStop(nextNumber);
      }
      nextNumber = getCount() + 1.5;
    }
  } else {
    addStop(0);
    // React asks the Scheduler whether to stop, and that compares the number of components
    // with this one. So this is called at each place where it could stop.
    const askedAtEachStop = {
      valueOf() {
        if (getCount() > stops.at(-1).componentCount) {
          addStop(getCount());
        }
        return MAX_STOP;
      },
    };
    Scheduler.unstable_flushNumberOfYields(askedAtEachStop);
    addStop(MAX_STOP);
  }
  return stops;
}

// Renders this many components, and stops in the middle of the work.
function workOnComponents(session, componentCount) {
  const {Scheduler, app, counts} = session;
  const renderCountBefore = app.renderCount;
  // It counts from the start of this log.
  Scheduler.unstable_clearLog();
  if (session.features.includes('slow')) {
    for (
      let i = 0;
      i < componentCount && Scheduler.unstable_hasPendingWork();
      i++
    ) {
      workOnTask(Scheduler);
    }
  } else {
    workUntil(Scheduler, componentCount);
  }
  if (
    Scheduler.unstable_hasPendingWork() &&
    app.renderCount > renderCountBefore
  ) {
    counts.interruptedRenders++;
    if (isHydrating(session)) {
      counts.interruptedHydrations++;
    }
  }
}

// If one build stops right after a commit, the other one may only be able to stop after
// the late effects of it. They would come next in any case, and at the end of the step
// everything has to be the same.
function hasSameStart(log, expectedLog) {
  return log === expectedLog || log.startsWith(expectedLog + '\n');
}

// Thrown to end a run early if it only looks for a way to do the same as another
// run, and did something else.
const NOT_AS_EXPECTED = new Error('This run is not as expected.');

// Thrown to end a run that only looks for where it can be stopped.
const FOUND_STOPS = new Error('This run found where it can be stopped.');

// If React never ends a loop, nothing else runs in this thread. So another one waits for
// a message after each step, and ends everything if there's none.
function startWatching() {
  const worker = new Worker(
    `
      const fs = require('fs');
      const {parentPort, workerData} = require('worker_threads');
      let timer = null;
      parentPort.on('message', what => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          fs.writeSync(2, '\\nThis is stuck: ' + what + '\\n');
          process.kill(process.pid, 'SIGKILL');
        }, workerData);
      });
    `,
    {eval: true, workerData: MAX_STEP_TIME}
  );
  worker.unref();
  return worker;
}

function reportProgress({watcher, name, seed, steps}) {
  watcher.postMessage(`seed ${seed} with build ${name}, step ${steps.length}`);
}

function getHTMLWithoutLeftovers(root) {
  const copy = root.cloneNode(true);
  copy.querySelectorAll('div[hidden][id^="S:"]').forEach(node => node.remove());
  return copy.innerHTML;
}

// What's compared after each step. This also empties the logs for the next one.
function saveStep(session, description) {
  const {app, window, root, reportedErrors, serverElements} = session;
  const fields = [...window.document.querySelectorAll('input,textarea,select')];
  const step = {
    description,
    html: window.document.body.innerHTML,
    // Without HTML from the server that nothing needed anymore.
    rootHTML: getHTMLWithoutLeftovers(root),
    elements: [...root.querySelectorAll('*')].map(
      element =>
        `${element.localName} ${element.getAttribute('data-path') || ''} ` +
        `from the ${serverElements.has(element) ? 'server' : 'client'}`
    ),
    inputs: fields.map(field => `${field.value} ${field.checked}`),
    log: app.log.splice(0),
    // The page can look right although React has forgotten something in its tree.
    errors: [...reportedErrors.splice(0), ...findMissing(root)],
  };
  session.steps.push(step);
  reportProgress(session);
  if (session.expectedRun !== null) {
    const expectedStep = session.expectedRun.steps[session.steps.length - 1];
    if (compareStep(step, expectedStep) !== null) {
      throw NOT_AS_EXPECTED;
    }
    session.expectedStepCount++;
  }
}

async function finishStep(session, description) {
  await finishAllWork(session);
  // The next action of a form only starts when the one before it is done.
  while (session.app.actions.finish()) {
    await finishAllWork(session);
  }
  countHydratedBoundaries(session);
  saveStep(session, description);
}

function countHydratedBoundaries({app, root, serverElements, counts}) {
  for (const line of app.log) {
    const match = line.match(/^content (.*) is there$/);
    if (match !== null) {
      const element = root.querySelector(`[data-path="${match[1]}"]`);
      if (element !== null && serverElements.has(element)) {
        counts.hydratedBoundaries++;
      } else {
        counts.clientBoundaries++;
      }
    }
  }
}

// -----------------------------------------------------------------------------
// What can happen to an app
// -----------------------------------------------------------------------------

// Each of these picks something from what's on the page before the step, and
// returns what it is and a function that does it. They pick it that early because
// the builds can have rendered a different part once they are interrupted.

function pickPaths({random, app}, count) {
  // An update can unmount other components, so remember what there was.
  const setters = new Map(app.setters);
  const ids = [...setters.keys()].sort();
  const picked = Array.from({length: count}, () => ids[random(ids.length)]);
  return {
    names: picked.join(', '),
    update: () => picked.forEach(id => setters.get(id)(state => state + 1)),
  };
}

function pickUrgentUpdate(session) {
  if (session.app.setters.size === 0) {
    return pickClick(session);
  }
  const {names, update} = pickPaths(session, 1 + session.random(2));
  return {
    description: `urgently update ${names}`,
    run: () => session.ReactDOM.flushSync(update),
  };
}

function pickTransition(session) {
  const {names, update} = pickPaths(session, 2 + session.random(4));
  return {
    description: `start a transition that updates ${names}`,
    run() {
      session.React.startTransition(() => {
        update();
        session.app.updateTail();
      });
    },
  };
}

function pickRootUpdate(session) {
  return {
    description: 'urgently render the root with another value',
    run() {
      session.rootValue++;
      session.ReactDOM.flushSync(() => session.renderRoot());
    },
  };
}

// Next to everything else, so it only gets in the way.
function pickOtherUpdate({app, ReactDOM}) {
  return {
    description: 'urgently update something else',
    run: () => ReactDOM.flushSync(() => app.updateTail?.()),
  };
}

function pickStoreUpdate({app, ReactDOM}) {
  return {
    description: 'update the store',
    run() {
      app.store.value++;
      const listeners = [...app.store.listeners];
      ReactDOM.flushSync(() => listeners.forEach(listener => listener()));
    },
  };
}

function isHydrated({app}, element) {
  const owner = element.closest('[data-path]');
  return owner === null || app.setters.has(owner.getAttribute('data-path'));
}

// Mostly picks elements that aren't hydrated yet, if there are any.
// Nobody can click or point at what isn't shown. The server sends content in a hidden
// element first, and React hides what's in an Activity or behind a fallback.
function isVisible(element) {
  if (element.matches('script, style, link, meta, title, template, wbr')) {
    return false;
  }
  for (let node = element; node !== null; node = node.parentElement) {
    if (node.hidden || node.style?.display === 'none') {
      return false;
    }
  }
  return true;
}

function pickElement(session, selector) {
  const {random, root} = session;
  const all = [...root.querySelectorAll(selector)].filter(isVisible);
  const waiting = all.filter(element => !isHydrated(session, element));
  const elements = waiting.length > 0 && random(4) > 0 ? waiting : all;
  const element = elements[random(elements.length)];
  if (element === undefined) {
    return null;
  }
  const owner = element.closest('[data-path]');
  const name =
    `${element.localName} ${all.indexOf(element)}` +
    (owner === null ? '' : ` in ${owner.getAttribute('data-path')}`);
  return {element, name};
}

function dispatch(session, element, event) {
  const {app, counts} = session;
  const wasHydrated = isHydrated(session, element);
  const logLength = app.log.length;
  app.currentEvent = event;
  element.dispatchEvent(event);
  app.currentEvent = null;
  if (!wasHydrated) {
    counts.earlyEvents++;
    // The handlers of components that were hydrated before don't count.
    if (
      isHydrated(session, element) &&
      app.log.slice(logLength).some(line => line.startsWith(event.type + ' '))
    ) {
      counts.eventsThatHydrated++;
    }
  }
}

const NOTHING = {description: 'do nothing', run() {}};

function pickClick(session) {
  const {window} = session;
  const picked = pickElement(session, '*');
  if (picked === null) {
    return NOTHING;
  }
  return {
    description: `click ${picked.name}`,
    run() {
      dispatch(
        session,
        picked.element,
        new window.MouseEvent('click', {bubbles: true, cancelable: true})
      );
    },
  };
}

// React replays these if what they are on is hydrated later.
function pickReplayableEvent(session) {
  const {window, random} = session;
  const picked = pickElement(session, '*');
  if (picked === null) {
    return NOTHING;
  }
  return {
    description: `focusin on ${picked.name}`,
    run() {
      dispatch(
        session,
        picked.element,
        new window.FocusEvent('focusin', {bubbles: true, cancelable: true})
      );
    },
  };
}

// The same events as in a browser, from the element that the mouse was over last. If that's
// gone, browsers do different things: there's no out event, or it's from the parent.
function pickMouseMove(session) {
  const {window, random} = session;
  const picked = pickElement(session, '*');
  if (picked === null) {
    return NOTHING;
  }
  const {element, name} = picked;
  const isLikeSafari = random(2) === 0;
  return {
    description: `move the mouse to ${name}`,
    run() {
      const path = session.mousePath;
      const isGone = path.length > 0 && !path[0].isConnected;
      const from =
        (isGone && isLikeSafari ? null : path.find(node => node.isConnected)) ||
        null;
      if (from === element) {
        return;
      }
      if (
        from !== null &&
        isHydrated(session, from) !== isHydrated(session, element)
      ) {
        session.counts.mouseMovesAcross++;
      }
      if (isGone) {
        session.counts.mouseTargetsRemoved++;
      }
      for (const kind of ['pointer', 'mouse']) {
        // jsdom has no PointerEvent.
        const create = (type, relatedTarget) =>
          Object.assign(
            new window.MouseEvent(kind + type, {
              bubbles: true,
              cancelable: true,
              composed: true,
              relatedTarget,
            }),
            kind === 'pointer' && {pointerId: 1, pointerType: 'mouse'}
          );
        if (from !== null) {
          dispatch(session, from, create('out', element));
        }
        if (element.isConnected) {
          dispatch(session, element, create('over', from));
        }
      }
      session.mousePath = [];
      for (let node = element; node !== null; node = node.parentElement) {
        session.mousePath.push(node);
      }
    },
  };
}

function pickTyping(session) {
  const {window, random} = session;
  const picked = pickElement(session, 'input:not([type]),textarea');
  if (picked === null) {
    return pickReplayableEvent(session);
  }
  const {element, name} = picked;
  const text = 'typed' + random(100);
  return {
    description: `type ${text} in ${name}`,
    run() {
      // React replaces the setter of the element to know what it has set itself.
      const prototype = Object.getPrototypeOf(element);
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(
        element,
        text
      );
      dispatch(session, element, new window.Event('input', {bubbles: true}));
    },
  };
}

// React replaces the setter of a field to know what it has set itself.
function setLikeBrowser(element, name, value) {
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(element),
    name
  ).set.call(element, value);
}

// Uses one of the fields or buttons of the components for that, with all events that a
// browser sends. jsdom changes checkboxes and radio buttons itself.
function pickControl(session) {
  const {window, random} = session;
  const picked = pickElement(session, '[data-control]');
  if (picked === null) {
    return pickClick(session);
  }
  const {element, name} = picked;
  const kind = element.getAttribute('data-control');
  const canType = kind.startsWith('text');
  const withKeys = random(3) === 0;
  const text = 'typed' + random(100);
  return {
    description:
      `${canType ? 'type ' + text : withKeys ? 'press space' : 'click'} ` +
      `on ${kind}, ${name}`,
    run() {
      const send = (Type, type, options) =>
        element.isConnected &&
        dispatch(
          session,
          element,
          new window[Type](type, {bubbles: true, cancelable: true, ...options})
        );
      if (!withKeys) {
        send('MouseEvent', 'mousedown');
      }
      if (window.document.activeElement !== element) {
        element.focus();
      }
      if (canType) {
        send('KeyboardEvent', 'keydown', {key: 'a'});
        setLikeBrowser(element, 'value', text);
        send('InputEvent', 'input', {data: text, cancelable: false});
        send('KeyboardEvent', 'keyup', {key: 'a'});
        return;
      }
      if (element.localName === 'select') {
        element.selectedIndex = (element.selectedIndex + 1) % 3;
        send('Event', 'input', {cancelable: false});
        send('Event', 'change', {cancelable: false});
        return;
      }
      if (withKeys) {
        send('KeyboardEvent', 'keydown', {key: ' '});
        send('KeyboardEvent', 'keyup', {key: ' '});
      } else {
        send('MouseEvent', 'mouseup');
      }
      send('MouseEvent', 'click', {detail: withKeys ? 0 : 1});
      if (kind === 'submit' && element.isConnected) {
        dispatch(
          session,
          element.form,
          new window.Event('submit', {bubbles: true, cancelable: true})
        );
      }
    },
  };
}

// Either the next HTML from the server, or something that the client loads.
function takeNextArrival(session) {
  const {random, window, laterHTML, lateOnClient, app} = session;
  if (laterHTML.length + lateOnClient.length === 0) {
    return null;
  }
  // The HTML can only arrive in order.
  const index = random(lateOnClient.length + (laterHTML.length > 0 ? 1 : 0));
  if (index === lateOnClient.length) {
    const html = laterHTML.shift();
    return {
      description: 'receive more HTML',
      run() {
        receiveHTML(session, window.document.body, html);
        if (laterHTML.length === 0) {
          finishLoading(session);
        }
      },
    };
  }
  const [id] = lateOnClient.splice(index, 1);
  return {
    description: `load what ${id} waits for`,
    run: () => getRequest(app, id).resolve(),
  };
}

function pickInterruption(session) {
  const {random} = session;
  if (session.features.includes('controls') && random(2) === 0) {
    return pickControl(session);
  }
  if (session.features.includes('slow') && random(3) === 0) {
    return pickOtherUpdate(session);
  }
  const kind = random(17);
  if (kind < 4) {
    return pickUrgentUpdate(session);
  }
  if (kind < 7) {
    return pickClick(session);
  }
  if (kind < 9) {
    return pickReplayableEvent(session);
  }
  if (kind === 9) {
    return pickTyping(session);
  }
  if (kind === 10) {
    return pickStoreUpdate(session);
  }
  if (kind === 11) {
    return random(3) === 0 ? pickRootUpdate(session) : pickClick(session);
  }
  if (kind > 12) {
    return pickMouseMove(session);
  }
  return takeNextArrival(session) || pickClick(session);
}

// Starts some work, stops in the middle of it once or twice, and does something
// else each time before the work can continue.
async function runInterruptedStep(session, starts) {
  const {random} = session;
  const interruptions = [pickInterruption(session)];
  if (random(3) === 0) {
    interruptions.push(pickInterruption(session));
  }
  if (session.features.includes('slow')) {
    for (let i = random(5); i > 0; i--) {
      interruptions.push(pickInterruption(session));
    }
  }
  const descriptions = starts.map(start => start.description);
  for (const start of starts) {
    start.run();
  }
  await startWork(session);
  for (const {description, run} of interruptions) {
    const componentCount = 1 + random(14);
    const stopIndex = session.stops.length;
    if (
      session.searchedStop !== null &&
      stopIndex === session.searchedStop.index
    ) {
      session.foundStops = findStops(
        session,
        session.searchedStop.isUntilCommit
      );
      throw FOUND_STOPS;
    }
    const otherCount = session.otherCounts.get(stopIndex);
    workOnComponents(
      session,
      session.movePause !== null
        ? session.movePause(componentCount)
        : otherCount === undefined
          ? componentCount
          : otherCount
    );
    const log = session.app.log.join('\n');
    session.stops.push({componentCount, stepIndex: session.steps.length, log});
    // Only a stop that was moved has to be the same. Others can be different
    // without any difference at the end of the step.
    if (session.expectedRun !== null && otherCount !== undefined) {
      const expectedStop = session.expectedRun.stops[stopIndex];
      if (expectedStop === undefined || !hasSameStart(log, expectedStop.log)) {
        throw NOT_AS_EXPECTED;
      }
    }
    // A browser never sends an event before promises have run.
    await waitForMicrotasks();
    run();
    descriptions.push(`stop after ${componentCount} components`, description);
    await waitForMicrotasks();
  }
  await finishStep(session, descriptions.join(', '));
}

function doRandomStep(session) {
  const {random} = session;
  if (usesForms(session.features) && random(3) === 0) {
    const step = pickFormStep(session, session.root);
    if (step !== null) {
      return runInterruptedStep(session, [step]);
    }
  }
  if (random(3) > 0) {
    const arrivals = [];
    for (let i = random(3); i >= 0; i--) {
      const arrival = takeNextArrival(session);
      if (arrival !== null) {
        arrivals.push(arrival);
      }
    }
    if (arrivals.length > 0) {
      return runInterruptedStep(session, arrivals);
    }
  }
  return runInterruptedStep(session, [pickTransition(session)]);
}

// -----------------------------------------------------------------------------
// Running an app with one build
// -----------------------------------------------------------------------------

function describeError(error) {
  const message = String((error && error.message) || error);
  const code = message.match(/^Minified React error #(\d+)/);
  return code === null
    ? message
    : `#${code[1]} ${ERROR_MESSAGES[code[1]].split(/\.\s/)[0]}`;
}

function pickHydration(session, App, tree) {
  const {random, React, ReactDOMClient, root, app, counts} = session;
  const isTransition = random(4) > 0;
  const createApp = () =>
    React.createElement(App, {tree, value: session.rootValue});
  const hydrate = () => {
    const reactRoot = ReactDOMClient.hydrateRoot(root, createApp(), {
      onUncaughtError: error =>
        app.log.push('uncaught ' + describeError(error)),
      onRecoverableError(error) {
        const message = describeError(error);
        app.log.push('recoverable ' + message);
        counts.recoverable.set(
          message,
          (counts.recoverable.get(message) || 0) + 1
        );
      },
    });
    session.renderRoot = () => reactRoot.render(createApp());
    session.unmount = () => reactRoot.unmount();
  };
  return {
    description: isTransition ? 'hydrate in a transition' : 'hydrate',
    run: () => (isTransition ? React.startTransition(hydrate) : hydrate()),
  };
}

async function runSteps(session, App, tree, page) {
  const {random, window, root, app} = session;
  receiveHTML(session, root, page.shell);
  if (session.laterHTML.length === 0) {
    finishLoading(session);
  }
  await startWork(session);

  // Some things happen before React is there.
  if (random(3) === 0) {
    const arrival = takeNextArrival(session);
    if (arrival !== null) {
      arrival.run();
      await startWork(session);
    }
  }
  if (random(3) === 0) {
    pickTyping(session).run();
  }
  if (random(3) === 0) {
    app.store.value++;
  }
  if (session.features.includes('controls')) {
    for (let i = random(4); i > 0; i--) {
      pickControl(session).run();
    }
  }
  saveStep(session, 'before React is there');

  await runInterruptedStep(session, [pickHydration(session, App, tree)]);
  for (let i = 0; i < STEPS_PER_APP; i++) {
    if (app.setters.size === 0) {
      // An error unmounted everything.
      break;
    }
    await doRandomStep(session);
  }

  const ending = random(4);
  if (ending > 0) {
    if (ending === 1 && session.isLoading) {
      session.laterHTML.length = 0;
      finishLoading(session);
      await finishStep(session, 'lose the connection to the server');
    }
    while (session.laterHTML.length + session.lateOnClient.length > 0) {
      takeNextArrival(session).run();
    }
    await finishStep(session, EVERYTHING_LOADED);
  }
  session.unmount();
  await finishStep(session, 'unmount');
  if (session.laterHTML.length > 0) {
    session.laterHTML
      .splice(0)
      .forEach(html => receiveHTML(session, window.document.body, html));
    finishLoading(session);
    await finishStep(session, 'receive the rest of the HTML');
  }
}

function createCounts() {
  return {
    interruptedRenders: 0,
    interruptedHydrations: 0,
    hydratedBoundaries: 0,
    clientBoundaries: 0,
    earlyEvents: 0,
    eventsThatHydrated: 0,
    mouseMovesAcross: 0,
    mouseTargetsRemoved: 0,
    recoverable: new Map(),
  };
}

async function runApp(
  watcher,
  version,
  features,
  seed,
  tree,
  page,
  otherCounts = new Map(),
  expectedRun = null,
  // If there is one, all renders stop after as many components as this returns.
  movePause = null,
  // If there is one, this ends there, and finds all places where it could stop instead.
  searchedStop = null
) {
  const window = await openBrowser();
  const reportedErrors = [];
  let Scheduler = null;
  const getTime = () => (Scheduler === null ? 0 : Scheduler.unstable_now());
  const clock = createClock(getTime);
  const restoreGlobals = installBrowser(window, clock, getTime, error => {
    reportedErrors.push(describeError(error));
  });
  const root = window.document.createElement('div');
  root.id = 'root';
  window.document.body.appendChild(root);

  const react = version.createReact();
  Scheduler = react.Scheduler;
  const app = createAppState(false);
  app.lateOnClient = page.lateOnClient;
  app.hasSuspenseList = page.hasSuspenseList;
  const session = {
    ...react,
    window,
    root,
    clock,
    app,
    // The app was made with the same seed, so continue with other numbers.
    random: createRandom(seed + 100000),
    watcher,
    name: version.name,
    features,
    seed,
    reportedErrors,
    didCrash: false,
    laterHTML: [...page.laterHTML],
    lateOnClient: [...page.lateOnClient],
    isLoading: true,
    // The element that the mouse is over, and its parents.
    mousePath: [],
    // Elements that came as HTML, to tell which of them React keeps.
    serverElements: new WeakSet(),
    rootValue: 0,
    counts: createCounts(),
    // Where the work was stopped, and what had happened in that step until then.
    stops: [],
    // By the index of a stop, how many components to render instead.
    otherCounts,
    movePause,
    // If there is one, this ends at the first step that's different from it.
    expectedRun,
    expectedStepCount: 0,
    searchedStop,
    foundStops: [],
    steps: [],
  };
  // React and the scripts of the page do something else while it's loading.
  Object.defineProperty(window.document, 'readyState', {
    get: () => (session.isLoading ? 'loading' : 'complete'),
  });
  reportProgress(session);
  try {
    await runSteps(session, createComponents(react, app), tree, page);
  } catch (error) {
    if (error !== NOT_AS_EXPECTED && error !== FOUND_STOPS) {
      // Compare this too, because it can be what's different.
      reportedErrors.push(describeError(error));
      session.didCrash = true;
      session.expectedRun = null;
      saveStep(session, 'an error stopped the app');
    }
  } finally {
    restoreGlobals();
    window.close();
  }
  return {
    steps: session.steps,
    stops: session.stops,
    foundStops: session.foundStops,
    expectedStepCount: session.expectedStepCount,
    didCrash: session.didCrash,
    counts: {
      ...session.counts,
      renders: app.renderCount,
      replayedEvents: app.replayedCount,
    },
  };
}

const EVERYTHING_LOADED = 'receive and load everything that is left';

// What's wrong with a run without comparing it. Everything has to come to rest, show its
// content once all of it is there, and be cleaned up exactly once.
function findWrong({steps, didCrash}) {
  const wrong = [];
  const log = steps.flatMap(step => step.log);
  const busy = steps.find(step => step.log.includes(NEVER_ENDS));
  if (busy !== undefined) {
    const loadedAt = steps.findIndex(
      step => step.description === EVERYTHING_LOADED
    );
    wrong.push(
      loadedAt !== -1 && steps.indexOf(busy) >= loadedAt
        ? `${NEVER_ENDS}, and everything is loaded`
        : `${NEVER_ENDS} while something waits, after: ${busy.description}`
    );
    return wrong;
  }
  if (didCrash || log.some(line => line.startsWith('uncaught '))) {
    return wrong;
  }
  const loaded = steps.find(step => step.description === EVERYTHING_LOADED);
  if (loaded !== undefined) {
    const html = loaded.rootHTML;
    const paths = html.match(/data-path="[^"]*"/g) || [];
    const twice = paths.find((path, i) => paths.indexOf(path) !== i);
    if (twice !== undefined) {
      wrong.push(`everything is loaded, but this is there twice: ${twice}`);
    }
    // What an Activity hides may wait.
    const fallback = html.match(
      /<s>waiting for (<!-- -->)?([^<]*)<\/s>|<!--\$\?--><template(?![^>]*display: none)/
    );
    if (fallback !== null) {
      wrong.push(
        `everything is loaded, but a fallback is left: ${fallback[0]}`
      );
    }
  }
  const active = new Map();
  const change = (name, by) => active.set(name, (active.get(name) || 0) + by);
  for (const line of log) {
    const match =
      line.match(/^(subscribe|unsubscribe) (\S+)$/) ||
      line.match(/^content( effect)? (\S+)( is there| is gone)?$/) ||
      line.match(/^(insertion|layout|effect) (effect |cleanup )?(\S+) \d+$/) ||
      line.match(/^content effect (cleanup) (\S+)$/);
    if (match === null) {
      continue;
    }
    if (line.startsWith('subscribe')) {
      change(`store ${match[2]}`, 1);
    } else if (line.startsWith('unsubscribe')) {
      change(`store ${match[2]}`, -1);
    } else if (line.startsWith('content effect cleanup')) {
      change(`content effect ${match[2]}`, -1);
    } else if (line.startsWith('content')) {
      change(
        `content${match[1] || ''} ${match[2]}`,
        match[3] === ' is gone' ? -1 : 1
      );
    } else {
      const isCleanup = / cleanup /.test(line);
      const kind = line.split(' ')[0];
      change(`${kind} effect ${match[3]}`, isCleanup ? -1 : 1);
    }
  }
  for (const [name, count] of active) {
    if (count !== 0) {
      wrong.push(
        `${name} was ${count > 0 ? 'never cleaned up' : 'cleaned up twice'}`
      );
    }
  }
  return wrong;
}

function hasUncaughtError(run, stepIndex) {
  const step = run.steps[stepIndex];
  return (
    step !== undefined &&
    (step.errors.length > 0 ||
      step.log.some(line => line.startsWith('uncaught ')))
  );
}

// Finds what the second build does that the first one never does, see "What isn't
// a difference" at the top. It goes through the steps that are different, and
// looks for other places to stop the first build in each of them.
async function findRealDifference(firstRunA, runB, runAgain, maxAttempts) {
  let runA = firstRunA;
  let didGiveUp = false;
  let otherCounts = new Map();
  let difference = findDifference(runA, runB);
  while (difference !== null) {
    const {stepIndex} = difference;
    if (
      hasUncaughtError(runA, stepIndex) !== hasUncaughtError(runB, stepIndex)
    ) {
      // That never depends on where it was stopped.
      break;
    }
    const indexes = [...runA.stops.keys()].filter(
      i => runA.stops[i].stepIndex === stepIndex
    );
    let attemptsLeft = maxAttempts;
    let betterCounts = null;

    // Moves the stop at this position of the step, and then the ones after it.
    // The same things have to be committed before it as in the second build, so
    // most stops are ruled out before the next one is moved.
    const tryStops = async (position, counts, run) => {
      const index = indexes[position];
      const stop = run.stops[index];
      const expectedStop = runB.stops[index];
      if (stop === undefined || expectedStop === undefined) {
        return;
      }
      if (hasSameStart(stop.log, expectedStop.log)) {
        await tryStops(position + 1, counts, run);
      }
      const otherStops = [];
      for (const isUntilCommit of [false, true]) {
        const {foundStops} = await runAgain(counts, null, {
          index,
          isUntilCommit,
        });
        const usedStop = isUntilCommit
          ? null
          : foundStops.find(
              ({componentCount}) => componentCount >= stop.componentCount
            );
        otherStops.push(
          ...foundStops.filter(
            other =>
              other !== usedStop && hasSameStart(other.log, expectedStop.log)
          )
        );
      }
      const distanceTo = ({componentCount}) =>
        Math.abs(componentCount - stop.componentCount);
      otherStops.sort((a, b) => distanceTo(a) - distanceTo(b));
      for (const {componentCount} of otherStops) {
        didGiveUp = didGiveUp || attemptsLeft === 0;
        if (betterCounts !== null || didGiveUp) {
          return;
        }
        attemptsLeft--;
        const nextCounts = new Map(counts).set(index, componentCount);
        const nextRun = await runAgain(nextCounts, runB);
        if (nextRun.expectedStepCount > stepIndex) {
          betterCounts = nextCounts;
          return;
        }
        await tryStops(position + 1, nextCounts, nextRun);
      }
    };
    await tryStops(0, otherCounts, runA);
    if (betterCounts === null) {
      break;
    }
    otherCounts = betterCounts;
    runA = await runAgain(otherCounts, null);
    difference = findDifference(runA, runB);
  }
  return {difference, runA, hasMovedStops: otherCounts.size > 0, didGiveUp};
}

// -----------------------------------------------------------------------------
// The command
// -----------------------------------------------------------------------------

function exitWithUsage(message) {
  console.error(message);
  console.error(
    '\nUsage: yarn compare-hydration <build a> <build b> ' +
      '[first seed] [last seed] [features]\n' +
      'See the top of the file for what these are.'
  );
  process.exit(2);
}

function hasServer(folder) {
  return fs.existsSync(
    path.join(folder, 'react-dom/cjs/react-dom-server.node.production.js')
  );
}

function findServer(folders) {
  if (process.env.SERVER) {
    const [{root}] = findBuilds([process.env.SERVER], {allowFastBuilds: true});
    return hasServer(root)
      ? root
      : exitWithUsage(`${root} has no react-dom/server.`);
  }
  return (
    folders.find(hasServer) ||
    exitWithUsage(
      'Neither build has react-dom/server. Add it to one of them, or use ' +
        'SERVER=<build> with a build that has it.'
    )
  );
}

function parseArguments() {
  const args = process.argv.slice(2);
  const isAlone = args[0] === '--alone';
  if (isAlone) {
    args[0] = args[1];
  }
  const [folderA, folderB, first = '1', last = '70', text = 'none'] = args;
  if (folderA === undefined || folderB === undefined) {
    exitWithUsage('It needs the folders of two builds.');
  }
  const folders = findBuilds([folderA, folderB], {allowFastBuilds: true}).map(
    build => build.root
  );
  const firstSeed = Number(first);
  const lastSeed = Number(last);
  if (!(firstSeed >= 1 && lastSeed >= firstSeed)) {
    exitWithUsage('The seeds have to be numbers, from 1, the lowest first.');
  }
  const features =
    text === 'none' ? [] : text === 'all' ? FEATURES_OF_ALL : text.split(',');
  const unknown = features.find(name => !EXTRA_FEATURES.includes(name));
  if (unknown !== undefined) {
    exitWithUsage(`There's no feature called "${unknown}".`);
  }
  return {
    isAlone,
    folders,
    features,
    serverFolder: findServer(folders),
    firstSeed,
    lastSeed,
    verbose: process.env.VERBOSE === '1',
    maxShown: Number(process.env.SHOW || 3),
  };
}

function printSummary(totals, differences) {
  const kinds = new Map();
  for (const {kind} of differences) {
    kinds.set(kind, (kinds.get(kind) || 0) + 1);
  }
  const kindCounts = [...kinds].map(([kind, count]) => `${count} ${kind}`);
  const explained = [...totals.explained];
  const explainedCount = explained.flatMap(([, seeds]) => seeds).length;
  console.log(
    `apps that were the same: ${totals.apps - differences.length - explainedCount}`
  );
  console.log(
    `  of these, once a was stopped earlier or later: ${totals.appsWithMovedStops}`
  );
  if (OTHER_PAUSES > 0) {
    console.log(
      `  of these, only with other pauses: ${totals.appsWithOtherPauses}`
    );
  }
  for (const [decision, seeds] of explained) {
    console.log(`  different because of "${decision}": ${seeds.join(', ')}`);
  }
  console.log(
    `apps that were different: ${differences.length}` +
      (kindCounts.length > 0 ? ` (${kindCounts.join(', ')})` : '')
  );
  console.log(`steps: ${totals.steps}`);
  console.log(`effects, refs, lifecycles and events: ${totals.logged}`);
  if (totals.crashes > 0) {
    console.log(`apps that an error stopped in a: ${totals.crashes}`);
  }

  const {countsA, countsB} = totals;
  console.log('\nHow often it happened, in a and in b:');
  const printCount = (label, a, b) => console.log(`  ${label}: ${a}, ${b}`);
  const labels = {
    interruptedRenders: 'interrupted renders',
    interruptedHydrations: 'interrupted hydrations (part of these renders)',
    hydratedBoundaries: 'boundaries hydrated',
    clientBoundaries: 'boundaries rendered by the client instead',
    earlyEvents: 'events on something not hydrated yet',
    eventsThatHydrated: 'events that made React hydrate it right away',
    mouseMovesAcross:
      'mouse moves between something hydrated and something that is not',
    mouseTargetsRemoved: 'mouse moves after the element below it was removed',
    replayedEvents: 'handlers called by events that were replayed',
    renders: 'components rendered',
  };
  for (const name in labels) {
    printCount(labels[name], countsA[name], countsB[name]);
  }
  console.log('  recoverable errors:');
  const messages = new Set([
    ...countsA.recoverable.keys(),
    ...countsB.recoverable.keys(),
  ]);
  for (const message of [...messages].sort()) {
    const a = countsA.recoverable.get(message) || 0;
    const b = countsB.recoverable.get(message) || 0;
    console.log(`    ${a}, ${b}: ${message}`);
  }
}

function addCounts(total, counts) {
  for (const name in counts) {
    if (name === 'recoverable') {
      counts.recoverable.forEach((count, message) => {
        total.recoverable.set(
          message,
          (total.recoverable.get(message) || 0) + count
        );
      });
    } else {
      total[name] = (total[name] || 0) + counts[name];
    }
  }
}

// Compares two builds in as many processes as there are processors, or CORES. Returns how many of the
// apps were different.
async function countDifferentApps(folders, lastSeed, features) {
  const APPS_PER_PROCESS = 10;
  const waiting = [];
  for (let first = 1; first <= lastSeed; first += APPS_PER_PROCESS) {
    waiting.push(first);
  }
  let count = 0;
  const runNext = async () => {
    while (waiting.length > 0) {
      const first = waiting.shift();
      const args = [first, first + APPS_PER_PROCESS - 1, features].map(String);
      const output = await new Promise(resolve =>
        execFile(
          process.execPath,
          [__filename, ...folders, ...args],
          {env: {...process.env, MAX_ATTEMPTS: '50'}, maxBuffer: 1e9},
          (_, stdout) => resolve(stdout)
        )
      );
      const match = output.match(/^apps that were different: (\d+)/m);
      if (match === null) {
        throw new Error(`The comparison failed:\n${output}`);
      }
      count += Number(match[1]);
    }
  };
  const processes = Number(process.env.CORES || os.availableParallelism());
  await Promise.all(Array.from({length: processes}, runNext));
  return count;
}

async function checkMistakes() {
  const APPS = 400;
  const patchFolder = path.join(__dirname, 'hydration-mistakes');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hydration-mistakes-'));
  const build = (name, env) => {
    execFileSync(
      process.execPath,
      [path.join(__dirname, 'build.js'), path.join(folder, name), 'HEAD'],
      {
        stdio: ['ignore', 'ignore', 'inherit'],
        env: {...process.env, FAST: '1', ...env},
      }
    );
    return path.join(folder, name);
  };
  try {
    const right = build('right', {SERVER: '1'});
    for (const features of fs.readdirSync(patchFolder)) {
      for (const file of fs.readdirSync(path.join(patchFolder, features))) {
        const name = path.basename(file, '.patch');
        let result;
        try {
          const patch = path.join(patchFolder, features, file);
          const wrong = build(name, {PATCHES: patch});
          const count = await countDifferentApps(
            [right, wrong],
            APPS,
            features
          );
          result = `${count === 0 ? "didn't find it" : 'found'} (${count} of ${APPS} apps)`;
          process.exitCode ||= count === 0 ? 1 : 0;
        } catch (error) {
          process.exitCode = 1;
          result = `couldn't be checked: ${error.message}`;
        }
        console.log(`${name}: ${result}`);
      }
    }
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

async function main() {
  if (process.argv[2] === '--mistakes') {
    await checkMistakes();
    return;
  }
  const options = parseArguments();
  const {folders, serverFolder, firstSeed, lastSeed, features} = options;
  const versionA = await loadVersion('a', folders[0]);
  const versionB = await loadVersion('b', folders[1]);
  checkLoadedFiles([versionA, versionB]);
  const decisions = await loadDecisions(process.env.DECISIONS, loadVersion);
  const server = await loadServer(serverFolder);
  console.log(`a: ${folders[0]}`);
  console.log(`b: ${folders[1]}`);
  console.log(`server: ${serverFolder}`);
  console.log(`seeds: ${firstSeed} to ${lastSeed}`);
  console.log(`extra features: ${features.join(', ') || 'none'}\n`);

  const watcher = startWatching();
  const differences = [];
  const seedsWithoutEnd = [];
  const totals = {
    apps: 0,
    wrong: 0,
    steps: 0,
    logged: 0,
    crashes: 0,
    appsWithMovedStops: 0,
    appsWithOtherPauses: 0,
    countsA: createCounts(),
    countsB: createCounts(),
    explained: new Map(),
  };

  for (let seed = firstSeed; seed <= lastSeed; seed++) {
    // For coverage.js.
    globalThis.currentRandomApp = `page ${seed} with ${features}`;
    const random = createRandom(seed);
    const tree = createRandomTree(random, features);
    const page = await renderPage(server, tree, random);
    if (options.isAlone) {
      const run = await runApp(watcher, versionB, features, seed, tree, page);
      const wrong = findWrong(run);
      totals.apps++;
      if (wrong.length > 0) {
        totals.wrong++;
        console.log(`Seed ${seed}: ${wrong.slice(0, 3).join('\n  ')}`);
      }
      continue;
    }
    const firstRunA = await runApp(
      watcher,
      versionA,
      features,
      seed,
      tree,
      page
    );
    const runB = await runApp(watcher, versionB, features, seed, tree, page);
    const compareWith = (version, firstRun, attempts) =>
      findRealDifference(
        firstRun,
        runB,
        (otherCounts, expectedRun, searchedStop) =>
          runApp(
            watcher,
            version,
            features,
            seed,
            tree,
            page,
            otherCounts,
            expectedRun,
            null,
            searchedStop
          ),
        attempts
      );
    const runWith = version =>
      runApp(watcher, version, features, seed, tree, page);
    const compareWithA = attempts => compareWith(versionA, firstRunA, attempts);
    // If a build has a bug, many apps can be different, and each would take minutes.
    const maxAttempts = differences.length > 0 ? FIRST_ATTEMPTS : MAX_ATTEMPTS;
    // Which one it was only matters to someone who looks at this app. Otherwise this only
    // tries the one with all of them.
    const findDecision = async () => {
      const isSameWith = async version =>
        (await compareWith(version, await runWith(version), maxAttempts))
          .difference === null;
      if (decisions.length === 0 || !(await isSameWith(decisions.at(-1)))) {
        return null;
      }
      for (const version of options.verbose ? decisions : []) {
        if (await isSameWith(version)) {
          return version.name;
        }
      }
      return 'one or more decisions';
    };
    // If a decision explains it, that's often found right away, but not without that decision.
    let result = await compareWithA(
      decisions.length > 0 ? FIRST_ATTEMPTS : maxAttempts
    );
    const decision = result.difference === null ? null : await findDecision();
    if (
      result.didGiveUp &&
      decision === null &&
      decisions.length > 0 &&
      maxAttempts > FIRST_ATTEMPTS
    ) {
      result = await compareWithA(maxAttempts);
    }
    const {difference, runA, hasMovedStops, didGiveUp} = result;
    totals.apps++;
    totals.steps += runA.steps.length;
    totals.crashes += runA.didCrash ? 1 : 0;
    for (const step of runA.steps) {
      totals.logged += step.log.length;
    }
    addCounts(totals.countsA, runA.counts);
    addCounts(totals.countsB, runB.counts);
    if (options.verbose) {
      printEveryStep(seed, runA, runB);
    }
    if (hasMovedStops && difference === null) {
      totals.appsWithMovedStops++;
    }
    if (difference !== null) {
      if (decision !== null) {
        const seeds = totals.explained.get(decision) || [];
        totals.explained.set(decision, [...seeds, seed]);
        continue;
      }
      if (OTHER_PAUSES > 0) {
        const isTiming = await isOnlyTiming(
          seed,
          {a: firstRunA, b: runB},
          difference,
          (name, movePause) =>
            runApp(
              watcher,
              name === 'a' ? versionA : versionB,
              features,
              seed,
              tree,
              page,
              new Map(),
              null,
              movePause
            )
        );
        if (isTiming) {
          totals.appsWithOtherPauses++;
          continue;
        }
      }
      differences.push({
        seed,
        ...difference,
        // Without moving any stops. How far that search gets depends on how busy the
        // computer is.
        others: findOtherDifferences(firstRunA, runB, difference),
      });
      if (didGiveUp) {
        seedsWithoutEnd.push(seed);
      }
    }
  }

  if (options.isAlone) {
    console.log(`\napps: ${totals.apps}, wrong: ${totals.wrong}`);
    process.exitCode = totals.wrong > 0 ? 1 : 0;
    return;
  }
  printSummary(totals, differences);
  if (seedsWithoutEnd.length > 0) {
    console.log(
      `\nThe search didn't try all places to stop for these seeds, so they may ` +
        `be the same: ${seedsWithoutEnd.join(', ')}`
    );
  }
  printDifferences(differences, options.maxShown);
  process.exitCode = differences.length > 0 ? 1 : 0;
}

main();

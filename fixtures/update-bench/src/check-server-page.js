'use strict';

/**
 * Loads HTML from the server like a browser, and checks that it's what the client renders
 * from scratch. It runs the scripts that React wrote, and lets time pass and stylesheets
 * load while the page still arrives.
 */

// This comes from the root of the repository.
const {JSDOM, VirtualConsole} = require('jsdom');
const {createClock, installGlobals} = require('./compare-runs');
const {findMissing} = require('./final-check');
const {
  createServerApp,
  createServerAppState,
  forEachNode,
} = require('./random-server-app');

const EMPTY_PAGE = '<!doctype html><html><head></head><body></body></html>';
const FRAGMENT_START =
  '<!doctype html><html><head></head><body><div id="root">';
const FRAGMENT_END = '</div></body></html>';
const TICK = '<script data-test>testTick()</script>';

function waitForMicrotasks() {
  return new Promise(resolve => setImmediate(resolve));
}

// Opens a page. `problems` gets what its scripts threw.
function openPage(html, problems, options = {}) {
  let time = 0;
  const clock = createClock(() => time);
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => {
    const {message} = error.detail || error;
    if (!/Not implemented|Could not parse CSS/.test(error.message)) {
      problems.push(`a script of the page failed: ${message}`);
    }
  });
  const loaded = new Set();

  function loadStylesheets(window) {
    for (const link of window.document.querySelectorAll(
      'link[rel="stylesheet"]'
    )) {
      if (!loaded.has(link)) {
        loaded.add(link);
        link.dispatchEvent(new window.Event('load'));
      }
    }
  }

  function installTime(window) {
    Object.assign(window, {
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      requestAnimationFrame: callback => clock.setTimeout(callback, 16),
      cancelAnimationFrame: clock.clearTimeout,
      testBoots: 0,
      testTick() {
        time += options.timePerTick ?? 100;
        clock.runDueTimers();
        if (options.loadsStylesheetsEarly) {
          loadStylesheets(window);
        }
      },
    });
    Object.defineProperty(window.performance, 'now', {value: () => time});
  }

  const {window} = new JSDOM(html, {
    runScripts: 'dangerously',
    virtualConsole,
    beforeParse: installTime,
  });

  async function finish() {
    for (let idle = 0, i = 0; idle < 3; i++) {
      if (i > 500) {
        problems.push('the scripts of the page never end');
        return;
      }
      loadStylesheets(window);
      await waitForMicrotasks();
      time += 1000;
      clock.runDueTimers();
      await waitForMicrotasks();
      idle = clock.hasTimers() ? 0 : idle + 1;
    }
  }

  return {
    window,
    clock,
    finish,
    getTime: () => time,
    addTime: ms => (time += ms),
  };
}

// Runs React on the client in a page until nothing is left to do.
async function runClient(
  version,
  page,
  tree,
  target,
  errors,
  start,
  {formState, startsSubmitted}
) {
  const {window, clock} = page;
  const restoreGlobals = installGlobals({
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: clock.clearTimeout,
    window,
    self: window,
    document: window.document,
    navigator: window.navigator,
    Event: window.Event,
    getComputedStyle: window.getComputedStyle,
    CSS: {escape: name => name},
    reportError: error => errors.push(`uncaught ${error.message}`),
  });
  try {
    const React = version.createReact();
    const app = createServerAppState(tree);
    Object.assign(app, {formState, startsSubmitted});
    app.requests.forEach(request => request.finish());
    await waitForMicrotasks();
    const App = createServerApp(React, app, target);
    start(React, React.React.createElement(App, {tree}));
    for (let idle = 0, i = 0; idle < 3; i++) {
      if (i > 500) {
        errors.push('the work of the client never ends');
        break;
      }
      React.Scheduler.unstable_flushAllWithoutAsserting();
      React.Scheduler.unstable_clearLog();
      await waitForMicrotasks();
      for (const link of window.document.querySelectorAll('link')) {
        // The client loads a preload first, and then the stylesheet.
        if (!link.testLoaded) {
          link.testLoaded = true;
          link.dispatchEvent(new window.Event('load'));
        }
      }
      page.addTime(600);
      clock.runDueTimers();
      React.Scheduler.unstable_advanceTime(600);
      await waitForMicrotasks();
      idle =
        React.Scheduler.unstable_hasPendingWork() || clock.hasTimers()
          ? 0
          : idle + 1;
    }
  } finally {
    restoreGlobals();
  }
}

// Renders the app from scratch. The `map` has the content and the fallback of each
// boundary next to each other.
async function renderOnClient(version, tree, target, formState) {
  const errors = [];
  const page = openPage(EMPTY_PAGE, errors);
  const {document} = page.window;
  await runClient(
    version,
    page,
    tree,
    target,
    errors,
    (React, element) => {
      React.ReactDOMClient.createRoot(
        tree.isDocument ? document : document.body,
        {
          onUncaughtError: error => errors.push(`uncaught ${error.message}`),
          onCaughtError() {},
          onRecoverableError() {},
        }
      ).render(element);
    },
    {formState, startsSubmitted: true}
  );
  return {page, errors};
}

// ---------------------------------------------------------------------------------------
// What's on a page
// ---------------------------------------------------------------------------------------

// What React puts in the head, or adds itself.
function isSkipped(element) {
  const name = element.localName;
  return (
    name === 'script' ||
    name === 'template' ||
    name === 'title' ||
    name === 'meta' ||
    name === 'link' ||
    // Parts that arrived for a boundary that failed. React leaves them there.
    (element.hidden && /^(prefix-)?S:/.test(element.id)) ||
    (name === 'table' && element.hidden) ||
    (name === 'style' && element.hasAttribute('data-precedence')) ||
    // What a form sends without JavaScript.
    (name === 'input' && element.type === 'hidden')
  );
}

const FORM_ATTRIBUTES = new Set([
  ...['action', 'formaction', 'method', 'formmethod', 'enctype'],
  ...['formenctype', 'target', 'formtarget'],
]);

// An element without what's in it.
function describeElement(element) {
  const isForm = element.localName === 'form' || element.localName === 'button';
  const attributes = [];
  for (const {name, value} of element.attributes) {
    if (name.startsWith('vt-')) {
      continue;
    }
    if (isForm && (FORM_ATTRIBUTES.has(name) || name === 'name')) {
      // On the server these are the ones for a page without JavaScript.
      continue;
    }
    if (name === 'id' && value.startsWith('_')) {
      attributes.push('id=(an id)');
    } else if (name === 'style') {
      // React leaves an empty one after a view transition.
      if (element.style.cssText !== '') {
        attributes.push(`style=${element.style.cssText}`);
      }
    } else {
      attributes.push(`${name}=${JSON.stringify(value)}`);
    }
  }
  return `<${[element.localName, ...attributes.sort()].join(' ')}>`;
}

function describeNodes(nodes, lines = [], indentation = '') {
  let text = '';
  const finishText = () => {
    if (text !== '') {
      lines.push(indentation + JSON.stringify(text));
      text = '';
    }
  };
  for (const node of nodes) {
    if (node.nodeType === 3) {
      text += node.data;
    } else if (node.nodeType === 1 && !isSkipped(node)) {
      finishText();
      lines.push(indentation + describeElement(node));
      describeNodes(node.childNodes, lines, indentation + ' ');
    }
  }
  finishText();
  return lines;
}

// The page once everything has arrived. What's in the head depends on which fallbacks
// were needed, and the map has what has to be there.
function describeFinishedPage(root) {
  const copy = root.cloneNode(true);
  for (const element of [...copy.querySelectorAll('*')]) {
    if (
      /^(script|title|meta|link|style|template)$/.test(element.localName) ||
      (element.hidden && /^(prefix-)?S:/.test(element.id)) ||
      (element.localName === 'table' && element.hidden)
    ) {
      element.remove();
    }
  }
  // Texts can have a comment between them.
  return (copy.documentElement ?? copy).outerHTML.replace(/<!-- -->/g, '');
}

// Turns children into texts, elements and boundaries.
function readMap(parent) {
  const items = [];
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      addText(items, node.data);
    } else if (node.nodeType === 1) {
      const name = node.localName;
      if (name === 'x-boundary') {
        const [content, fallback] = [...node.children];
        items.push({
          kind: 'boundary',
          id: node.getAttribute('node'),
          content: readMap(content),
          fallback: readMap(fallback),
        });
      } else if (name === 'x-error') {
        items.push({kind: 'error'});
      } else if (name === 'x-resource') {
        items.push({kind: 'resource', name: node.getAttribute('name')});
      } else if (name !== 'x-hidden' && !isSkipped(node)) {
        items.push({
          kind: 'element',
          name: describeElement(node),
          children: readMap(node),
        });
      }
    }
  }
  return items;
}

function addText(items, text) {
  // Resources aren't there on the page.
  let last = items.length - 1;
  while (last >= 0 && items[last].kind === 'resource') {
    last--;
  }
  if (last >= 0 && items[last].kind === 'text') {
    items[last].text += text;
  } else if (text !== '') {
    items.push({kind: 'text', text});
  }
}

// `left` gets the parts that were never put into the page.
function readPage(parent, problems, left) {
  const nodes = [...parent.childNodes];
  let index = 0;

  function readUntilEnd(isInBoundary) {
    const items = [];
    for (; index < nodes.length; index++) {
      const node = nodes[index];
      if (node.nodeType === 3) {
        addText(items, node.data);
      } else if (node.nodeType === 8) {
        const {data} = node;
        if (data === '/$') {
          if (isInBoundary) {
            return items;
          }
          problems.push('a boundary ends that never started');
        } else if (['$', '$?', '$!', '$~'].includes(data)) {
          const first = nodes[index + 1];
          const digest =
            first !== undefined && first.localName === 'template'
              ? (first.dataset.dgst ?? null)
              : null;
          index++;
          items.push({
            kind: 'boundary',
            status: data,
            digest,
            content: readUntilEnd(true),
          });
        }
      } else if (node.nodeType === 1) {
        if (node.localName === 'template' && /^(prefix-)?[BP]:/.test(node.id)) {
          // If something failed later, this says what.
          if (node.dataset.dgst === undefined) {
            items.push({kind: 'placeholder', id: node.id});
          }
        } else if (
          // What was around rows that arrived later. React leaves it, but it's empty.
          node.localName === 'table' &&
          node.hidden &&
          node.querySelector('[id]') === null
        ) {
          continue;
        } else if (/^(prefix-)?S:/.test(node.id) && node.hidden) {
          left.push({
            id: node.id,
            name: `<${node.localName} id="${node.id}">`,
          });
        } else if (!isSkipped(node)) {
          items.push({
            kind: 'element',
            name: describeElement(node),
            children: readPage(node, problems, left),
          });
        }
      }
    }
    if (isInBoundary) {
      problems.push('a boundary never ends');
    }
    return items;
  }
  return readUntilEnd(false);
}

// Whether something throws outside of the boundaries in there. A fallback that throws
// only counts if it's needed, and `canFallbackFail` says that it may be.
function hasError(items, canFallbackFail) {
  return items.some(item => {
    switch (item.kind) {
      case 'error':
        return true;
      case 'element':
        return hasError(item.children, canFallbackFail);
      case 'boundary':
        return (
          hasError(item.fallback, canFallbackFail) &&
          (canFallbackFail || hasError(item.content, false))
        );
      default:
        return false;
    }
  });
}

// Whether this component is in the content of the boundary, however deep.
function isInside(tree, boundaryId, id) {
  let result = false;
  forEachNode(tree.children, node => {
    if (node.id === boundaryId) {
      forEachNode(node.children, inner => {
        result = result || inner.id === id;
      });
    }
  });
  return result;
}

const FROM_ABORT = 'aborted';
const FALLBACK = ' fallback';

// Compares the page with the map, and adds what's wrong to `result.problems`.
function compareWithMap(mapItems, allPageItems, path, result) {
  const {problems} = result;
  const pageItems = allPageItems.filter(item => {
    if (item.kind === 'placeholder') {
      problems.push(`<template id="${item.id}"> is still there`);
      return false;
    }
    return true;
  });
  const expected = mapItems.filter(item => {
    if (item.kind === 'resource') {
      // React leaves out what's only for the head if it's in a fallback.
      if (!path.includes(FALLBACK) || /^(sheet|style)-/.test(item.name)) {
        result.resources.push(item.name);
      }
      return false;
    }
    return true;
  });
  const describe = item =>
    item === undefined
      ? 'nothing'
      : item.kind === 'text'
        ? JSON.stringify(item.text)
        : item.kind === 'element'
          ? item.name
          : `a ${item.kind} ${item.id ?? item.status ?? ''}`;
  for (let i = 0; i < Math.max(expected.length, pageItems.length); i++) {
    const a = expected[i];
    const b = pageItems[i];
    if (
      a === undefined ||
      b === undefined ||
      a.kind !== b.kind ||
      (a.kind === 'text' && a.text !== b.text) ||
      (a.kind === 'element' && a.name !== b.name)
    ) {
      problems.push(
        `in ${path || 'the page'}, there's ${describe(b)} instead of ${describe(a)}`
      );
      return;
    }
    if (a.kind === 'element') {
      compareWithMap(a.children, b.children, `${path} ${a.name}`, result);
    } else if (a.kind === 'boundary') {
      const name = `${path} [${a.id}]`;
      if (b.status === '$') {
        result.counts.content++;
        if (hasError(a.content, false)) {
          problems.push(`${name} shows its content, but that has an error`);
        } else {
          compareWithMap(a.content, b.content, name, result);
        }
      } else if (b.status === '$!') {
        result.counts.fallback++;
        if (
          result.isString
            ? // What waits for data is left to the client.
              false
            : b.digest === FROM_ABORT
              ? !result.canAbort
              : !hasError(a.content, true) &&
                // An aborted page can also say what failed inside of this one, or of one
                // whose fallback it's in.
                !(
                  result.canAbort &&
                  [...name.matchAll(/\[(n\d+)\]/g)].some(([, id]) =>
                    isInside(result.tree, id, b.digest)
                  )
                )
        ) {
          problems.push(
            `${name} shows its fallback for no reason (${b.digest})`
          );
        }
        if (b.digest === null && !result.isString) {
          problems.push(`${name} doesn't say why it shows its fallback`);
        }
        if (!result.canMissFallback) {
          compareWithMap(a.fallback, b.content, name + FALLBACK, result);
        }
      } else {
        problems.push(`${name} still waits (${b.status})`);
      }
    }
  }
}

function findDuplicates(names) {
  const seen = new Set();
  return names.filter(name => seen.size === seen.add(name).size);
}

function checkIds(document, html, problems) {
  // A fallback can have the same ids as the content. Only one of them is visible.
  const ids = [...document.querySelectorAll('[id]')]
    .filter(element => element.closest('[hidden][id*="S:"]') === null)
    .map(({id}) => id);
  for (const id of findDuplicates(ids)) {
    problems.push(`the id ${id} is there twice`);
  }
  const internal = html.match(/ id="(prefix-)?[BSP]:[0-9a-f]+"/g) || [];
  for (const id of findDuplicates(internal)) {
    problems.push(`the HTML has${id} twice`);
  }
}

function checkResources(document, names, problems) {
  const elements = [
    ...document.querySelectorAll('[data-resource],style[data-href]'),
  ];
  const found = [];
  for (const element of elements) {
    if (element.localName === 'style') {
      found.push(...element.getAttribute('data-href').split(' '));
    } else {
      found.push(element.getAttribute('data-resource'));
    }
  }
  for (const name of findDuplicates(found)) {
    problems.push(`the resource ${name} is there twice`);
  }
  for (const name of new Set(names)) {
    if (!found.includes(name)) {
      // One that was preinitialized doesn't have our attribute.
      const selector = `script[src="${name}"],link[rel="stylesheet"][href="${name}"]`;
      if (document.querySelector(selector) === null) {
        problems.push(`the resource ${name} is missing`);
      }
    }
  }
  const order = [
    ...document.querySelectorAll('[data-precedence]:not([media="not all"])'),
  ]
    .map(element => element.getAttribute('data-precedence'))
    .filter((name, i, all) => name !== all[i - 1]);
  for (const name of findDuplicates(order)) {
    problems.push(`stylesheets with the precedence ${name} aren't together`);
  }
}

// `run` is what the server did: its `html`, the `marks` where it waited, and so on.
async function checkServerPage(version, tree, run, options) {
  const problems = [];
  const counts = {content: 0, fallback: 0, hydrations: 0, ticks: 0};
  const {page: mapPage, errors} = await renderOnClient(
    version,
    tree,
    'map',
    run.formState
  );
  const map = readMap(
    tree.isDocument ? mapPage.window.document : mapPage.window.document.body
  );
  mapPage.window.close();
  const cannotRender = errors.length > 0 || hasError(map, false);
  const result = {
    problems,
    counts,
    map,
    cannotRender,
    mayNotRender: cannotRender || hasError(map, true),
    resources: [],
    finishedPage: null,
    canAbort: run.canAbort,
    tree,
    // See "What isn't a bug" in compare-server.js.
    canMissFallback:
      run.wasAborted && (run.mode === 'prerender' || run.mode === 'resume'),
    // It can't say why.
    isString: run.mode === 'string',
  };
  if (run.html === null) {
    return result;
  }
  if (cannotRender) {
    problems.push('there is a page, but it should have failed');
    return result;
  }

  let html = '';
  let start = 0;
  for (const mark of run.marks) {
    html += run.html.slice(start, mark) + TICK;
    start = mark;
    counts.ticks++;
  }
  html += run.html.slice(start);
  if (!tree.isDocument) {
    html = FRAGMENT_START + html + FRAGMENT_END;
  }
  const page = openPage(html, problems, options);
  try {
    const {document} = page.window;
    await page.finish();
    const root = tree.isDocument ? document : document.getElementById('root');
    const left = [];
    compareWithMap(map, readPage(root, problems, left), '', result);
    // What's left of a boundary that's gone, or of one that failed, stays there. But if
    // something still waits for it, it was lost.
    for (const {id, name} of left) {
      const placeholder = document.getElementById(id.replace('S:', 'P:'));
      if (placeholder !== null && counts.fallback === 0) {
        problems.push(`${name} is still hidden`);
      }
    }
    result.finishedPage = describeFinishedPage(root);
    checkIds(document, run.html, problems);
    checkResources(document, result.resources, problems);
    if (run.hasBootScript && page.window.testBoots !== 1) {
      problems.push(`the page started ${page.window.testBoots} times`);
    }
    if (options.hydrates && problems.length === 0 && !hasFailingFallback(map)) {
      counts.hydrations++;
      await checkHydration(
        version,
        tree,
        page,
        root,
        counts,
        problems,
        run.formState
      );
    }
  } finally {
    page.window.close();
  }
  return result;
}

function hasFailingFallback(items) {
  return items.some(
    item =>
      (item.kind === 'element' && hasFailingFallback(item.children)) ||
      (item.kind === 'boundary' &&
        (hasError(item.fallback, true) ||
          hasFailingFallback(item.fallback) ||
          hasFailingFallback(item.content)))
  );
}

async function checkHydration(
  version,
  tree,
  page,
  root,
  counts,
  problems,
  formState
) {
  const {document} = page.window;
  const errors = [];
  const recovered = [];
  await runClient(
    version,
    page,
    tree,
    'client',
    errors,
    (React, element) => {
      React.ReactDOMClient.hydrateRoot(root, element, {
        onUncaughtError: error => errors.push(`uncaught ${error.message}`),
        onCaughtError() {},
        onRecoverableError: error => recovered.push(error.message),
        formState,
      });
    },
    {formState, startsSubmitted: false}
  );
  // 419 and the others are for a boundary that the server left to the client.
  const isExpected = message =>
    /#(419|410|417|418-server)|server/i.test(message);
  for (const message of recovered) {
    if (!isExpected(message) || counts.fallback === 0) {
      problems.push(`hydration had to recover: ${message}`);
    }
  }
  for (const error of errors) {
    problems.push(`hydration: ${error}`);
  }
  for (const message of findMissing(root)) {
    problems.push(`React forgot something in its tree: ${message}`);
  }
  // In production, React doesn't say if a prop is different than in the HTML.
  for (const node of document.querySelectorAll('[id^="_R_"]')) {
    const key = Object.keys(node).find(it => it.startsWith('__reactProps$'));
    if (key !== undefined && node[key].id !== node.id) {
      problems.push(
        `useId is ${node[key].id} on the client, but ${node.id} in the HTML`
      );
      break;
    }
  }
  if (formState !== null && counts.fallback > 0) {
    // What the server left to the client doesn't get the state of the form.
    return;
  }
  const {page: clientPage, errors: clientErrors} = await renderOnClient(
    version,
    tree,
    'client',
    formState
  );
  const expected = describeNodes(
    (tree.isDocument
      ? clientPage.window.document
      : clientPage.window.document.body
    ).childNodes
  );
  clientPage.window.close();
  if (clientErrors.length > 0) {
    problems.push(`the client: ${clientErrors[0]}`);
  }
  const actual = describeNodes((tree.isDocument ? document : root).childNodes);
  for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
    if (expected[i] !== actual[i]) {
      const describe = line => (line === undefined ? 'nothing' : line.trim());
      problems.push(
        `after hydration, there's ${describe(actual[i])} ` +
          `instead of ${describe(expected[i])} (line ${i})\n` +
          (root.documentElement ?? root).innerHTML.slice(0, 1000)
      );
      return;
    }
  }
}

module.exports = {FROM_ABORT, checkServerPage};

'use strict';

// The same as `pairs`, for pages from a server. This is where people lose what they typed, or
// where a click does nothing. So the features also have fields, HTML that doesn't match, and
// something that failed on the server, and people use the page before React is there.
//
//   SERVER=<React today> node search.js --today <React today> <build> pairs-hydrated
//
// Both versions get the same HTML from SERVER, in the same parts. A SuspenseList isn't in here,
// because it needs a way of its own to be compared, and compare-hydration has that.

const path = require('path');
const {
  AROUND,
  COMPONENT_FEATURES,
  FAILURES,
  FIELDS,
  checkAtTheEnd,
  createPairApp,
  createPlans,
  isVisible,
  pickPlan,
} = require('../src/random-pairs');
const {loadServer, renderToParts} = require('../src/render-page');
const {installViewTransitions} = require('../src/stand-in-view-transitions');

const IN_APPS = ['several roots', 'StrictMode'];
const SITUATIONS = [
  'the page is there',
  'HTML still arrives',
  'used before React is there',
  'used while it hydrates',
  'update while it hydrates',
  'update right after it hydrated',
  'hidden',
  'code or data is missing',
  'something next to it fails',
];

const PLANS = createPlans(
  [...COMPONENT_FEATURES, ...FIELDS, ...FAILURES, ...AROUND].filter(
    name =>
      name !== 'SuspenseList' &&
      // The data for this one never comes, so it's only for pages without a server.
      name !== 'initial value waits forever'
  ),
  IN_APPS,
  SITUATIONS
);

let server = null;

module.exports = {
  description: 'each two features together, in pages from a server',
  // Each of them once.
  count: PLANS.length,
  needsServer: true,
  // React today never ends in a few of them.
  maxSecondsForToday: 60,
  async run(page, random) {
    if (!process.env.SERVER) {
      throw new Error('Say where the HTML comes from with SERVER.');
    }
    const plan = pickPlan(PLANS, random);
    const {situation} = plan;
    const isMissing = situation === 'code or data is missing';
    const app = createPairApp({
      page,
      random,
      plan,
      inApps: IN_APPS,
      firstWaitingValue: 0,
      failure:
        situation === 'something next to it fails'
          ? FAILURES[random(FAILURES.length)]
          : null,
    });
    const {createApp, controls, isAbout, partCount, updateStore} = app;
    if (isAbout('ViewTransition')) {
      installViewTransitions(page.document.defaultView, () => {});
    }

    server ??= loadServer(path.resolve(process.env.SERVER));
    const {React, ReactDOM, ReactDOMServer} = await server;
    const portals = [page.createContainer(), page.createContainer()];
    const parts = await renderToParts(
      ReactDOMServer,
      load => createApp({React, ReactDOM, portals, load, isServer: true}),
      random
    );
    const container = page.createContainer();
    const laterHTML = parts.slice(1);
    // There's no HTML for something hidden.
    page.receiveHTML(container, parts[0] ?? '');

    const step = description => {
      // What people typed has to stay there.
      container.querySelectorAll('input, select').forEach(field => {
        page.log(`${field.id}: ${field.value} ${field.checked}`);
      });
      page.step(description);
    };
    const receiveNext = () => {
      if (laterHTML.length > 0) {
        page.receiveHTML(page.document.body, laterHTML.shift());
        step('more HTML');
      }
    };

    let value = 0;
    const getNames = () => [
      `page ${value}`,
      `row ${value}`,
      ...Array.from({length: partCount}, (_, id) => [
        `cell ${id} ${value}`,
        `code ${id}`,
      ]).flat(),
    ];
    // Picks from what's on the page, which is the same in both versions.
    function useThePage(name) {
      const {Event, FocusEvent, MouseEvent} = page.document.defaultView;
      const elements = [
        ...container.querySelectorAll('input, select, b'),
      ].filter(isVisible);
      const fields = elements.filter(({localName}) => localName !== 'b');
      const from = fields.length > 0 && random(3) > 0 ? fields : elements;
      const element = from[random(100) % (from.length || 1)];
      const kind = random(3);
      if (element === undefined) {
        return;
      }
      if (element.localName === 'b' || kind === 0) {
        element.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
        element.dispatchEvent(
          new MouseEvent('click', {bubbles: true, cancelable: true})
        );
      } else if (element.type === 'checkbox') {
        element.click();
      } else {
        // React replaces the setter of the element to know what it has set itself.
        const prototype = Object.getPrototypeOf(element);
        const text = element.localName === 'select' ? 'c' : `typed ${kind}`;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(
          element,
          text
        );
        element.dispatchEvent(new Event('input', {bubbles: true}));
        element.dispatchEvent(new Event('change', {bubbles: true}));
      }
      step(`${name}: ${element.localName} ${elements.indexOf(element)}`);
    }
    const updates = [
      () => controls.change?.(({first}) => ({first: `${first}'`})),
      () => controls.change?.(({second}) => ({second: `${second}'`})),
      updateStore,
      () => controls.setValue?.(value),
    ];
    function changeSomething() {
      const index = random(updates.length + 2);
      const number = random(100);
      const priority = ['urgent', 'default', 'transition'][random(3)];
      if (index === 3) {
        value++;
        getNames().forEach(page.resolveName);
      }
      // The first ones are of the boundary, the app and the page around the two.
      const all = page.getSetters();
      const setters = all.length > 3 ? all.slice(3) : all;
      const update = updates[index] ?? setters[number % (setters.length || 1)];
      page.update(priority, () => update?.());
      step(`${priority}, ${updates[index] ? index : 'a state'}`);
    }

    if (!isMissing) {
      getNames().forEach(page.resolveName);
      await page.microtasks();
    }
    if (situation !== 'HTML still arrives') {
      while (laterHTML.length > 0) {
        receiveNext();
      }
      // The scripts in the HTML wait for the next frame.
      for (let i = 0; i < 3; i++) {
        page.letTimePass(500);
      }
    }
    step('the HTML');
    if (situation === 'used before React is there') {
      useThePage('before React');
      if (random(2) === 0) {
        useThePage('again');
      }
    }
    const element = createApp({...page, portals});
    page.update(random(2) === 0 ? 'urgent' : 'transition', () =>
      page.hydrateRoot(container, element)
    );
    if (isAbout('several roots')) {
      const second = page.createRoot();
      page.update('default', () => second.render(element));
    }
    if (random(3) > 0) {
      await page.renderUntil(1 + random(8));
      step('hydrates');
    }
    switch (situation) {
      case 'HTML still arrives':
        while (laterHTML.length > 0) {
          receiveNext();
          if (random(3) === 0) {
            changeSomething();
          }
          if (random(3) === 0) {
            useThePage('while HTML arrives');
          }
          await page.renderUntil(random(8));
          step('goes on');
        }
        break;
      case 'used while it hydrates':
        useThePage('while it hydrates');
        await page.renderUntil(1 + random(8));
        step('goes on');
        useThePage('again');
        break;
      case 'update while it hydrates':
        changeSomething();
        await page.renderUntil(1 + random(8));
        step('goes on');
        changeSomething();
        break;
      case 'update right after it hydrated':
        // React renders what's hidden last, so that isn't there yet.
        await page.renderUntil(0.5);
        step('the first commit');
        changeSomething();
        break;
      case 'hidden':
        // The page can be hidden in the HTML already.
        await page.renderUntil(0.5);
        step('the first commit');
        changeSomething();
        for (let i = 0; i < 2; i++) {
          page.update(random(2) === 0 ? 'urgent' : 'transition', () =>
            controls.change?.(({isHidden}) => ({isHidden: !isHidden}))
          );
          await page.renderUntil(1 + random(8));
          step('hide or show');
          changeSomething();
          await page.settle();
          step('hidden or shown');
        }
        break;
      case 'code or data is missing': {
        await page.settle();
        step('without the code and data');
        if (random(2) === 0) {
          useThePage('while something is missing');
        }
        const names = getNames();
        while (names.length > 0) {
          const [name] = names.splice(random(names.length), 1);
          page.resolveName(name);
          if (random(4) === 0) {
            changeSomething();
          }
          await page.settle();
          step(`${name} arrives`);
        }
        break;
      }
    }
    await page.settle();
    step('hydrated');
    // React may wait a few times before it shows more.
    await page.settle();
    checkAtTheEnd(page);
    useThePage('at the end');
    await page.settle();
    step('used');
    changeSomething();
    await page.settle();
    step('changed');
    page.resolve();
    await page.settle();
    step('all data is there');
    checkAtTheEnd(page);
  },
};

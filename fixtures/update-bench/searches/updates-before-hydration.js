'use strict';

// Small pages from a server, where an update comes before all of the page has hydrated. Then
// React has to hydrate a boundary before it can change what's in it. If it doesn't, it replaces
// the fields in there, and what people typed is gone. That depends on what waits for data and
// on when the update comes, so this goes through each combination once. Some updates remove the
// boundary instead, or hide it and show it again. Then React changes HTML that it doesn't know yet.
//
//   SERVER=<React today> node search.js --today <React today> <build> updates-before-hydration
//
// Both versions get the same HTML from SERVER. All of the data is there, but React only knows
// that once it has asked. If something is hidden, the data comes after it's shown again.

const path = require('path');
const {pickPlan} = require('../src/random-pairs');
const {loadServer, renderToParts} = require('../src/render-page');

const CHOICES = {
  update: [
    'another value',
    'another value, and data in between',
    'removes the boundary',
    'hides and shows it',
    'a fallback hides it',
  ],
  Boundary: ['Suspense', 'Activity'],
  hasBoundaryAround: [false, true],
  deferred: ['none', 'deferred', 'deferred with an initial value'],
  fieldWaits: [false, true],
  second: ['none', 'shows text', 'waits'],
  thirdWaits: [false, true],
  pageWaits: [false, true],
  // How many components render before the update.
  rendersBefore: [0.5, 1.5, 2.5],
  priority: ['transition', 'default', 'urgent'],
};

const PLANS = Object.entries(CHOICES)
  .reduce(
    (plans, [name, values]) =>
      plans.flatMap(plan => values.map(value => ({...plan, [name]: value}))),
    [{}]
  )
  .filter(
    ({update, deferred, hasBoundaryAround, pageWaits}) =>
      // What's deferred only matters if the value changes.
      (update.startsWith('another value') || deferred === 'none') &&
      (update !== 'a fallback hides it' || (hasBoundaryAround && pageWaits))
  );

function createApp({React, load, plan, controls, rendered = () => {}}) {
  const {createElement: h, Activity, Suspense, useDeferredValue} = React;
  const Boundary = React[plan.Boundary];
  const read = (isWaiting, name) => (isWaiting ? React.use(load(name)) : name);

  function Field({value}) {
    rendered('field');
    const deferred =
      plan.deferred === 'none'
        ? ''
        : plan.deferred === 'deferred'
          ? useDeferredValue(value)
          : useDeferredValue(value, 'first');
    return h(
      'label',
      {'data-deferred': deferred},
      read(plan.fieldWaits, `field ${value}`),
      h('input')
    );
  }
  function Second({value}) {
    rendered('second');
    return h('b', null, read(plan.second === 'waits', `second ${value}`));
  }
  function Third({value}) {
    rendered('third');
    return h('i', null, read(plan.thirdWaits, `third ${value}`));
  }
  function Page({value}) {
    rendered('page');
    return h('u', null, read(plan.pageWaits, `page ${value}`));
  }

  return function App() {
    const [value, setValue] = React.useState(0);
    const [shown, setShown] = React.useState('visible');
    const [page, setPage] = React.useState(0);
    controls.setValue = setValue;
    controls.setShown = setShown;
    controls.setPage = setPage;
    const created = h(
      Boundary,
      plan.Boundary === 'Suspense' ? {fallback: 'loading'} : null,
      h(Field, {value}),
      plan.second === 'none' ? null : h(Second, {value}),
      h(Third, {value}),
      // Not in an element of its own.
      plan.update.startsWith('another value') ? null : 'text'
    );
    // If it's the same element, React shows it again without waiting for it to hydrate.
    const [first] = React.useState(created);
    const inside = plan.update === 'a fallback hides it' ? first : created;
    const content =
      plan.update === 'removes the boundary'
        ? shown === 'visible' && inside
        : plan.update === 'hides and shows it'
          ? h(Activity, {mode: shown}, h('p', null, 'next to it'), inside)
          : inside;
    return h(
      'main',
      null,
      h(
        plan.hasBoundaryAround ? Suspense : React.Fragment,
        plan.hasBoundaryAround ? {fallback: 'loading the page'} : null,
        content,
        h(Page, {value: value + page})
      )
    );
  };
}

let server = null;

module.exports = {
  description: 'updates of pages from a server that have not hydrated yet',
  // Each of them once.
  count: PLANS.length,
  needsServer: true,
  async run(page, random) {
    if (!process.env.SERVER) {
      throw new Error('Say where the HTML comes from with SERVER.');
    }
    const plan = pickPlan(PLANS, random);
    server ??= loadServer(path.resolve(process.env.SERVER));
    const {React, ReactDOMServer} = await server;
    const parts = await renderToParts(
      ReactDOMServer,
      load => React.createElement(createApp({React, load, plan, controls: {}})),
      random
    );
    const container = page.createContainer();
    page.receiveHTML(container, parts[0]);
    parts.slice(1).forEach(html => page.receiveHTML(page.document.body, html));
    // The scripts in the HTML wait for the next frame.
    for (let i = 0; i < 3; i++) {
      page.letTimePass(500);
    }
    const receiveData = (firstValue = 0) => {
      // Every search changes all of the states a few times at the end.
      for (const value of [0, 1, 2, 3, 4, 5]) {
        for (const name of ['field', 'second', 'third', 'page']) {
          if (value >= firstValue) {
            page.resolveName(`${name} ${value}`);
          }
        }
      }
    };
    // What's hidden could hydrate before it's shown again, unless it waits for something.
    if (
      plan.update === 'hides and shows it' ||
      plan.update === 'a fallback hides it'
    ) {
      page.resolveName('page 0');
    } else if (plan.update === 'another value, and data in between') {
      // Only what the server had is missing.
      receiveData(1);
    } else {
      receiveData();
    }
    await page.microtasks();

    const field = container.querySelector('input');
    field.value = 'typed';
    const elements = [...container.querySelectorAll('main *')];
    const step = description => {
      const kept = elements.filter(element => element.isConnected);
      page.log(`${kept.length} of ${elements.length} elements are still there`);
      page.log(`typed: ${container.querySelector('input')?.value}`);
      page.step(description);
    };
    const controls = {};
    // It can pause after each component.
    const rendered = name => page.Scheduler.log(name);
    const App = createApp({...page, plan, controls, rendered});
    page.update('transition', () =>
      page.hydrateRoot(container, page.React.createElement(App))
    );
    await page.renderUntil(plan.rendersBefore);
    step('hydrates');
    const settle = async description => {
      await page.settle();
      step(description);
    };
    switch (plan.update) {
      case 'another value':
        page.update(plan.priority, () => controls.setValue?.(1));
        break;
      case 'another value, and data in between':
        page.update(plan.priority, () => controls.setValue?.(1));
        if (random(2) === 0) {
          await page.settle();
        } else {
          await page.renderUntil(1 + random(5));
        }
        step('updates');
        break;
      case 'removes the boundary':
        page.update(plan.priority, () => controls.setShown?.('hidden'));
        break;
      case 'hides and shows it':
        page.update(plan.priority, () => controls.setShown?.('hidden'));
        await settle('hidden');
        page.update(plan.priority, () => controls.setShown?.('visible'));
        await settle('shown');
        break;
      case 'a fallback hides it':
        page.update(plan.priority, () => controls.setPage?.(1));
        await settle('hidden');
        page.resolveName('page 1');
        await settle('shown');
        break;
    }
    receiveData();
    await page.settle();
    // React may wait a few times before it shows more.
    await page.settle();
    step('updated');
  },
};

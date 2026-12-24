'use strict';

// Small pages from a server, where an update comes before all of the page has hydrated. Then
// React has to hydrate a boundary before it can change what's in it. If it doesn't, it replaces
// the fields in there, and what people typed is gone. That depends on what waits for data and
// on when the update comes, so this goes through each combination once.
//
//   SERVER=<React today> node search.js --today <React today> <build> updates-before-hydration
//
// Both versions get the same HTML from SERVER. All of the data is there, but React only knows
// that once it has asked.

const path = require('path');
const {pickPlan} = require('../src/random-pairs');
const {loadServer, renderToParts} = require('../src/render-page');

const CHOICES = {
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

const PLANS = Object.entries(CHOICES).reduce(
  (plans, [name, values]) =>
    plans.flatMap(plan => values.map(value => ({...plan, [name]: value}))),
  [{}]
);

function createApp({React, load, plan, controls}) {
  const {createElement: h, Suspense, useDeferredValue} = React;
  const Boundary = React[plan.Boundary];
  const read = (isWaiting, name) => (isWaiting ? React.use(load(name)) : name);

  function Field({value}) {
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
  const Second = ({value}) =>
    h('b', null, read(plan.second === 'waits', `second ${value}`));
  const Third = ({value}) =>
    h('i', null, read(plan.thirdWaits, `third ${value}`));
  const Page = ({value}) => h('u', null, read(plan.pageWaits, `page ${value}`));

  return function App() {
    const [value, setValue] = React.useState(0);
    controls.setValue = setValue;
    const inside = h(
      Boundary,
      plan.Boundary === 'Suspense' ? {fallback: 'loading'} : null,
      h(Field, {value}),
      plan.second === 'none' ? null : h(Second, {value}),
      h(Third, {value})
    );
    return h(
      'main',
      null,
      h(
        plan.hasBoundaryAround ? Suspense : React.Fragment,
        plan.hasBoundaryAround ? {fallback: 'loading the page'} : null,
        inside,
        h(Page, {value})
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
    // Every search changes all of the states a few times at the end.
    for (const value of [0, 1, 2, 3, 4, 5]) {
      for (const name of ['field', 'second', 'third', 'page']) {
        page.resolveName(`${name} ${value}`);
      }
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
    const App = createApp({React: page.React, load: page.load, plan, controls});
    page.update('transition', () =>
      page.hydrateRoot(container, page.React.createElement(App))
    );
    await page.renderUntil(plan.rendersBefore);
    step('hydrates');
    page.update(plan.priority, () => controls.setValue?.(1));
    await page.settle();
    // React may wait a few times before it shows more.
    await page.settle();
    step('updated');
  },
};

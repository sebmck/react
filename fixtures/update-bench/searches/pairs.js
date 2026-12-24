'use strict';

// Each two features of React next to each other, or in the same component, in each situation
// that they can be in. The other searches pick features by chance, and most bugs that people found
// late needed two that no app had together. So here the seed says which two an app is about, and
// the first ones go through all of them. `yarn count-pairs` counts what's still missing.
// Pages from a server are in pairs-hydrated.js.

const {
  AROUND,
  COMPONENT_FEATURES,
  checkAtTheEnd,
  createPairApp,
  createPlans,
  pickPlan,
} = require('../src/random-pairs');
const {installViewTransitions} = require('../src/stand-in-view-transitions');

const IN_APPS = ['several roots', 'StrictMode'];
const SITUATIONS = [
  'only data arrives',
  'paused',
  'urgent update while paused',
  'other update while paused',
  'data while paused',
  'retry',
  'data and update at once',
  'hidden',
];

const PLANS = createPlans(
  [...COMPONENT_FEATURES, ...AROUND],
  IN_APPS,
  SITUATIONS
);

module.exports = {
  description: 'each two features together, in each situation',
  // Each of them once.
  count: PLANS.length,
  // React today never ends in a few of them, with contexts and deferred values.
  maxSecondsForToday: 60,
  async run(page, random) {
    const plan = pickPlan(PLANS, random);
    const app = createPairApp({
      page,
      random,
      plan,
      inApps: IN_APPS,
      // If it only loads, data is missing from the start.
      firstWaitingValue: plan.situation === 'only data arrives' ? 0 : 1,
    });
    const {createApp, controls, isAbout, partCount, updateStore} = app;
    const {situation} = plan;
    if (isAbout('ViewTransition')) {
      // React today starts more of them in which nothing changes, so they aren't logged.
      installViewTransitions(page.document.defaultView, () => {});
    }
    const portals = [page.createContainer(), page.createContainer()];
    const firstPriority = random(2) === 0 ? 'urgent' : 'transition';
    const element = createApp({...page, portals});
    const root = page.createRoot();
    page.update(firstPriority, () => root.render(element));
    if (isAbout('several roots')) {
      const second = page.createRoot();
      page.update(firstPriority, () => second.render(element));
    }

    // All that there can be, because one version can ask for something later than the other.
    let value = 0;
    const ids = Array.from({length: partCount}, (_, id) => id);
    const getNames = () => [
      `page ${value}`,
      `row ${value}`,
      ...ids.flatMap(id => [`cell ${id} ${value}`, `code ${id}`]),
    ];
    async function receiveInParts(isEachSettled) {
      const names = getNames();
      while (names.length > 0) {
        const [name] = names.splice(random(names.length), 1);
        page.resolveName(name);
        if (isEachSettled) {
          await page.settle();
        } else {
          await page.renderUntil(random(4));
        }
        page.step(`${name} arrives`);
      }
      await page.settle();
      page.step('everything is there');
      checkAtTheEnd(page);
    }
    const updates = [
      () => controls.change?.(({first}) => ({first: `${first}'`})),
      () => controls.change?.(({second}) => ({second: `${second}'`})),
      updateStore,
      () => controls.run?.(),
      () => controls.start?.(),
    ];
    function changeSomething(priority) {
      // Mostly a state of the two that this is about.
      const index = random(updates.length + 6);
      const number = random(100);
      // The first ones are of the boundary, the app and the page around the two.
      const all = page.getSetters();
      const setters = all.length > 3 ? all.slice(3) : all;
      const update = updates[index] ?? setters[number % (setters.length || 1)];
      page.update(priority, () => update?.());
      page.step(`${priority}, ${updates[index] ? index : 'a state'}`);
    }
    const goOn = priority => {
      const next = ++value;
      page.update(priority, () => controls.setValue?.(next));
    };

    if (situation === 'only data arrives') {
      if (random(2) === 0) {
        await page.renderUntil(1 + random(6));
      } else {
        await page.settle();
      }
      page.step('mount');
      await receiveInParts(random(2) === 0);
      return;
    }
    // Otherwise a lazy component would hide everything next to it.
    ids.forEach(id => page.resolveName(`code ${id}`));
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 3; i++) {
      switch (situation) {
        case 'hidden':
          page.update('urgent', () =>
            controls.change?.(() => ({isHidden: true}))
          );
          await page.settle();
          page.step('hide');
          goOn(random(2) === 0 ? 'transition' : 'default');
          changeSomething('default');
          await page.renderUntil(1 + random(8));
          page.step('paused while hidden');
          changeSomething('urgent');
          if (random(2) === 0) {
            await receiveInParts(true);
          }
          page.update(random(2) === 0 ? 'urgent' : 'transition', () =>
            controls.change?.(() => ({isHidden: false}))
          );
          await page.renderUntil(1 + random(8));
          page.step('show');
          break;
        case 'retry':
          goOn('urgent');
          page.step('needs data');
          await page.settle();
          await receiveInParts(true);
          break;
        case 'data and update at once':
          goOn(random(2) === 0 ? 'urgent' : 'transition');
          await page.settle();
          page.step('needs data');
          for (const name of getNames()) {
            if (random(2) === 0) {
              page.resolveName(name);
              changeSomething(['urgent', 'default', 'transition'][random(3)]);
              await page.settle();
              page.step(`${name} and an update`);
            }
          }
          break;
        default:
          goOn('transition');
          if (random(2) === 0) {
            // It doesn't have to wait for these.
            getNames()
              .filter(() => random(2) === 0)
              .forEach(page.resolveName);
          }
          await page.renderUntil(1 + random(10));
          page.step('paused');
          if (situation === 'urgent update while paused') {
            changeSomething('urgent');
          } else if (situation === 'other update while paused') {
            changeSomething(random(2) === 0 ? 'default' : 'transition');
          } else if (situation === 'data while paused') {
            const names = getNames();
            page.resolveName(names[random(names.length)]);
          }
          await page.renderUntil(1 + random(8));
          page.step('goes on');
          if (random(2) === 0) {
            changeSomething('urgent');
          }
      }
      await page.settle();
      page.step('without the rest of the data');
      if (random(2) === 0) {
        // React shows what comes late in another way than what comes soon.
        page.letTimePass(1000);
        await page.settle();
        page.step('much later');
      }
      await receiveInParts(true);
      // If something was lost before, it often shows with the next change of a context.
      page.update('urgent', () =>
        controls.change?.(({first, second}) => ({
          first: `${first}'`,
          second: `${second}'`,
        }))
      );
      page.step('other contexts');
      await page.settle();
      changeSomething('urgent');
      await page.settle();
      page.step('one more update');
    }
    // Without an update after that, because it could bring back what was lost.
    page.resolve();
    await page.settle();
    page.resolve();
    await page.settle();
    page.step('all data is there');
    checkAtTheEnd(page);
  },
};

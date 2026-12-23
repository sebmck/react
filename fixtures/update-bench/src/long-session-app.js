// Someone uses the realistic app for a long time, at random. long-session.js runs this with two
// versions of React and compares them after every step.

import {
  OTHER_PAGES,
  createDataCache,
  openApp,
  waitUntil,
} from './realistic-app';

const COLUMNS = ['price', 'city', 'date', 'items', 'person', 'number'];
const TEXTS = ['', 'i', 'in', 'inv', 'form', 'a', 'the', 'xyz'];

// The same seed always gives the same numbers.
function createRandom(seed) {
  let state = seed * 7919 + 1;
  return n => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
}

const container = document.getElementById('root');
let app = null;
let page = 'tasks';
let isBusy = false;

const nextTask = () =>
  new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

const isThere = selector => container.querySelector(selector) !== null;

async function start() {
  page = 'tasks';
  app = openApp(container, {page, data: createDataCache('done')});
  await waitUntil(app.isOpen);
}

// [how often, name, whether it can be done now, what to do]. All of these are possible on more
// than one page, because the pages share their components.
const ACTIONS = [
  [6, 'go to a page', () => true, random => goTo(random)],
  [3, 'change the theme', () => true, () => app.changeTheme()],
  [2, 'show names', () => isThere('.person'), () => app.toggleNames()],
  [
    8,
    'type in the search',
    () => ['tasks', 'products', 'tabs'].includes(page),
    random => app.search(TEXTS[random(TEXTS.length)]),
  ],
  [
    3,
    'sort by date',
    () => page === 'tasks' || page === 'tabs',
    () => app.sortByDate(),
  ],
  [
    6,
    'check off a step',
    () => isThere('.steps input'),
    random => app.toggleStep(random(500)),
  ],
  [
    6,
    'show details',
    () => isThere('article footer [aria-expanded]'),
    random => app.toggleDetails(random(500)),
  ],
  [
    6,
    'star something',
    () => isThere('[aria-label=Star]'),
    random => app.toggleStar(random(500)),
  ],
  [
    5,
    'use a dialog',
    () => page === 'tasks' && isThere('article footer button'),
    async random => {
      await waitUntil(app.openDialog(random(500)));
      for (let i = random(4); i > 0; i--) {
        await waitUntil(app.typeInDialog(TEXTS[random(TEXTS.length)] + i));
      }
      return app.closeDialog();
    },
  ],
  [
    4,
    'use a menu',
    () => isThere('[aria-haspopup=menu]'),
    async random => {
      await waitUntil(app.openMenu(random(500)));
      return app.closeMenu();
    },
  ],
  [
    6,
    'sort the table',
    () => page === 'orders',
    random => app.sortTable(COLUMNS[random(COLUMNS.length)]),
  ],
  [
    4,
    'load more news',
    () => page === 'feed' && container.querySelectorAll('.post').length < 300,
    () => app.loadMore(),
  ],
  [
    6,
    'open a tab',
    () => page === 'tabs',
    random => {
      const tabs = container.querySelectorAll('[data-tab]');
      return app.openTab(tabs[random(tabs.length)].dataset.tab);
    },
  ],
];

function goTo(random) {
  // The large pages have a link in the header, and the other 20 are in the sidebar.
  const main = [...container.querySelectorAll('.top a')].map(link =>
    link.getAttribute('href').slice(1)
  );
  const all = random(2) === 0 ? main : OTHER_PAGES;
  page = all[random(all.length)];
  return app.goTo(page);
}

function pickAction(random) {
  const possible = ACTIONS.filter(([, , isPossible]) => isPossible());
  let number = random(possible.reduce((sum, [weight]) => sum + weight, 0));
  return possible.find(([weight]) => (number -= weight) < 0);
}

// useId counts how often something rendered, which is allowed to be different.
const getHTML = () => document.body.innerHTML.replace(/_r_[0-9a-z]+_/g, '');

function hash(text) {
  let result = 5381;
  for (let i = 0; i < text.length; i++) {
    result = ((result * 33) | 0) ^ text.charCodeAt(i);
  }
  return result >>> 0;
}

// Every step has its own seed, so that one of them can be repeated from the page before it.
async function runStep(seed) {
  const random = createRandom(seed);
  if (random(1000) === 0) {
    app.close();
    await start();
    return 'close the app and open it again';
  }
  const [, name, , act] = pickAction(random);
  if (random(5) === 0) {
    // Someone who doesn't wait: the page changes while something else is still happening.
    const isThemeDone = app.changeTheme();
    const isDone = await act(random);
    await waitUntil(() => isDone() && isThemeDone());
    return `${name}, while the theme changes`;
  }
  await waitUntil(await act(random));
  return name;
}

window.runSteps = async (first, count, isVerbose) => {
  if (isBusy) {
    throw new Error('It runs already.');
  }
  isBusy = true;
  if (app === null) {
    await start();
  }
  const steps = [];
  for (let seed = first; seed < first + count; seed++) {
    const name = await runStep(seed);
    // Whatever React does later is part of the step.
    await nextTask();
    await nextTask();
    const html = getHTML();
    steps.push([name, hash(html), ...(isVerbose ? [html] : [])]);
  }
  isBusy = false;
  return steps;
};

// The same page each time, so that what's measured then can be compared with before.
window.rest = async () => {
  await waitUntil(app.goTo('page-1'));
  page = 'tasks';
  await waitUntil(app.goTo(page));
  await waitUntil(app.search(''));
  await new Promise(resolve => setTimeout(resolve, 200));
};

// What memory.js measures. Each scenario is a list of steps, and memory.js looks at
// the memory after each of them. `times` is how often it calls `run`, with the number
// of the time.

import {continueRendering, pauseRendering} from './pause-rendering';
import {list} from './memory-list';
import {
  OTHER_PAGES,
  hydrateApp,
  openApp,
  rendering,
  waitUntil,
} from './realistic-app';

let container;
let app;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function open(page) {
  container = document.createElement('div');
  document.body.append(container);
  app = openApp(container, {page});
  await waitUntil(app.isOpen);
}

function close() {
  app.close();
  container.remove();
  // These would keep parts of the page in memory, which isn't React's fault.
  app = container = null;
}

// What people do on a page, as a series of 10 that repeats.
const USES = [
  () => app.search('t'),
  () => app.search('th'),
  number => app.toggleStep(number),
  number => app.toggleStar(number),
  number => app.toggleDetails(number),
  () => app.search(''),
  () => app.filter('open'),
  () => app.filter('all'),
  number => app.toggleStep(number),
  () => app.changeTheme(),
];

const useForAWhile = {
  name: 'after 200 updates',
  times: 200,
  run: number => waitUntil(USES[number % USES.length](number)),
};

const LETTERS = ['t', 'th', 'the', 'th'];
const CARDS_BEFORE_PAUSE = 10;

// Types into the search field while the list still renders what was typed before.
async function typeWhileListRenders(number) {
  const text = LETTERS[number % LETTERS.length];
  const shownQuery = container.querySelector('.cards').dataset.query;
  const pause = new Promise(resolve => {
    let cards = 0;
    rendering.onRender = name => {
      if (name === 'TaskCard' && ++cards === CARDS_BEFORE_PAUSE) {
        rendering.onRender = null;
        pauseRendering();
        resolve();
      }
    };
  });
  app.search(text);
  continueRendering();
  await pause;
  const renderedCards = rendering.counts.TaskCard;
  await wait(10);
  if (rendering.counts.TaskCard !== renderedCards) {
    throw new Error("The render of the list didn't pause.");
  }
  if (
    !app.hasTyped(text) ||
    container.querySelector('.cards').dataset.query !== shownQuery
  ) {
    throw new Error('Only the field should show the new text.');
  }
}

export const scenarios = {
  list,

  'ordinary page': {
    steps: [
      {name: 'opened', run: () => open('tasks')},
      useForAWhile,
      {...useForAWhile, name: 'after 400 updates'},
      // How much each kind of update allocates.
      {
        name: 'typing',
        times: 20,
        run: number => waitUntil(app.search(LETTERS[number % 4])),
      },
      {
        name: 'checking off a step',
        times: 20,
        run: number => waitUntil(app.toggleStep(number * 5)),
      },
      {
        name: 'changing the filter',
        times: 20,
        run: number => waitUntil(app.filter(number % 2 ? 'all' : 'open')),
      },
      {
        name: 'changing the theme',
        times: 20,
        run: () => waitUntil(app.changeTheme()),
      },
      // What's left is mostly React's and the app's compiled code. A large app has
      // that only once, no matter how much is on the page.
      {name: 'closed', run: close},
      // Compared to that, the next two are what the page itself takes.
      {name: 'opened again', run: () => open('tasks')},
      {...useForAWhile, name: 'opened again, after 200 updates'},
    ],
  },

  // The first page again, after 20 others. Only what's needed to open them should be
  // left, for example compiled code.
  'going through an app': {
    steps: [
      {name: 'first page opened', run: () => open('tasks')},
      {
        name: 'back after 20 other pages',
        times: OTHER_PAGES.length + 1,
        run: number => waitUntil(app.goTo(OTHER_PAGES[number] ?? 'tasks')),
      },
      {
        name: 'back after the same 20 again',
        times: OTHER_PAGES.length + 1,
        run: number => waitUntil(app.goTo(OTHER_PAGES[number] ?? 'tasks')),
      },
    ],
  },

  'dialogs and menus': {
    steps: [
      {name: 'page opened', run: () => open('tasks')},
      {name: 'opened and closed twice', times: 2, run: openAndClose},
      {name: 'opened and closed 200 times', times: 200, run: openAndClose},
    ],
  },

  'table with 1,000 rows': {
    steps: [
      {name: 'opened', run: () => open('orders')},
      {
        name: 'sorted and filtered 8 times',
        times: 8,
        run: number =>
          waitUntil(
            [
              () => app.sortTable('price'),
              () => app.sortTable('price'),
              () => app.filter('done'),
              () => app.sortTable('person'),
              () => app.filter('all'),
              () => app.sortTable('date'),
              () => app.filter('open'),
              () => app.filter('all'),
            ][number]()
          ),
      },
      {
        name: '20 rows selected',
        times: 20,
        run: number => waitUntil(app.selectOrder(number * 40)),
      },
    ],
  },

  'page from the server': {
    needsHTML: 'tasks',
    steps: [
      {
        name: 'hydrated',
        async run() {
          container = document.createElement('div');
          container.innerHTML = window.serverHTML;
          document.body.append(container);
          const lastCard = container.querySelector('.card:last-child');
          app = hydrateApp(container, {page: 'tasks'});
          await waitUntil(app.isOpen);
          // React would replace the elements if it couldn't hydrate them.
          if (container.querySelector('.card:last-child') !== lastCard) {
            throw new Error('The page was rendered again.');
          }
        },
      },
      useForAWhile,
    ],
  },

  feed: {
    steps: [
      {name: '50 posts', run: () => open('feed')},
      {
        name: '2,000 posts',
        times: 39,
        run: () => waitUntil(app.loadMore()),
      },
    ],
  },

  'hidden tab': {
    steps: [
      {name: 'one tab opened', run: () => open('tabs')},
      {
        name: 'second tab opened, first one hidden',
        run: () => waitUntil(app.openTab('archive')),
      },
      {
        name: 'switched 20 times',
        times: 20,
        run: number =>
          waitUntil(app.openTab(number % 2 === 0 ? 'tasks' : 'archive')),
      },
    ],
  },

  '100 Suspense boundaries': {
    steps: [
      {name: 'all loaded', run: () => open('dashboard')},
      {
        name: 'everything updated twice',
        times: 2,
        run: () => waitUntil(app.toggleNames()),
      },
    ],
  },

  'typing while a list renders': {
    steps: [
      {name: 'page opened', run: () => open('tasks')},
      {
        name: '20 letters typed, the list still renders',
        times: 20,
        run: typeWhileListRenders,
      },
      {
        name: 'the list is done',
        run() {
          continueRendering();
          return waitUntil(
            () => container.querySelector('.cards').dataset.query === 'th'
          );
        },
      },
    ],
  },
};

async function openAndClose(number) {
  if (number % 2 === 0) {
    await waitUntil(app.openDialog(number));
    await waitUntil(app.typeInDialog('Another title'));
    await waitUntil(app.closeDialog());
  } else {
    await waitUntil(app.openMenu(number));
    await waitUntil(app.closeMenu());
  }
}

// V8 has a cache for numbers that became text. It grows once, by 64 KB, and when that
// happens depends on chance. An app that runs for a while has the large one anyway.
export function fillNumberCache() {
  let length = 0;
  for (let i = 0; i < 40000; i++) {
    length += ('number ' + i).length;
  }
  return length;
}

export async function runStep(scenario, index) {
  const {times = 1, run} = scenarios[scenario].steps[index];
  for (let i = 0; i < times; i++) {
    await run(i);
    // Effects run after the page shows the result.
    await wait(0);
  }
}

export function getRenderCount() {
  return Object.values(rendering.counts).reduce((sum, count) => sum + count, 0);
}

// What the page shows at the end, which has to be the same with each build.
// The ids from useId only have to be unique, and an interrupted render uses some up.
export const getOutput = () =>
  document.body.innerHTML.replace(/_r_\w+_/g, 'some-id');

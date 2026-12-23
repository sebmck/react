// What people do in the realistic app, and how long they wait for it. scenarios.js
// runs one of these in a new browser each time.

import {startTransition} from 'react';
import {
  createDataCache,
  hydrateApp,
  openApp,
  rendering,
  waitUntil,
} from './realistic-app';
import {changePrices} from './scenarios-page';

const MS_BETWEEN_KEYS = 110;

function nextTask() {
  return new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

// The browser runs without a frame rate limit, so this only waits for its work.
function nextPaint() {
  return new Promise(resolve => {
    requestAnimationFrame(() => resolve(nextTask()));
  });
}

// What was created to open the page isn't collected while something is measured. A
// complete collection would also throw away what the browser knows about the code.
function collectRecentGarbage() {
  window.gc?.({type: 'minor', execution: 'sync'});
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// `act` does something and returns a check for the result. `done` is when it's in the
// document, `painted` when the browser has also calculated the styles, the layout and
// what to paint.
async function measure(act, start = performance.now(), isInPage = true) {
  const end = start + 60000;
  let isDone = null;
  let done = null;
  const check = () => {
    if (done === null && isDone !== null && isDone()) {
      done = performance.now() - start;
    }
  };
  // It calls this right after React changed the page. The next task can be after the
  // browser has painted.
  const observer = new MutationObserver(check);
  observer.observe(document, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  isDone = act();
  // React handles clicks and key presses in a microtask, once the event is over.
  await null;
  check();
  while (done === null) {
    if (performance.now() > end) {
      throw new Error(`This never happened: ${isDone}`);
    }
    await nextTask();
    // Looking through the page after each task would be a part of the time, and more of
    // it the more often React pauses.
    if (!isInPage) {
      check();
    }
  }
  observer.disconnect();
  await nextPaint();
  return {done, painted: performance.now() - start};
}

// What someone does again and again. There's some time between, for what React and
// the browser do later.
async function measureEach(items, act) {
  const results = [];
  for (const item of items) {
    results.push(await measure(() => act(item)));
    await pause(20);
  }
  return results;
}

const countTo = length => Array.from({length}, (_, i) => i);

async function openPage(page, options) {
  const container = document.getElementById('root');
  const app = openApp(container, {
    page,
    data: createDataCache('done'),
    ...options,
  });
  await waitUntil(app.isOpen);
  await nextPaint();
  await pause(100);
  collectRecentGarbage();
  rendering.counts = {};
  return app;
}

// Another page that wasn't open before, and then the first one again.
async function navigate(suffix, change) {
  const app = await openPage('tasks', {navigate: change});
  const there = await measure(() => app.goTo('page-6'));
  await pause(500);
  const back = await measure(() => app.goTo('tasks'));
  return {
    [`Go to another page${suffix}`]: there,
    [`Go back${suffix}`]: back,
  };
}

// Each returns the times for one or more names.
const SCENARIOS = {
  async open(start) {
    const container = document.getElementById('root');
    return {
      'Open a page': await measure(
        () =>
          openApp(container, {page: 'tasks', data: createDataCache('done')})
            .isOpen,
        start
      ),
    };
  },

  async hydrate(start) {
    const container = document.getElementById('root');
    const card = container.querySelector('.card');
    const result = await measure(
      () => hydrateApp(container, {page: 'tasks'}).isOpen,
      start,
      // It's done when the effects ran, and those don't change the page.
      false
    );
    if (container.querySelector('.card') !== card) {
      throw new Error('The page was replaced.');
    }
    // People see the page before, and it looks the same after that. So there's nothing
    // to paint, and the next frame only comes earlier or later.
    return {'Open a page from the server': {...result, painted: null}};
  },

  // Someone clicks while React starts, so the click is handled as soon as it can be.
  async 'first-click'(start) {
    const container = document.getElementById('root');
    return {
      'First click while a page opens': await measure(
        () => hydrateApp(container, {page: 'tasks'}).toggleDetails(0),
        start
      ),
    };
  },

  // Someone clicks as soon as the page from the server shows, and again until something
  // happens. scenarios.js does that, because React isn't there yet.
  async 'early-click'(start) {
    const container = document.getElementById('root');
    return {
      'Click until the page reacts': await measure(() => {
        hydrateApp(container, {page: 'tasks'});
        return () => container.querySelector('.card .details') !== null;
      }, start),
    };
  },

  async form() {
    const app = await openPage('tasks');
    await waitUntil(app.openDialog(3));
    await pause(50);
    let text = '';
    return {
      'Type in a form': await measureEach([...'Ask for the invoice'], key =>
        app.typeInDialog((text += key))
      ),
    };
  },

  // The field changes at once, and the list in a transition.
  async filter() {
    const app = await openPage('products');
    const field = [];
    const list = [];
    for (const text of ['i', 'in', 'inv', 'invo', 'inv', 'in', 'i', '']) {
      const start = performance.now();
      // Both at once, because the list can be there before the letter is painted.
      const filtering = measure(() => app.search(text), start);
      field.push(await measure(() => () => app.hasTyped(text), start));
      list.push(await filtering);
      await pause(20);
    }
    return {
      'Type in a search field above 1,000 items': field,
      'Filter 1,000 items': list,
    };
  },

  async dialog() {
    const app = await openPage('tasks');
    const opened = [];
    const closed = [];
    for (const i of countTo(10)) {
      opened.push(...(await measureEach([i], app.openDialog)));
      closed.push(...(await measureEach([i], app.closeDialog)));
    }
    return {'Open a dialog': opened, 'Close a dialog': closed};
  },

  async checkbox() {
    const app = await openPage('orders');
    return {
      'Check a box in a table of 1,000 rows': await measureEach(
        countTo(10).map(i => i * 97),
        app.selectOrder
      ),
    };
  },

  async sort() {
    const app = await openPage('orders');
    return {
      'Sort a table of 1,000 rows': await measureEach(
        ['price', 'city', 'date', 'items', 'person', 'price', 'number'],
        app.sortTable
      ),
    };
  },

  async theme() {
    const app = await openPage('tasks');
    return {
      'Change the theme': await measureEach(countTo(10), app.changeTheme),
    };
  },

  async store() {
    const app = await openPage('tasks');
    return {'Star something': await measureEach(countTo(10), app.toggleStar)};
  },

  navigate: () => navigate('', callback => callback()),
  'navigate-transition': () => navigate(', in a transition', startTransition),

  // The next page has a table with 1,000 rows. It stays on the old one until then.
  async 'type-while-opening'() {
    const app = await openPage('tasks');
    const waits = [];
    let text = '';
    const start = performance.now();
    let isOpen = false;
    const opening = measure(() => {
      const checkPage = app.goTo('orders');
      return () => (isOpen = checkPage());
    }, start);
    while (true) {
      // When someone pressed the key, also if the page was busy at that time.
      const pressed = start + 20 + waits.length * MS_BETWEEN_KEYS;
      while (performance.now() < pressed && !isOpen) {
        await nextTask();
      }
      if (isOpen) {
        break;
      }
      text += 'abcdefghij'[waits.length % 10];
      app.search(text);
      await null;
      if (!isOpen && !app.hasTyped(text)) {
        throw new Error('The letter is missing.');
      }
      const done = performance.now() - pressed;
      await nextPaint();
      waits.push({done, painted: performance.now() - pressed});
    }
    const opened = await opening;
    if (waits.length === 0) {
      throw new Error('The page opened before anything was typed.');
    }
    waits.sort((a, b) => b.painted - a.painted);
    return {
      'Type while a page opens, longest wait': waits[0],
      'Type while a page opens, until it is open': opened,
    };
  },

  async data() {
    const data = createDataCache('manual');
    const app = openApp(document.getElementById('root'), {
      page: 'page-9',
      data,
    });
    await waitUntil(() => data.getWaiting().length === 6);
    // React waits up to 300 ms between two times that it shows something new.
    await pause(400);
    collectRecentGarbage();
    rendering.counts = {};
    return {
      '6 parts of a page get their data': await measure(() => {
        data.getWaiting().forEach(key => data.finish(key));
        return app.isOpen;
      }),
    };
  },

  async feed() {
    const app = await openPage('feed');
    return {'Load 50 more posts': await measureEach(countTo(5), app.loadMore)};
  },

  async live() {
    await openPage('live');
    const shown = document.querySelectorAll('.price');
    return {
      '20 live values change': await measureEach(countTo(30), i => {
        changePrices(i + 1);
        return () => shown[19].dataset.price === String(119 + i + 1);
      }),
    };
  },

  async drag() {
    await openPage('live');
    const card = document.querySelectorAll('.draggable')[7];
    const send = (type, position) =>
      card.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: position,
          clientY: position,
        })
      );
    send('pointerdown', 0);
    await pause(20);
    return {
      'Drag a card, each move': await measureEach(countTo(60), i => {
        send('pointermove', i + 1);
        return () =>
          card.style.transform === `translate(${i + 1}px, ${i + 1}px)`;
      }),
    };
  },
};

// For development builds. Those have the runtime of Fast Refresh.
const DEVELOPMENT_SCENARIOS = {
  'development-open': async start => {
    const {'Open a page': open} = await SCENARIOS.open(start);
    return {'Development: open a page': open};
  },

  async 'development-update'() {
    const {'Change the theme': theme} = await SCENARIOS.theme();
    return {'Development: change the theme': theme};
  },

  async 'development-refresh'() {
    await openPage('tasks');
    const badges = document.querySelectorAll('.badge');
    return {
      'Development: save a component': await measureEach(countTo(10), i => {
        window.editBadge(i);
        return () =>
          [...badges].every(badge => badge.dataset.edited === String(i));
      }),
    };
  },
};

// `start` is when the script of the app started to load. It's part of the time that
// it takes to open a page.
window.runScenario = async (name, start) => {
  const results = await (SCENARIOS[name] ?? DEVELOPMENT_SCENARIOS[name])(start);
  const {innerHTML} = document.getElementById('root');
  return {results, html: innerHTML, renders: rendering.counts};
};

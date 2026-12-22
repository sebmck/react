'use strict';

// Uses React's fixtures like a person would. Each of these gets a page, and
// takes a snapshot whenever there's something to compare with the other build.

const TYPED_TEXT = 'ab c';
// Invalid at the end, because React must not change what's being typed.
const TYPED_NUMBER = '1.50e';
const MAX_ELEMENTS_OF_A_KIND = 60;
// How often to call what a click has started with setInterval.
const TIMER_RUNS = 10;

// A click or a fill that isn't possible should fail soon. What doesn't work in
// one build has to not work in the other one either.
const ACTION_OPTIONS = {timeout: 1500};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Does something with every visible element that matches a selector.
async function useEvery({page, log}, selector, use) {
  const url = page.url();
  const elements = page.locator(selector);
  const count = Math.min(await elements.count(), MAX_ELEMENTS_OF_A_KIND);
  for (let i = 0; i < count; i++) {
    const element = elements.nth(i);
    try {
      if ((await element.isVisible()) && (await element.isEnabled())) {
        await use(element);
      }
    } catch (error) {
      log(`couldn't use ${selector} ${i}: ${error.message.split('\n')[0]}`);
    }
    if (page.url() !== url) {
      // This was a link, or it submitted a form.
      await page.goto(url);
      await wait(300);
    }
  }
  await wait(150);
}

const clickInPage = element => element.evaluate(node => node.click());

// Types into, checks, selects and clicks everything in a part of the page.
async function useControls(visit, container) {
  const {page, snapshot} = visit;
  await snapshot('loaded');
  await useEvery(
    visit,
    ['text', 'password', 'email', 'number', 'search', 'tel', 'url']
      .map(type => `${container} input[type=${type}]`)
      .concat(`${container} input:not([type])`, `${container} textarea`)
      .join(', '),
    async element => {
      await element.click(ACTION_OPTIONS);
      const isNumber = (await element.getAttribute('type')) === 'number';
      await page.keyboard.type(isNumber ? TYPED_NUMBER : TYPED_TEXT);
      await page.keyboard.press('Backspace');
    }
  );
  await useEvery(visit, `${container} input[type=date]`, element =>
    element.fill('2020-02-03', ACTION_OPTIONS)
  );
  await snapshot('typed');
  await useEvery(
    visit,
    `${container} input[type=checkbox], ${container} input[type=radio]`,
    clickInPage
  );
  await snapshot('checked');
  await useEvery(visit, `${container} select`, element =>
    element.selectOption({index: 1}, ACTION_OPTIONS)
  );
  await snapshot('selected');
  await useEvery(
    visit,
    `${container} button, ${container} input[type=submit], ` +
      `${container} input[type=button]`,
    clickInPage
  );
  for (let i = 0; i < TIMER_RUNS; i++) {
    await page.evaluate(() => window.runTimers());
  }
  await wait(400);
  await snapshot('clicked');
}

async function visitDOMFixture(visit) {
  await visit.page
    .waitForSelector('.container', {timeout: 15000})
    .catch(() => visit.log('PAGE ERROR: the fixture never appeared'));
  await wait(500);
  await useControls(visit, '.container');
}

async function visitOwnerStacks(visit) {
  await visit.page.waitForSelector('.App');
  await useControls(visit, '.App');
}

// This fixture has its own checks of when each Suspense boundary is revealed.
async function visitThrottle({page, log, snapshot}) {
  await page.waitForSelector('#controls button');
  await wait(500);
  await snapshot('loaded');
  const reports = await page.evaluate(() => window.runAll());
  for (const {name, results} of reports) {
    for (const {id, pass} of results) {
      log(`${pass ? 'ok' : 'CHECK FAILED'}: ${name}, ${id}`);
    }
  }
}

// Hydration starts when the script is there, and has to wait for data too.
async function visitServerRendered({snapshot}) {
  await wait(1500);
  await snapshot('streaming', {hasScreenshot: false});
  await wait(9000);
  await snapshot('hydrated');
}

async function visitServerRenderedForm(visit) {
  const {page, snapshot} = visit;
  // The page suspends for 6 seconds on the client.
  await wait(9000);
  await snapshot('hydrated');
  await page.locator('input').last().pressSequentially('typed');
  await snapshot('typed');
  for (const text of ['Click Here', 'Dark theme', 'Page 2', 'Page 1']) {
    await page.locator('a', {hasText: text}).click(ACTION_OPTIONS);
    await wait(500);
    await snapshot(`clicked ${text}`);
  }
}

// What's animated right now, for example
// "::view-transition-old(root) fade-out".
function getAnimations(page) {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter(({effect}) => effect.pseudoElement?.includes('view-transition'))
      .map(({animationName, effect, timeline}) => {
        const name =
          animationName ||
          effect
            .getKeyframes()
            .map(keyframe => Object.keys(keyframe).join('+'))
            .join(' ');
        const isGesture = !(timeline instanceof DocumentTimeline);
        return `${effect.pseudoElement} ${name}${isGesture ? ' gesture' : ''}`;
      })
      .sort()
  );
}

async function waitForAnimations({page, log}, name) {
  for (let i = 0; i < 100; i++) {
    await wait(60);
    if ((await getAnimations(page)).length === 0) {
      await wait(60);
      return;
    }
  }
  log(`PAGE ERROR: an animation never finished: ${name}`);
}

// Goes back and forth, swipes, and opens things. Compares what's animated, and
// what's left on the page after it.
async function visitViewTransitions(visit) {
  const {page, snapshot} = visit;
  const session = await page.context().newCDPSession(page);
  const url = page.url();

  async function animate(name, act) {
    await act();
    let animations = [];
    for (let i = 0; i < 150 && animations.length === 0; i++) {
      await wait(20);
      animations = await getAnimations(page);
    }
    // They don't all start in the same moment.
    await wait(50);
    animations = await getAnimations(page);
    await waitForAnimations(visit, name);
    await snapshot(name, {details: animations.join('\n')});
  }

  // Swipes over a part of the page. A distance of 1 is its whole width, and
  // negative is to the left.
  async function swipe(name, index, distance, whileHeld) {
    const area = await page.evaluate(i => {
      const recognizers = [...document.querySelectorAll('div')].filter(
        element => element.style.scrollSnapType !== ''
      );
      const {x, y, width, height} = recognizers[i].getBoundingClientRect();
      return {x: x + width / 2, y: y + Math.min(height / 2, 120), width};
    }, index);
    const startX = area.x - Math.sign(distance) * area.width * 0.4;
    const touch = (type, touchPoints) =>
      session.send('Input.dispatchTouchEvent', {type, touchPoints});

    await touch('touchStart', [{x: startX, y: area.y}]);
    for (let i = 1; i <= 12; i++) {
      const x = startX + (distance * area.width * i) / 12;
      await touch('touchMove', [{x, y: area.y}]);
      await wait(16);
    }
    await wait(500);
    let animations = await getAnimations(page);
    if (whileHeld !== undefined) {
      await whileHeld();
      await wait(400);
      animations = [...animations, 'then', ...(await getAnimations(page))];
    }
    await touch('touchEnd', []);
    await wait(900);
    await waitForAnimations(visit, name);
    await snapshot(name, {details: animations.join('\n')});
  }

  const navigate = () => page.locator('button', {hasText: 'Goto'}).click();
  const countUp = () => page.evaluate(() => window.runTimers());

  await wait(2600);
  await waitForAnimations(visit, 'loaded');
  await snapshot('loaded');
  await animate('go to B', navigate);
  await animate('go to A', navigate);
  await countUp();
  await wait(200);
  await snapshot('counted');
  await animate('go back in the browser', () => page.goBack());

  await page.goto(url);
  await wait(2600);
  await waitForAnimations(visit, 'loaded');
  await swipe('swipe to B', 0, -0.75);
  await swipe('swipe to A', 0, 0.75);
  await swipe('cancel a swipe', 0, -0.25);
  await swipe('update during a swipe', 0, -0.75, countUp);
  await swipe('swipe to A again', 0, 0.75);
  await animate('open a post', () => page.locator('.feed-item').nth(1).click());
  await animate('close a post', () => page.locator('.back-button').click());
  await swipe('swipe to a post', 1, -0.75);
  await swipe('swipe from a post', 1, 0.75);
  await animate('open a modal', async () => {
    await page.locator('button', {hasText: 'Show Modal'}).click();
    // It opens after 2 seconds.
    await wait(2000);
  });
  await animate('go to B with a modal', navigate);

  // Doesn't wait for the animations in between.
  await navigate();
  await wait(80);
  await navigate();
  await wait(80);
  await navigate();
  await wait(1500);
  await waitForAnimations(visit, 'navigate quickly');
  await snapshot('navigate quickly');
}

module.exports = {
  visitDOMFixture,
  visitOwnerStacks,
  visitServerRendered,
  visitServerRenderedForm,
  visitThrottle,
  visitViewTransitions,
};

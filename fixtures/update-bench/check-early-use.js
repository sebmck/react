'use strict';

/**
 * Checks what happens if someone uses a page while it loads and hydrates, in real browsers
 * and with their real mouse and keyboard.
 *
 *   node check-early-use.js <React today> <build> [first seed] [last seed]
 *
 *   BROWSER=chromium,firefox,webkit  Which browsers to use. The default is Chromium.
 *   ONLY=steps,cut,race              Which of the checks below. The default is all.
 *   SHOW=10                          Print this many differences of each kind, not only 1.
 *   VERBOSE=1                        Print everything that happened in each page.
 *
 * The page has buttons, fields, a form, and boundaries whose HTML comes later. One more
 * boundary has its HTML right away, but waits for its code. A seed decides in which order
 * all of that arrives, and when someone moves the mouse, clicks, types or presses Tab.
 *
 * - steps: After each thing that arrives, React does everything it can before the person
 *          does something. So both builds have to call the same handlers in the same order.
 * - cut:   The build starts in the middle of the HTML. React today would throw the page
 *          away, so there it starts when the HTML is complete. Until then, no handler can
 *          be called in either of them, so all of it has to be the same again.
 * - race:  Nobody waits for anything. That's different each time, so this only checks what
 *          always has to be true: what someone typed stays and the app knows it, nothing is
 *          called twice, and React keeps all elements. It also counts which events of the
 *          browser reached no handler, because their element wasn't hydrated yet.
 *
 * Make the first build with SERVER=1. It exits with 1 if something is wrong or different.
 */

const http = require('http');
const vm = require('vm');
const {diff} = require('jest-diff');
const {findBuilds, bundleWithBuild, launchBrowser} = require('./builds');
const {createRandom} = require('./src/compare-runs');

const PAGES_AT_ONCE = Number(process.env.PAGES || 6);
const SHOW = Number(process.env.SHOW || 1);
const wait = time => new Promise(resolve => setTimeout(resolve, time));

const FIELDS = ['text', 'area', 'form-field', 'outer-text', 'inner-text'];
const BUTTONS = ['first', 'check', 'last', 'form-send', 'lazy-counter'];
BUTTONS.push('outer-counter', 'inner-counter', 'other-counter', 'link');
FIELDS.push('lazy-text', 'other-text');
const PLACES = [
  ...FIELDS,
  ...BUTTONS,
  'outer',
  'lazy',
  'outer-fallback',
  'nav',
];
PLACES.push('other-fallback', 'inner-fallback', 'form', 'other-slot');

function createPlan(kind, seed, browserName) {
  const random = createRandom(seed);
  const pick = list => list[random(list.length)];
  const createAction = () => {
    const number = random(10);
    if (number < 4) {
      return {what: 'move', id: pick(PLACES)};
    }
    if (number < 6) {
      return {what: 'click', id: pick(BUTTONS)};
    }
    if (number < 8) {
      return {what: 'type', id: pick(FIELDS), text: pick(['a', 'bc', 'def'])};
    }
    return {
      what: 'press',
      key: pick(['Tab', 'Tab', 'Shift+Tab', 'Enter', 'x']),
    };
  };
  const order = pick([
    ['outer', 'inner', 'other'],
    ['outer', 'other', 'inner'],
    ['other', 'outer', 'inner'],
  ]);
  const isCut = kind === 'cut' || (kind === 'race' && random(2) === 0);
  const arrivals = isCut ? ['cut', 'start', 'shell'] : ['shell', 'start'];
  // The rest comes in any order.
  const later = order.map((_, i) => 'part ' + (i + 1));
  later.splice(random(later.length + 1), 0, 'lazy');
  arrivals.push(...later, 'end');
  return {
    // The server tells browsers not to show an incomplete document, and only Firefox does.
    isDocument: random(3) === 0 && (!isCut || browserName === 'firefox'),
    isTransition: random(2) === 0,
    order,
    cutAt: isCut ? random(97) / 100 : null,
    steps: arrivals.map(arrival => ({
      arrival,
      actions: Array.from({length: random(4)}, createAction),
      pause: random(60),
    })),
  };
}

// Runs before everything else in the page.
function installLog() {
  window.problems = [];
  window.calls = [];
  window.events = [];
  window.lastActivity = performance.now();
  const indexes = new WeakMap();
  const types =
    'pointerdown mousedown mouseup click mouseover mouseout focusin focusout';
  for (const type of (types + ' keydown input change submit').split(' ')) {
    window.addEventListener(
      type,
      event => {
        window.lastActivity = performance.now();
        indexes.set(event, window.events.length);
        const {id, value, type: kind} = event.target;
        window.events.push({
          type,
          id: id || event.target.localName || 'document',
          // React sends an event again if its element wasn't hydrated yet.
          isReplayed: !event.isTrusted,
          time: Math.round(performance.now()),
          value: kind === 'checkbox' ? String(event.target.checked) : value,
        });
      },
      true
    );
  }
  window.logCall = (name, id, {nativeEvent}) => {
    window.lastActivity = performance.now();
    window.calls.push({name, id, index: indexes.get(nativeEvent)});
  };
  new MutationObserver(() => {
    window.lastActivity = performance.now();
  }).observe(document, {childList: true, subtree: true, characterData: true});
  // If the form isn't hydrated yet, this would leave the page.
  window.addEventListener('submit', event => event.preventDefault());
  window.addEventListener('error', event => {
    window.problems.push('thrown ' + event.message);
  });
}

const readPage = page =>
  page.evaluate(() => ({
    startedAt: window.startedAt ?? Infinity,
    calls: window.calls.splice(0),
    // The calls have their index in the whole list.
    events: window.events.slice(),
    problems: window.problems.splice(0),
    focus: document.activeElement?.id || document.activeElement?.localName,
    fields: Object.fromEntries(
      Array.from(document.querySelectorAll('[data-state]'), element => [
        element.id,
        [
          element.type === 'checkbox' ? String(element.checked) : element.value,
          element.getAttribute('data-state'),
        ],
      ])
    ),
    buttons: Array.from(
      document.querySelectorAll('button'),
      button => button.textContent
    ),
    fallbacks: document.querySelectorAll('i').length,
    created: Array.from(
      document.querySelectorAll('main, nav, button, input, textarea, section'),
      element => (element.hasAttribute('data-server') ? null : element.id)
    ).filter(id => id !== null),
  }));

// Playwright's waitForFunction() sometimes never ends in WebKit while a page still loads.
async function waitUntil(page, isTrue, argument) {
  const start = Date.now();
  while (!(await page.evaluate(isTrue, argument))) {
    if (Date.now() - start > 15000) {
      throw new Error('It took too long until ' + isTrue);
    }
    await wait(20);
  }
}

async function settle(page, time = 350) {
  // Events of the mouse can take a frame or two.
  await wait(100);
  await waitUntil(
    page,
    quiet => performance.now() - window.lastActivity > quiet,
    time
  );
}

async function act(page, action) {
  if (action.what === 'press') {
    await page.keyboard.press(action.key);
    return;
  }
  const point = await page.evaluate(id => {
    const element = document.getElementById(id);
    const box = element && element.getBoundingClientRect();
    return box && box.width > 0
      ? {x: box.x + Math.min(box.width / 2, 20), y: box.y + box.height / 2}
      : null;
  }, action.id);
  if (point === null) {
    return;
  }
  await page.mouse.move(point.x, point.y);
  if (action.what !== 'move') {
    await page.mouse.down();
    await page.mouse.up();
  }
  if (action.what === 'type') {
    await page.keyboard.type(action.text);
  }
}

// The browser needed so long that React may not have waited for the rest of the HTML.
const TOO_SLOW = new Error('It was too slow.');
const NOT_FINISHED = 'it took longer than a minute';
const MAX_TRIES = Number(process.env.TRIES || 5);

async function usePage({page, url, plan, kind, isReference, send}) {
  await page.addInitScript(installLog);
  const loaded = page.goto(url, {waitUntil: 'commit'});
  const isRace = kind === 'race';
  const results = [];
  let cutTime = Infinity;
  for (const {arrival, actions, pause} of plan.steps) {
    page.lastStep = arrival;
    // Fizz shows boundaries at most every 300 ms. But if nothing arrives for 3 seconds in
    // the middle of the page, React doesn't wait for the rest of it anymore.
    const quiet = kind === 'cut' && arrival === 'start' ? 100 : 350;
    if (arrival === 'cut') {
      cutTime = Date.now();
    } else if (arrival === 'shell' && Date.now() - cutTime > 2500) {
      throw TOO_SLOW;
    }
    if (arrival === 'start') {
      if (!(isReference && kind === 'cut')) {
        await waitUntil(page, () => window.startReact !== undefined);
        await page.evaluate(() => window.startReact());
      }
    } else if (arrival === 'lazy') {
      await page.evaluate(() => window.finishLoading('lazy'));
    } else {
      send(arrival);
      await loaded;
      if (!isRace && arrival !== 'end') {
        await waitUntil(
          page,
          name =>
            name === 'cut'
              ? document.querySelector('main') !== null
              : window.arrived?.includes(name),
          arrival
        );
      }
      if (arrival === 'shell' && isReference && kind === 'cut') {
        await waitUntil(page, () => window.startReact !== undefined);
        await page.evaluate(() => window.startReact());
      }
    }
    if (isRace) {
      await wait(pause);
    } else {
      await settle(page, quiet);
    }
    for (const action of actions) {
      await act(page, action);
      if (!isRace) {
        await wait(30);
      }
    }
    if (!isRace) {
      await settle(page, quiet);
      results.push({arrival, actions, ...(await readPage(page))});
    }
  }
  if (isRace) {
    await page.waitForLoadState('load');
    await settle(page);
    results.push({
      arrival: 'everything',
      actions: [],
      ...(await readPage(page)),
    });
  }
  return results;
}

function describeCall({name, id, index}, events) {
  const {type, id: target, isReplayed} = events[index];
  // It depends on the browser whether these come before or after React starts.
  const how = isReplayed && type !== 'mouseover' ? 'replayed ' : '';
  return `${name} ${id}, for ${how}${type} on ${target}`;
}

function describeStep(step, kind) {
  return [
    ...step.calls
      // React today misses these if the mouse comes from what isn't hydrated. So this only
      // checks that nothing is entered twice, see findMistakes.
      .filter(({name}) => name !== 'onMouseEnter' && name !== 'onMouseLeave')
      .filter(
        // With `cut`, React today starts later, and can't know what happened before.
        ({index}) =>
          kind !== 'cut' ||
          !step.events[index].isReplayed ||
          /input|change|click/.test(step.events[index].type)
      )
      .map(call => describeCall(call, step.events)),
    `focus: ${step.focus}`,
    ...Object.entries(step.fields).map(
      ([id, [value, state]]) => `${id}: "${value}", the app has "${state}"`
    ),
    ...step.buttons,
    ...step.problems.map(problem => 'PROBLEM ' + problem),
    ...step.created.map(id => 'NOT FROM THE SERVER ' + id),
    `fallbacks: ${step.fallbacks}`,
  ];
}

// If someone clicks a checkbox before it's hydrated, React today doesn't call `onChange`
// and changes it back. The build calls it and keeps it, a decision in BRANCH.md.
const isCheckboxReplayed = steps =>
  steps[steps.length - 1].events.some(
    ({type, id, isReplayed}) => type === 'click' && id === 'check' && isReplayed
  );

// What's wrong without comparing it with another build.
function findMistakes(steps) {
  const mistakes = [];
  const last = steps[steps.length - 1];
  const calls = steps.flatMap(step => step.calls);
  const seen = new Set();
  for (const call of calls) {
    const key = `${call.name} ${call.id} ${call.index}`;
    if (seen.has(key)) {
      mistakes.push(`called twice: ${describeCall(call, last.events)}`);
    }
    seen.add(key);
  }
  const entered = new Set();
  for (const {name, id} of calls) {
    if (name === 'onMouseEnter') {
      if (entered.has(id)) {
        mistakes.push('entered again without leaving');
      }
      entered.add(id);
    } else if (name === 'onMouseLeave') {
      // It can be missing, because React doesn't know what the mouse was over before.
      entered.delete(id);
    }
  }
  for (const step of steps) {
    mistakes.push(...step.problems.map(problem => 'problem: ' + problem));
  }
  if (last.created.length > 0) {
    mistakes.push('React replaced elements from the server');
  }
  for (const [id, [value, state]] of Object.entries(last.fields)) {
    // To replay the click of a checkbox, React sends another one, which changes it back
    // and forth. So that only goes by what the person did.
    const typed = last.events.findLast(
      ({type, isReplayed, id: target}, i, events) =>
        type === 'input' &&
        target === id &&
        !isReplayed &&
        !events[i - 1].isReplayed
    );
    if (typed !== undefined && typed.value !== value) {
      mistakes.push(`lost what was typed: ${id}`);
    }
    if (value !== state) {
      mistakes.push(`the app doesn't know what was typed: ${id}`);
    }
  }
  if (last.fallbacks > 0) {
    mistakes.push('still shows a fallback');
  }
  return new Set(mistakes);
}

// Everything that happened to the field that a mistake is about.
function describeField({events, fields, startedAt}, mistake) {
  const id = mistake.match(/typed: (.*)/)?.[1];
  if (id === undefined) {
    return [];
  }
  const [value, state] = fields[id];
  return [
    `React started after ${Math.round(startedAt)} ms`,
    ...events
      .filter(event => event.id === id && /input|change|click/.test(event.type))
      .map(
        ({type, time, isReplayed, value: next}) =>
          `${time} ms: ${isReplayed ? 'replayed ' : ''}${type}, "${next}"`
      ),
    `now "${value}", the app has "${state}"`,
  ];
}

// How many events of the browser had a handler on their element, and how many of those
// were called.
const HANDLERS = {
  mousedown: 'onMouseDown',
  click: 'onClick',
  mouseover: 'onMouseOver',
  focusin: 'onFocus',
  keydown: 'onKeyDown',
  input: 'onInput',
  submit: 'onSubmit',
};
function countReached(steps, totals) {
  const {events} = steps[steps.length - 1];
  const calls = steps.flatMap(step => step.calls);
  events.forEach(({type, id, isReplayed}, index) => {
    const name = HANDLERS[type];
    if (name === undefined || !PLACES.includes(id) || id.endsWith('back')) {
      return;
    }
    totals[type] ??= {events: 0, reached: 0, replayed: 0};
    totals[type].events += isReplayed ? 0 : 1;
    if (calls.some(call => call.index === index && call.name === name)) {
      totals[type][isReplayed ? 'replayed' : 'reached']++;
    }
  });
}

async function loadServer(build) {
  const file = await bundleWithBuild(build, 'src/used-page-server.js', {
    format: 'cjs',
    platform: 'node',
  });
  const module = {exports: {}};
  vm.runInThisContext(`(function (module, exports, require) {${file.text}\n})`)(
    module,
    module.exports,
    require
  );
  return module.exports.render;
}

async function getChunks(render, plan, client) {
  const parts = (await render(plan.isDocument, plan.order)).map(part =>
    // What React creates on the client doesn't have this.
    part.replace(
      /<(main|nav|button|input|textarea|section)\b/g,
      '<$1 data-server=""'
    )
  );
  const arrived = name =>
    `<script>(window.arrived ??= []).push('${name}')</script>`;
  const {isDocument, isTransition} = plan;
  const start =
    `<script>window.options = ${JSON.stringify({isDocument, isTransition})}` +
    // It's in the page, because some browsers load files late while the HTML still arrives.
    `</script><script>${client}</script>`;
  let shell = parts[0];
  if (isDocument) {
    shell = shell.replace('<head>', () => '<head>' + start);
  } else {
    shell = `<!DOCTYPE html><html><head>${start}</head><body><div id="root">${shell}</div>`;
  }
  const chunks = {};
  // Scripts say that something has arrived. React skips those that it doesn't know.
  if (plan.cutAt !== null) {
    const begin = shell.indexOf('<main') + 1;
    const end = shell.indexOf('</main>');
    // Before a tag, so that a script can come after it.
    const cut = shell.indexOf('<', begin + (end - begin) * plan.cutAt);
    chunks.cut = shell.slice(0, cut);
    chunks.shell = shell.slice(cut) + arrived('shell');
  } else {
    chunks.shell = shell + arrived('shell');
  }
  parts.slice(1).forEach((part, i) => {
    chunks['part ' + (i + 1)] = part + arrived('part ' + (i + 1));
  });
  chunks.end = isDocument ? '' : '</body></html>';
  return chunks;
}

function printDifference(name, lines) {
  console.log(`    ${name}`);
  console.log(lines.map(line => '      ' + line).join('\n'));
}

async function main() {
  const args = process.argv.slice(2);
  const builds = findBuilds(args.slice(0, 2));
  if (builds.length !== 2) {
    console.error(
      'Usage: node check-early-use.js <React today> <build> [first seed] [last seed]'
    );
    process.exit(2);
  }
  const [first, last] = [Number(args[2] || 1), Number(args[3] || 40)];
  const kinds = (process.env.ONLY || 'steps,cut,race').split(',');
  const render = await loadServer(builds[0]);
  const clients = [];
  for (const build of builds) {
    const {text} = await bundleWithBuild(build, 'src/used-page-client.js');
    clients.push(
      text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
    );
  }

  // What to call when a browser asks for the page with this path.
  const pages = new Map();
  const server = http.createServer((request, response) => {
    const connect = pages.get(request.url);
    if (connect === undefined) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.socket.setNoDelay(true);
    connect(response);
  });
  await new Promise(resolve => server.listen(0, resolve));
  const origin = `http://localhost:${server.address().port}`;

  let didFail = false;
  for (const browserName of (process.env.BROWSER || 'chromium').split(',')) {
    const browser = await launchBrowser(browserName);
    const run = async (kind, seed, buildIndex) => {
      const plan = createPlan(kind, seed, browserName);
      const chunks = await getChunks(render, plan, clients[buildIndex]);
      const path = `/${kind}-${seed}-${buildIndex}`;
      const {promise, resolve} = Promise.withResolvers();
      pages.set(path, resolve);
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      try {
        const running = usePage({
          page,
          url: origin + path,
          plan,
          kind,
          isReference: buildIndex === 0,
          send: async name => {
            const response = await promise;
            response.write(chunks[name] || ' ');
            if (name === 'end') {
              response.end();
            }
          },
        });
        // The mouse has no timeout of its own.
        running.catch(() => {});
        return await Promise.race([
          running,
          wait(60000).then(() => {
            throw new Error(NOT_FINISHED);
          }),
        ]);
      } catch (error) {
        return [
          {error: `after "${page.lastStep}": ${error.message.split('\n')[0]}`},
        ];
      } finally {
        await context.close();
      }
    };

    for (const kind of kinds) {
      const totals = [{}, {}];
      const problems = new Map();
      const addProblem = (name, lines) => {
        const list = problems.get(name) ?? [];
        problems.set(name, list);
        list.push(lines);
      };
      let sameCount = 0;
      let slowCount = 0;
      let repeatedCount = 0;
      let repeatedInBuildCount = 0;
      const slowSeeds = [];
      let checkboxCount = 0;
      let seed = first;
      const work = async () => {
        while (seed <= last) {
          const current = seed++;
          const runBoth = () =>
            Promise.all([run(kind, current, 0), run(kind, current, 1)]);
          let runs = await runBoth();
          const hasFailed = [false, false];
          // WebKit sometimes hangs when the mouse moves on a page that still loads, with any build.
          // If React hangs, it does each time.
          for (
            let tries = 1;
            tries < MAX_TRIES &&
            runs.some(
              ([{error}]) =>
                error?.includes(NOT_FINISHED) ||
                error?.includes(TOO_SLOW.message)
            );
            tries++
          ) {
            runs.forEach(([{error}], i) => {
              hasFailed[i] ||= error !== undefined;
            });
            runs = await runBoth();
          }
          if (hasFailed[0] || hasFailed[1]) {
            repeatedCount++;
            repeatedInBuildCount += hasFailed[0] ? 0 : 1;
          }
          if (runs.some(([step]) => step.error?.includes(TOO_SLOW.message))) {
            slowCount++;
            slowSeeds.push(current);
            continue;
          }
          const failed = runs.findIndex(([step]) => step.error !== undefined);
          if (failed !== -1) {
            addProblem(`the page didn't finish in ${builds[failed].name}`, [
              `seed ${current}: ${runs[failed][0].error}`,
            ]);
            continue;
          }
          runs.forEach((steps, i) => {
            countReached(steps, totals[i]);
            const finished = steps[steps.length - 1];
            for (const mistake of findMistakes(steps)) {
              addProblem(
                `${i === 0 ? 'React today' : 'the build'}: ${mistake}`,
                [`seed ${current}`, ...describeField(finished, mistake)]
              );
            }
          });
          if (kind === 'race') {
            continue;
          }
          const [a, b] = runs;
          const isKnown = runs.some(isCheckboxReplayed);
          checkboxCount += isKnown ? 1 : 0;
          const describe = step =>
            describeStep(step, kind).filter(
              line => !isKnown || !/\bcheck\b/.test(line)
            );
          const index = a.findIndex(
            (step, i) => describe(step).join() !== describe(b[i]).join()
          );
          if (process.env.VERBOSE) {
            a.forEach((step, i) => {
              console.log(`${kind} ${current}, ${step.arrival}`, step.actions);
              console.log(describeStep(step, kind), describeStep(b[i], kind));
            });
          }
          if (index === -1) {
            sameCount++;
            continue;
          }
          const linesA = describe(a[index]);
          const linesB = describe(b[index]);
          // Two pages with the same difference in other elements are one kind.
          const changed = [
            ...linesA
              .filter(line => !linesB.includes(line))
              .map(line => '- ' + line),
            ...linesB
              .filter(line => !linesA.includes(line))
              .map(line => '+ ' + line),
          ];
          const names = new Set(
            changed.map(line => line.split(' ').slice(0, 2).join(' '))
          );
          addProblem(
            `different after "${a[index].arrival}": ` +
              ([...names].sort().join(', ') || 'the order'),
            [
              `seed ${current}: ${JSON.stringify(a[index].actions)}`,
              ...diff(linesA.join('\n'), linesB.join('\n'), {
                contextLines: 1,
                expand: false,
                omitAnnotationLines: true,
              }).split('\n'),
            ]
          );
        }
      };
      await Promise.all(Array.from({length: PAGES_AT_ONCE}, work));

      console.log(
        `${browserName}, ${kind}: ${last - first + 1} pages` +
          (kind === 'race' ? '' : `, ${sameCount} the same`) +
          (checkboxCount > 0
            ? `, ${checkboxCount} compared without the checkbox`
            : '') +
          (slowCount > 0
            ? `, ${slowCount} skipped because of a slow browser`
            : '') +
          (repeatedCount > 0
            ? `, ${repeatedCount} needed more than one try, ` +
              `${repeatedInBuildCount} of them only with our build`
            : '')
      );
      if (slowSeeds.length > 0) {
        console.log(`  skipped seeds: ${slowSeeds.join(', ')}`);
      }
      for (const type in totals[0]) {
        const [a, b] = totals.map(
          total =>
            `${total[type]?.reached} of ${total[type]?.events}` +
            ` and ${total[type]?.replayed} replayed`
        );
        console.log(`  ${type} reached its handler: ${a}, ${b}`);
      }
      for (const [name, list] of [...problems].sort()) {
        if (!name.startsWith('React today')) {
          didFail = true;
        }
        console.log(`  ${list.length}x ${name}`);
        list.slice(0, SHOW).forEach(lines => printDifference('', lines));
      }
    }
    await browser.close();
  }
  server.close();
  process.exit(didFail ? 1 : 0);
}

main();

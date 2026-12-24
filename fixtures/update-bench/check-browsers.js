'use strict';

/**
 * Checks that builds of React behave the same in a real browser, for what jsdom doesn't
 * have: the focus, the selection, the mouse, touch, media, scrolling, view transitions,
 * and HTML that streams in while someone uses the page.
 *
 *   node check-browsers.js <build> [more builds]
 *
 *   BROWSER=chromium,firefox,webkit  Which browsers to use. The default is Chromium.
 *   ONLY=focus,media                 Only cases with one of these in their name.
 *   SERVER=<build>                   A build with react-dom/server for Node. Without it,
 *                                    the cases for hydration are skipped.
 *   VERBOSE=1                        Print what happened, also if it's the same.
 *
 * It compares each build with the first one, so that has to be React today. It exits with
 * 1 if one is different. check-forms.js does the same for form fields.
 */

const http = require('http');
const {bundleWithBuild, findBuilds, launchBrowser} = require('./builds');

const ATTEMPTS = 6;

const readLog = page => page.evaluate(() => window.log.splice(0));
const settle = (page, ms = 80) => page.waitForTimeout(ms);
const update = (page, name, value) =>
  page.evaluate(([key, next]) => window.set[key](next), [name, value]);

const readFocus = page =>
  page.evaluate(() => {
    const {activeElement: element} = document;
    return [element.id, element.selectionStart, element.selectionEnd].join(' ');
  });

async function checkFocus(page) {
  const results = [];
  const step = async (name, ...args) => {
    await update(page, ...args);
    results.push([name, await readFocus(page), await readLog(page)]);
  };
  await page.click('#c');
  await page.evaluate(() => document.activeElement.setSelectionRange(1, 3));
  await readLog(page);
  await step('update', 'count', 1);
  await step('reverse', 'keys', ['e', 'd', 'c', 'b', 'a']);
  await step('to the front', 'keys', ['c', 'e', 'd', 'b', 'a']);
  await step('to the end', 'keys', ['e', 'd', 'b', 'a', 'c']);
  await step('add before', 'keys', ['x', 'y', 'e', 'd', 'b', 'a', 'c']);
  await step('remove others', 'keys', ['c']);
  await step('add around', 'keys', ['a', 'c', 'b']);
  await step('remove', 'keys', ['a', 'b']);
  await page.click('#a');
  await page.keyboard.type('!');
  await step('type and swap', 'keys', ['b', 'a']);
  results.push(await page.inputValue('#a'));
  return results;
}

async function useStream(page) {
  await page.waitForSelector('#early');
  await page.fill('#early', 'typed');
  await page.click('#counter');
  await page.waitForSelector('#late');
  await page.click('#late');
  await page.waitForFunction(() => window.isHydrated);
  await settle(page, 200);
  await page.click('#counter');
  await page.click('#late');
  return page.evaluate(() => ({
    log: window.log,
    // The scripts that stream in, and IDs, can be different.
    html: document
      .getElementById('app')
      .innerHTML.replace(/<!--.*?-->/g, '')
      .replace(/<(script|template).*?<\/\1>/g, ''),
    early: document.getElementById('early').value,
    isSameNode: document.getElementById('early') === window.earlyNode,
  }));
}

// [name, what a person does, options]
const checks = [
  ['focusInList', checkFocus],
  ['focusInRows', checkFocus],
  [
    'selectionInText',
    async page => {
      const read = () =>
        page.evaluate(() => {
          const it = document.getSelection();
          return `${it.anchorNode?.data} ${it.anchorOffset} ${it.focusOffset} ${it}`;
        });
      const results = [];
      await page.evaluate(() => {
        const text = document.getElementById('b').firstChild;
        document.getSelection().setBaseAndExtent(text, 2, text, 6);
      });
      for (const args of [
        ['count', 1],
        ['keys', ['b', 'a', 'c']],
        ['keys', ['a', 'c', 'b']],
        ['keys', ['b']],
      ]) {
        await update(page, ...args);
        results.push(await read());
      }
      await page.click('#editable');
      await page.keyboard.type('123');
      await update(page, 'keys', ['c', 'b']);
      await page.keyboard.type('456');
      results.push(await page.textContent('#editable'), await read());
      await page.click('#textarea');
      await page.evaluate(() => document.activeElement.setSelectionRange(2, 9));
      await update(page, 'keys', ['a', 'c', 'b']);
      await settle(page);
      results.push(await readFocus(page), await readLog(page));
      return results;
    },
  ],
  [
    'mouse',
    async page => {
      const results = [];
      const move = async (...at) => {
        await page.mouse.move(...at);
        await settle(page, 40);
        results.push(await readLog(page));
      };
      await move(400, 500);
      await move(60, 35);
      await move(60, 60);
      await move(60, 90);
      await update(page, 'shown', false);
      await settle(page);
      results.push(await readLog(page));
      await move(62, 95);
      await move(40, 320);
      await move(400, 500);
      return results;
    },
  ],
  [
    'disabledButtons',
    async page => {
      const results = [];
      for (const y of [15, 35, 70, 110, 150, 110, 70, 20]) {
        await page.mouse.move(50, y, {steps: 3});
        await settle(page, 40);
        results.push(`${y}: ${await readLog(page)}`);
      }
      return results;
    },
  ],
  [
    'touch',
    async page => {
      await page.tap('#button');
      await settle(page);
      return readLog(page);
    },
    {context: {hasTouch: true}},
  ],
  [
    'textEvents',
    async page => {
      const results = [];
      for (const id of ['#input', '#editable']) {
        await page.click(id);
        await page.keyboard.type('aB');
        await page.keyboard.press('Backspace');
        await page.keyboard.insertText('日本');
        // Not even the drivers can compose text here, except in Chromium.
        await page.evaluate(selector => {
          const element = document.querySelector(selector);
          for (const type of ['start', 'update', 'end']) {
            element.dispatchEvent(
              new CompositionEvent(`composition${type}`, {
                bubbles: true,
                data: 'に',
              })
            );
          }
        }, id);
        await settle(page);
        results.push(await readLog(page));
      }
      return results;
    },
  ],
  [
    'otherEvents',
    async page => {
      const results = [];
      const read = async ms => {
        await settle(page, ms);
        // How many scroll events there are depends on the timing.
        results.push([...new Set(await readLog(page))]);
      };
      await page.evaluate(() => (scroller.scrollTop = 100));
      await read(400);
      await page.click('#summary');
      await read();
      await page.click('#menu', {button: 'right'});
      await page.keyboard.press('Escape');
      await page.click('#menu', {button: 'middle'});
      await page.dblclick('#menu');
      await read();
      await page.evaluate(() => dialog.showModal());
      results.push(await page.evaluate(() => document.activeElement.id));
      await page.keyboard.press('Escape');
      await read();
      await page.evaluate(() => {
        animated.style.cssText = 'opacity: 0; transition: opacity 20ms';
        animated.offsetTop;
        animated.style.opacity = 1;
      });
      await read(200);
      return results;
    },
  ],
  [
    'media',
    async page => {
      await page.evaluate(async () => {
        await video.play();
        window.nodes = [video, iframe, iframe.contentWindow];
        iframe.contentWindow.marker = 1;
      });
      await settle(page, 200);
      await readLog(page);
      const results = [];
      for (const args of [
        ['count', 1],
        ['keys', ['x', 'a', 'video', 'iframe', 'c', 'y']],
        ['keys', ['c', 'a', 'video', 'b', 'iframe']],
        ['keys', ['iframe', 'video']],
      ]) {
        await update(page, ...args);
        await settle(page, 250);
        results.push([
          await readLog(page),
          await page.evaluate(() => ({
            sameNodes: window.nodes[0] === video && window.nodes[1] === iframe,
            sameFrame: iframe.contentWindow.marker === 1,
            paused: video.paused,
          })),
        ]);
      }
      return results;
    },
  ],
  [
    'activity',
    async page => {
      await page.fill('#kept', 'typed');
      await page.evaluate(() => (child.scrollTop = 30));
      const results = [];
      for (const args of [
        ['count', 1],
        ['mode', 'hidden'],
        ['count', 2],
        ['mode', 'visible'],
      ]) {
        await update(page, ...args);
        await settle(page);
        results.push([
          await readLog(page),
          await readFocus(page),
          await page.evaluate(() => [
            getComputedStyle(child).display,
            child.scrollTop,
            kept.value,
            child.textContent,
          ]),
        ]);
      }
      return results;
    },
  ],
  [
    'suspense',
    async page => {
      await page.fill('#kept', 'typed');
      const read = () =>
        page.evaluate(() => [
          document.activeElement.id,
          getComputedStyle(kept).display,
          kept.value,
          document.getElementById('root').innerHTML,
        ]);
      await page.evaluate(() => window.suspend());
      await settle(page);
      const results = [await read()];
      await page.evaluate(() => window.finish());
      await settle(page, 500);
      results.push(await read());
      return results;
    },
  ],
  [
    'viewTransition',
    async page => {
      const results = [
        await page.evaluate(() => typeof document.startViewTransition),
      ];
      for (const args of [
        ['keysInTransition', ['b', 'a']],
        ['keysInTransition', ['a', 'c']],
        ['largeInTransition', true],
      ]) {
        await update(page, ...args);
        await settle(page, 700);
        results.push([
          (await readLog(page)).sort(),
          await page.evaluate(() => document.getElementById('root').innerHTML),
        ]);
      }
      return results;
    },
  ],
  [
    'layout',
    async page => {
      await update(page, 'count', 3);
      await update(page, 'count', 4);
      return [
        await readLog(page),
        await page.evaluate(() => document.getElementById('root').innerHTML),
      ];
    },
  ],
  [
    'selectWithMouseUp',
    async page => {
      const box = await page.locator('#list').boundingBox();
      const results = [];
      for (const part of [0.5, 0.85, 0.15]) {
        await page.mouse.click(box.x + 8, box.y + box.height * part);
        await settle(page);
        results.push([
          await page.textContent('#value'),
          await page.inputValue('#list'),
        ]);
      }
      await page.keyboard.press('ArrowDown');
      await settle(page);
      results.push(await page.textContent('#value'));
      return results;
    },
  ],
  [
    'movedIframe',
    async page => {
      await settle(page, 200);
      const results = [await readLog(page)];
      for (const keys of [
        ['x', 'y', 'frame'],
        ['frame', 'x', 'y'],
        ['y', 'x', 'frame'],
      ]) {
        await update(page, 'keys', keys);
        await settle(page, 250);
        results.push(await readLog(page));
      }
      return results;
    },
  ],
  [
    'rowsInPortals',
    async page => {
      const results = [];
      const read = async () => {
        await settle(page);
        results.push([
          await readLog(page),
          await page.evaluate(() => {
            const inside = window.frame.contentDocument;
            window.known ??= new Map();
            return [...inside.querySelectorAll('li, input, i')]
              .concat([...document.querySelectorAll('#svg *')])
              .map(node => {
                if (!window.known.has(node)) {
                  window.known.set(node, window.known.size);
                }
                const namespace = node.namespaceURI.split('/').pop();
                const {width} = node.getBoundingClientRect();
                return `${window.known.get(node)} ${node.localName} ${node.id} ${namespace} ${node.ownerDocument === inside} ${width > 0}`;
              });
          }),
          await page.evaluate(() => [
            window.frame.contentDocument.body.textContent,
            window.frame.contentDocument.activeElement.id,
            window.frame.contentDocument.getElementById('input-a')?.value,
          ]),
        ]);
      };
      await read();
      const input = page.frameLocator('#frame').locator('#input-a');
      await input.click();
      await input.fill('typed');
      for (const keys of [
        ['a', 'b', 'c', 'd'],
        ['x', 'a', 'b', 'c', 'd'],
        ['x', 'a', 'y', 'd'],
        ['d', 'y', 'a', 'x'],
        ['a', 'z'],
        [],
        ['a', 'b'],
      ]) {
        await update(page, 'keys', keys);
        await read();
      }
      await page.click('#shape-b circle');
      await page.frameLocator('#frame').locator('#row-b i').click();
      await read();
      return results;
    },
  ],
  [
    'removedIframe',
    async page => {
      const results = [];
      const read = async name => {
        await settle(page, 250);
        results.push([
          name,
          await readLog(page),
          await page.evaluate(() => [
            window.inside.body.textContent,
            window.inside.querySelectorAll('input').length,
            window.inside.querySelector('select')?.value,
          ]),
        ]);
      };
      await settle(page);
      await page.frameLocator('#frame').locator('#input-b').click();
      await page.evaluate(() => {
        window.inside.activeElement.setSelectionRange(0, 1);
      });
      await update(page, 'insideKeys', ['b', 'a']);
      await read('before');
      await page.evaluate(() => frame.remove());
      await read('removed');
      await update(page, 'insideKeys', ['c', 'b', 'a']);
      await read('update');
      await update(page, 'insideKeysInTransition', ['a', 'c']);
      await read('transition');
      await page.evaluate(() => window.unmountInside());
      await read('unmount');
      return results;
    },
  ],
  ['stream', useStream, {isStream: true}],
];

// Sends HTML in parts like a server, and the client in the middle of it.
async function startServer(serverBuild, builds) {
  const {text} = await bundleWithBuild(serverBuild, 'src/browser-stream.js', {
    platform: 'node',
    format: 'cjs',
  });
  const serverModule = {exports: {}};
  new Function('module', 'exports', 'require', text)(
    serverModule,
    serverModule.exports,
    require
  );
  const clients = [];
  for (const build of builds) {
    clients.push(
      (await bundleWithBuild(build, 'src/browser-stream-client.js')).text
    );
  }
  const server = http.createServer((request, response) => {
    const [, kind, index] = request.url.split('/');
    if (kind === 'client') {
      response.setHeader('Content-Type', 'text/javascript');
      // It hydrates between the first and the last part.
      setTimeout(() => response.end(clients[index]), 250);
    } else if (kind === 'page') {
      serverModule.exports.sendPage(response, `/client/${index}`);
    } else {
      response.end();
    }
  });
  await new Promise(resolve => server.listen(0, resolve));
  return server;
}

async function runCheck(browser, build, index, server, check) {
  const [name, act, options = {}] = check;
  const context = await browser.newContext(options.context);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    if (options.isStream) {
      await page.goto(
        `http://localhost:${server.address().port}/page/${index}`,
        {
          waitUntil: 'commit',
        }
      );
    } else {
      await page.goto(
        'data:text/html,<!doctype html><body><div id="root"></div></body>'
      );
      await page.addScriptTag({content: build.script});
      await page.evaluate(it => window.mount(it), name);
    }
    let result;
    try {
      result = await act(page);
    } catch (error) {
      result = String(error).split('\n')[0];
    }
    return JSON.stringify([result, errors], null, 1);
  } finally {
    await context.close();
  }
}

async function main() {
  const builds = findBuilds(process.argv.slice(2), {allowFastBuilds: true});
  if (builds.length === 0) {
    console.error('Usage: node check-browsers.js <build> [more builds]');
    process.exit(2);
  }
  for (const build of builds) {
    build.script = (await bundleWithBuild(build, 'src/browser-app.js')).text;
  }
  const server = process.env.SERVER
    ? await startServer(
        findBuilds([process.env.SERVER], {allowFastBuilds: true})[0],
        builds
      )
    : null;
  const only = process.env.ONLY ? process.env.ONLY.split(',') : [''];

  for (const name of (process.env.BROWSER || 'chromium').split(',')) {
    let repeatedCount = 0;
    const browser = await launchBrowser(name);
    if (browser === null) {
      console.log(`${name} isn't installed.`);
      continue;
    }
    console.log(`\n${name} ${browser.version()}`);
    for (const check of checks) {
      const [title, , options] = check;
      if (
        !only.some(part => title.includes(part)) ||
        (options?.isStream && server === null)
      ) {
        continue;
      }
      // On a busy machine, a scroll or an animation can take longer than usual. So a
      // difference only counts if it's there every time.
      const results = [];
      let isRepeated = false;
      for (let i = 0; i < builds.length; i++) {
        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
          results[i] = await runCheck(browser, builds[i], i, server, check);
          if (results[i] === results[0]) {
            break;
          }
          isRepeated = true;
          if (attempt % 2 === 1) {
            results[0] = await runCheck(browser, builds[0], 0, server, check);
          }
        }
      }
      const different = results.filter(it => it !== results[0]);
      repeatedCount += isRepeated && different.length === 0 ? 1 : 0;
      console.log(
        title.padEnd(24) + (different.length === 0 ? 'same' : 'different')
      );
      if (process.env.VERBOSE || different.length > 0) {
        new Set(results).forEach(result => {
          const names = builds.filter((_, i) => results[i] === result);
          console.log(`  ${names.map(build => build.name).join(', ')}:`);
          console.log(`    ${result.replace(/\n\s*/g, ' ')}`);
        });
      }
      if (different.length > 0) {
        process.exitCode = 1;
      }
    }
    if (repeatedCount > 0) {
      console.log(`${repeatedCount} needed more than one try`);
    }
    await browser.close();
  }
  server?.close();
}

module.exports = {checks};

// scorecard-checks.js only wants to know how many there are.
if (require.main === module) {
  main();
}

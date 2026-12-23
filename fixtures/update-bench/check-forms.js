'use strict';

/**
 * Checks form fields in real browsers, because jsdom doesn't behave like one.
 *
 *   node check-forms.js <build> [more builds]
 *
 *   BROWSER=chromium,firefox,webkit  Which browsers to use. The default is
 *                                    Chromium only.
 *   ONLY=reset,number                Only cases with one of these in their name.
 *   SERVER=<build>                   A build with react-dom/server. Without it,
 *                                    the cases for hydration are skipped.
 *   VERBOSE=1                        Print what was on the page and in the state.
 *
 * It types, clicks and composes text with real input, and then compares what's on
 * the page with what a person would expect. Each row is one case, and each column
 * is one build. It exits with 1 if the last build fails a case that another one
 * passes.
 */

const {findBuilds, bundleWithBuild, launchBrowser} = require('./builds');

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// What the fields show now, by id.
function readFields(page) {
  return page.evaluate(() => {
    const fields = {};
    for (const field of document.querySelectorAll('input,select,textarea')) {
      if (field.id !== '') {
        fields[field.id] =
          field.type === 'checkbox' || field.type === 'radio'
            ? field.checked
            : field.multiple
              ? Array.from(field.selectedOptions, option => option.value).join()
              : field.value;
      }
    }
    return fields;
  });
}
const readLog = page => page.evaluate(() => window.log.splice(0));
const readStates = page => page.evaluate(() => window.states);
// On a Mac, the Home key only moves the cursor in Chromium.
const goToStart = page =>
  page.keyboard.press(
    page.context().browser().browserType().name() !== 'chromium' &&
      process.platform === 'darwin'
      ? 'Meta+ArrowLeft'
      : 'Home'
  );
const settle = page => page.waitForTimeout(60);

// Browsers don't always free something the first time.
async function isFormInMemory(page) {
  for (let i = 0; i < 5; i++) {
    await settle(page);
    await page.requestGC();
    if (await page.evaluate(() => window.form.deref() === undefined)) {
      return false;
    }
  }
  return true;
}

async function fillAll(page) {
  await page.click('#text');
  await page.keyboard.type('hi');
  await page.click('#number');
  await page.keyboard.type('12');
  await page.click('#textarea');
  await page.keyboard.type('hey');
  await page.click('#checkbox');
  await page.click('#radio-b');
  await page.selectOption('#select', 'b');
  await page.selectOption('#multiple', ['b', 'c']);
}
const FILLED = {
  text: 'hi',
  number: '12',
  textarea: 'hey',
  checkbox: true,
  'radio-a': false,
  'radio-b': true,
  'radio-c': false,
  select: 'b',
  multiple: 'b,c',
};

// Composes text like an input method, for example for Japanese. Only Chromium has a way
// to do that from outside. For the others, this fires the same events in the order in
// which that browser does. If someone else writes to the field, a browser ends the
// composition and starts another one after the text, so this does too.
async function compose(page, steps, result) {
  const name = page.context().browser().browserType().name();
  if (name === 'chromium') {
    const client = await page.context().newCDPSession(page);
    for (const text of steps) {
      await client.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
      await settle(page);
    }
    await client.send('Input.insertText', {text: result});
    await settle(page);
    return;
  }
  await page.evaluate(
    async ([texts, isFirefox]) => {
      const field = document.activeElement;
      const {set} = Object.getOwnPropertyDescriptor(
        field.constructor.prototype,
        'value'
      );
      const fire = (Type, eventType, options) =>
        field.dispatchEvent(new Type(eventType, {bubbles: true, ...options}));
      let before = field.value;
      let shown = before;
      fire(CompositionEvent, 'compositionstart');
      for (let i = 0; i < texts.length; i++) {
        const isLast = i === texts.length - 1;
        if (field.value !== shown) {
          before = field.value;
          fire(CompositionEvent, 'compositionend');
          fire(CompositionEvent, 'compositionstart');
        }
        shown = before + texts[i];
        set.call(field, shown);
        fire(CompositionEvent, 'compositionupdate', {data: texts[i]});
        if (isLast && isFirefox) {
          fire(CompositionEvent, 'compositionend', {data: texts[i]});
        }
        fire(InputEvent, 'input', {
          data: texts[i],
          isComposing: !(isLast && isFirefox),
        });
        if (isLast && !isFirefox) {
          fire(CompositionEvent, 'compositionend', {data: texts[i]});
        }
        await new Promise(resolve => setTimeout(resolve, 60));
      }
    },
    [[...steps, result], name === 'firefox']
  );
}

const type = async (page, selector, text) => {
  await page.click(selector);
  await page.keyboard.type(text, {delay: 5});
  await settle(page);
};

// [name, issue, what a person does, what should be there, options]
const checks = [
  ...['resetByAction', 'resetByButton', 'resetByHandler'].map(app => [
    app,
    app === 'resetByAction' ? '#31695 #30580' : '#31695 #11674',
    async page => {
      await fillAll(page);
      await page.click('#submit, #reset, #handler');
      await settle(page);
      return readFields(page);
    },
    FILLED,
  ]),
  [
    'resetWithNewState',
    '#31695',
    async page => {
      await page.click('#reset');
      await settle(page);
      return readFields(page);
    },
    {checkbox: true, select: 'c'},
  ],
  [
    'newDefaults',
    '#21025',
    async page => {
      const read = () =>
        page.evaluate(() =>
          ['text', 'select', 'multiple'].map(
            id => document.getElementById(id).value
          )
        );
      const results = [];
      await page.fill('#text', 'b');
      await page.selectOption('#select', 'b');
      await page.selectOption('#multiple', 'b');
      await page.click('#save');
      await settle(page);
      results.push(await read());
      await page.click('#change');
      await page.click('#back');
      await settle(page);
      results.push(await read());
      return results;
    },
    [
      ['b', 'b', 'b'],
      ['c', 'c', 'c'],
    ],
  ],
  [
    'resetUncontrolled',
    '#19078',
    async page => {
      const act = async () => {
        await page.click('#checkbox');
        await page.click('#r1');
        await type(page, '#text', 'a');
      };
      await act();
      await page.click('#reset');
      await act();
      return readLog(page);
    },
    [
      'checkbox=true',
      'r1=true',
      'text=a',
      'checkbox=true',
      'r1=true',
      'text=a',
    ],
  ],
  [
    'preventDefaultAndChange',
    '#9023',
    async page => {
      await page.click('#checkbox');
      await settle(page);
      return [await readFields(page), await readLog(page)];
    },
    [{checkbox: false}, []],
  ],
  [
    'preventDefaultAndSet',
    '#27128',
    async page => {
      const result = [];
      for (let i = 0; i < 3; i++) {
        await page.click('#checkbox');
        await settle(page);
        result.push((await readFields(page)).checkbox);
      }
      return result;
    },
    [true, false, true],
  ],
  [
    'parentClick',
    '',
    async page => {
      await page.click('#checkbox');
      await page.click('#radio-b');
      await settle(page);
      return [await readFields(page), await readLog(page)];
    },
    [
      {checkbox: true, 'radio-a': false, 'radio-b': true, 'radio-c': false},
      ['checkbox=true', 'radio=b'],
    ],
  ],
  [
    'nativeClickListener',
    '#21094 #25282',
    async page => {
      await page.click('#checkbox');
      await page.click('#radio-b');
      await settle(page);
      return readFields(page);
    },
    {checkbox: true, 'radio-a': false, 'radio-b': true},
  ],
  [
    'nativeInputListener',
    '#13424',
    async page => {
      await type(page, '#text', 'abc');
      await type(page, '#textarea', 'abc');
      return readFields(page);
    },
    {text: 'abc', textarea: 'abc'},
  ],
  [
    'nativeChangeListener',
    '#13424',
    async page => {
      await page.selectOption('#select', 'b');
      await settle(page);
      return readFields(page);
    },
    {select: 'b'},
  ],
  [
    'parentRendersFirst',
    '#31358',
    async page => {
      await type(page, '#text', 'abc');
      await page.click('#checkbox');
      await page.click('#radio-b');
      await settle(page);
      return [await readFields(page), await readLog(page)];
    },
    [
      {
        text: 'abc',
        checkbox: true,
        'radio-a': false,
        'radio-b': true,
        'radio-c': false,
      },
      ['text=a', 'text=ab', 'text=abc', 'checkbox=true', 'radio=b'],
    ],
  ],
  [
    'ignoredRadios',
    '#19860',
    async page => {
      const result = [];
      await page.focus('#radio-a');
      for (let i = 0; i < 7; i++) {
        await page.keyboard.press('ArrowDown');
        await settle(page);
        const fields = await readFields(page);
        result.push(Object.values(fields).join());
      }
      return result;
    },
    Array(7).fill('true,false,false'),
  ],
  [
    'uppercaseRadios',
    '#38163',
    async page => {
      await page.click('#radio-b');
      await settle(page);
      return readFields(page);
    },
    {'radio-a': true, 'radio-b': false, 'radio-c': false},
  ],
  [
    'number',
    '#17609',
    async page => {
      // What's displayed can't be read while it isn't a number, but typing one
      // more digit shows if it was still there.
      const result = [];
      await type(page, '#number', '12.');
      await page.evaluate(() => document.activeElement.blur());
      await type(page, '#number', '');
      await page.keyboard.press('End');
      await page.keyboard.type('5');
      result.push((await readFields(page)).number);
      return result;
    },
    ['12.5'],
  ],
  ...['number', 'numberDefault'].map(app => [
    app,
    '#11877 with a comma as separator',
    async page => {
      await page.click('#number');
      await page.keyboard.press('End');
      await page.keyboard.type('2.', {delay: 20});
      await settle(page);
      await page.keyboard.press('Backspace');
      await page.keyboard.type('5');
      return (await readFields(page)).number;
    },
    app === 'number' ? '25' : '125',
    {locale: 'fi-FI'},
  ]),
  [
    'number',
    '#13499',
    async page => {
      await type(page, '#number', 'e');
      return (await readLog(page)).length;
    },
    1,
  ],
  [
    'numberParsed',
    '#9402 #13651',
    async page => {
      await page.click('#number');
      await page.keyboard.press('End');
      await page.keyboard.type('5');
      await page.evaluate(() => document.activeElement.blur());
      await settle(page);
      return (await readFields(page)).number;
    },
    '5',
  ],
  [
    'numberIgnored',
    '#13651',
    async page => {
      await page.click('#number');
      await goToStart(page);
      await page.keyboard.type('0');
      await settle(page);
      return (await readFields(page)).number;
    },
    '3',
  ],
  [
    'numberStep',
    '#12334',
    async page => {
      await page.click('#number');
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type('50');
      await page.keyboard.press('ArrowUp');
      await settle(page);
      return (await readFields(page)).number;
    },
    '55',
  ],
  [
    'email',
    '#11881',
    async page => {
      await type(page, '#email', 'a b  ');
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press('Backspace');
      }
      await page.keyboard.type('x');
      await settle(page);
      return (await readFields(page)).email;
    },
    'x',
  ],
  [
    'email',
    'spaces at the end stay',
    async page => {
      await type(page, '#email', 'a  ');
      await page.keyboard.type('b');
      await settle(page);
      return (await readFields(page)).email;
    },
    'a  b',
  ],
  [
    'text',
    'cursor in the middle',
    async page => {
      await page.click('#text');
      await goToStart(page);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.type('XYZ', {delay: 10});
      return (await readFields(page)).text;
    },
    'aXYZbcd',
  ],
  [
    'upperInMiddle',
    'cursor in the middle, and the text is changed',
    async page => {
      await page.click('#text');
      await goToStart(page);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.type('xyz', {delay: 10});
      return (await readFields(page)).text;
    },
    'AXYZBCD',
  ],
  [
    'textAsync',
    'cursor in the middle, and the state is set later',
    async page => {
      await page.click('#text');
      await goToStart(page);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.type('XYZ', {delay: 30});
      await settle(page);
      return (await readFields(page)).text;
    },
    'aXYZbcd',
  ],
  [
    'compositionPlain',
    '',
    async page => {
      await page.click('#text');
      await compose(
        page,
        ['n', 'に', 'にh', 'にほ', 'にほn', 'にほん'],
        '日本'
      );
      return [await readFields(page), await readStates(page)];
    },
    [{text: '日本'}, {text: '日本'}],
  ],
  [
    'compositionShort',
    'composing text that gets shortened',
    async page => {
      await page.click('#text');
      await compose(
        page,
        ['か', 'かん', 'かんじ', 'かんじで', 'かんじです'],
        '漢字です'
      );
      return [await readFields(page), await readStates(page)];
    },
    [{text: '漢字で'}, {text: '漢字で'}],
  ],
  [
    'compositionReplace',
    'composing text that gets changed',
    async page => {
      await page.click('#text');
      await compose(page, ['n', 'に', 'にh', 'にほ', 'にほん'], '日本に');
      return [await readFields(page), await readStates(page)];
    },
    [{text: '日本ニ'}, {text: '日本ニ'}],
  ],
  [
    'upper',
    'composing a word like Android, uppercase',
    async page => {
      await page.click('#text');
      await compose(page, ['h', 'he', 'hel', 'hell', 'hello'], 'hello');
      return [await readFields(page), await readStates(page)];
    },
    [{text: 'HELLO'}, {text: 'HELLO'}],
  ],
  [
    'compositionLater',
    'composing text, and the state is set later',
    async page => {
      await page.click('#text');
      await compose(page, ['h', 'he', 'hel', 'hell', 'hello'], 'hello');
      await settle(page);
      return [await readFields(page), await readStates(page)];
    },
    [{text: 'HELLO'}, {text: 'HELLO'}],
  ],
  [
    'compositionIgnored',
    'composing text that is refused',
    async page => {
      await page.click('#text');
      await compose(page, ['n', 'に'], '二');
      return [await readFields(page), await readStates(page)];
    },
    [{text: ''}, {text: ''}],
  ],
  [
    'undo',
    '#17494',
    async page => {
      await type(page, '#first', 'a');
      await type(page, '#second', 'a');
      await page.keyboard.press('ControlOrMeta+Z');
      await page.keyboard.press('ControlOrMeta+Z');
      await settle(page);
      return readFields(page);
    },
    {first: '', second: '', third: ''},
  ],
  [
    'undo',
    '#8514',
    async page => {
      await type(page, '#third', 'abcd');
      await page.keyboard.press('ControlOrMeta+Z');
      await settle(page);
      return (await readFields(page)).third;
    },
    '',
  ],
  ...['lateOptions', 'suspendedOptions'].map(app => [
    app,
    'options that are added later',
    async page => {
      await page.evaluate(() => window.showOptions(['a', 'b', 'c']));
      await settle(page);
      return readFields(page);
    },
    {select: 'b'},
  ]),
  [
    'submitDefaultValue',
    '#14785',
    page => page.evaluate(() => document.querySelector('#submit').value),
    'Save',
  ],
  [
    'minLength',
    '#20161',
    async page => {
      await type(page, '#text', 'abc');
      await page.click('#toggle');
      return page.evaluate(
        () => document.querySelector('#text').validity.valid
      );
    },
    false,
  ],
  [
    'removedForm',
    'is still in memory while another field stays',
    async page => {
      await page.evaluate(() => {
        window.form = new WeakRef(document.querySelector('form'));
        window.closeForm();
        // React and the browser can still know what they changed last.
        window.update();
        window.update();
      });
      return isFormInMemory(page);
    },
    false,
  ],
  [
    'removedForm',
    'is still in memory, and its field had the focus',
    async page => {
      // After typing, Firefox itself keeps the field.
      await page.focus('form input');
      await page.evaluate(() => {
        window.form = new WeakRef(document.querySelector('form'));
        window.closeForm();
        // React and the browser can still know what they changed last.
        window.update();
        window.update();
      });
      return isFormInMemory(page);
    },
    false,
  ],
  [
    'removedWhileComposing',
    'is still in memory',
    async page => {
      await page.focus('#text');
      await page.evaluate(() => {
        const field = document.getElementById('text');
        field.dispatchEvent(
          new CompositionEvent('compositionstart', {bubbles: true})
        );
        // React waits with this until the text is composed.
        window.changeText();
        window.valueWhileComposing = field.value;
        window.form = new WeakRef(field.form);
        window.closeForm();
        // React and the browser can still know what they changed last.
        window.update();
        window.update();
      });
      return [
        await page.evaluate(() => window.valueWhileComposing),
        await isFormInMemory(page),
      ];
    },
    ['a', false],
  ],
  [
    'removedForm',
    'is still in memory, and someone clicked on it',
    async page => {
      await page.click('form input');
      await page.evaluate(() => {
        window.form = new WeakRef(document.querySelector('form'));
        window.closeForm();
        // React and the browser can still know what they changed last.
        window.update();
        window.update();
      });
      return isFormInMemory(page);
    },
    false,
  ],
  [
    'fieldNamedReset',
    '#38043',
    async page => {
      await type(page, '#text', 'new');
      await page.click('#submit');
      await settle(page);
      return [await readFields(page), await readLog(page)];
    },
    [{text: 'old'}, ['action', 'method=string:get']],
  ],
  [
    'fieldNamedNodeName',
    '#6284',
    async page => {
      await page.click('#submit');
      return readLog(page);
    },
    ['submit'],
  ],
  [
    'frameWithForm',
    'is still in memory after its <body> was removed',
    async page => {
      await settle(page);
      await page.evaluate(() => window.openForm());
      await settle(page);
      await page.evaluate(() => {
        window.closeBody();
        window.update();
        window.update();
      });
      // React also knows the target of the last event.
      await page.hover('p');
      return isFormInMemory(page);
    },
    false,
  ],
  [
    'frameWithForm',
    'is still in memory after the frame was removed',
    async page => {
      await settle(page);
      await page.evaluate(() => window.openForm());
      await settle(page);
      await page.evaluate(() => {
        window.closeFrame();
        window.update();
        window.update();
      });
      // React also knows the target of the last event.
      await page.hover('p');
      return isFormInMemory(page);
    },
    false,
  ],
  [
    'replacedSubmitter',
    '#38183',
    async page => {
      await page.click('#submit');
      await settle(page);
      return readLog(page);
    },
    ['action [["message","Initial"]]'],
  ],
  [
    'selectFocus',
    '#6951',
    async page => {
      await page.click('#multiple option[value=b]');
      await settle(page);
      return readFields(page);
    },
    {multiple: 'b'},
  ],
  [
    'defaultCheckedUpdate',
    '#13876',
    async page => {
      await page.click('#toggle');
      return readFields(page);
    },
    {checkbox: false},
  ],
  [
    'movedFields',
    'the caret stays in the input if its value changes and it moves',
    page =>
      page.evaluate(() => {
        const field = document.querySelector('#input');
        field.focus();
        field.setSelectionRange(1, 3);
        window.move();
        return [
          document.activeElement === field,
          field.selectionStart,
          field.selectionEnd,
        ];
      }),
    [true, 1, 3],
  ],
  [
    'movedFields',
    'the caret stays in the textarea if its value changes and it moves',
    page =>
      page.evaluate(() => {
        const field = document.querySelector('#textarea');
        field.focus();
        field.setSelectionRange(1, 3);
        window.move();
        return [
          document.activeElement === field,
          field.selectionStart,
          field.selectionEnd,
        ];
      }),
    [true, 1, 3],
  ],
  [
    'rangeWithSteps',
    'WebKit moves it, but no person changed it',
    async page => {
      await page.click('#toggle');
      await settle(page);
      return page.evaluate(() => {
        const range = document.querySelector('#range');
        range.dispatchEvent(new Event('input', {bubbles: true}));
        return range.title;
      });
    },
    '0',
  ],
  ...['movedEditor', 'movedEditorDuringWrite'].map(app => [
    app,
    app === 'movedEditor'
      ? 'the selection stays, also if it goes backwards'
      : 'backward selection set during a write',
    page =>
      page.evaluate(() => {
        const editor = document.querySelector('#editor');
        const selection = document.getSelection();
        function select() {
          editor.focus();
          selection.setBaseAndExtent(
            editor.lastChild,
            4,
            editor.firstChild.firstChild,
            1
          );
        }
        const toggle = document.querySelector('#toggleFocus');
        if (toggle === null) {
          select();
        } else {
          // A field and a text node have changed. Move focus in a setter
          // before React edits the selected text and moves the editor.
          const {set} = Object.getOwnPropertyDescriptor(toggle, 'checked');
          Object.defineProperty(toggle, 'checked', {
            set(value) {
              set.call(this, value);
              select();
            },
          });
        }
        window.move();
        return [
          document.activeElement === editor,
          selection.anchorNode.nodeValue,
          selection.anchorOffset,
          selection.focusNode.nodeValue,
          selection.focusOffset,
        ];
      }),
    [true, ' tw', 3, 'one', 1],
  ]),
  [
    'movedEditor',
    'the selection of a person in a shadow root stays',
    async page => {
      await page.evaluate(() =>
        window.mountInShadowRoot('movedEditor').querySelector('#editor').focus()
      );
      // With real keys. Chromium tells the document about a selection in a shadow root
      // only if a script made it.
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('Shift+ArrowRight');
      }
      await page.evaluate(() => window.move());
      await page.keyboard.type('Z');
      const text = await page.evaluate(
        () =>
          document.querySelector('#root').shadowRoot.querySelector('#editor')
            .textContent
      );
      // Firefox also removes the space.
      return text.replace(' ', '');
    },
    'Ztw',
  ],
  [
    'hydrated',
    '#10657 #21801',
    async page => {
      await fillAll(page);
      await type(page, '#uncontrolled', 'y');
      await page.evaluate(() => window.hydrate('hydrated'));
      await settle(page);
      await settle(page);
      const {'radio-a': a, 'radio-b': b, ...fields} = await readFields(page);
      const states = await readStates(page);
      return [
        {...fields, a, b},
        {...states, multiple: states.multiple.join()},
        (await readLog(page)).includes('uncontrolled=xy'),
      ];
    },
    [
      {
        text: 'hi',
        number: '12',
        textarea: 'hey',
        checkbox: true,
        'radio-c': false,
        select: 'b',
        multiple: 'b,c',
        uncontrolled: 'xy',
        a: false,
        b: true,
      },
      {
        text: 'hi',
        number: '12',
        textarea: 'hey',
        checkbox: true,
        radio: 'b',
        select: 'b',
        multiple: 'b,c',
      },
      true,
    ],
    {hydrate: true},
  ],
];

// With a space, also after a long one. Otherwise the scorecard doesn't see the row.
const padTitle = title => `${title} `.padEnd(63);

async function main() {
  const builds = findBuilds(process.argv.slice(2), {allowFastBuilds: true});
  if (builds.length === 0) {
    console.error('Usage: node check-forms.js <build> [more builds]');
    process.exit(2);
  }
  const only = process.env.ONLY ? process.env.ONLY.split(',') : [''];
  let server = null;
  if (process.env.SERVER) {
    const [build] = findBuilds([process.env.SERVER], {allowFastBuilds: true});
    const {text} = await bundleWithBuild(build, 'src/forms-server.js', {
      platform: 'node',
      format: 'cjs',
    });
    const serverModule = {exports: {}};
    // The cases write their state to the window.
    new Function('module', 'require', 'window', text)(
      serverModule,
      require,
      {}
    );
    server = serverModule.exports;
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/forms-app.js')).text);
  }

  let gotWorse = false;
  for (const name of (process.env.BROWSER || 'chromium').split(',')) {
    const browser = await launchBrowser(name);
    if (browser === null) {
      console.log(`${name} isn't installed.`);
      continue;
    }
    console.log(
      `\n${name} ${browser.version()}`.padEnd(64) +
        builds.map(build => build.name.padEnd(12)).join('')
    );
    for (const [app, issue, act, expected, options = {}] of checks) {
      const title = `${app} ${issue}`;
      if (
        !only.some(part => title.includes(part)) ||
        (options.hydrate && server === null)
      ) {
        continue;
      }
      const results = [];
      for (const script of scripts) {
        const context = await browser.newContext({locale: options.locale});
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', error => errors.push(String(error)));
        await page.setContent('<body><div id="root"></div></body>');
        if (options.hydrate) {
          await page.evaluate(html => {
            document.getElementById('root').innerHTML = html;
          }, server.renderToHTML(app));
        }
        await page.addScriptTag({content: script});
        if (!options.hydrate) {
          await page.evaluate(it => window.mount(it), app);
        }
        let actual;
        try {
          actual = await act(page);
        } catch (error) {
          actual = String(error).split('\n')[0];
        }
        const passed = isSame(actual, expected) && errors.length === 0;
        results.push(passed);
        if (process.env.VERBOSE && !passed) {
          console.log('   ', JSON.stringify(actual), errors.join('; '));
        }
        await context.close();
      }
      if (!results[results.length - 1] && results.includes(true)) {
        gotWorse = true;
      }
      console.log(
        padTitle(title) +
          results.map(it => (it ? 'yes' : 'no').padEnd(12)).join('')
      );
    }
    await browser.close();
  }
  process.exit(gotWorse ? 1 : 0);
}

module.exports = {checks, padTitle};

// scorecard-checks.js only wants to know how many there are.
if (require.main === module) {
  main();
}

'use strict';

/**
 * Checks that two builds of React do the same with props and events.
 *
 * It makes up random elements with random props, updates them, and sends them
 * events, with both builds. After every step it compares:
 *
 * - the DOM, and what form controls say about themselves
 * - which listeners ran, in which order, and what was in their event
 * - errors, and how often a value was turned into a string
 * - with DEV=1, the warnings
 *
 * How to run it
 *
 *   yarn compare-props <build a> <build b> [first seed] [last seed]
 *
 *   See the README for how to make the builds.
 *
 *   A seed is one element with its updates and events, and it's always the same
 *   one. The default is seeds 1 to 3000.
 *
 *   SHOW=10     Print the first 10 differences, instead of 3.
 *   VERBOSE=1   Print every step of the second build.
 *   DEV=1       Use development builds. Make them with DEV=1 for this.
 *   DECISIONS=<folder>   Differences that are on purpose, see compare-apps.js. What one of
 *               these builds explains is only counted.
 *
 *   It exits with 1 if anything was different.
 *
 * What it can't check
 *
 *   - Bugs that both builds have.
 *   - Anything jsdom doesn't have, like layout, and events that a browser sends
 *     by itself.
 *   - Hydration, and updates that are interrupted. compare-hydration and
 *     compare-apps do that, but with only a few kinds of props.
 *   - The order of warnings. It only finds one that's missing, extra or different.
 */

// This comes from the root of the repository.
const {JSDOM} = require('jsdom');
const {findBuilds, bundleWithBuild} = require('./builds');
const {loadDecisions} = require('./src/compare-runs');
const {createRandom} = require('./src/compare-runs');

const IS_DEV = process.env.DEV === '1';
const UPDATES = 5;
const EVENTS_PER_UPDATE = 6;

const split = text => text.trim().split(/\s+/);

// What's in one of these lists more than once is more likely.
const TAGS = split(`
  input input input input textarea textarea select select option button form label
  progress div span a p li ol table th td col img video audio source track iframe
  object embed link meta br hr details dialog script style noscript title svg path
  use image math mi font-face my-element my-element
`);

const MEDIA_TAGS = split('img video audio');

const PROPS = split(`
  children children dangerouslySetInnerHTML innerHTML innerText textContent
  className className style style id title dir role ref is
  value value value defaultValue defaultValue checked checked checked
  defaultChecked selected name name type type type disabled disabled multiple muted
  readOnly required min max step cols rows size span rowSpan start width height
  src srcSet href data action formAction xlinkHref
  formEncType formMethod formTarget encType method target
  suppressContentEditableWarning suppressHydrationWarning autoFocus
  contentEditable spellCheck draggable autoReverse focusable preserveAlpha
  inert allowFullScreen async autoPlay controls default defer hidden loop open
  disablePictureInPicture formNoValidate noModule noValidate playsInline reversed
  scoped seamless itemScope capture download popover popoverTarget tabIndex viewBox
  xlinkActuate xlinkArcrole xlinkRole xlinkShow xlinkTitle xlinkType
  xmlBase xmlLang xmlSpace xmlnsXlink htmlFor acceptCharset httpEquiv crossOrigin
  strokeWidth fillOpacity clipPath xHeight vAlphabetic glyphOrientationHorizontal
  horizAdvX aria-label aria-hidden data-foo data-on nonce
  unknown camelCase onfoo onUnknown bad"name on o
  itemProp rel media precedence placeholder
  onClick onClick onScroll onScrollEnd onChange onChange onInput onSelect
  onBeforeInput onCompositionStart onCompositionEnd onKeyDown onKeyPress onKeyUp
  onFocus onBlur onMouseEnter onMouseLeave onMouseOver onMouseOut onMouseDown
  onMouseUp onDoubleClick onContextMenu onAuxClick
  onPointerEnter onPointerLeave onPointerDown onPointerMove onPointerOver
  onGotPointerCapture onLostPointerCapture onTouchStart onTouchMove onWheel
  onDrag onDragStart onDrop onCopy onCut onPaste onSubmit onReset onInvalid
  onToggle onBeforeToggle onLoad onError onPlay onAbort onResize onCancel onClose
  onAnimationEnd onTransitionEnd
  onClickCapture onChangeCapture onMouseDownCapture onFocusCapture onScrollCapture
  onSelectCapture onKeyDownCapture
`);

const EVENTS = split(`
  click dblclick auxclick contextmenu mousedown mouseup mousemove mouseover mouseout
  drag dragstart dragend drop pointerdown pointerup pointermove pointerover
  pointerout pointercancel gotpointercapture lostpointercapture
  keydown keyup keypress focusin focusout input input input change change select
  selectionchange compositionstart compositionupdate compositionend textInput
  scroll scrollend wheel touchstart touchmove touchend copy cut paste submit reset
  invalid toggle beforetoggle load error play abort animationend transitionend
  resize cancel close volumechange
`);
const EVENTS_WITHOUT_BUBBLING = split(`
  load error play abort scroll toggle beforetoggle invalid cancel close volumechange
  resize
`);

// Reading these tells whether a form control has the right state.
const DOM_PROPERTIES = split(`
  value defaultValue checked defaultChecked selected defaultSelected multiple muted
  name type size unknown camelCase
`);
const EVENT_FIELDS = split(`
  type eventPhase bubbles defaultPrevented detail button key keyCode charCode which
  data screenX deltaY movementX animationName pointerId newState
`);

// Both builds need their own values that are the same. So these have a function that
// makes one, and a name to print.
const toText = text => ({name: JSON.stringify(text), create: () => text});
const toConstant = value => ({name: String(value), create: () => value});
const toStyle = style => ({
  name: `style ${JSON.stringify(style)}`,
  create: () => (typeof style === 'string' ? style : {...style}),
});
const toHTML = html => ({name: `html ${html}`, create: () => ({__html: html})});
const toOptions = (values, isFirstDisabled) => ({
  name: `options ${values.join(' ')}`,
  create: ({React}) =>
    values.map((value, i) =>
      React.createElement(
        'option',
        isFirstDisabled ? {key: value, value, disabled: i === 0} : {key: value},
        value
      )
    ),
});
const childElement = {
  name: 'child element',
  create: ({React, run}) =>
    React.createElement(
      'i',
      {
        onClick: () => run.log.push('click on the child'),
        onMouseEnter: () => run.log.push('mouse entered the child'),
      },
      'c'
    ),
};
const objectWithText = {
  name: 'object',
  create: ({run}, id) => ({
    toString() {
      run.conversions++;
      return `object${id % 2}`;
    },
  }),
};
const listener = {
  name: 'listener',
  create: ({run, getPriority}, id, prop) =>
    function (event) {
      if (!event?.nativeEvent) {
        run.log.push(`${prop} was called without an event`);
        return;
      }
      run.log.push(
        [
          `${prop} ${id % 3} for ${event.nativeEvent.type}`,
          `at ${event.currentTarget?.nodeName}`,
          `target ${event.target?.nodeName}`,
          `related ${event.relatedTarget?.nodeName}`,
          `prevented ${event.isDefaultPrevented()}`,
          `priority ${getPriority()}`,
          ...EVENT_FIELDS.filter(field => field in event).map(
            field => `${field}=${String(event[field])}`
          ),
        ].join(', ')
      );
      if (id % 5 === 0) {
        event.stopPropagation();
      }
      if (id % 7 === 0) {
        event.preventDefault();
      }
    },
};
const nothing = toConstant(null);
const bigInt = {name: 'bigint', create: () => BigInt(7)};

// These can be the value of any prop.
const UNUSUAL_VALUES = [
  ...[null, undefined, true, false, NaN, 0].map(toConstant),
  bigInt,
  {name: 'symbol', create: () => Symbol.for('test')},
  {name: 'array', create: () => ['q', 'w']},
  toText(''),
  objectWithText,
  listener,
];
const OTHER_VALUES = [
  ...['x', 'y', '', '5', 'true'].map(toText),
  ...[0, 3, -1, 2.5, true, false, null].map(toConstant),
  bigInt,
  objectWithText,
];
const FLAG_VALUES = [
  ...[true, false, true, false, 1, null].map(toConstant),
  ...['', 'x'].map(toText),
];
const URL_VALUES = [
  ...['/a', '/b', '', 'javascript:alert(1)', ' java\nscript:x'].map(toText),
  ...[4, null].map(toConstant),
  listener,
  objectWithText,
];
const FORM_VALUES = [
  ...['a', 'b', 'c', '', '1', '1.0'].map(toText),
  ...[1, 0, true, null].map(toConstant),
  {name: 'array a', create: () => ['a']},
  {name: 'array a b', create: () => ['a', 'b']},
  objectWithText,
];
const VALUES_OF_PROPS = new Map([
  [
    'children',
    [
      ...['text', 'other', ''].map(toText),
      ...[5, null].map(toConstant),
      childElement,
      childElement,
      toOptions(['a', 'b', 'c'], true),
      toOptions(['a', 'b', 'c'], true),
      toOptions(['b', 'a', '1'], false),
    ],
  ],
  [
    'dangerouslySetInnerHTML',
    [
      ...['<b>x</b>', 'y', '', null].map(toHTML),
      ...[null, null, null, undefined].map(toConstant),
    ],
  ],
  [
    'style',
    [
      ...[
        {color: 'red', width: 5, '--x': 3, float: 'left', opacity: 0.5},
        {color: 'blue', width: 0, '--x': null, lineHeight: 2, height: '3px '},
        {width: true, color: '', '--y': 'a', cssFloat: 'right', margin: 4},
        {color: 'red', WebkitLineClamp: 2, float: null, zIndex: '3'},
        'color: red',
      ].map(toStyle),
      nothing,
    ],
  ],
  [
    'type',
    [
      ...split(`
        text checkbox checkbox radio radio number submit reset file hidden range
        email button
      `).map(toText),
      nothing,
    ],
  ],
  ['ref', [nothing]],
  ['is', [nothing, nothing, toText('my-is')]],
  ...['value', 'defaultValue'].map(prop => [prop, FORM_VALUES]),
  ...split('checked defaultChecked selected multiple disabled').map(prop => [
    prop,
    FLAG_VALUES,
  ]),
  ...split('href src data action formAction xlinkHref').map(prop => [
    prop,
    URL_VALUES,
  ]),
]);

function pickValue(random, pick, prop) {
  if (random(12) === 0) {
    return pick(UNUSUAL_VALUES);
  }
  if (/^on[A-Z]/.test(prop)) {
    return listener;
  }
  return pick(VALUES_OF_PROPS.get(prop) || OTHER_VALUES);
}

function describePage(container) {
  const lines = [container.innerHTML];
  for (const element of container.querySelectorAll('*')) {
    const facts = DOM_PROPERTIES.filter(name => name in element).map(
      name => `${name}=${String(element[name])}`
    );
    if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      facts.push(element.namespaceURI);
    }
    for (const attribute of element.attributes) {
      if (attribute.namespaceURI) {
        facts.push(`${attribute.name} in ${attribute.namespaceURI}`);
      }
    }
    if (element.onclick) {
      facts.push('has onclick');
    }
    lines.push(`${element.nodeName}: ${facts.join(', ')}`);
  }
  return lines;
}

function createEvent(window, random, pick, type, container) {
  const options = {
    bubbles: !EVENTS_WITHOUT_BUBBLING.includes(type),
    cancelable: true,
    button: random(6) === 0 ? 2 : 0,
    screenX: random(9),
    relatedTarget: pick([window.document.body, container.firstChild]),
    key: pick(['a', 'Enter', 'Esc']),
    keyCode: pick([65, 13, 229]),
    charCode: pick([97, 13, 0]),
  };
  if (type.startsWith('key')) {
    return new window.KeyboardEvent(type, options);
  }
  if (type.startsWith('focus')) {
    return new window.FocusEvent(type, options);
  }
  if (/click$|^mouse|^drag|^drop$|pointer|^contextmenu$/.test(type)) {
    return new window.MouseEvent(type, {...options, detail: 1});
  }
  if (type === 'wheel') {
    return new window.WheelEvent(type, {...options, deltaY: random(3) * 50});
  }
  const event = new window.Event(type, options);
  if (type === 'textInput') {
    event.data = 'z';
  }
  return event;
}

// Changes the value like a person would, so that React doesn't know about it yet.
function typeInto(target, value) {
  const prototype = target.constructor.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  try {
    setter?.call(target, value);
  } catch {
    // Some elements only take numbers, like <progress>.
  }
}

// Runs one element with all of its updates and events, and returns what happened.
function runElement(version, seed) {
  const {window, React, ReactDOMClient, flushSync, warnings} = version;
  const random = createRandom(seed);
  const pick = list => list[random(list.length)];
  const run = {log: [], errors: [], conversions: 0};
  const tools = {React, run, getPriority: version.getPriority};
  const steps = [];
  const container = window.document.createElement('div');
  window.document.body.appendChild(container);
  const createRoot = () =>
    ReactDOMClient.createRoot(container, {
      onUncaughtError: error => run.errors.push(String(error?.message)),
    });

  const runStep = (callback, getTitle) => {
    run.log = [];
    run.errors = [];
    run.conversions = 0;
    try {
      callback();
    } catch (error) {
      run.errors.push(`thrown: ${error.message}`);
    }
    steps.push({
      title: getTitle(),
      lines: [
        ...run.errors.map(error => `error: ${error}`),
        `values turned into text: ${run.conversions}`,
        ...describePage(container),
        ...run.log,
      ],
      hasError: run.errors.length > 0,
      listeners: run.log.length,
    });
  };

  // This also shows what a parent hears about the events of the element.
  const parentProps = {
    onSubmit(event) {
      run.log.push('onSubmit of the parent');
      event.preventDefault();
    },
  };
  for (const prop of split('onClick onChange onScroll onMouseEnter onFocus')) {
    parentProps[prop] = () => run.log.push(`${prop} of the parent`);
  }

  const tag = pick(TAGS);
  const usualProps = Array.from({length: 2 + random(8)}, () => pick(PROPS));
  let root = createRoot();
  let props = {};
  let lastId = 0;
  for (let update = 0; update <= UPDATES; update++) {
    const changedProps =
      update === 0
        ? usualProps
        : [...usualProps, pick(PROPS), pick(PROPS)].filter(
            () => random(3) === 0
          );
    props = {...props};
    for (const prop of changedProps) {
      if (update > 0 && random(4) === 0) {
        delete props[prop];
      } else {
        let value = pickValue(random, pick, prop);
        if (prop === 'src' && MEDIA_TAGS.includes(tag)) {
          // This branch takes objects for these, like a MediaStream.
          value = pick(URL_VALUES);
        }
        props[prop] = {value, id: lastId++};
      }
    }
    const elementProps = {};
    for (const prop in props) {
      const {value, id} = props[prop];
      elementProps[prop] = value.create(tools, id, prop);
    }
    const names = Object.entries(props).map(
      ([prop, {value}]) => `${prop}: ${value.name}`
    );
    runStep(
      () =>
        flushSync(() =>
          root.render(
            React.createElement(
              'section',
              parentProps,
              React.createElement(tag, elementProps)
            )
          )
        ),
      () => `render <${tag}> with ${names.join(', ')}`
    );
    if (run.errors.length > 0) {
      // This root is empty now.
      root = createRoot();
      continue;
    }

    for (let i = 0; i < EVENTS_PER_UPDATE; i++) {
      const element = container.firstChild?.firstChild;
      if (!element) {
        break;
      }
      const target =
        random(4) === 0 ? element.firstElementChild || element : element;
      if (random(3) === 0 && target.type !== 'file') {
        typeInto(target, pick(['a', 'b', 'typed', '1.0', '']));
      }
      if (random(5) === 0) {
        target.focus?.();
      }
      const type = pick(EVENTS);
      if (type === 'reset' && target.localName !== 'form') {
        // Browsers only send this one to forms.
        continue;
      }
      const event = createEvent(window, random, pick, type, container);
      runStep(
        () => {
          if (event.type.endsWith('over') && event.relatedTarget !== null) {
            // A browser first says that the mouse leaves where it was.
            event.relatedTarget.dispatchEvent(
              new window.MouseEvent(event.type.replace(/over$/, 'out'), {
                bubbles: true,
                relatedTarget: target,
              })
            );
          }
          // Older browsers only send this one to the document, and React without this
          // branch ignores it anywhere else.
          (type === 'selectionchange' ? window.document : target).dispatchEvent(
            event
          );
          flushSync(() => {});
        },
        () =>
          `${type} on <${target.localName}>` +
          (event.defaultPrevented ? ', prevented' : '')
      );
    }
  }
  runStep(
    () => flushSync(() => root.unmount()),
    () => 'unmount'
  );
  container.remove();
  steps.push({
    title: 'the console',
    lines: warnings.splice(0).sort(),
    hasError: false,
    listeners: 0,
  });
  return steps;
}

async function loadVersion(build) {
  const {text} = await bundleWithBuild(build, 'src/compare-props-app.js', {
    define: {
      'process.env.NODE_ENV': IS_DEV ? '"development"' : '"production"',
    },
  });
  const {window, virtualConsole} = new JSDOM('<!doctype html><body></body>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost/',
  });
  const warnings = [];
  const remember =
    level =>
    (...args) => {
      const [text, ...rest] = args.map(arg => arg?.message || String(arg));
      // Whether a name is in the text or comes after it doesn't matter.
      const filled = text.replace(/%[so]/g, () => rest.shift() ?? '');
      const message = [filled, ...rest].join(' ');
      // Stacks have names of files and lines in them.
      warnings.push(`${level}: ${message.replace(/\s*\(?\bat .*/g, '')}`);
    };
  window.console.error = remember('error');
  window.console.warn = remember('warning');
  window.console.info = () => {};
  // What jsdom itself doesn't support isn't interesting.
  virtualConsole.removeAllListeners();
  virtualConsole.on('error', () => {});
  window.addEventListener('error', event => {
    // This has the name of a variable in React, which is different in each build.
    const message = event.message.replace(
      /\S+ is not a function/,
      'a listener is not a function'
    );
    warnings.push(`uncaught: ${message}`);
    event.preventDefault();
  });
  window.eval(text);
  return {...window.version, window, warnings};
}

function printDifference(seed, stepsA, stepsB, index) {
  const lastRender = stepsA
    .slice(0, index + 1)
    .findLast(step => step.title.startsWith('render'));
  console.log(`\nSeed ${seed}, step ${index}: ${stepsA[index].title}`);
  if (lastRender !== stepsA[index]) {
    console.log(`After: ${lastRender.title}`);
  }
  printLines(stepsA[index], stepsB[index]);
  const others = stepsA
    .map((_, i) => i)
    .filter(i => i !== index && !isSameStep(stepsA[i], stepsB[i]));
  console.log(
    `  Also different: ${others.length > 0 ? `steps ${others.join(', ')}` : 'nothing else'}`
  );
  // The scorecard asks for all of it, so that it can tell if it's still the same.
  if (process.env.DIFF_LINES !== undefined) {
    for (const i of others) {
      console.log(`  Step ${i}: ${stepsA[i].title}`);
      printLines(stepsA[i], stepsB[i]);
    }
  }
}

const isSameStep = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function printLines(stepA, stepB) {
  const linesA = [stepA.title, ...stepA.lines];
  const linesB = [stepB?.title, ...(stepB?.lines ?? [])];
  for (let i = 0; i < Math.max(linesA.length, linesB.length); i++) {
    if (linesA[i] !== linesB[i]) {
      console.log(`  a: ${linesA[i] ?? ''}\n  b: ${linesB[i] ?? ''}`);
    }
  }
}

async function main() {
  const [folderA, folderB, first = '1', last = '3000'] = process.argv.slice(2);
  if (folderB === undefined) {
    console.error(
      'Usage: yarn compare-props <build a> <build b> [first seed] [last seed]'
    );
    process.exit(2);
  }
  const [a, b] = await Promise.all(
    findBuilds([folderA, folderB], {allowFastBuilds: true}).map(loadVersion)
  );
  const decisions = await loadDecisions(process.env.DECISIONS, (name, folder) =>
    loadVersion({name, root: folder})
  );
  const explained = new Map();
  const differencesShown = Number(process.env.SHOW || 3);
  let differences = 0;
  let steps = 0;
  let listeners = 0;
  let elementsWithErrors = 0;
  let elements = 0;
  for (let seed = Number(first); seed <= Number(last); seed++) {
    const stepsA = runElement(a, seed);
    const stepsB = runElement(b, seed);
    elements++;
    steps += stepsA.length;
    listeners += stepsA.reduce((sum, step) => sum + step.listeners, 0);
    elementsWithErrors += stepsA.some(step => step.hasError) ? 1 : 0;
    if (process.env.VERBOSE === '1') {
      for (const step of stepsB) {
        console.log([step.title, ...step.lines].join('\n  ') + '\n');
      }
    }
    const isSame = (step, i) => isSameStep(step, stepsB[i]);
    const index = stepsA.findIndex((step, i) => !isSame(step, i));
    if (index !== -1) {
      const decision = decisions.find(version =>
        runElement(version, seed).every(isSame)
      );
      if (decision !== undefined) {
        explained.set(decision.name, [
          ...(explained.get(decision.name) ?? []),
          seed,
        ]);
        continue;
      }
    }
    if (index !== -1 && differences++ < differencesShown) {
      printDifference(seed, stepsA, stepsB, index);
    }
  }
  console.log(`
elements: ${elements}
elements that were different: ${differences}
steps: ${steps}
listeners that ran: ${listeners}
elements that threw an error: ${elementsWithErrors}`);
  for (const [name, seeds] of explained) {
    console.log(`  different because of "${name}": ${seeds.join(', ')}`);
  }
  // Timers in jsdom would keep this running.
  process.exit(differences > 0 ? 1 : 0);
}

main();

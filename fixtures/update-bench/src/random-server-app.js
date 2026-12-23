'use strict';

/**
 * Makes up a random app for the server renderer. The server and the client both render
 * it with `createServerApp`, each with its own React.
 *
 * On the client it can also render a map of the page: `<x-boundary>` with the content and
 * the fallback of a Suspense boundary next to each other, and `<x-error>` where something
 * throws. src/check-server-page.js compares the page of the server with it.
 */

const KINDS = [
  // Kinds that are in here more often are picked more often.
  ...['suspense', 'suspense', 'suspense', 'suspense', 'suspense', 'suspense'],
  ...['suspense', 'suspense', 'suspense', 'suspense', 'suspense', 'suspense'],
  ...['data', 'data', 'data', 'data', 'data', 'data', 'data', 'data', 'data'],
  ...['data', 'data', 'data', 'data', 'text', 'text', 'text', 'texts'],
  ...['host', 'host', 'host', 'function', 'function', 'class', 'memo'],
  ...['fragment', 'array', 'iterable', 'promise', 'lazy', 'lazyElement'],
  ...['suspenseList', 'suspenseList', 'suspenseList', 'provider', 'consumer'],
  ...['id', 'id', 'ids', 'error', 'lateError', 'activity', 'viewTransition'],
  ...['form', 'fields', 'table', 'select', 'svg', 'customElement', 'innerHTML'],
  ...['stylesheet', 'stylesheet', 'stylesheet', 'stylesheet', 'stylesheet'],
  ...['style', 'style', 'script', 'title', 'meta', 'link'],
  ...['preload', 'image', 'large', 'deep', 'deepComponents', 'wide', 'store'],
  ...['nestedRender', 'updateInRender', 'empty', 'forwardRef', 'textarea'],
  // These make several nodes that have to be together.
  ...['nestedArrays', 'nestedArrays', 'waitingFallback', 'waitingFallback'],
  ...['failingProvider', 'failingProvider'],
  ...['anchor', 'pre', 'object', 'attributes', 'attributes', 'attributes'],
  ...['olderClass', 'hooks', 'wrappers', 'contextConsumer'],
];

const TEXTS = [
  ...['a', 'text', ' ', '  two  spaces  ', '\n', '0', 'é ü 漢字 🙂', '&amp;'],
  ...['<b>not bold</b>', '</div>', '</script>', '<!--', '-->', '"quotes\''],
  ...['', 0, 1.5, -0, 12n, '\u2028', '<!--$-->', 'a\n\nb', '\tx'],
];

// How deep a chain of elements or components is. Several can be in each other, and together
// they stay below 500 levels.
const DEPTHS = [2, 8, 20, 40];

const REVEAL_ORDERS = [
  ...['forwards', 'forwards', 'backwards', 'backwards', 'together', 'together'],
  ...['unstable_legacy-backwards', 'independent', undefined],
];
const TAILS = ['visible', 'collapsed', 'hidden', undefined];

const HOST_TYPES = ['div', 'section', 'article', 'span', 'main', 'b'];

// Attributes that are the same in the DOM, whether it comes from HTML or not.
const HOST_PROPS = [
  {className: 'a b'},
  {className: ''},
  {title: 'a "quoted" <title> & more'},
  {title: ''},
  {style: {color: 'red', marginTop: 4, opacity: 0.5, '--own': '1px'}},
  {style: {WebkitLineClamp: 3, lineHeight: 2, background: 'url("a.png")'}},
  {style: {}},
  {hidden: true},
  {hidden: false},
  {tabIndex: 0},
  {'data-value': true},
  {'data-value': 'a\nb'},
  {'data-value': null},
  {'aria-hidden': false},
  {lang: 'de', dir: 'rtl'},
  {contentEditable: true, suppressContentEditableWarning: true},
  {spellCheck: false},
  {role: undefined},
  {itemScope: true, itemProp: 'x'},
  {unknown: 'custom', other: 5},
  {onClick() {}},
  {suppressHydrationWarning: true},
];

// Elements with attributes that React writes in its own way, and maybe a text in them.
const ELEMENTS_WITH_ATTRIBUTES = [
  // Those that can be there without a value, or with one.
  ['a', {href: '/file', download: true}, 'link'],
  ['a', {href: '/file', download: 'name "a".txt'}, 'link'],
  ['a', {href: '', target: '_blank', rel: 'noopener', ping: '/a /b'}, 'link'],
  ['a', {href: 'javascript:alert(1)'}, 'link'],
  ['input', {type: 'file', capture: 'user', accept: 'image/*'}],
  ['input', {type: 'file', capture: true, multiple: true}],
  // Booleans, and what isn't one but looks like it.
  ['input', {disabled: true, required: true, readOnly: false}],
  ['input', {disabled: 0, required: '', formNoValidate: true}],
  ['details', {open: true}, 'text'],
  ['dialog', {open: true}, 'text'],
  ['video', {controls: true, loop: true, playsInline: true, preload: 'none'}],
  ['ol', {start: 0, reversed: true}],
  ['ol', {start: 3, reversed: false}],
  ['div', {inert: true}, 'text'],
  ['div', {inert: false}, 'text'],
  ['div', {popover: 'auto'}],
  ['div', {draggable: true, spellCheck: true, contentEditable: false}, 'text'],
  ['div', {draggable: 'false', translate: 'no', autoCapitalize: 'none'}, 'a'],
  ['div', {accessKey: 'a', enterKeyHint: 'go', inputMode: 'numeric'}],
  // Numbers. Some have to be larger than 0.
  ['textarea', {rows: 3, cols: 0, maxLength: 5, minLength: 0}],
  ['input', {type: 'number', min: 0, max: 5, step: 0.5, defaultValue: 0}],
  ['input', {size: 5, maxLength: -1, tabIndex: -1}],
  ['progress', {value: 0.5, max: 1}],
  ['meter', {value: 0, min: 0, max: 10, low: 2, high: 8, optimum: 5}],
  ['canvas', {width: 10, height: 0}],
  // Names that are different in HTML.
  ['label', {htmlFor: 'a', className: 'b'}, 'label'],
  ['time', {dateTime: '2026-01-01'}, 'today'],
  [
    'form',
    {action: '/a?b', method: 'post', encType: 'text/plain', target: '_self'},
    'text',
  ],
  ['form', {acceptCharset: 'utf-8', autoComplete: 'off', noValidate: true}],
  ['button', {type: 'button', popoverTarget: 'popover'}, 'text'],
  ['input', {type: 'range', list: 'a', 'aria-valuenow': 5, 'aria-label': ''}],
  // What a field shows.
  ['input', {value: 0, onChange() {}}],
  ['input', {value: '', placeholder: 'a\nb', onChange() {}}],
  ['input', {type: 'checkbox', checked: true, value: 'on', onChange() {}}],
  ['input', {type: 'submit', value: undefined}],
  ['input', {type: 'reset', value: ''}],
  ['textarea', {value: 'a <b> & c', onChange() {}}],
  ['textarea', {}, '\na'],
  // Nothing can be in these.
  ['br', {}],
  ['hr', {className: 'line'}],
  ['wbr', {}],
  ['embed', {src: 'a.svg', type: 'image/svg+xml'}],
  ['area', {shape: 'rect', coords: '0,0,1,1', href: '#a', alt: 'a'}],
  ['source', {src: 'a.mp4', type: 'video/mp4'}],
  ['track', {kind: 'captions', src: 'a.vtt', default: true}],
  ['img', {src: 'data:image/png;base64,AA', srcSet: 'data:a 2x', alt: ''}],
  ['img', {alt: 'no source'}],
  // Not all of these are attributes.
  ['div', {children: 'text', dangerouslySetInnerHTML: null}],
  ['div', {style: {margin: 0, flex: 1, width: '50%', height: '', top: null}}],
  ['div', {style: {msTransform: 'none', MozAppearance: 'none', zIndex: -1}}],
  ['div', {style: {content: '"a"', fontFamily: 'a & "b"', zoom: 1.5}}],
  // React only leaves out `innerText` in the client. Nobody sets it, so it isn't in here.
  ['div', {onclick: 'no', onFocus() {}, defaultValue: 'y'}],
  ['div', {'data-a': () => {}, 'data-b': Symbol('b'), 'bad name': 1}],
  ['div', {'data-c': NaN, 'data-d': 10n, 'data-e': {toString: () => 'e'}}],
  ['div', {title: true, lang: false, 'aria-busy': true}],
];
const SVG_WITH_ATTRIBUTES = [
  ['text', {textAnchor: 'middle', xmlSpace: 'preserve', fontSize: 0}, 'a  b'],
  ['use', {xlinkHref: '#a', xlinkTitle: 'title', x: 1.5}],
  ['a', {xlinkHref: '#b', xmlLang: 'de', target: '_top'}, 'link'],
  ['g', {clipPath: 'url(#a)', fillOpacity: 0, focusable: false}],
  ['circle', {cx: 5, r: '1em', strokeDasharray: '1, 2', className: ''}],
  ['image', {preserveAspectRatio: 'none', href: 'a.png'}],
];

const SUBMIT_PROPS = {
  name: 'how',
  value: 'other',
  formAction: '/other',
  formMethod: 'post',
  formEncType: 'text/plain',
  formTarget: '_blank',
  formNoValidate: true,
};

const ELEMENT_PROPS = [
  {},
  {value: 'a'},
  {value: 5, other: true},
  {flag: true, notFlag: false},
  {className: 'x', htmlFor: 'y'},
  {class: 'z', style: {color: 'blue'}},
];

// `size` is how many nodes it has at most.
function createRandomServerTree(random) {
  let lastId = 0;
  let nodesLeft = 5 + random(random(4) === 0 ? 120 : 40);
  const isDocument = random(3) === 0;
  // Without a boundary around it, an error means that there's no page at all.
  const canFailAnywhere = random(25) === 0;
  // Everything that waits outside of a boundary delays the page.
  const canWaitAnywhere = random(4) === 0;
  const canFallbackFail = random(12) === 0;
  const isLarge = random(3) === 0;
  // Only some apps have many lists, because they change how everything else is sent.
  const hasLists = random(3) > 0;
  const paths = {requests: [], count: 0};

  function pickKind(depth, where) {
    for (;;) {
      const kind = KINDS[random(KINDS.length)];
      const isError = kind === 'error' || kind === 'lateError';
      if (
        (isError && where.isInFallback && !canFallbackFail) ||
        (isError && !where.isInBoundary && !canFailAnywhere) ||
        // Most errors should be deep enough that something was sent before.
        (isError && random(2) === 0) ||
        (kind === 'suspenseList' && !hasLists)
      ) {
        continue;
      }
      const waits = [
        'data',
        'promise',
        'lazy',
        'lazyElement',
        'lateError',
        'nestedArrays',
        'waitingFallback',
        'failingProvider',
      ].includes(kind);
      if (waits && !where.isInBoundary && !canWaitAnywhere) {
        return 'suspense';
      }
      return kind;
    }
  }

  function createChildren(depth, where, count) {
    const children = [];
    for (let i = 0; i < count; i++) {
      children.push(createNode(depth + 1, where));
    }
    return children;
  }

  function createBoundary(content, fallback) {
    nodesLeft--;
    return {
      id: 'n' + ++lastId,
      kind: 'suspense',
      variant: random(12),
      isLarge: false,
      children: content,
      fallback,
    };
  }

  function createNode(depth, where, givenKind = null) {
    nodesLeft--;
    let kind =
      givenKind !== null
        ? givenKind
        : nodesLeft < 0 || depth > 9
          ? ['text', 'id', 'empty', 'host'][random(4)]
          : pickKind(depth, where);
    const node = {
      id: 'n' + ++lastId,
      kind,
      variant: random(12),
      // Whether what's in there is large enough to be sent on its own.
      isLarge: isLarge && random(4) === 0,
      children: [],
      fallback: null,
    };
    const inside = {...where};
    switch (kind) {
      case 'suspense':
        inside.isInBoundary = true;
        node.children = createChildren(depth, inside, 1 + random(3));
        node.fallback =
          random(8) === 0
            ? []
            : createChildren(
                depth + 3,
                {...where, isInFallback: true},
                1 + random(2)
              );
        break;
      case 'nestedArrays':
        // Holes at several places in arrays in arrays, with something after them.
        node.children = ['data', null, 'data', 'data'].map(child =>
          createNode(depth + 2, where, child)
        );
        break;
      case 'waitingFallback':
        // A boundary in another one, and its fallback waits too.
        node.kind = 'suspense';
        node.children = [
          createBoundary(
            [createNode(depth + 3, inside, 'data')],
            [createNode(depth + 3, inside, 'data')]
          ),
          createNode(depth + 2, inside),
        ];
        node.fallback = [createNode(depth + 3, where, 'text')];
        break;
      case 'failingProvider':
        // What comes after it has to have the context from before.
        node.kind = 'fragment';
        node.children = [
          createBoundary(
            [createNode(depth + 2, inside, 'brokenProvider')],
            [createNode(depth + 3, where, 'text')]
          ),
          createBoundary(
            [createNode(depth + 2, inside, 'waitingConsumer')],
            [createNode(depth + 3, where, 'text')]
          ),
        ];
        break;
      case 'brokenProvider':
        node.kind = 'provider';
        node.children = [
          createNode(depth + 1, where, 'text'),
          createNode(depth + 1, where, random(2) === 0 ? 'error' : 'lateError'),
        ];
        break;
      case 'waitingConsumer':
        node.kind = 'data';
        node.children = [createNode(depth + 1, where, 'consumer')];
        break;
      case 'suspenseList':
        node.children = createChildren(depth, where, 1 + random(4)).map(row => {
          if (random(4) === 0) {
            return row;
          }
          nodesLeft--;
          return {
            id: 'n' + ++lastId,
            kind: 'suspense',
            variant: random(12),
            isLarge: random(3) === 0,
            children: [row],
            fallback: [
              {id: 'n' + ++lastId, kind: 'text', variant: 1, children: []},
            ],
          };
        });
        node.revealOrder = REVEAL_ORDERS[random(REVEAL_ORDERS.length)];
        node.tail = TAILS[random(TAILS.length)];
        node.isIterable = random(6) === 0;
        break;
      case 'table':
      case 'wide':
      case 'select':
      case 'svg':
        node.children = createChildren(depth + 2, where, 1 + random(2));
        break;
      case 'text':
      case 'texts':
      case 'large':
      case 'empty':
      case 'id':
      case 'style':
      case 'script':
      case 'title':
      case 'meta':
      case 'link':
      case 'preload':
      case 'image':
      case 'innerHTML':
      case 'textarea':
      case 'anchor':
      case 'attributes':
      case 'error':
      case 'lateError':
      case 'nestedRender':
        break;
      default:
        node.children = createChildren(
          depth,
          where,
          nodesLeft < 0 ? 0 : random(depth < 3 ? 4 : 3)
        );
    }
    if (kind === 'attributes') {
      node.element = random(
        ELEMENTS_WITH_ATTRIBUTES.length + SVG_WITH_ATTRIBUTES.length
      );
    }
    if (kind === 'host' && random(3) === 0) {
      node.props = HOST_PROPS[random(HOST_PROPS.length)];
    }
    if (
      ['data', 'promise', 'lazy', 'lazyElement', 'lateError'].includes(
        node.kind
      )
    ) {
      paths.requests.push(node.id);
    }
    return node;
  }

  const children = [];
  while (nodesLeft > 0 && children.length < 6) {
    children.push(createNode(0, {isInBoundary: false, isInFallback: false}));
  }
  // The one that someone submitted without JavaScript. The server renders the page again
  // then, with the state that the action returned.
  let submittedForm = null;
  forEachNode(children, node => {
    // From 6 on, the action isn't a Server Function, so there's nothing to submit.
    if (node.kind === 'form' && node.variant < 6 && node.variant % 4 === 1) {
      submittedForm ??= node.id;
    }
  });
  return {
    submittedForm,
    isDocument,
    // A page can also have a boundary around all of it, or load data before it starts.
    documentVariant: random(6),
    children,
    requests: paths.requests,
  };
}

function forEachNode(nodes, callback) {
  for (const node of nodes) {
    callback(node);
    forEachNode(node.children, callback);
    if (node.fallback) {
      forEachNode(node.fallback, callback);
    }
  }
}

// What the components of one running app share with the code around it.
function createServerAppState(tree) {
  const app = {
    requests: new Map(),
    // Which components threw something on purpose.
    thrown: new Set(),
    renders: 0,
    // See submittedForm.
    formState: null,
    startsSubmitted: false,
  };
  const failing = new Set();
  forEachNode(tree.children, node => {
    if (node.kind === 'lateError') {
      failing.add(node.id);
    }
  });
  for (const id of tree.requests) {
    const request = {id, isDone: false, promise: null, finish: null};
    request.promise = new Promise((resolve, reject) => {
      request.finish = () => {
        request.isDone = true;
        if (failing.has(id)) {
          app.thrown.add(id);
          reject(new AppError(id));
        } else {
          resolve(id);
        }
      };
    });
    // Data that nobody asked for yet can fail too.
    request.promise.catch(() => {});
    app.requests.set(id, request);
  }
  return app;
}

class AppError extends Error {
  constructor(id) {
    super('error in ' + id);
    this.nodeId = id;
  }
}

// `target` is 'server', 'client' for hydration, or 'map'.
function createServerApp({React, ReactDOM, renderToString}, app, target) {
  const {createElement, Fragment} = React;
  const isMap = target === 'map';
  const ThemeContext = React.createContext('default');
  const SuspenseList = React.unstable_SuspenseList || React.SuspenseList;
  const Activity = React.Activity || React.unstable_Activity;
  const ViewTransition = React.ViewTransition || React.unstable_ViewTransition;
  const promises = new Map();
  const lazies = new Map();

  function renderAll(nodes) {
    return nodes.map(node => createElement(Node, {key: node.id, node}));
  }

  // From 500 bytes, a boundary is sent on its own. React writes 4 KB at once, so it only
  // notices that nobody reads if there's more.
  function renderContent(node) {
    const children = renderAll(node.children);
    return node.isLarge
      ? [
          createElement(
            'p',
            {key: 'large'},
            'x'.repeat(node.variant % 3 === 0 ? 6000 : 700)
          ),
          ...children,
        ]
      : children;
  }

  class ErrorBoundary extends React.Component {
    state = {hasError: false};
    static getDerivedStateFromError() {
      return {hasError: true};
    }
    render() {
      return this.state.hasError
        ? this.props.fallback
        : (this.props.children ?? null);
    }
  }

  // The server only knows Suspense. The client also needs something for the errors.
  function Boundary({node}) {
    const content = renderContent(node);
    // Without an array or a component around it, it can be the only thing that's missing.
    const isAlone =
      node.fallback.length === 1 && node.fallback[0].kind === 'data';
    const fallback = isAlone
      ? createElement(Data, {node: node.fallback[0]})
      : renderAll(node.fallback);
    if (isMap) {
      const error = createElement('x-error');
      return createElement(
        'x-boundary',
        {node: node.id},
        createElement(
          'x-content',
          null,
          createElement(ErrorBoundary, {fallback: error}, content)
        ),
        createElement(
          'x-fallback',
          null,
          createElement(ErrorBoundary, {fallback: error}, fallback)
        )
      );
    }
    const props = {fallback};
    if (node.variant === 0) {
      props.defer = true;
    }
    return createElement(
      ErrorBoundary,
      {fallback},
      createElement(React.Suspense, props, content)
    );
  }

  function List({node}) {
    const rows = renderAll(node.children);
    if (isMap) {
      // The first one is at the end of the page.
      return node.revealOrder === 'backwards' ? rows.reverse() : rows;
    }
    return createElement(
      SuspenseList,
      {
        revealOrder: node.revealOrder,
        tail:
          node.revealOrder === 'forwards' ||
          node.revealOrder === 'backwards' ||
          node.revealOrder === 'unstable_legacy-backwards'
            ? node.tail
            : undefined,
      },
      node.isIterable ? new Set(rows) : rows
    );
  }

  function getPromise(id, getValue) {
    if (!promises.has(id)) {
      const request = app.requests.get(id);
      promises.set(id, request.promise.then(getValue));
      promises.get(id).catch(() => {});
    }
    return promises.get(id);
  }

  function Data({node}) {
    // Two in a row, and the second one only starts once the first is there.
    const value = React.use(app.requests.get(node.id).promise);
    const id = React.useId();
    const [state] = React.useState(() => 'state');
    if (node.variant < 4) {
      React.use(getPromise(node.id, () => 'more'));
    }
    return createElement(
      'div',
      {'data-node': value, id, className: state},
      renderContent(node)
    );
  }

  function Throws({node}) {
    const id = React.useId();
    if (node.variant < 3) {
      app.thrown.add(node.id);
      throw new AppError(node.id);
    }
    // It only throws once something was rendered already.
    return [
      createElement('i', {key: 0, id}, 'before'),
      createElement(ThrowsRightAway, {key: 1, node}),
      createElement('i', {key: 2}, 'after'),
    ];
  }

  function ThrowsRightAway({node}) {
    app.thrown.add(node.id);
    throw new AppError(node.id);
  }

  function FunctionComponent({node}) {
    const [state] = React.useState(node.variant);
    const [count] = React.useReducer(n => n + 1, 1);
    const memo = React.useMemo(() => state + count, [state, count]);
    React.useEffect(() => {}, []);
    const ref = React.useRef(memo);
    return [
      ref.current,
      createElement(Fragment, {key: 'children'}, renderContent(node)),
    ];
  }

  const MemoComponent = React.memo(FunctionComponent);
  const ForwardRefComponent = React.forwardRef(function (props, ref) {
    return createElement('div', {ref}, renderContent(props.node));
  });

  class ClassComponent extends React.Component {
    static contextType = ThemeContext;
    state = {count: 1, fromProps: null};
    static getDerivedStateFromProps(props, state) {
      return {fromProps: props.node.variant + state.count};
    }
    render() {
      return createElement(
        'section',
        {title: this.context},
        this.state.fromProps,
        renderContent(this.props.node)
      );
    }
  }

  function UpdatesInRender({node}) {
    const [count, setCount] = React.useState(0);
    const id = React.useId();
    if (count < 3) {
      setCount(count + 1);
    }
    return createElement('div', {id}, count, renderContent(node));
  }

  function StoreComponent({node}) {
    const value = React.useSyncExternalStore(
      () => () => {},
      () => 'store',
      () => 'store'
    );
    const deferred = React.useDeferredValue(value);
    const [isPending] = React.useTransition();
    const [optimistic] = React.useOptimistic(deferred);
    return createElement(
      'div',
      {title: optimistic, 'data-pending': String(isPending)},
      renderContent(node)
    );
  }

  function Consumer({node}) {
    const theme =
      node.variant < 4
        ? React.use(ThemeContext)
        : React.useContext(ThemeContext);
    return createElement('div', {title: theme}, theme, renderContent(node));
  }

  // Like components before hooks, with updates before the first render. On the client, React
  // never stops if data next to one fails, and the fallback waits too. React today does the
  // same. So the client starts with what these updates give.
  class OlderClassComponent extends React.Component {
    static defaultProps = {title: 'default'};
    state =
      target === 'server'
        ? {values: ['first']}
        : {values: ['first', this.props.node.variant], count: 2};
    UNSAFE_componentWillMount() {
      if (target !== 'server') {
        return;
      }
      this.setState({count: 1});
      this.setState((state, props) => ({
        values: [...state.values, props.node.variant],
        count: state.count + 1,
      }));
      this.setState(null);
      this.setState(() => undefined);
    }
    render() {
      const {values, count} = this.state;
      return createElement(
        'section',
        {title: `${this.props.title} ${values.join(' ')}`},
        count,
        renderContent(this.props.node)
      );
    }
  }

  // Some of these don't do much on a server. What they give has to be right anyway.
  function Hooks({node}) {
    const [count, setCount] = React.useState(0);
    const same = React.useMemo(() => ['same'], []);
    const changing = React.useMemo(() => [count], [count]);
    const callback = React.useCallback(() => count, []);
    const newCallback = React.useCallback(() => count);
    const ref = React.useRef(same);
    const id = React.useId();
    React.useDebugValue(count);
    React.useImperativeHandle(null, () => null, []);
    React.useInsertionEffect(() => {});
    React.useLayoutEffect(() => {});
    const onEvent = React.useEffectEvent?.(() => {});
    React.useEffect(() => onEvent?.(), []);
    if (count < 2) {
      setCount(n => n + 1);
    }
    return createElement(
      'div',
      {
        id,
        title: [changing[0], callback(), newCallback(), same === ref.current],
      },
      renderContent(node)
    );
  }

  function ContextConsumer({node}) {
    return createElement(ThemeContext.Consumer, null, theme =>
      createElement('div', {title: theme}, renderContent(node))
    );
  }

  function Attributes({node}) {
    const isSvg = node.element >= ELEMENTS_WITH_ATTRIBUTES.length;
    const [type, props, ...children] = isSvg
      ? SVG_WITH_ATTRIBUTES[node.element - ELEMENTS_WITH_ATTRIBUTES.length]
      : ELEMENTS_WITH_ATTRIBUTES[node.element];
    // A form can't have another one in it.
    const isInForm = React.useContext(NoForms);
    const element = createElement(
      type === 'form' && isInForm ? 'div' : type,
      props,
      ...children
    );
    return isSvg ? createElement('svg', null, element) : element;
  }

  function Id({node}) {
    return createElement('i', {id: React.useId()}, 'id');
  }

  function Ids({node}) {
    const first = React.useId();
    const second = React.useId();
    return createElement(
      'div',
      {id: first},
      createElement('i', {id: second}),
      renderContent(node)
    );
  }

  function FormStatus() {
    const {pending} = ReactDOM.useFormStatus();
    return createElement('i', null, String(pending));
  }

  function serverAction() {}
  // Like for a real one, what's bound to it keeps these.
  serverAction.bind = () => serverAction;
  serverAction.$$FORM_ACTION = prefix => ({
    name: '$ACTION_ID_1',
    method: 'POST',
    encType: 'multipart/form-data',
    data: new Map([['more', prefix]]),
  });
  // Only for the form that `formState` is for. React checks which one that is.
  serverAction.$$IS_SIGNATURE_EQUAL = () => true;

  function Form({node}) {
    const [state, formAction, isPending] = React.useActionState(
      node.variant < 6 ? serverAction : () => {},
      // This is for what the page has to be. Otherwise only React knows the state.
      app.startsSubmitted &&
        app.formState !== null &&
        app.formState[1] === `p/${node.id}`
        ? app.formState[0]
        : 'initial',
      node.variant % 4 === 1 ? `/${node.id}` : undefined
    );
    const action = [formAction, serverAction, () => {}, '/url', undefined][
      node.variant % 5
    ];
    return createElement(
      'form',
      {action},
      createElement(FormStatus),
      createElement('input', {name: 'state', defaultValue: state}),
      createElement(
        'button',
        {formAction: node.variant < 3 ? formAction : undefined},
        String(isPending)
      ),
      node.variant > 7
        ? [
            createElement('button', {key: 'button', ...SUBMIT_PROPS}, 'send'),
            createElement('input', {
              key: 'input',
              type: 'submit',
              ...SUBMIT_PROPS,
            }),
          ]
        : null,
      // A form can't have another one in it.
      createElement(NoForms, {value: true}, renderContent(node))
    );
  }

  const NoForms = React.createContext(false);

  function MaybeForm({node}) {
    return React.useContext(NoForms)
      ? createElement('div', null, renderContent(node))
      : createElement(Form, {node});
  }

  function Fields({node}) {
    return createElement(
      'fieldset',
      {disabled: node.variant === 0},
      createElement('input', {defaultValue: 'a"b', placeholder: ''}),
      createElement('input', {
        type: 'checkbox',
        defaultChecked: node.variant % 2 === 0,
      }),
      createElement('input', {
        type: 'radio',
        name: node.id,
        value: 'x',
        checked: node.variant % 3 === 0,
        readOnly: true,
      }),
      createElement('label', {htmlFor: 'x'}, 'label'),
      renderContent(node)
    );
  }

  function Table({node}) {
    const cells = node.children.map(child => {
      const row = createElement(
        'tr',
        {key: child.id},
        createElement('td', null, createElement(Node, {node: child}))
      );
      return row;
    });
    const row = {
      ...node,
      id: node.id + 'row',
      children: [],
      fallback: [],
      isLarge: false,
    };
    return createElement(
      'table',
      null,
      createElement(
        'tbody',
        null,
        createElement('tr', null, createElement('td', null, 'first')),
        node.variant < 6
          ? isMap
            ? createElement(
                'x-boundary',
                {node: row.id},
                createElement(
                  'x-content',
                  null,
                  createElement(
                    ErrorBoundary,
                    {fallback: createElement('x-error')},
                    cells
                  )
                ),
                createElement(
                  'x-fallback',
                  null,
                  createElement('tr', null, createElement('td', null, '...'))
                )
              )
            : createElement(
                ErrorBoundary,
                {
                  fallback: createElement(
                    'tr',
                    null,
                    createElement('td', null, '...')
                  ),
                },
                createElement(
                  React.Suspense,
                  {
                    fallback: createElement(
                      'tr',
                      null,
                      createElement('td', null, '...')
                    ),
                  },
                  cells
                )
              )
          : cells
      )
    );
  }

  function Svg({node}) {
    return createElement(
      'svg',
      {viewBox: '0 0 1 1', className: 'icon', strokeWidth: 2},
      createElement('path', {d: 'M0 0', xlinkHref: '#a'}),
      createElement('foreignObject', null, renderContent(node))
    );
  }

  function Select({node}) {
    return createElement(
      'div',
      null,
      createElement(
        'select',
        {
          defaultValue: node.variant < 6 ? 'b' : ['a', 'c'],
          multiple: node.variant >= 6,
        },
        createElement('option', {value: 'a'}, 'A'),
        createElement(
          'optgroup',
          {label: 'group'},
          createElement('option', null, 'b'),
          createElement('option', {value: 'c'}, 'number ', 3)
        )
      ),
      renderContent(node)
    );
  }

  // Says on the map that something isn't where its component is, but in the head.
  function markResource(node, name, element) {
    return isMap
      ? [
          createElement('x-resource', {key: 0, node: node.id, name}),
          createElement(Fragment, {key: 1}, element),
        ]
      : element;
  }

  function Resource({node}) {
    const {variant, id} = node;
    switch (node.kind) {
      case 'stylesheet': {
        // The same ones are used in several places.
        const name = `sheet-${variant % 6}`;
        return [
          createElement(Fragment, {key: 'children'}, renderContent(node)),
          createElement(
            Fragment,
            {key: 'sheet'},
            markResource(
              node,
              name,
              createElement('link', {
                rel: 'stylesheet',
                href: name,
                precedence: ['low', 'medium', 'high'][variant % 3],
                'data-resource': name,
              })
            )
          ),
        ];
      }
      case 'style': {
        const name = `style-${variant % 4}`;
        if (variant > 8) {
          return createElement('style', {
            dangerouslySetInnerHTML: {__html: `.b${variant} > i { top: 0 }`},
          });
        }
        return markResource(
          node,
          name,
          createElement(
            'style',
            {href: name, precedence: ['low', 'medium'][variant % 2]},
            `.a${variant % 4} > b { color: red }`
          )
        );
      }
      case 'script': {
        const name = `script-${variant % 4}`;
        return markResource(
          node,
          name,
          createElement('script', {
            async: true,
            src: name,
            'data-resource': name,
          })
        );
      }
      case 'title':
        return markResource(
          node,
          id,
          createElement(
            'title',
            variant % 3 === 0
              ? {
                  'data-resource': id,
                  dangerouslySetInnerHTML: {__html: `Title of ${id} &amp;`},
                }
              : {'data-resource': id},
            variant % 3 === 0
              ? undefined
              : variant % 3 === 1
                ? `Title of ${id} </title>`
                : [`Title ${variant} & `, variant]
          )
        );
      case 'meta':
        return markResource(
          node,
          id,
          createElement('meta', {
            name: 'description',
            content: '"' + id,
            'data-resource': id,
          })
        );
      case 'link':
        return markResource(
          node,
          id,
          createElement('link', {rel: 'author', href: id, 'data-resource': id})
        );
      default:
        throw new Error(node.kind);
    }
  }

  function Preloads({node}) {
    const {variant, id} = node;
    if (!isMap) {
      const name = `preloaded-${variant % 5}`;
      ReactDOM.preconnect('https://example.com/' + (variant % 3));
      ReactDOM.prefetchDNS('https://example.org/' + (variant % 3));
      ReactDOM.preload(name + '.woff2', {as: 'font', crossOrigin: ''});
      ReactDOM.preload(`sheet-${variant % 6}`, {as: 'style'});
      ReactDOM.preload(`image-${variant}`, {
        as: 'image',
        imageSrcSet: variant % 2 === 0 ? 'a.png 1x, b.png 2x' : undefined,
        imageSizes: variant % 4 === 0 ? '50vw' : undefined,
        fetchPriority: ['high', 'low', undefined][variant % 3],
      });
      ReactDOM.preinit(`script-${variant % 4}`, {as: 'script'});
      if (variant > 8) {
        const sheet = variant % 6;
        ReactDOM.preinit(`sheet-${sheet}`, {
          as: 'style',
          precedence: ['low', 'medium', 'high'][sheet % 3],
        });
      }
      // These end up in the headers too.
      ReactDOM.preload(`a "b" <c>, ${variant % 3};`, {
        as: 'script',
        type: 'text/"a"',
        integrity: 'x\ny',
      });
      ReactDOM.preloadModule(name + '.mjs');
      ReactDOM.preinitModule(name + '-init.mjs');
    }
    return id;
  }

  // A chain of elements.
  function renderDeep(node) {
    let element = createElement(Fragment, null, renderContent(node));
    const depth = DEPTHS[node.variant % DEPTHS.length];
    for (let i = 0; i < depth; i++) {
      element = createElement(
        'div',
        null,
        i % 10 === 0 ? 'level' : null,
        element
      );
    }
    return element;
  }

  function DeepComponent({node, level}) {
    const id = React.useId();
    return level === 0
      ? renderContent(node)
      : createElement(
          'div',
          {id: level % 7 === 0 ? id : undefined},
          createElement(DeepComponent, {node, level: level - 1})
        );
  }

  function NestedRender({node}) {
    const before = React.useId();
    const [state] = React.useState('kept');
    const html = isMap
      ? '<b title="state">nested</b>'
      : renderNested(createElement(NestedContent));
    const after = React.useId();
    return createElement(
      'div',
      {id: before, title: state},
      createElement('i', {id: after}),
      createElement('div', {
        dangerouslySetInnerHTML: {__html: html},
      })
    );
  }

  function NestedContent() {
    const [state] = React.useState('state');
    return createElement('b', {title: state}, 'nested');
  }

  function renderNested(element) {
    return target === 'server'
      ? renderToString(element)
      : '<b title="state">nested</b>';
  }

  function getLazy(node, load) {
    if (!lazies.has(node.id)) {
      const {promise} = app.requests.get(node.id);
      lazies.set(
        node.id,
        React.lazy(() => promise.then(() => ({default: load()})))
      );
    }
    return lazies.get(node.id);
  }

  function LazyComponent({node}) {
    return createElement('div', {'data-lazy': node.id}, renderContent(node));
  }

  function Node({node}) {
    const {kind, variant} = node;
    app.renders++;
    switch (kind) {
      case 'suspense':
        return createElement(Boundary, {node});
      case 'suspenseList':
        return createElement(List, {node});
      case 'text':
        return TEXTS[variant % TEXTS.length];
      case 'texts':
        return [
          TEXTS[(variant * 5 + 1) % TEXTS.length],
          TEXTS[(variant * 3 + 2) % TEXTS.length],
          variant % 3 === 0 ? null : 'text',
          false,
          variant,
        ];
      case 'host':
        return createElement(
          HOST_TYPES[variant % HOST_TYPES.length],
          node.props,
          variant % 2 === 0 ? 'text' : null,
          renderContent(node)
        );
      case 'fragment':
        return createElement(Fragment, null, renderContent(node));
      case 'array':
        return [renderContent(node), [['nested', 1], []], 'text'];
      case 'nestedArrays': {
        const [first, second, third, last] = renderAll(node.children);
        return [[first, ['a', second, [third]], 'b'], last, 'c'];
      }
      case 'iterable':
        return new Set(renderContent(node));
      case 'promise':
        return getPromise(node.id, () =>
          createElement(Fragment, null, renderContent(node), 'loaded')
        );
      case 'lazy':
        return createElement(
          getLazy(node, () => LazyComponent),
          {node}
        );
      case 'lazyElement':
        return getLazy(node, () =>
          createElement('div', null, renderContent(node))
        );
      case 'data':
      case 'lateError':
        return createElement(Data, {node});
      case 'error':
        return createElement(Throws, {node});
      case 'function':
        return createElement(FunctionComponent, {node});
      case 'memo':
        return createElement(MemoComponent, {node});
      case 'forwardRef':
        return createElement(ForwardRefComponent, {node});
      case 'class':
        return createElement(ClassComponent, {node});
      case 'store':
        return createElement(StoreComponent, {node});
      case 'updateInRender':
        return createElement(UpdatesInRender, {node});
      case 'provider':
        return createElement(
          ThemeContext,
          {value: node.id},
          renderContent(node)
        );
      case 'consumer':
        return createElement(Consumer, {node});
      case 'id':
        return createElement(Id, {node});
      case 'ids':
        return createElement(Ids, {node});
      case 'activity':
        if (isMap && variant < 4) {
          return createElement('x-hidden');
        }
        return createElement(
          Activity,
          {mode: variant < 4 ? 'hidden' : 'visible'},
          renderContent(node)
        );
      case 'viewTransition':
        return isMap
          ? renderContent(node)
          : createElement(
              ViewTransition,
              variant < 4 ? {name: node.id} : variant < 8 ? {enter: 'in'} : {},
              renderContent(node)
            );
      case 'form':
        return createElement(MaybeForm, {node});
      case 'fields':
        return createElement(Fields, {node});
      case 'textarea':
        return createElement('textarea', {
          defaultValue: ['', 'text', '\nstarts with a line', '</textarea>'][
            variant % 4
          ],
        });
      case 'table':
        return createElement(Table, {node});
      case 'select':
        return createElement(Select, {node});
      case 'svg':
        return createElement(Svg, {node});
      case 'customElement':
        return createElement(
          'my-element',
          ELEMENT_PROPS[variant % ELEMENT_PROPS.length],
          renderContent(node)
        );
      case 'innerHTML':
        return createElement('div', {
          dangerouslySetInnerHTML: {
            __html: ['<b>bold</b> text', '', 'a &amp; b'][variant % 3],
          },
        });
      case 'stylesheet':
      case 'style':
      case 'script':
      case 'title':
      case 'meta':
      case 'link':
        return createElement(Resource, {node});
      case 'preload':
        return createElement(Preloads, {node});
      case 'image':
        return createElement('img', {
          src: 'image-' + variant,
          srcSet: variant % 4 === 0 ? 'image 2x, "b" 3x' : undefined,
          sizes: variant === 0 ? '50vw' : undefined,
          fetchPriority: ['high', 'low', undefined][variant % 3],
          crossOrigin: [undefined, '', 'use-credentials'][variant % 5],
          referrerPolicy: variant === 7 ? 'no-referrer' : undefined,
          loading: variant < 3 ? 'lazy' : undefined,
          alt: '',
        });
      case 'anchor':
        return createElement(
          'a',
          {href: ['/a?b=c&d="e"', '#', undefined][variant % 3]},
          variant < 6 ? TEXTS[variant] : ['a', createElement('b', {key: 1}, 1)]
        );
      case 'pre':
        // A browser leaves out the first line if it's empty.
        return createElement(
          'pre',
          null,
          ['\n', '\ntext', 'text\n', '\n\ntext', null, ''][variant % 6],
          variant < 6 ? null : renderContent(node)
        );
      case 'object':
        return createElement(
          'object',
          {data: ['a.svg', '', undefined][variant % 3], type: 'image/svg+xml'},
          renderContent(node)
        );
      case 'attributes':
        return createElement(Attributes, {node});
      case 'olderClass':
        return createElement(OlderClassComponent, {node});
      case 'hooks':
        return createElement(Hooks, {node});
      case 'contextConsumer':
        return createElement(ContextConsumer, {node});
      case 'wrappers':
        return createElement(
          React.StrictMode,
          null,
          createElement(
            React.Profiler,
            {id: node.id, onRender() {}},
            renderContent(node)
          )
        );
      case 'large':
        return createElement(
          'p',
          null,
          'large '.repeat([100, 300, 3000][variant % 3])
        );
      case 'deep':
        return renderDeep(node);
      case 'deepComponents':
        return createElement(DeepComponent, {
          node,
          level: DEPTHS[variant % DEPTHS.length],
        });
      case 'wide':
        return createElement(
          'ul',
          null,
          Array.from({length: [3, 40, 300][variant % 3]}, (_, i) =>
            createElement('li', {key: i}, i)
          ),
          createElement('li', null, renderContent(node))
        );
      case 'nestedRender':
        return createElement(NestedRender, {node});
      case 'empty':
        return [null, true, undefined, ''][variant % 4];
      default:
        throw new Error(kind);
    }
  }

  function App({tree}) {
    const children = renderAll(tree.children);
    if (!tree.isDocument) {
      return children;
    }
    const {documentVariant} = tree;
    const head = createElement(
      'head',
      null,
      documentVariant === 1
        ? null
        : createElement('meta', {charSet: 'utf-8', 'data-resource': 'charset'})
    );
    const body = createElement('body', {className: 'page'}, children);
    return createElement(
      'html',
      {lang: 'en'},
      // React adds the head if there's none.
      documentVariant === 0 ? null : head,
      body
    );
  }

  return App;
}

module.exports = {
  AppError,
  createRandomServerTree,
  createServerAppState,
  createServerApp,
  forEachNode,
};

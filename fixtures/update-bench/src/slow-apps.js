'use strict';

// The random apps of find-slow.js. An app is only data: a tree of nodes, and the
// steps that happen to it. So it can be made smaller, and both versions of React always
// do the same.

const EVENTS = {
  click: ['MouseEvent', 'onClick'],
  dblclick: ['MouseEvent', 'onDoubleClick'],
  mousedown: ['MouseEvent', 'onMouseDown'],
  mouseup: ['MouseEvent', 'onMouseUp'],
  mousemove: ['MouseEvent', 'onMouseMove'],
  mouseover: ['MouseEvent', 'onMouseEnter'],
  mouseout: ['MouseEvent', 'onMouseLeave'],
  contextmenu: ['MouseEvent', 'onContextMenu'],
  pointerdown: ['PointerEvent', 'onPointerDown'],
  pointermove: ['PointerEvent', 'onPointerMove'],
  pointerover: ['PointerEvent', 'onPointerEnter'],
  pointerout: ['PointerEvent', 'onPointerLeave'],
  touchstart: ['Event', 'onTouchStart'],
  touchmove: ['Event', 'onTouchMove'],
  wheel: ['WheelEvent', 'onWheel'],
  scroll: ['Event', 'onScroll'],
  scrollend: ['Event', 'onScrollEnd'],
  keydown: ['KeyboardEvent', 'onKeyDown'],
  keyup: ['KeyboardEvent', 'onKeyUp'],
  input: ['Event', 'onChange'],
  change: ['Event', 'onChange'],
  beforeinput: ['Event', 'onBeforeInput'],
  focusin: ['FocusEvent', 'onFocus'],
  focusout: ['FocusEvent', 'onBlur'],
  submit: ['Event', 'onSubmit'],
  dragover: ['MouseEvent', 'onDragOver'],
  paste: ['Event', 'onPaste'],
  selectionchange: ['Event', 'onSelect'],
  load: ['Event', 'onLoad'],
  error: ['Event', 'onError'],
  play: ['Event', 'onPlay'],
  toggle: ['Event', 'onToggle'],
  animationend: ['Event', 'onAnimationEnd'],
  transitionend: ['Event', 'onTransitionEnd'],
};

// These have a state, so a step can update them.
const STATEFUL = [
  'state',
  'state',
  'memo',
  'class',
  'pure',
  'reducer',
  'forwardref',
  'provider',
  'boundary',
  'suspense',
  'activity',
  'layoutset',
  'effectset',
  'effects',
  'manyhooks',
  'deferred',
  'store',
  'input',
  'typing',
  'action',
  'checkbox',
  'textarea',
  'select',
  'refs',
  'html',
  'text',
  'attributes',
  'toggle',
  'list',
  'list',
  'list',
];
const STATELESS = [
  'element',
  'element',
  'plain',
  'fragment',
  'reader',
  'consumer',
  'handlers',
  'portal',
  'svg',
  'static',
  'form',
  'button',
  'chain',
];
const KINDS = [...STATEFUL, ...STATELESS];

const LIST_OPERATIONS = [
  'append',
  'prepend',
  'insert',
  'remove first',
  'remove last',
  'remove some',
  'reverse',
  'swap',
  'move last to first',
  'update every tenth',
  'update all',
  'replace all',
  'clear',
];
const ROW_KINDS = [
  'li',
  'nested',
  'component',
  'memo',
  'compared',
  'text',
  'class',
];

function createRandom(seed) {
  let state = seed * 7919 + 1;
  return count => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % count;
  };
}

function createApp(seed) {
  const random = createRandom(seed);
  let nextId = 0;
  // Small apps, because a cause is easier to see if there isn't much else.
  const maxDepth = 1 + random(4);
  const createNode = depth => {
    const kind = KINDS[random(KINDS.length)];
    const node = {id: nextId++, kind, children: []};
    if (kind === 'list') {
      node.count = [1, 3, 10, 40, 100][random(5)];
      node.row = ROW_KINDS[random(ROW_KINDS.length)];
      node.hasKeys = random(4) > 0;
    } else if (
      kind === 'provider' ||
      kind === 'reader' ||
      kind === 'consumer'
    ) {
      node.context = random(2);
    } else if (kind === 'chain') {
      node.count = [3, 10, 40][random(3)];
    }
    if (depth < maxDepth) {
      node.children = Array.from({length: random(4)}, () =>
        createNode(depth + 1)
      );
    }
    return node;
  };
  const tree = {id: 'root', kind: 'state', children: []};
  tree.children = Array.from({length: 1 + random(3)}, () => createNode(0));

  const nodes = getNodes(tree);
  const stateful = nodes.filter(({kind}) => STATEFUL.includes(kind));
  const lists = nodes.filter(({kind}) => kind === 'list');
  const pick = list => list[random(list.length)];
  const eventNames = Object.keys(EVENTS);
  const steps = Array.from({length: 8}, () => {
    switch (random(14)) {
      case 0:
      case 1:
      case 2:
        return {do: 'event', name: pick(eventNames), at: random(1000)};
      case 3:
      case 4:
        if (lists.length > 0) {
          return {
            do: 'list',
            id: pick(lists).id,
            operation: pick(LIST_OPERATIONS),
          };
        }
      // fallthrough
      case 5:
      case 6:
      case 7:
        return {
          do: 'update',
          ids: Array.from({length: 1 + random(3)}, () => pick(stateful).id),
          how: pick(['sync', 'sync', 'event', 'transition', 'default']),
        };
      case 8:
        return {do: 'same', ids: [pick(stateful).id]};
      case 9:
        return {do: 'loop', ids: [pick(stateful).id]};
      case 10:
        return {do: 'resolve'};
      case 11:
        return {do: 'root'};
      case 12:
        return {do: 'focus', at: random(1000)};
      default:
        return pick([
          {do: 'store'},
          {do: 'roots'},
          {do: 'remount'},
          {do: 'unmount'},
        ]);
    }
  });
  const start = {do: random(4) === 0 ? 'hydrate' : 'mount'};
  // Many apps render <html> too. The server only makes HTML for an element here.
  const isDocument = seed % 4 === 0 && start.do === 'mount';
  return {
    tree: isDocument
      ? {id: 'document', kind: 'document', children: [tree]}
      : tree,
    steps: [start, ...steps],
  };
}

function getNodes(node) {
  return [node, ...node.children.flatMap(getNodes)];
}

function describeStep(step) {
  switch (step.do) {
    case 'event':
      return step.name;
    case 'list':
      return `list: ${step.operation}`;
    case 'update':
      return `update (${step.how})`;
    case 'same':
      return 'set the same state';
    case 'loop':
      return '10 updates in a row';
    default:
      return step.do;
  }
}

function describeNode(node) {
  const details = [];
  if (node.kind === 'list') {
    details.push(node.count, node.row, node.hasKeys ? 'keys' : 'no keys');
  } else if (node.kind === 'chain') {
    details.push(node.count);
  }
  const own = node.kind + (details.length > 0 ? `[${details.join(' ')}]` : '');
  return node.children.length === 0
    ? own
    : `${own}(${node.children.map(describeNode).join(', ')})`;
}

// Smaller versions of an app that still have the last step.
function* getSmallerApps({tree, steps}) {
  for (let i = steps.length - 2; i > 0; i--) {
    yield {tree, steps: steps.filter((_, j) => j !== i)};
  }
  if (steps.length > 1 && steps[0].do === 'hydrate') {
    yield {tree, steps: [{do: 'mount'}, ...steps.slice(1)]};
  }
  if (tree.kind === 'document' && tree.children.length === 1) {
    yield {tree: tree.children[0], steps};
  }
  const variants = [];
  const visit = (node, replace) => {
    node.children.forEach((child, i) => {
      const before = node.children.slice(0, i);
      const after = node.children.slice(i + 1);
      const withChildren = children => replace({...node, children});
      variants.push(withChildren([...before, ...after]));
      variants.push(withChildren([...before, ...child.children, ...after]));
      if (child.count > 1) {
        const count = child.count > 10 ? 10 : child.count > 3 ? 3 : 1;
        variants.push(withChildren([...before, {...child, count}, ...after]));
      }
      if (child.kind !== 'element' && child.children.length > 0) {
        variants.push(
          withChildren([...before, {...child, kind: 'element'}, ...after])
        );
      }
      visit(child, newChild => withChildren([...before, newChild, ...after]));
    });
  };
  visit(tree, newTree => newTree);
  for (const variant of variants) {
    yield {tree: variant, steps};
  }
  const last = steps[steps.length - 1];
  if (last.ids !== undefined && last.ids.length > 1) {
    for (const id of last.ids) {
      yield {tree, steps: [...steps.slice(0, -1), {...last, ids: [id]}]};
    }
  }
}

// The components for each kind of node. Those with children use elements that can have
// all others in them, because the browser moves them in the HTML of a page otherwise.
// There's no `document` on the server.
function createComponents({React, ReactDOM}, document, isHydrating) {
  const {createElement: h, useState, useEffect, useLayoutEffect} = React;
  const setters = new Map();
  const requests = new Map();
  const contexts = [React.createContext(0), React.createContext(0)];
  const listeners = new Set();
  let storeValue = 0;
  const store = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => storeValue,
    set(value) {
      storeValue = value;
      listeners.forEach(listener => listener());
    },
  };
  const noop = () => {};
  const add = count => count + 1;

  function useCounter(id) {
    const [count, setCount] = useState(0);
    setters.set(id, setCount);
    return count;
  }
  const renderChildren = (node, value) =>
    node.children.map(child => h(Node, {key: child.id, node: child, value}));

  function readData(key) {
    let request = requests.get(key);
    if (request === undefined && isHydrating()) {
      // The page has it already.
      const promise = Promise.resolve(key);
      promise.status = 'fulfilled';
      promise.value = key;
      request = {promise, isDone: true};
      requests.set(key, request);
    } else if (request === undefined) {
      let resolve;
      request = {promise: new Promise(r => (resolve = r)), isDone: false};
      request.resolve = () => {
        request.isDone = true;
        resolve(key);
      };
      requests.set(key, request);
    }
    return React.use(request.promise);
  }
  const Data = ({name}) => h('b', null, readData(name));
  const Thrower = ({count}) => {
    if (count % 2 === 1) {
      throw new Error('expected');
    }
    return 'fine';
  };

  class Counter extends React.Component {
    state = {count: 0};
    constructor(props) {
      super(props);
      setters.set(props.node.id, update =>
        this.setState(({count}) => ({count: update(count)}))
      );
    }
    componentDidMount() {}
    componentDidUpdate() {}
    render() {
      const {node} = this.props;
      return h(
        'article',
        null,
        this.state.count,
        renderChildren(node, this.state.count)
      );
    }
  }
  class PureCounter extends React.PureComponent {
    state = {count: 0};
    constructor(props) {
      super(props);
      setters.set(props.node.id, update =>
        this.setState(({count}) => ({count: update(count)}))
      );
    }
    render() {
      return h('p', {title: this.state.count}, 'pure');
    }
  }
  class Boundary extends React.Component {
    state = {error: null};
    static getDerivedStateFromError(error) {
      return {error};
    }
    componentDidUpdate(previous) {
      if (previous.count !== this.props.count && this.state.error !== null) {
        this.setState({error: null});
      }
    }
    render() {
      return this.state.error === null ? this.props.children : 'caught';
    }
  }

  const rows = {
    li: ({key, value}) => h('li', {key, title: value}, 'row'),
    text: ({key, value}) => h('li', {key}, value),
    nested: ({key, value}) =>
      h(
        'li',
        {key},
        h('span', {className: 'a'}, 'row ', value),
        h('a', {href: '#'}, h('i', null, 'icon'))
      ),
    component: ({key, value}) => h(RowComponent, {key, value}),
    memo: ({key, value}) => h(MemoRow, {key, value}),
    compared: ({key, value}) => h(ComparedRow, {key, value}),
    class: ({key, value}) => h(ClassRow, {key, value}),
  };
  const RowComponent = ({value}) => h('li', null, h('b', null, value), 'row');
  const MemoRow = React.memo(RowComponent);
  const ComparedRow = React.memo(RowComponent, (a, b) => a.value === b.value);
  class ClassRow extends React.Component {
    render() {
      return h('li', {title: this.props.value}, 'row');
    }
  }
  function List({node}) {
    const [items, setItems] = useState(() =>
      Array.from({length: node.count}, (_, i) => ({id: i, value: 0}))
    );
    setters.set(node.id, update =>
      setItems(
        typeof update === 'string'
          ? previous => changeList(previous, update)
          : previous =>
              previous.map(item => ({...item, value: update(item.value)}))
      )
    );
    const renderRow = rows[node.row];
    return h(
      'ul',
      null,
      ...(node.hasKeys
        ? [items.map(({id, value}) => renderRow({key: id, value}))]
        : items.map(({value}) => renderRow({value})))
    );
  }

  function SendButton({count}) {
    const {pending} = ReactDOM.useFormStatus();
    return h('button', {disabled: pending, title: count}, 'send');
  }

  const Memo = React.memo(({node}) => {
    const count = useCounter(node.id);
    return h('article', {title: count}, 'memo', renderChildren(node, 0));
  });
  const Forwarding = React.forwardRef(({node}, ref) => {
    const count = useCounter(node.id);
    React.useImperativeHandle(ref, () => ({count}), [count]);
    return h('article', null, count, renderChildren(node, count));
  });
  const ForwardingParent = props =>
    h(Forwarding, {...props, ref: React.useRef(null)});
  const Chain = ({count, value}) =>
    count === 0 ? h('b', null, value) : h(Chain, {count: count - 1, value});

  const handlers = {};
  for (const name in EVENTS) {
    handlers[EVENTS[name][1]] = noop;
  }

  const components = {
    state({node}) {
      const count = useCounter(node.id);
      return h('div', {title: count}, renderChildren(node, count));
    },
    memo: Memo,
    class: Counter,
    pure: PureCounter,
    reducer({node}) {
      const [count, dispatch] = React.useReducer((c, update) => update(c), 0);
      setters.set(node.id, dispatch);
      return h('article', null, count, renderChildren(node, count));
    },
    forwardref: ForwardingParent,
    provider({node}) {
      const count = useCounter(node.id);
      return h(
        contexts[node.context].Provider,
        {value: count},
        // The same elements each time, so only the readers have to render.
        React.useMemo(() => renderChildren(node, 0), [node])
      );
    },
    boundary({node, value}) {
      const count = useCounter(node.id);
      return h(
        Boundary,
        {count},
        renderChildren(node, value),
        h(Thrower, {count})
      );
    },
    suspense({node, value}) {
      const count = useCounter(node.id);
      return h(
        React.Suspense,
        {fallback: h('i', null, 'loading')},
        renderChildren(node, value),
        h(Data, {name: `${node.id}:${count}`})
      );
    },
    activity({node, value}) {
      const count = useCounter(node.id);
      return h(
        React.Activity,
        {mode: count % 2 === 1 ? 'hidden' : 'visible'},
        h('p', null, 'content'),
        renderChildren(node, value)
      );
    },
    layoutset({node}) {
      const count = useCounter(node.id);
      const [size, setSize] = useState(0);
      useLayoutEffect(() => setSize(count), [count]);
      return h('article', {title: size}, count, renderChildren(node, size));
    },
    effectset({node}) {
      const count = useCounter(node.id);
      const [size, setSize] = useState(0);
      useEffect(() => setSize(count), [count]);
      return h('article', {title: size}, count, renderChildren(node, size));
    },
    effects({node, value}) {
      const count = useCounter(node.id);
      useEffect(() => noop, [count, value]);
      useLayoutEffect(() => noop, [count, value]);
      React.useInsertionEffect(() => noop, [count, value]);
      return h('article', null, renderChildren(node, value));
    },
    manyhooks({node, value}) {
      const count = useCounter(node.id);
      useState(0);
      const ref = React.useRef(null);
      const total = React.useMemo(() => count + value, [count, value]);
      const onClick = React.useCallback(noop, [count]);
      React.useId();
      React.useContext(contexts[0]);
      useEffect(noop, []);
      React.useTransition();
      return h('article', {ref, onClick}, total, renderChildren(node, total));
    },
    deferred({node}) {
      const count = React.useDeferredValue(useCounter(node.id));
      return h('article', null, count, renderChildren(node, count));
    },
    store({node}) {
      const count = useCounter(node.id);
      const value = React.useSyncExternalStore(
        store.subscribe,
        store.get,
        store.get
      );
      return h('p', {title: count}, value);
    },
    typing({node}) {
      const [text, setText] = useState('');
      setters.set(node.id, () => setText(previous => previous + 'a'));
      return h(
        'label',
        null,
        h('input', {
          value: text,
          onChange: event => setText(event.target.value),
        }),
        text.length
      );
    },
    action({node}) {
      const count = useCounter(node.id);
      const [sent, send] = React.useActionState(
        async previous => previous + 1,
        0
      );
      return h(
        'form',
        {action: send},
        h('input', {name: 'a', defaultValue: 'a'}),
        h(SendButton, {count}),
        sent
      );
    },
    input({node}) {
      const count = useCounter(node.id);
      return h('input', {value: 'text ' + count, onChange: noop});
    },
    checkbox({node}) {
      const count = useCounter(node.id);
      return h('input', {
        type: 'checkbox',
        checked: count % 2 === 1,
        onChange: noop,
      });
    },
    textarea({node}) {
      const count = useCounter(node.id);
      return h('textarea', {value: 'text ' + count, onChange: noop});
    },
    select({node}) {
      const count = useCounter(node.id);
      return h(
        'select',
        {value: 'o' + (count % 3), onChange: noop},
        [0, 1, 2].map(i => h('option', {key: i, value: 'o' + i}, i))
      );
    },
    refs({node, value}) {
      const count = useCounter(node.id);
      return h(
        'article',
        {ref: () => {}, title: count},
        renderChildren(node, value)
      );
    },
    html({node}) {
      const count = useCounter(node.id);
      return h('p', {dangerouslySetInnerHTML: {__html: `<b>${count}</b>`}});
    },
    text({node}) {
      return h('p', null, 'count: ', useCounter(node.id));
    },
    attributes({node, value}) {
      const count = useCounter(node.id);
      return h(
        'div',
        {
          className: 'a' + count,
          id: 'a' + count,
          style: {color: count % 2 ? 'red' : 'blue', width: count},
          'data-count': count,
          'aria-label': 'label',
          onClick: () => {},
        },
        renderChildren(node, value)
      );
    },
    toggle({node, value}) {
      const count = useCounter(node.id);
      return h(
        'div',
        null,
        count % 2 === 0 ? h('b', null, 'closed') : renderChildren(node, value),
        count % 2 === 1 && h('i', null, 'open')
      );
    },
    list: List,
    document: ({node, value}) =>
      h(
        'html',
        null,
        h('head', null),
        h('body', null, h('main', null, renderChildren(node, value)))
      ),
    element: ({node, value}) =>
      h('div', {title: value}, renderChildren(node, value)),
    plain: ({node, value}) =>
      h(
        'section',
        null,
        h('h1', null, 'title'),
        h('p', null, 'text ', h('b', null, value)),
        h('ul', null, h('li', null, 'a'), h('li', null, 'b')),
        renderChildren(node, value)
      ),
    fragment: ({node, value}) =>
      h(React.Fragment, null, 'text', renderChildren(node, value)),
    reader: ({node}) =>
      h('p', {title: React.useContext(contexts[node.context])}, 'reader'),
    consumer: ({node}) =>
      h(contexts[node.context].Consumer, null, value => h('b', null, value)),
    handlers: ({node, value}) =>
      h('div', handlers, renderChildren(node, value)),
    portal: ({node, value}) =>
      // A page can only have these after it hydrated.
      isHydrating()
        ? null
        : ReactDOM.createPortal(
            h('div', null, 'portal', renderChildren(node, value)),
            document.getElementById('portal')
          ),
    svg: ({value}) =>
      h(
        'svg',
        {viewBox: '0 0 9 9'},
        h('g', null, h('path', {d: 'M0 0', strokeWidth: value}))
      ),
    static: () => h('div', null, h('p', null, 'static'), h('hr')),
    // A form can't be in another one.
    form: ({node, value}) =>
      h(
        React.Fragment,
        null,
        h(
          'form',
          {onSubmit: event => event.preventDefault()},
          h('input', {name: 'a', defaultValue: 'a'}),
          h('button', null, 'send')
        ),
        renderChildren(node, value)
      ),
    button: ({value}) =>
      h('button', {onClick: noop, disabled: value % 2 === 1}, 'button'),
    chain: ({node, value}) => h(Chain, {count: node.count, value}),
  };

  function Node({node, value}) {
    return h(components[node.kind], {node, value});
  }
  return {Node, setters, requests, store, add};
}

function changeList(items, operation) {
  const nextId = items.reduce((id, item) => Math.max(id, item.id), -1) + 1;
  const create = i => ({id: nextId + i, value: 0});
  const middle = items.length >> 1;
  const update = item => ({...item, value: item.value + 1});
  switch (operation) {
    case 'append':
      return [...items, create(0)];
    case 'prepend':
      return [create(0), ...items];
    case 'insert':
      return [...items.slice(0, middle), create(0), ...items.slice(middle)];
    case 'remove first':
      return items.slice(1);
    case 'remove last':
      return items.slice(0, -1);
    case 'remove some':
      return items.filter((_, i) => i % 3 !== 1);
    case 'reverse':
      return items.slice().reverse();
    case 'swap':
      return items.map((item, i) =>
        i === 1
          ? items[items.length - 1]
          : i === items.length - 1 && i > 0
            ? items[1]
            : item
      );
    case 'move last to first':
      return items.length === 0 ? items : [items.at(-1), ...items.slice(0, -1)];
    case 'update every tenth':
      return items.map((item, i) => (i % 10 === 0 ? update(item) : item));
    case 'update all':
      return items.map(update);
    case 'replace all':
      return items.map((_, i) => create(i));
    case 'clear':
      return [];
    default:
      throw new Error('Unknown operation: ' + operation);
  }
}

module.exports = {
  EVENTS,
  createApp,
  createComponents,
  describeNode,
  describeStep,
  getSmallerApps,
};

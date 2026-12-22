'use strict';

/**
 * Makes up a random app that can be rendered to HTML and hydrated. Both the
 * server and the client render it with `createComponents`, each with its own
 * React.
 */

const {
  createSharedComponents,
  createWaitingActions,
} = require('./random-components');
const {createInputComponents} = require('./random-inputs');

// These are only in an app if they're asked for, so that seeds stay the same apps.
const EXTRA_FEATURES = ['children', 'editable', 'forms', 'throws', 'inputs'];

const COMPONENT_KINDS = [
  // Kinds that are in here more often are picked more often.
  ...['suspense', 'suspense', 'suspense', 'suspense', 'suspense'],
  ...['function', 'function', 'function', 'host', 'host', 'memo', 'class'],
  ...['provider', 'consumer', 'consumer', 'input', 'ref', 'list', 'store'],
  ...['activity', 'toggle', 'mismatch'],
];

// How the server's HTML can be different from what the client renders. React
// doesn't report the last two.
const MISMATCHES = [
  'text',
  'element',
  'only on the client',
  'only on the server',
  'error on the server',
  'attribute',
  'suppressed',
];

const LATE_STATES = ['no data', 'ready', 'late'];

// An app is a tree of these descriptions. `createComponents` renders them.
function createRandomTree(random, features = []) {
  let lastId = 0;
  const kinds = [
    ...COMPONENT_KINDS,
    ...features.flatMap(feature => [feature, feature, feature]),
  ];
  // Without a boundary around it, a mismatch renders everything on the client,
  // and then there's nothing left to hydrate. So only some apps can have that.
  const canMismatchAnywhere = random(12) === 0;

  function pickKind(depth, isInBoundary) {
    if (depth === 0) {
      return 'function';
    }
    const kind = kinds[random(kinds.length)];
    if (kind === 'mismatch' && !isInBoundary && !canMismatchAnywhere) {
      return 'suspense';
    }
    return kind;
  }

  function pickMismatch(isInBoundary) {
    const mismatch = MISMATCHES[random(MISMATCHES.length)];
    // The server has no HTML at all if there's an error outside of a boundary.
    return mismatch === 'error on the server' && !isInBoundary
      ? 'text'
      : mismatch;
  }

  function pickChildCount(kind, depth) {
    if (depth === 0) {
      return 4 + random(3);
    }
    if (depth > 5 || kind === 'list' || kind === 'input') {
      return 0;
    }
    return depth < 3 ? 1 + random(3) : random(3);
  }

  function createNode(depth, isInBoundary) {
    const kind = pickKind(depth, isInBoundary);
    const node = {
      id: ++lastId,
      kind,
      // Which dependencies the effects have, and other small variations.
      variant: random(3),
      // Whether the value of the parent reaches the children.
      passesValue: random(2) === 0,
      // When the data of a boundary is there.
      serverData: LATE_STATES[random(3)],
      clientData: LATE_STATES[random(3)],
      mismatch: pickMismatch(isInBoundary),
      children: [],
      row: null,
    };
    if (kind === 'inputs') {
      node.pick = random(1e9);
    }
    const areChildrenInBoundary = isInBoundary || kind === 'suspense';
    const childCount = pickChildCount(kind, depth);
    for (let i = 0; i < childCount; i++) {
      node.children.push(createNode(depth + 1, areChildrenInBoundary));
    }
    if (kind === 'list') {
      node.row = createNode(depth + 2, isInBoundary);
    }
    return node;
  }

  return createNode(0, false);
}

// What the components of one running app share with the code around it.
function createAppState(isServer) {
  return {
    isServer,
    // Everything that happened since the last step, in order.
    log: [],
    // How to update each mounted component. The key is its path: r/2/5 is node
    // 5 in node 2 in the root, r/2/5#3 is row 3 of the list r/2/5, and r/2! is
    // what's inside of the boundary r/2.
    setters: new Map(),
    renderCount: 0,
    lastRenderedPath: null,
    // What components suspend on, by path.
    requests: new Map(),
    // Boundaries whose data comes late on the client. The server collects these,
    // so that both builds have the same list, whatever they rendered so far.
    lateOnClient: new Set(),
    store: {value: 0, listeners: new Set()},
    // The event that's dispatched right now. React creates a new one if it
    // replays an event later, and that's how handlers know.
    currentEvent: null,
    replayedCount: 0,
    // What the mouse is over, by path.
    enteredPaths: new Set(),
    actions: createWaitingActions(),
  };
}

function createRequest() {
  const request = {isDone: false, promise: null, resolve: null};
  request.promise = new Promise(resolve => {
    request.resolve = () => {
      request.isDone = true;
      resolve();
    };
  });
  return request;
}

function getRequest(app, path) {
  if (!app.requests.has(path)) {
    app.requests.set(path, createRequest());
  }
  return app.requests.get(path);
}

// Returns the component that renders a node of the tree.
//
// All of them get the same props: `node` is the description, `id` the path, and
// `value` a number from the parent. Most have a number as state, which updates
// increase, and which changes what they render. An element with `data-path`
// belongs to the component with that path.
function createComponents({React, ReactDOM, Scheduler}, app) {
  const {createElement} = React;
  const ThemeContext = React.createContext(0);
  const stableRefs = new Map();

  function log(message) {
    app.log.push(message);
  }

  // Every component calls this when it renders. The mock Scheduler counts these,
  // and can stop a render after any number of them.
  function trackRender(id) {
    if (!app.isServer) {
      app.renderCount++;
      app.lastRenderedPath = id;
      Scheduler.log(id);
    }
  }

  function renderChildren(node, id, value) {
    return node.children.map(child =>
      createElement(Node, {
        key: child.id,
        node: child,
        id: id + '/' + child.id,
        value,
      })
    );
  }

  // Makes it possible to update a component from outside, while it's mounted.
  function useSetter(id, setState) {
    React.useInsertionEffect(() => {
      app.setters.set(id, setState);
      return () => {
        if (app.setters.get(id) === setState) {
          app.setters.delete(id);
        }
      };
    }, [id, setState]);
  }

  function useCounter(id) {
    const [state, setState] = React.useState(0);
    useSetter(id, setState);
    return [state, setState];
  }

  function useLoggedEffects(node, id, state) {
    React.useInsertionEffect(
      () => {
        log(`insertion effect ${id} ${state}`);
        return () => log(`insertion cleanup ${id} ${state}`);
      },
      node.variant === 0 ? [] : [state]
    );
    React.useLayoutEffect(
      () => {
        log(`layout effect ${id} ${state}`);
        return () => log(`layout cleanup ${id} ${state}`);
      },
      node.variant === 1 ? undefined : [state]
    );
    React.useEffect(
      () => {
        log(`effect ${id} ${state}`);
        return () => log(`effect cleanup ${id} ${state}`);
      },
      node.variant === 2 ? [] : [state]
    );
  }

  // An id from the server has to be the same on the client. If a component only
  // renders on the client, its id is a count of how many there were before, and
  // that can be different if a render started again.
  function useComparableId(id) {
    const reactId = React.useId();
    const comparableId = reactId.startsWith('_R_') ? reactId : 'client';
    React.useLayoutEffect(() => {
      log(`id ${id} ${comparableId}`);
    }, [id, comparableId]);
    return comparableId;
  }

  function logEvent(name, id, state) {
    return event => {
      const isReplayed = event.nativeEvent !== app.currentEvent;
      if (isReplayed) {
        app.replayedCount++;
      }
      log(`${name} ${id} ${state}${isReplayed ? ' (replayed)' : ''}`);
    };
  }

  // A ref callback that stays the same between renders. Some have a cleanup, and
  // the others are called with null.
  function getStableRef(id, hasCleanup) {
    if (!stableRefs.has(id)) {
      stableRefs.set(id, element => {
        if (element === null) {
          log(`ref ${id} null`);
          return undefined;
        }
        log(`ref ${id} ${element.nodeName}`);
        return hasCleanup ? () => log(`ref cleanup ${id}`) : undefined;
      });
    }
    return stableRefs.get(id);
  }

  function HostElement({node, id, value}) {
    return createElement(
      'div',
      {
        className: 'c' + value,
        ref:
          node.variant === 0 ? getStableRef(id, node.passesValue) : undefined,
        onClick: node.variant === 1 ? logEvent('click', id, value) : undefined,
      },
      node.id,
      renderChildren(node, id, value)
    );
  }

  function FunctionComponent({node, id, value}) {
    trackRender(id);
    const [state, setState] = useCounter(id);
    useLoggedEffects(node, id, state);
    const comparableId = useComparableId(id);
    React.useLayoutEffect(() => () => app.enteredPaths.delete(id), [id]);
    const logClick = logEvent('click', id, state);
    return createElement(
      'div',
      {
        'data-path': id,
        title: state,
        onClick(event) {
          logClick(event);
          if (node.variant === 2) {
            setState(count => count + 1);
          }
        },
        onMouseOver: logEvent('mouseover', id, state),
        onPointerOver: logEvent('pointerover', id, state),
        onMouseEnter() {
          // React today misses it if the mouse comes from what isn't hydrated, so this
          // isn't compared. But nothing is entered twice.
          if (app.enteredPaths.has(id)) {
            log(`entered ${id} twice`);
          }
          app.enteredPaths.add(id);
        },
        onMouseLeave: () => app.enteredPaths.delete(id),
        onFocus: logEvent('focus', id, state),
      },
      createElement('small', null, comparableId),
      state,
      renderChildren(node, id, node.passesValue ? value + state : state)
    );
  }

  const MemoComponent = React.memo(FunctionComponent);

  // Classes can't use the hook.
  function ClassSetter({id, setState}) {
    useSetter(id, setState);
    return null;
  }

  class ClassComponent extends React.Component {
    state = {count: 0, valueFromProps: null};

    static getDerivedStateFromProps(props) {
      return {valueFromProps: props.value};
    }

    updateCount = update => {
      this.setState(
        state => ({count: update(state.count)}),
        () => log(`setState callback ${this.props.id} ${this.state.count}`)
      );
    };

    componentDidMount() {
      log(`didMount ${this.props.id}`);
    }

    componentDidUpdate(prevProps, prevState) {
      const props = `${prevProps.value}>${this.props.value}`;
      const state = `${prevState.count}>${this.state.count}`;
      log(`didUpdate ${this.props.id} ${props} ${state}`);
    }

    componentWillUnmount() {
      log(`willUnmount ${this.props.id} ${this.state.count}`);
    }

    render() {
      const {node, id} = this.props;
      const {count, valueFromProps} = this.state;
      trackRender(id);
      return createElement(
        'section',
        {
          'data-path': id,
          title: count,
          onClick: logEvent('click', id, count),
        },
        createElement(ClassSetter, {id, setState: this.updateCount}),
        count,
        '/',
        valueFromProps,
        renderChildren(node, id, count)
      );
    }
  }

  // Adds, removes and moves rows, depending on the state.
  function List({node, id}) {
    trackRender(id);
    const [state] = useCounter(id);
    const rows = [0, 1, 2].filter(
      row => (state >> row) % 2 === 0 || row === state % 3
    );
    if (state % 2 === 1) {
      rows.reverse();
    }
    return createElement(
      'ul',
      {'data-path': id},
      rows.map(row => {
        const rowId = id + '#' + row;
        return createElement(
          'li',
          {key: row, ref: getStableRef(rowId, node.passesValue)},
          row,
          createElement(Node, {node: node.row, id: rowId, value: state % 2})
        );
      })
    );
  }

  function Provider({node, id}) {
    trackRender(id);
    const [state] = useCounter(id);
    return createElement(
      ThemeContext,
      {value: state},
      renderChildren(node, id, 0)
    );
  }

  // It's memo, so that only the context can make it render again.
  const Consumer = React.memo(function Consumer({node, id}) {
    trackRender(id);
    const [state] = useCounter(id);
    const theme = React.useContext(ThemeContext);
    React.useLayoutEffect(() => {
      log(`theme ${id} ${theme}`);
    }, [id, theme]);
    return createElement(
      'i',
      {'data-path': id, title: theme},
      theme,
      '/',
      state,
      renderChildren(node, id, 0)
    );
  });

  // Users can type before React is there. Each of these fields does something
  // different then.
  function Inputs({id}) {
    trackRender(id);
    const [state, setState] = useCounter(id);
    const logChange = event => {
      const {type, value, checked} = event.target;
      log(`change ${id} ${type} ${value} ${checked}`);
    };
    return createElement(
      'label',
      {'data-path': id},
      createElement('input', {
        value: 'v' + state,
        onChange(event) {
          logChange(event);
          setState(count => count + 1);
        },
      }),
      createElement('input', {
        type: 'checkbox',
        checked: state % 2 === 1,
        onChange: logChange,
      }),
      createElement('input', {defaultValue: 'd' + state, onChange: logChange}),
      createElement('textarea', {value: 't' + state, onChange: logChange}),
      createElement(
        'select',
        {value: 'o' + (state % 3), onChange: logChange},
        ['o0', 'o1', 'o2'].map(option =>
          createElement('option', {key: option, value: option}, option)
        )
      )
    );
  }

  // The ref changes with every second state, and the element with every fifth.
  function ElementWithRef({node, id}) {
    trackRender(id);
    const [state] = useCounter(id);
    const isOdd = state % 2;
    const ref = React.useCallback(
      element => {
        log(`own ref ${id} ${isOdd} ${element ? element.nodeName : null}`);
      },
      [id, isOdd]
    );
    return createElement(
      state % 5 === 4 ? 'em' : 'b',
      {'data-path': id, ref},
      state,
      renderChildren(node, id, state)
    );
  }

  // It's memo, so that an update of the parent only reaches the boundary if it
  // changes the value.
  const SuspenseBoundary = React.memo(function SuspenseBoundary({
    node,
    id,
    value,
  }) {
    trackRender(id);
    const [state] = useCounter(id);
    return createElement(
      React.Suspense,
      {fallback: createElement('s', null, 'waiting for ', id)},
      createElement(BoundaryContent, {node, id: id + '!', value: value + state})
    );
  });

  // Suspends until the data is there. That's at a different time on the server
  // and on the client, like with code that the client still has to load.
  function useData(node, id) {
    const data = app.isServer ? node.serverData : node.clientData;
    if (app.isServer && node.clientData === 'late') {
      app.lateOnClient.add(id);
    }
    if (data === 'no data') {
      return;
    }
    const request = getRequest(app, id);
    const isLate = app.isServer ? data === 'late' : app.lateOnClient.has(id);
    if (!isLate && !request.isDone) {
      request.resolve();
    }
    React.use(request.promise);
  }

  function WaitsForData({node, id}) {
    trackRender(id);
    useData(node, id);
    return createElement('u', null, 'data');
  }

  function BoundaryContent({node, id, value}) {
    trackRender(id);
    const [state] = useCounter(id);
    React.useLayoutEffect(() => {
      log(`content ${id} is there`);
      return () => log(`content ${id} is gone`);
    }, [id]);
    React.useEffect(() => {
      log(`content effect ${id}`);
      return () => log(`content effect cleanup ${id}`);
    }, [id]);
    return [
      createElement('q', {key: 'text', 'data-path': id}, value, '/', state),
      ...renderChildren(node, id, value),
      // It's last, so that what's before it renders before it suspends.
      createElement(WaitsForData, {key: 'data', node, id}),
    ];
  }

  // On the server, and until everything is hydrated, it's always 0.
  function StoreReader({node, id}) {
    trackRender(id);
    const [state] = useCounter(id);
    const value = React.useSyncExternalStore(
      // A new function every time, so React subscribes again.
      listener => {
        app.store.listeners.add(listener);
        log(`subscribe ${id}`);
        return () => {
          app.store.listeners.delete(listener);
          log(`unsubscribe ${id}`);
        };
      },
      () => app.store.value,
      () => 0
    );
    React.useLayoutEffect(() => {
      log(`store ${id} ${value}`);
    }, [id, value]);
    return createElement(
      'tt',
      {'data-path': id},
      value,
      '/',
      state,
      renderChildren(node, id, value)
    );
  }

  // The server doesn't send what's hidden. What's visible hydrates later, like
  // the content of a Suspense boundary.
  function ActivityBoundary({node, id}) {
    trackRender(id);
    const [state] = useCounter(id);
    const isHidden = (state + (node.variant === 0 ? 1 : 0)) % 2 === 1;
    return createElement(
      React.Activity,
      {mode: isHidden ? 'hidden' : 'visible'},
      createElement('p', null, state),
      renderChildren(node, id, state)
    );
  }

  // Can remove a boundary before it's hydrated.
  function Toggle({node, id, value}) {
    trackRender(id);
    const [state] = useCounter(id);
    return createElement(
      'nav',
      {'data-path': id},
      state % 2 === 0 ? renderChildren(node, id, value) : 'removed'
    );
  }

  function Mismatch({node, id, value}) {
    trackRender(id);
    const [state] = useCounter(id);
    const {isServer} = app;
    const side = isServer ? 'server' : 'client';
    const content = [state, renderChildren(node, id, value)];
    const props = {'data-path': id};
    switch (node.mismatch) {
      case 'text':
        return createElement('code', props, side, ...content);
      case 'element':
        return createElement(isServer ? 'ins' : 'del', props, ...content);
      case 'only on the client':
        return createElement(
          'code',
          props,
          isServer ? null : createElement('hr'),
          ...content
        );
      case 'only on the server':
        return createElement(
          'code',
          props,
          ...content,
          isServer ? createElement('hr') : null
        );
      case 'error on the server':
        if (isServer) {
          throw new Error(`${id} can't render on the server`);
        }
        return createElement('code', props, ...content);
      case 'attribute':
        return createElement('code', {...props, title: side}, ...content);
      case 'suppressed':
        return createElement(
          'code',
          props,
          createElement('var', {suppressHydrationWarning: true}, side),
          ...content
        );
      default:
        throw new Error('Unknown mismatch: ' + node.mismatch);
    }
  }

  const tools = {
    log,
    trackRender,
    renderChildren,
    ThemeContext,
    useCounter: id => useCounter(id)[0],
    useFormStatus: ReactDOM.useFormStatus,
    getPathProps: id => ({'data-path': id}),
    // The server has nothing for a portal.
    createPortal: children =>
      app.isServer ? null : ReactDOM.createPortal(children, document.body),
    waitForAction: () => app.actions.wait(),
    isHydrated: true,
    countsChanges: true,
  };
  const shared = createSharedComponents(React, tools);
  const inputs = createInputComponents(React, tools);

  // Components that don't use `value` don't get it, so that memo can skip them.
  // Some get only two different values, for the same reason.
  function Node({node, id, value}) {
    switch (node.kind) {
      case 'host':
        // Not a component of its own, so that `Node` returns the element.
        return HostElement({node, id, value});
      case 'function':
        return createElement(FunctionComponent, {node, id, value});
      case 'memo':
        return createElement(MemoComponent, {node, id, value: value % 2});
      case 'class':
        return createElement(ClassComponent, {node, id, value});
      case 'list':
        return createElement(List, {node, id});
      case 'provider':
        return createElement(Provider, {node, id});
      case 'consumer':
        return createElement(Consumer, {node, id});
      case 'input':
        return createElement(Inputs, {id});
      case 'ref':
        return createElement(ElementWithRef, {node, id});
      case 'suspense':
        return createElement(SuspenseBoundary, {
          node,
          id,
          value: node.passesValue ? value : 0,
        });
      case 'store':
        return createElement(StoreReader, {node, id});
      case 'activity':
        return createElement(ActivityBoundary, {node, id});
      case 'toggle':
        return createElement(Toggle, {node, id, value});
      case 'mismatch':
        return createElement(Mismatch, {node, id, value});
      case 'children':
        return createElement(shared.AllKindsOfChildren, {node, id, value});
      case 'inputs':
        return createElement(inputs.Input, {node, id, value});
      case 'editable':
        return createElement(shared.EditableText, {node, id});
      case 'forms':
        return createElement(shared.FormWithAction, {node, id, value});
      case 'throws':
        return createElement(shared.ErrorsOfChildren, {node, id, value});
      default:
        throw new Error('Unknown kind: ' + node.kind);
    }
  }

  // A build that has less left to render after an interruption can be done
  // before the next urgent update, and commit earlier than the other build. So
  // there are always more components left than a render is stopped after. They
  // come last, and render in every transition.
  function Tail({value}) {
    trackRender('tail');
    return createElement('wbr', {title: value});
  }

  function Tails() {
    const [state, setState] = React.useState(0);
    React.useInsertionEffect(() => {
      app.updateTail = () => setState(count => count + 1);
      return () => {
        app.updateTail = null;
      };
    }, []);
    return Array.from({length: 40}, (_, i) =>
      createElement(Tail, {key: i, value: state})
    );
  }

  return function App({tree, value}) {
    return createElement(
      React.Fragment,
      null,
      createElement(Node, {node: tree, id: 'r', value}),
      createElement(Tails)
    );
  };
}

module.exports = {
  EXTRA_FEATURES,
  createRandomTree,
  createAppState,
  createComponents,
  getRequest,
};

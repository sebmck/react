'use strict';

// Everything in one app. The other searches are each for one kind of app that broke before.
// But most bugs that they didn't find needed two features at once that had nothing to do with
// each other, like rows that move while a paused render has updated one of them.

const MAX_NODES = 40;

module.exports = {
  description: 'any features together, with updates anywhere',
  count: 1500,
  async run(page, random) {
    const {React, ReactDOM, load} = page;
    const h = React.createElement;
    const contexts = [0, 1].map(i => React.createContext(`default ${i}`));
    // Not the body, because in every fourth app that's a part of the first root.
    const outside = [page.createContainer(), page.createContainer()];
    const nodes = [];
    // By the number of a node. They stay after it's gone, because apps do that too.
    const setters = new Map();
    const actions = new Map();
    let storeValue = 0;
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const pick = list => list[random(list.length)];
    const failsAt = new Set();
    let resourceCount = 0;

    function useEverything(node, value) {
      const {id, effects} = node;
      if (effects & 1) {
        React.useLayoutEffect(
          () => page.effect(`layout ${id} ${value}`),
          [value]
        );
      }
      if (effects & 2) {
        React.useEffect(() => page.effect(`effect ${id} ${value}`), [value]);
      }
      if (effects & 4) {
        React.useInsertionEffect(
          () => page.effect(`insertion ${id} ${value}`),
          [value]
        );
      }
    }

    function useNumber(node) {
      const [value, setValue] = React.useState(0);
      setters.set(node.id, () => setValue(n => n + 1));
      return value;
    }

    // Each gets the node, the value of its own state, and its children as elements.
    const KINDS = {
      div: (node, value, children) =>
        h('div', {title: value, className: `c${value % 2}`}, ...children),
      text: (node, value, children) => [
        `text ${value}`,
        value % 2 ? null : h('b', {key: 'b'}, value),
        ...children,
      ],
      fragment: (node, value, children) =>
        h(
          React.Fragment,
          {key: value % 3 === 2 ? 'other' : 'same'},
          ...children
        ),
      // Its children move, appear and disappear.
      list(node, value, children) {
        // Without a key, a row is what's at its place.
        const shown = children.map((child, i) =>
          h(child.type, {...child.props, key: node.keys[i]})
        );
        const order = node.orders[value % node.orders.length];
        return h(
          'ul',
          null,
          order.map(i => shown[i % shown.length] ?? null)
        );
      },
      context: (node, value, children) =>
        h(contexts[node.option % 2], {value: `${node.id} ${value}`}, children),
      reader(node, value, children) {
        const read = contexts.map((context, i) =>
          i === 0 || value % 2 ? React.use(context) : 'nothing'
        );
        return [h('i', {key: 'i'}, read.join()), ...children];
      },
      suspense(node, value, children) {
        return h(
          React.Suspense,
          {fallback: h('em', null, `fallback ${node.id}`)},
          h(Waits, {name: `${node.id} ${value % 4}`, isOff: value % 4 === 0}),
          ...children
        );
      },
      activity: (node, value, children) =>
        h(
          React.Activity ?? React.Fragment,
          React.Activity && {
            mode: (value + node.option) % 2 ? 'hidden' : 'visible',
          },
          ...children
        ),
      suspenseList: (node, value, children) =>
        h(
          React.SuspenseList ?? React.unstable_SuspenseList ?? 'section',
          React.SuspenseList || React.unstable_SuspenseList
            ? {
                revealOrder: ['forwards', 'backwards', 'together'][
                  node.option % 3
                ],
                tail: node.option % 3 === 2 ? undefined : 'collapsed',
              }
            : null,
          children.slice(0, 1 + (value % 3)).map((child, i) =>
            h(
              React.Suspense,
              {key: node.keys[i], fallback: `row ${node.id} ${i}`},
              h(Waits, {
                name: `${node.id} ${i} ${value % 2}`,
                isOff: i === 1,
              }),
              child
            )
          )
        ),
      portal: (node, value, children) =>
        ReactDOM.createPortal(
          children,
          outside[node.option % 2],
          value % 3 === 2 ? 'other' : 'same'
        ),
      boundary: (node, value, children) =>
        h(Boundary, {node, version: value}, ...children),
      throws(node, value, children) {
        if (failsAt.has(`${node.id} ${value}`)) {
          throw new Error(`error ${node.id} ${value}`);
        }
        return h('q', null, value, ...children);
      },
      cascade(node, value, children) {
        const [copy, setCopy] = React.useState(value);
        const update = () => setCopy(value);
        React.useLayoutEffect(node.option % 2 ? update : () => {}, [value]);
        React.useEffect(node.option % 2 ? () => {} : update, [value]);
        return h('div', {title: copy}, copy === value ? children : null);
      },
      // It updates while it renders.
      derived(node, value, children) {
        const [last, setLast] = React.useState(value);
        if (last !== value) {
          setLast(value);
        }
        return h('div', {title: last}, ...children);
      },
      deferred(node, value, children) {
        const deferred = React.useDeferredValue(value, -1);
        return [
          h('s', {key: 's'}, value, ' ', deferred),
          h(Kept, {key: 'kept', value: deferred}),
          ...children,
        ];
      },
      pending(node, value, children) {
        const [isPending, start] = React.useTransition();
        const [other, setOther] = React.useState(0);
        actions.set(node.id, name =>
          start(async () => {
            setOther(n => n + 1);
            await load(name);
            start(() => setOther(n => n + 10));
          })
        );
        return h('div', {title: isPending ? 'pending' : other}, ...children);
      },
      optimistic(node, value, children) {
        const [shown, add] = React.useOptimistic(value, (n, by) => n + by);
        const [state, act] = React.useActionState(async (n, name) => {
          add(100);
          await load(name);
          return n + 1;
        }, 0);
        actions.set(node.id, name => React.startTransition(() => act(name)));
        const isLong = shown >= 100;
        return h('div', {title: state}, shown, isLong ? null : children);
      },
      store(node, value, children) {
        const current = React.useSyncExternalStore(subscribe, () => storeValue);
        return h('div', {title: current}, ...(current % 2 ? [] : children));
      },
      input: (node, value, children) =>
        h(
          'label',
          null,
          h(
            'input',
            node.option % 2
              ? {value: `v${value}`, onChange() {}}
              : {defaultValue: `v${value}`}
          ),
          ...children
        ),
      select: (node, value, children) => [
        h(
          'select',
          {key: 'select', value: value % 3, onChange() {}},
          [0, 1, 2].map(i => h('option', {key: i, value: i}, i))
        ),
        ...children,
      ],
      ref(node, value, children) {
        const {id} = node;
        // A new function each second time, and it's cleaned up in both ways.
        const ref = React.useCallback(
          element => {
            if (node.option % 2) {
              return page.effect(`ref ${id}`);
            }
            page.log(`ref ${id} ${element !== null}`);
            return undefined;
          },
          [value >> 1]
        );
        return h('div', {ref}, ...children);
      },
      fragmentRef(node, value, children) {
        const ref = React.useCallback(
          instance => page.log(`fragment ${node.id} ${instance !== null}`),
          []
        );
        const props = React.unstable_ViewTransition || React.Activity;
        return h(React.Fragment, props ? {ref} : null, ...children);
      },
      transition: (node, value, children) =>
        h(
          React.ViewTransition ??
            React.unstable_ViewTransition ??
            React.Fragment,
          null,
          ...children
        ),
      hoisted: (node, value, children) => [
        h('title', {key: 'title'}, `title ${node.id} ${value}`),
        h('style', {key: 'style', href: `s${value % 3}`, precedence: 'a'}, 'a'),
        ...children,
      ],
      html: (node, value, children) => [
        h('p', {
          key: 'html',
          dangerouslySetInnerHTML: {__html: `<u>${value}</u>`},
        }),
        ...children,
      ],
      // The type changes, so everything in it mounts again.
      type: (node, value, children) =>
        h(['div', 'span', 'p'][value % 3], null, ...children),
      // It's kept as long as its own state is the same.
      cached(node, value, children) {
        const content = React.useMemo(
          () => h('div', {title: value}, ...children),
          [value]
        );
        return content;
      },
      id: (node, value, children) =>
        h('div', {'data-id': React.useId()}, ...children),
    };
    const kindNames = Object.keys(KINDS);
    const hasAction = new Set(['pending', 'optimistic']);

    function Waits({name, isOff}) {
      return isOff ? null : h('b', null, React.use(load(name)) ?? name);
    }
    const Kept = React.memo(function Kept({value}) {
      page.rendered(`kept ${value}`);
      return h('b', null, value);
    });
    class Boundary extends React.Component {
      state = {error: null, version: 0};
      static getDerivedStateFromProps({version}, state) {
        // Another version tries again.
        return version === state.version ? null : {error: null, version};
      }
      static getDerivedStateFromError(error) {
        return {error};
      }
      componentDidMount() {
        this.cleanUp = page.effect(`mount ${this.props.node.id}`);
      }
      componentDidUpdate() {
        page.log(`did update ${this.props.node.id}`);
      }
      componentWillUnmount() {
        this.cleanUp?.();
      }
      render() {
        const {error} = this.state;
        return error === null
          ? h('section', null, this.props.children)
          : `failed: ${error.message}`;
      }
    }

    function createNode(depth) {
      const node = {
        id: nodes.length,
        kind: pick(kindNames),
        option: random(6),
        effects: random(3) === 0 ? random(8) : 0,
        isMemo: random(3) > 0,
        children: [],
      };
      nodes.push(node);
      const count = depth > 5 ? 0 : random(node.kind === 'list' ? 7 : 4);
      for (let i = 0; i < count && nodes.length < MAX_NODES; i++) {
        node.children.push(createNode(depth + 1));
      }
      node.keys = node.children.map((_, i) =>
        random(5) ? `k${i}` : undefined
      );
      node.orders = Array.from({length: 1 + random(3)}, () => {
        const order = node.children.map((_, i) => i);
        for (let i = random(4); i > 0 && order.length > 0; i--) {
          const [moved] = order.splice(random(order.length), 1);
          if (random(4) > 0) {
            order.splice(random(order.length + 1), 0, moved);
          }
        }
        return order;
      });

      function Component({outer}) {
        const value = useNumber(node);
        page.rendered(`${node.kind} ${node.id}`);
        useEverything(node, value);
        // Some children get another prop each time, and others only if they update themselves.
        const children = node.children.map((child, i) =>
          h(child.type, {key: i, outer: child.option % 2 ? value : 0})
        );
        return KINDS[node.kind](node, value + (outer % 2), children);
      }
      node.type = node.isMemo ? React.memo(Component) : Component;
      return node;
    }

    const apps = [createNode(0)];
    if (random(3) === 0) {
      apps.push(createNode(2));
    }
    // Some only change once a few updates later, or fail then.
    nodes.forEach(({id, kind}) => {
      if (kind === 'throws' && random(2) === 0) {
        failsAt.add(`${id} ${pick([0, 0, 1, 2])}`);
      }
    });
    const roots = apps.map(() => page.createRoot());
    const versions = apps.map(() => 0);
    const renderRoot = i =>
      roots[i].render(
        h(
          React.Suspense,
          {fallback: 'loading'},
          h(apps[i].type, {outer: versions[i]}),
          'end'
        )
      );
    page.update('normal', () => roots.forEach((_, i) => renderRoot(i)));
    if (random(3) > 0) {
      await page.tasks();
    }
    const describe = ({id, kind, isMemo, effects, option, children}) =>
      `${kind} ${id}${isMemo ? ' memo' : ''} ${option}` +
      `${effects ? ` effects ${effects}` : ''}` +
      `${children.length ? ` (${children.map(describe).join(', ')})` : ''}`;
    page.step(`mount ${apps.map(describe).join(' and ')}`);

    const count = 6 + random(14);
    for (let i = 0; i < count; i++) {
      let description;
      switch (random(12)) {
        case 0:
          page.resolve(random(20));
          description = 'some data arrives';
          break;
        case 1:
          page.letTimePass(pick([50, 500, 6000]));
          await page.comeToRest();
          description = 'time passes';
          break;
        case 2: {
          const which = random(roots.length);
          const priority = pick(['urgent', 'normal', 'transition']);
          page.update(priority, () => {
            versions[which]++;
            renderRoot(which);
          });
          description = `${priority} update of root ${which}`;
          break;
        }
        case 3: {
          const name = `action ${resourceCount++}`;
          const withActions = nodes.filter(({kind}) => hasAction.has(kind));
          if (withActions.length > 0) {
            const {id} = pick(withActions);
            page.update('normal', () => actions.get(id)?.(name));
          }
          description = name;
          break;
        }
        case 4:
          page.update(pick(['urgent', 'normal']), () => {
            storeValue++;
            listeners.forEach(listener => listener());
          });
          description = 'update of the store';
          break;
        default: {
          const priority = pick([
            'urgent',
            'normal',
            'transition',
            'transition',
          ]);
          const ids = Array.from(
            {length: random(2) === 0 ? 1 : 2 + random(3)},
            () => pick(nodes).id
          );
          page.update(priority, () => ids.forEach(id => setters.get(id)?.()));
          description = `${priority} update of ${ids.join()}`;
        }
      }
      switch (random(4)) {
        case 0:
          await page.renderUntil(1 + random(12));
          description += ', and a pause';
          break;
        case 1:
          await page.microtasks();
          break;
        default:
          await page.comeToRest();
      }
      page.step(description);
    }
    // An action can start once the one before it is done, and then waits for its own data.
    for (let i = 0; i < 5; i++) {
      page.resolve();
      await page.settle();
    }
    page.step('everything arrives');
    await page.comeToRest();
  },
};

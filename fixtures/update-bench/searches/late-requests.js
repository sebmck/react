'use strict';

// Random boundaries in each other, whose components wait for data and for code. What they ask
// for depends on props, a store or a context, and some throw promises, like many libraries do.
// Nothing listens to a store for a component that never got on the page. After each
// step, everything that can render does, and time may pass. Then it says what's on the page,
// and what has been requested so far. While a boundary waits, what's in it can already load,
// so if one version asks for something later, people wait longer.
//
// React holds the next change back for 300 ms after a fallback appeared. What it listens to
// in that time isn't the same as later, so some steps let time pass, and most don't.

// How a component gets its data. `use` is what most do.
const READERS = [
  'use',
  'use',
  'memo',
  // All at once, and not one after the other.
  'parallel',
  'throws',
  'class',
  'store',
  'context',
  // First for one value, and then for another one.
  'deferred',
];

const ORDERS = ['forwards', 'forwards', 'backwards', 'together', 'independent'];

module.exports = {
  description: 'data that is requested later, and fallbacks that show longer',
  count: 1500,
  async run(page, random) {
    const {React} = page;
    const {createElement: h, Suspense} = React;
    const SuspenseList = React.SuspenseList || React.unstable_SuspenseList;

    // What the components wait for.
    const requests = new Map();
    function load(key) {
      if (!requests.has(key)) {
        let resolve;
        const promise = new Promise(r => (resolve = r));
        requests.set(key, {promise, resolve, isResolved: false});
      }
      return requests.get(key).promise;
    }

    function resolveRequest(key) {
      load(key);
      const request = requests.get(key);
      request.isResolved = true;
      request.resolve();
    }

    // What the readers with 'store' and 'context' have read, for each update inside.
    const Context = React.createContext(0);
    let contextValue = 0;
    let setContext;
    const store = new Map();
    const getStoreValue = id => store.get(id) || 0;
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const createKey = (id, version, value, i) =>
      `${id}.${version}${value === null ? '' : `+${value}`}.${i}`;

    // The app. Each update makes a copy with something else in it.
    let nextId = 0;
    let nodesLeft = 3 + random(7);
    const createText = () => ({kind: 'text', id: nextId++, version: 0});
    function createNode(depth) {
      nodesLeft--;
      const kind = random(12);
      if (nodesLeft < 0 || depth > 4 || kind < 5) {
        return {
          kind: 'reader',
          id: nextId++,
          version: 0,
          count: 1 + (random(3) === 0 ? 1 : 0),
          isLazy: random(6) === 0,
          reads: READERS[random(READERS.length)],
        };
      }
      if (kind < 6) {
        return createText();
      }
      return {
        kind:
          kind < 9
            ? 'boundary'
            : kind < 10 && SuspenseList
              ? 'list'
              : ['div', 'deferred', 'activity', 'hidden'][random(4)],
        id: nextId++,
        order: ORDERS[random(ORDERS.length)],
        tail: [undefined, 'visible', 'collapsed'][random(3)],
        children: Array.from({length: 1 + random(3)}, () =>
          createNode(depth + 1)
        ),
      };
    }
    const createBoundary = children => ({
      kind: 'boundary',
      id: nextId++,
      children,
    });
    let tree = createBoundary([createNode(1), createNode(1)]);

    function getNodes(node) {
      return [node, ...(node.children || []).flatMap(getNodes)];
    }
    function describe({
      kind,
      id,
      order,
      tail,
      version,
      count,
      isLazy,
      reads,
      children,
    }) {
      return children
        ? `${kind} ${id}${kind === 'list' ? ` ${order} ${tail}` : ''} [${children
            .map(describe)
            .join(', ')}]`
        : `${isLazy ? 'lazy ' : ''}${
            reads && reads !== 'use' ? `${reads} ` : ''
          }${kind} ${id}.${version}${count > 1 ? ` x${count}` : ''}`;
    }
    // What a component would read now.
    const getValue = (id, reads) =>
      reads === 'store'
        ? getStoreValue(id)
        : reads === 'context'
          ? contextValue
          : reads === 'deferred'
            ? 'last'
            : null;
    function getKeys(node) {
      return getNodes(node).flatMap(
        ({kind, id, version, count, isLazy, reads}) =>
          kind !== 'reader'
            ? []
            : [
                ...(isLazy ? [`code ${id}`] : []),
                ...Array.from({length: count}, (_, i) =>
                  createKey(id, version, getValue(id, reads), i)
                ),
                ...(reads === 'deferred'
                  ? Array.from({length: count}, (_, i) =>
                      createKey(id, version, 'first', i)
                    )
                  : []),
              ]
      );
    }
    function change(node, id, update) {
      const next = {...node};
      if (node.children) {
        next.children = node.children.map(child => change(child, id, update));
      }
      return node.id === id ? update(next) || next : next;
    }
    function changeTree() {
      const nodes = getNodes(tree);
      const {id, kind} = nodes[random(nodes.length)];
      nodesLeft = 2;
      tree = change(tree, id, node => {
        if (kind === 'reader' || kind === 'text') {
          node.version++;
        } else if (node.children.length > 1 && random(4) === 0) {
          node.children.splice(random(node.children.length), 1);
        } else {
          const at = random(node.children.length + 1);
          node.children.splice(at, 0, createNode(3));
        }
      });
    }

    function throwRequest(key) {
      const promise = load(key);
      if (!requests.get(key).isResolved) {
        throw promise;
      }
    }
    function Reader({node: {id, version, count, reads}}) {
      let value = null;
      if (reads === 'store') {
        value = React.useSyncExternalStore(subscribe, () => getStoreValue(id));
      } else if (reads === 'context') {
        value = React.useContext(Context);
      } else if (reads === 'deferred') {
        value = React.useDeferredValue('last', 'first');
      }
      const keys = Array.from({length: count}, (_, i) =>
        createKey(id, version, value, i)
      );
      if (reads === 'parallel') {
        keys.forEach(load);
      }
      keys.forEach(key =>
        reads === 'throws' ? throwRequest(key) : React.use(load(key))
      );
      return `${id}.${version} `;
    }
    class ClassReader extends React.Component {
      render() {
        const {id, version, count} = this.props.node;
        for (let i = 0; i < count; i++) {
          throwRequest(createKey(id, version, null, i));
        }
        return `${id}.${version} `;
      }
    }
    const MemoReader = React.memo(Reader);
    const getReader = reads =>
      reads === 'class' ? ClassReader : reads === 'memo' ? MemoReader : Reader;
    function Deferred({node}) {
      const {children} = React.useDeferredValue(node);
      return h('p', null, children.map(render));
    }
    function App({children}) {
      const [value, setValue] = React.useState(0);
      setContext = setValue;
      return h(Context.Provider, {value}, children);
    }
    const lazyReaders = new Map();
    function getType({id, isLazy, reads}) {
      if (!isLazy) {
        return getReader(reads);
      }
      if (!lazyReaders.has(id)) {
        lazyReaders.set(
          id,
          React.lazy(() =>
            load(`code ${id}`).then(() => ({
              default: getReader(reads),
            }))
          )
        );
      }
      return lazyReaders.get(id);
    }
    function render(node) {
      const {kind, id, order, tail} = node;
      switch (kind) {
        case 'reader':
          return h(getType(node), {key: id, node});
        case 'text':
          return h('i', {key: id}, `text ${id}.${node.version} `);
      }
      const children = node.children.map(render);
      switch (kind) {
        case 'boundary':
          return h(Suspense, {key: id, fallback: `(${id}) `}, children);
        case 'list':
          return h(
            SuspenseList,
            {
              key: id,
              revealOrder: order,
              tail:
                order === 'together' || order === 'independent'
                  ? undefined
                  : tail,
            },
            children
          );
        case 'deferred':
          return h(Deferred, {key: id, node});
        case 'activity':
        case 'hidden':
          return React.Activity
            ? h(
                React.Activity,
                {key: id, mode: kind === 'hidden' ? 'hidden' : 'visible'},
                children
              )
            : h('div', {key: id}, children);
        default:
          return h('div', {key: id}, children);
      }
    }

    const {container, render: renderRoot} = page.createRoot();
    // Something can be hidden, but is still there.
    function getText(node) {
      return node.nodeType === 3
        ? node.nodeValue
        : node.style.display === 'none'
          ? ''
          : Array.from(node.childNodes, getText).join('');
    }
    async function finish(description) {
      for (let i = 0; i < 4; i++) {
        await page.tasks();
      }
      await page.comeToRest();
      page.log(`requested: ${[...requests.keys()].sort().join(' ')}`);
      page.step(description);
    }

    const getApp = () => h(App, null, render(tree));
    function runUpdate(update) {
      const how = ['transition', 'default', 'urgent'][random(3)];
      page.update(how, update);
      return how;
    }
    renderRoot(getApp());
    await finish(`mount ${describe(tree)}`);
    for (let i = 4 + random(8); i > 0; i--) {
      const kind = random(10);
      if (kind < 5) {
        // This can also be what nothing asked for yet, so that each version does the same.
        const keys = getKeys(tree);
        if (keys.length > 0) {
          const key = keys[random(keys.length)];
          resolveRequest(key);
          await finish(`${key} arrives`);
        }
      } else if (kind < 7) {
        const time = [50, 200, 1000][random(3)];
        page.letTimePass(time);
        await finish(`${time} ms later`);
      } else if (kind < 8) {
        const readers = getNodes(tree).filter(
          ({reads}) => reads === 'store' || reads === 'context'
        );
        if (readers.length > 0) {
          const {id, reads} = readers[random(readers.length)];
          const how = runUpdate(() => {
            if (reads === 'store') {
              store.set(id, getStoreValue(id) + 1);
              listeners.forEach(listener => listener());
            } else {
              setContext(++contextValue);
            }
          });
          await finish(`${how} of the ${reads} of ${id}`);
        }
      } else {
        changeTree();
        const how = runUpdate(() => renderRoot(getApp()));
        await finish(`${how} ${describe(tree)}`);
      }
    }
    for (let i = 0; i < 12; i++) {
      getKeys(tree).forEach(resolveRequest);
      // A deferred value can still be an older one.
      requests.forEach((_, key) => resolveRequest(key));
      await finish('everything arrives');
      page.letTimePass(1000);
    }
    if (getText(container).includes('(')) {
      page.fail(`a fallback stays: ${getText(container)}`);
    }
  },
};

'use strict';

// Apps that keep what they render in an array, change that array in place, and render again.
// For example: rows.push(<li />), and then forceUpdate(). It's the same array then, but not
// the same children. That's against the rules of React, but it always worked, and many old
// apps do it.

const storages = [
  'ref',
  'state',
  'field',
  'module',
  'context',
  'store',
  'prop',
];
const ways = [
  ...['only child', 'only child', 'between others', 'returned', 'fragment'],
  ...['provider', 'portal', 'boundary', 'activity'],
  ...['component', 'children', 'memo', 'memo by length', 'memo never equal'],
  ...[
    'pure',
    'use memo',
    'use memo by length',
    'same element',
    'cloned element',
  ],
  ...[
    'set',
    'same set',
    'generator',
    'same iterable',
    'mapped',
    'copied',
    'spread',
  ],
];
// React doesn't look at the children again if a fragment or a portal gets the same array, or if
// it's the same element. An array in another one is like a fragment.
const canStayTheSame = [
  ...[
    'between others',
    'fragment',
    'provider',
    'portal',
    'boundary',
    'activity',
  ],
  ...['use memo', 'use memo by length', 'same element', 'cloned element'],
  'memo by length',
];

module.exports = {
  description: 'arrays of children that are changed in place',
  canAppFail: true,
  count: 1500,
  async run(page, random) {
    const {React, ReactDOM, document} = page;
    const h = React.createElement;
    const canHydrate = random(4) === 0;
    // Only then it's clear what has to be on the page.
    const isSimple = random(2) === 0;
    const pick = list => list[random(list.length)];

    const Tick = React.createContext(0);
    const Rows = React.createContext(null);
    const Other = React.createContext(null);
    const listeners = new Set();
    let storeVersion = 0;
    const store = {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get: () => storeVersion,
      change() {
        storeVersion++;
        listeners.forEach(listener => listener());
      },
    };

    let nextId = 0;
    // All that can change, also the ones in others.
    const arrays = [];
    const elements = [];
    // By the id of the component.
    const updates = new Map();
    const useUpdates = (id, callbacks) => {
      React.useLayoutEffect(() => {
        updates.set(id, callbacks);
        return () => {
          if (updates.get(id) === callbacks) {
            updates.delete(id);
          }
        };
      });
    };
    const useForce = id => {
      const [, force] = React.useReducer(count => count + 1, 0);
      useUpdates(id, [() => force()]);
      React.useContext(Tick);
    };

    function Row({id}) {
      page.rendered(id);
      useForce(id);
      const [first] = React.useState(id);
      React.useEffect(() => page.effect(`effect ${id}`), [id]);
      return h('li', {ref: useNamedRef(id)}, id, first === id ? null : first);
    }
    const useNamedRef = id =>
      React.useCallback(() => page.effect(`ref ${id}`), [id]);

    function createItem(depth) {
      const id = `item${nextId++}`;
      const key = hasKeys ? {key: id} : null;
      switch (random(depth > 1 ? 7 : 12)) {
        case 0:
          return `text ${id}`;
        case 1:
          return nextId;
        case 2:
          return pick([null, false, undefined, true]);
        case 3:
        case 4:
          return h('li', key, id);
        case 5:
          return h('li', {...key, title: id}, h('b', null, id), ' and ', id);
        case 6:
          return h(Row, {...key, id});
        case 7:
          return createArray(depth + 1);
        case 8:
          return h('ul', key, createArray(depth + 1));
        case 9:
          return h(React.Fragment, key, createArray(depth + 1));
        case 10:
          return !hasKeys && elements.length > 0
            ? pick(elements)
            : h('li', key, id);
        default:
          return h(Through, {...key, id, items: createArray(depth + 1)});
      }
    }
    function createArray(depth) {
      const array = [];
      for (let i = random(5); i > 0; i--) {
        const item = createItem(depth);
        array.push(item);
        // The others could end up in themselves.
        if (React.isValidElement(item) && ['li', Row].includes(item.type)) {
          elements.push(item);
        }
      }
      arrays.push(array);
      return array;
    }
    const hasKeys = isSimple || random(3) > 0;

    // Components that get the array from others.
    function Through({id, items}) {
      page.rendered(id);
      useForce(id);
      return h('ul', null, items);
    }
    function Children({id, children}) {
      page.rendered(id);
      useForce(id);
      return h('div', null, children);
    }
    const Memo = React.memo(Through);
    const MemoByLength = React.memo(
      Through,
      (previous, next) => previous.items.length === next.items.length
    );
    const MemoNeverEqual = React.memo(Through, () => false);
    class Pure extends React.PureComponent {
      static contextType = Tick;
      componentDidMount() {
        updates.set(this.props.id, [() => this.forceUpdate()]);
      }
      componentWillUnmount() {
        updates.delete(this.props.id);
      }
      render() {
        page.rendered(this.props.id);
        return h('ul', null, this.props.items);
      }
    }
    function UseMemo({items, dependency}) {
      React.useContext(Tick);
      return React.useMemo(() => h('ul', null, items), [dependency]);
    }

    function show(owner, items) {
      const {id, way} = owner;
      const inner = `${id}-in`;
      const list = h('ul', null, items);
      switch (way) {
        case 'only child':
          return list;
        case 'between others':
          return h('ul', null, h('li', null, 'first'), items, 'last');
        case 'returned':
          return items;
        case 'fragment':
          return h(React.Fragment, null, items);
        case 'provider':
          return h(Other.Provider, {value: null}, items);
        case 'portal':
          owner.container ??= page.createContainer();
          return ReactDOM.createPortal(items, owner.container);
        case 'boundary':
          return h(React.Suspense, null, items);
        case 'activity':
          return h(React.Activity, null, items);
        case 'component':
          return h(Through, {id: inner, items});
        case 'children':
          return h(Children, {id: inner}, items);
        case 'memo':
          return h(Memo, {id: inner, items});
        case 'memo by length':
          return h(MemoByLength, {id: inner, items});
        case 'memo never equal':
          return h(MemoNeverEqual, {id: inner, items});
        case 'pure':
          return h(Pure, {id: inner, items});
        case 'use memo':
          return h(UseMemo, {items, dependency: items});
        case 'use memo by length':
          return h(UseMemo, {items, dependency: items.length});
        case 'same element':
          return (owner.element ??= list);
        case 'cloned element':
          return React.cloneElement((owner.element ??= list), {title: id});
        case 'set':
          return h('ul', null, new Set(items));
        case 'same set':
          owner.set ??= new Set();
          owner.set.clear();
          items.forEach(item => owner.set.add(item));
          return h('ul', null, owner.set);
        case 'generator':
          return h(
            'ul',
            null,
            (function* () {
              yield* items;
            })()
          );
        case 'same iterable':
          owner.iterable ??= {
            items: null,
            [Symbol.iterator]() {
              return this.items[Symbol.iterator]();
            },
          };
          owner.iterable.items = items;
          return h('ul', null, owner.iterable);
        case 'mapped':
          return h(
            'ul',
            null,
            items.map((item, i) => h('li', {key: i}, item))
          );
        case 'copied':
          return h('ul', null, items.slice());
        default:
          return h('ul', null, ...items);
      }
    }

    function FunctionOwner({owner, rows}) {
      const {id, storage, array} = owner;
      page.rendered(id);
      const [state, _setState] = React.useState(array);
      const setState = value => {
        owner.lastSet = value;
        _setState(value);
      };
      const [, force] = React.useReducer(count => count + 1, 0);
      const [, startTransition] = React.useTransition();
      const ref = React.useRef(array);
      const fromContext = React.useContext(Rows);
      React.useContext(Tick);
      useUpdates(id, [
        () => force(),
        () => {
          setState(state);
          force();
        },
        // Nothing has to change.
        () => setState(state),
        () => startTransition(() => force()),
        () => {
          copyArray(owner);
          ref.current = owner.array;
          setState(owner.array);
          updates.get('app')[0]();
          force();
        },
      ]);
      const items = {
        ref: ref.current,
        state,
        module: array,
        context: fromContext?.get(id),
        prop: rows,
      }[storage];
      return h('section', null, show(owner, items ?? array));
    }
    function StoreOwner({owner}) {
      page.rendered(owner.id);
      React.useSyncExternalStore(store.subscribe, store.get, store.get);
      useForce(owner.id);
      return h('section', null, show(owner, owner.array));
    }
    class ClassOwner extends React.Component {
      static contextType = Tick;
      rows = this.props.owner.array;
      state = {rows: this.rows};
      componentDidMount() {
        updates.set(this.props.owner.id, [
          () => this.forceUpdate(),
          () => this.setState({}),
          () => this.setState(({rows}) => ({rows})),
          () => {
            this.rows = copyArray(this.props.owner);
            this.forceUpdate();
          },
        ]);
      }
      componentWillUnmount() {
        updates.delete(this.props.owner.id);
      }
      render() {
        const {owner} = this.props;
        page.rendered(owner.id);
        return h('section', null, show(owner, this.rows));
      }
    }

    const createOwner = () => ({
      id: `owner${nextId++}`,
      storage: pick(storages),
      way: pick(
        ways.filter(
          way =>
            !(isSimple && canStayTheSame.includes(way)) &&
            // The HTML of these needs more than the page has.
            !(canHydrate && ['portal', 'boundary', 'activity'].includes(way))
        )
      ),
      isMemo: random(3) === 0,
      array: createArray(0),
    });
    const owners = Array.from({length: 1 + random(3)}, createOwner);
    const byId = new Map(owners.map(({id, array}) => [id, array]));
    // From then on, changes are made to the new one.
    const copyArray = owner => {
      owner.array = owner.array.slice();
      byId.set(owner.id, owner.array);
      return owner.array;
    };
    const MemoOwner = React.memo(FunctionOwner);
    // Changes something between a render and the next one, while the first one commits.
    let changeDuringCommit = null;
    function ChangesDuringCommit() {
      const [, force] = React.useReducer(count => count + 1, 0);
      const run = () => {
        const callback = changeDuringCommit;
        changeDuringCommit = null;
        callback?.();
      };
      React.useInsertionEffect(() => {
        if (nextId % 2 === 0) {
          run();
        }
      });
      React.useLayoutEffect(() => {
        updates.set('commit', [() => force()]);
        run();
      });
      return null;
    }
    const showOwner = owner => {
      const {id, storage, isMemo, array} = owner;
      const type =
        storage === 'field'
          ? ClassOwner
          : storage === 'store'
            ? StoreOwner
            : isMemo
              ? MemoOwner
              : FunctionOwner;
      return h(type, {key: id, owner, rows: array});
    };
    function App() {
      page.rendered('app');
      const [tick, setTick] = React.useState(0);
      const [, force] = React.useReducer(count => count + 1, 0);
      React.useLayoutEffect(() => {
        updates.set('app', [() => force()]);
        updates.set('tick', [() => setTick(count => count + 1)]);
      }, []);
      return h(
        Tick.Provider,
        {value: tick},
        h(
          Rows.Provider,
          {value: byId},
          h('main', null, h(ChangesDuringCommit), owners.map(showOwner))
        )
      );
    }

    let container;
    if (canHydrate) {
      const temporary = page.createRoot(page.createContainer());
      temporary.render(h(App));
      await page.settle();
      container = page.createContainer();
      container.innerHTML = getServerHTML(temporary.container);
      temporary.unmount();
      await page.settle();
      page.hydrateRoot(container, h(App));
    } else {
      const root = page.createRoot();
      container = root.container;
      root.render(h(App));
    }
    if (random(4) > 0) {
      await page.settle();
    }
    page.step('mount');

    const change = () => {
      const array =
        isSimple || random(2) === 0 ? pick(owners).array : pick(arrays);
      const at = random(array.length + 1);
      const create = () => createItem(1);
      switch (random(hasKeys ? 10 : 12)) {
        case 0:
        case 1:
          array.push(create());
          return 'push';
        case 2:
          array.pop();
          return 'pop';
        case 3:
          array.unshift(create());
          return 'unshift';
        case 4:
          array.splice(at, random(3), create());
          return 'splice';
        case 5:
          array.splice(at, 1 + random(2));
          return 'remove';
        case 6:
          array.reverse();
          return 'reverse';
        case 7: {
          const order = new Map(array.map(item => [item, random(100)]));
          array.sort((a, b) => order.get(a) - order.get(b));
          return 'sort';
        }
        case 8:
          if (at < array.length) {
            array[at] = create();
          }
          return 'replace';
        case 9:
          if (random(2) === 0) {
            array.length = 0;
          }
          return 'clear';
        case 10:
          array.fill(create(), at);
          return 'fill';
        default:
          array.copyWithin(0, at);
          return 'copy within';
      }
    };
    const update = () => {
      switch (random(6)) {
        case 0:
          updates.get('app')[0]();
          return 'the parent';
        case 1:
          updates.get('tick')[0]();
          return 'the context';
        case 2:
          store.change();
          return 'the store';
        default: {
          const {id} = pick(owners);
          const ids = [id, `${id}-in`].filter(name => updates.has(name));
          if (ids.length > 0) {
            pick(updates.get(pick(ids)))();
          }
          return id;
        }
      }
    };

    for (let i = 0; i < 8; i++) {
      const what = [change()];
      if (random(3) === 0) {
        what.push(change());
      }
      const how = pick([
        ...['urgent', 'urgent', 'default', 'transition', 'paused', 'commit'],
      ]);
      if (how === 'paused') {
        page.update('transition', () => what.push(update()));
        await page.renderUntil(1 + random(5));
        what.push(change());
        if (random(2) === 0) {
          page.update('urgent', () => what.push(update()));
        }
      } else if (how === 'commit') {
        changeDuringCommit = () => what.push(change());
        page.update('urgent', () => {
          updates.get('commit')[0]();
          what.push(update());
        });
        page.step('changed while it commits');
        page.update('urgent', () => what.push(update()));
      } else {
        page.update(how, () => what.push(update()));
      }
      await page.settle();
      page.step(`${how}: ${what.join(', ')}`);

      if (isSimple && random(2) === 0) {
        page.update('urgent', () => updates.get('tick')[0]());
        await page.settle();
        page.step('everything renders again');
        // An app can put its old array back: an update from before sets that one again after a
        // transition has set a copy. So the new root starts with what each state was set to last.
        const newest = owners.map(owner => owner.array);
        owners.forEach(owner => {
          if (owner.storage === 'state' && owner.lastSet !== undefined) {
            owner.array = owner.lastSet;
          }
        });
        const container2 = document.createElement('div');
        const savedUpdates = new Map(updates);
        const fresh = page.createRoot(container2);
        const containers = owners.map(owner => owner.container);
        owners.forEach(owner => (owner.container = undefined));
        fresh.render(h(App));
        await page.settle();
        const expected = [container2, ...owners.map(owner => owner.container)];
        const found = [container, ...containers];
        const read = nodes =>
          nodes
            .map(node => node?.innerHTML.replaceAll('<!-- -->', ''))
            .join(' | ');
        owners.forEach((owner, j) => (owner.array = newest[j]));
        if (read(found) !== read(expected)) {
          page.fail(`${read(found)} instead of ${read(expected)}`);
        }
        fresh.unmount();
        await page.settle();
        owners.forEach((owner, j) => {
          owner.container?.remove();
          owner.container = containers[j];
        });
        updates.clear();
        savedUpdates.forEach((callbacks, id) => updates.set(id, callbacks));
        page.step('the same in a new root');
      }
    }
  },
};

// The client's HTML has nothing between two texts, but the server's has.
function getServerHTML(node) {
  const copy = node.cloneNode(true);
  const separate = parent => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType === 3 && child.nextSibling?.nodeType === 3) {
        child.after(copy.ownerDocument.createComment(' '));
      }
      separate(child);
    }
  };
  separate(copy);
  return copy.innerHTML;
}

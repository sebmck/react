'use strict';

// Random boundaries in each other, whose components wait for data and for code. After each
// step, everything that can render does, and time may pass. Then it says what's on the page,
// and what has been requested so far. While a boundary waits, what's in it can already load,
// so if one version asks for something later, people wait longer.
//
// React holds the next change back for 300 ms after a fallback appeared. What it listens to
// in that time isn't the same as later, so some steps let time pass, and most don't.

const ORDERS = ['forwards', 'forwards', 'backwards', 'together', 'independent'];

module.exports = {
  description: 'data that is requested later, and fallbacks that show longer',
  count: 700,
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
        requests.set(key, {promise, resolve});
      }
      return requests.get(key).promise;
    }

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
        };
      }
      if (kind < 6) {
        return createText();
      }
      return {
        kind:
          kind < 10 ? 'boundary' : kind < 11 && SuspenseList ? 'list' : 'div',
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
      children,
    }) {
      return children
        ? `${kind} ${id}${kind === 'list' ? ` ${order} ${tail}` : ''} [${children
            .map(describe)
            .join(', ')}]`
        : `${isLazy ? 'lazy ' : ''}${kind} ${id}.${version}${
            count > 1 ? ` x${count}` : ''
          }`;
    }
    function getKeys(node) {
      return getNodes(node).flatMap(({kind, id, version, count, isLazy}) =>
        kind !== 'reader'
          ? []
          : [
              ...(isLazy ? [`code ${id}`] : []),
              ...Array.from({length: count}, (_, i) => `${id}.${version}.${i}`),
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

    function Reader({node: {id, version, count}}) {
      for (let i = 0; i < count; i++) {
        React.use(load(`${id}.${version}.${i}`));
      }
      return `${id}.${version} `;
    }
    const lazyReaders = new Map();
    function getType({id, isLazy}) {
      if (!isLazy) {
        return Reader;
      }
      if (!lazyReaders.has(id)) {
        lazyReaders.set(
          id,
          React.lazy(() => load(`code ${id}`).then(() => ({default: Reader})))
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
      page.log(`requested: ${[...requests.keys()].sort().join(' ')}`);
      page.step(description);
    }

    renderRoot(render(tree));
    await finish(`mount ${describe(tree)}`);
    for (let i = 4 + random(8); i > 0; i--) {
      const kind = random(10);
      if (kind < 5) {
        // This can also be what nothing asked for yet, so that each version does the same.
        const keys = getKeys(tree);
        if (keys.length > 0) {
          const key = keys[random(keys.length)];
          load(key);
          requests.get(key).resolve();
          await finish(`${key} arrives`);
        }
      } else if (kind < 7) {
        const time = [50, 200, 1000][random(3)];
        page.letTimePass(time);
        await finish(`${time} ms later`);
      } else {
        changeTree();
        const how = ['transition', 'default', 'urgent'][random(3)];
        page.update(how, () => renderRoot(render(tree)));
        await finish(`${how} ${describe(tree)}`);
      }
    }
    for (let i = 0; i < 12; i++) {
      getKeys(tree).forEach(key => {
        load(key);
        requests.get(key).resolve();
      });
      await finish('everything arrives');
      page.letTimePass(1000);
    }
    if (getText(container).includes('(')) {
      page.fail(`a fallback stays: ${getText(container)}`);
    }
  },
};

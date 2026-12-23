'use strict';

// Every kind of effect, in components next to each other and inside of each other: layout
// and passive effects with their cleanups, insertion effects, refs, and lifecycles of
// classes. Several update at once, others move, come and go, are hidden or in a portal. Most
// apps never pause, so what's in one commit has to be the same too.

const EFFECTS = ['layout', 'effect', 'insertion', 'ref', 'ref with cleanup'];

module.exports = {
  description: 'the order of effects, and which ones are in the same commit',
  count: 700,
  async run(page, random) {
    const {React, ReactDOM, log} = page;
    const h = React.createElement;
    const portals = page.createContainer();
    const mayPause = random(4) === 0;
    const setters = {};
    const nodes = [];

    const createNode = depth => {
      const node = {
        id: `c${nodes.length}`,
        isClass: random(4) === 0,
        isMemo: random(3) === 0,
        hasElement: random(3) > 0,
        around: random(8),
        // In this order, so the same kind can be in there twice.
        effects: Array.from({length: random(4)}, () => ({
          kind: EFFECTS[random(EFFECTS.length)],
          // Runs for each render, for each change, or once.
          when: random(3),
        })),
        // What an effect updates, for every third value.
        starts: random(6) === 0 ? {isLayout: random(2) === 0} : null,
        children: [],
      };
      nodes.push(node);
      if (depth > 0) {
        for (let i = 1 + random(3); i > 0; i--) {
          node.children.push(createNode(depth - 1));
        }
      }
      return node;
    };
    const tree = createNode(3);
    let updatesLeft = 0;
    for (const {starts} of nodes) {
      if (starts !== null) {
        starts.target = nodes[random(nodes.length)].id;
      }
    }
    const runStarts = ({id, starts}, value, isLayout) => {
      if (
        starts !== null &&
        starts.isLayout === isLayout &&
        value % 3 === 1 &&
        updatesLeft > 0
      ) {
        updatesLeft--;
        log(`${isLayout ? 'layout' : 'effect'} ${id} updates ${starts.target}`);
        setters[starts.target]?.(previous => previous + 1);
      }
    };

    // Children come, go and move with the value.
    const renderContent = (node, value) => {
      const children = node.children
        .filter((_, i) => (value >> i) % 4 !== 3)
        .map(child =>
          h(components[child.id], {key: child.id, passed: value >> 1})
        );
      if (value % 4 === 2) {
        children.reverse();
      }
      const content = node.hasElement
        ? h('div', {title: value}, node.id, ' ', value, children)
        : children;
      switch (node.around) {
        case 0:
          return h(
            React.Activity,
            {mode: value % 3 === 2 ? 'hidden' : 'visible'},
            content
          );
        case 1:
          return h(
            'p',
            null,
            ReactDOM.createPortal(h('b', null, content), portals)
          );
        case 2:
          return h(React.Suspense, {fallback: 'waits'}, content);
        default:
          return content;
      }
    };

    const createFunction = node => {
      const {id} = node;
      return function Component({passed}) {
        const [value, setValue] = React.useState(0);
        page.rendered(`render ${id} ${value}`);
        React.useInsertionEffect(() => {
          setters[id] = setValue;
          return () => delete setters[id];
        }, []);
        const refs = [];
        node.effects.forEach(({kind, when}, i) => {
          const run = () =>
            page.effect(`${kind} ${id}.${i} ${value} ${passed}`);
          const dependencies = [undefined, [value], []][when];
          switch (kind) {
            case 'layout':
              React.useLayoutEffect(run, dependencies);
              break;
            case 'effect':
              React.useEffect(run, dependencies);
              break;
            case 'insertion':
              React.useInsertionEffect(run, dependencies);
              break;
            default: {
              const ref = React.useCallback(
                kind === 'ref'
                  ? element => log(`ref ${id}.${i} ${value} ${!!element}`)
                  : run,
                dependencies ?? [value, passed]
              );
              refs.push(h('i', {key: i, ref}));
            }
          }
        });
        React.useLayoutEffect(() => runStarts(node, value, true), [value]);
        React.useEffect(() => runStarts(node, value, false), [value]);
        return h(React.Fragment, null, refs, renderContent(node, value));
      };
    };
    const createClass = node => {
      const {id} = node;
      return class ClassComponent extends React.Component {
        state = {value: 0};
        componentDidMount() {
          setters[id] = change =>
            this.setState(
              ({value}) => ({value: change(value)}),
              () => log(`callback ${id} ${this.state.value}`)
            );
          log(`did mount ${id}`);
        }
        componentDidUpdate(prevProps, prevState) {
          const {value} = this.state;
          log(`did update ${id} ${prevState.value} ${value}`);
          if (prevState.value !== value) {
            runStarts(node, value, true);
          }
        }
        componentWillUnmount() {
          delete setters[id];
          log(`will unmount ${id}`);
        }
        render() {
          page.rendered(`render ${id} ${this.state.value}`);
          return renderContent(node, this.state.value);
        }
      };
    };
    const components = {};
    for (const node of nodes) {
      const Component = node.isClass ? createClass(node) : createFunction(node);
      components[node.id] = node.isMemo ? React.memo(Component) : Component;
    }

    page.createRoot().render(h(components[tree.id], {passed: 0}));
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 14; i++) {
      updatesLeft = 3;
      const ids = Array.from(
        {length: 1 + random(4)},
        () => nodes[random(nodes.length)].id
      );
      const update = () =>
        ids.forEach(id => setters[id]?.(previous => previous + 1));
      const priority = ['urgent', 'default', 'transition'][random(3)];
      page.update(priority, update);
      if (mayPause && priority === 'transition') {
        await page.renderUntil(1 + random(6));
        page.update('urgent', () =>
          setters[nodes[random(nodes.length)].id]?.(previous => previous + 1)
        );
      }
      await page.settle();
      page.step(`${i}: ${priority}, ${ids.join(', ')}`);
    }
  },
};

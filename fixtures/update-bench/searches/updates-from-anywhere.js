'use strict';

// Components that update themselves, each other, and other roots: while they render, in
// effects, refs, lifecycles and callbacks, right away, in microtasks, tasks and transitions.
// The page is written down before React gets another chance to do something.

const WAYS = [
  'now',
  'now',
  'now',
  'transition',
  'microtask',
  'task',
  'urgent',
  'unmount',
];

module.exports = {
  description:
    'updates from effects, refs, renders and callbacks, also of other roots',
  count: 500,
  async run(page, random) {
    const {React, Scheduler, log, load} = page;
    const h = React.createElement;
    const SomeContext = React.createContext('default');
    const setters = {};
    const ids = [];
    const roots = [];
    // Otherwise, many of these would never end.
    let updatesLeft = 0;

    // Does what was planned for this moment, but only for every third value.
    function runPlan(plan, value) {
      if (!plan || plan.remainder !== value % 3 || updatesLeft <= 0) {
        return;
      }
      updatesLeft--;
      const {way, target, rootIndex} = plan;
      const update = () => setters[target]?.(count => count + 1);
      log(`> ${way} ${target}`);
      switch (way) {
        case 'now':
          update();
          break;
        case 'microtask':
          queueMicrotask(update);
          break;
        case 'task':
          Scheduler.unstable_scheduleCallback(
            Scheduler.unstable_NormalPriority,
            () => {
              log('task');
              update();
            }
          );
          break;
        case 'unmount':
          if (rootIndex > 0) {
            roots[rootIndex].render(null);
          }
          break;
        default:
          page.update(way, update);
      }
    }

    function createNode(depth) {
      const node = {id: `c${ids.length}`, kind: random(9), children: []};
      ids.push(node.id);
      if (depth > 0) {
        for (let i = random(2); i >= 0; i--) {
          node.children.push(createNode(depth - 1));
        }
      }
      return node;
    }
    const isOnlyRoot = random(3) === 0;
    const trees = [createNode(isOnlyRoot ? 3 : 2)];
    if (!isOnlyRoot) {
      trees.push(createNode(2), createNode(1));
    }

    let planCount = 0;
    const createRandomPlan = () =>
      random(3) === 0
        ? {
            remainder: random(3),
            way: WAYS[random(WAYS.length)],
            target: ids[random(ids.length)],
            rootIndex: random(trees.length),
          }
        : null;
    function addPlans(node) {
      const {id} = node;
      const createPlan = () => {
        const plan = createRandomPlan();
        return page.has(`plan ${id} ${planCount++}`) ? plan : null;
      };
      node.inLayoutEffect = createPlan();
      node.hasPassiveEffect = random(2) === 0;
      node.inPassiveEffect = createPlan();
      node.inDidUpdate = createPlan();
      node.inRef = createPlan();
      const inRender = random(3) === 0 ? createPlan() : null;
      node.inRender = inRender && {...inRender, way: 'now'};
      node.children.forEach(addPlans);
    }
    trees.forEach(addPlans);

    const Waits = ({name}) => h('i', null, React.use(load(name)) || 'loaded');
    const ReadsContext = () => h('q', null, React.useContext(SomeContext));
    function SometimesThrows({value, id}) {
      if (value % 4 === 2) {
        throw new Error(`from ${id}`);
      }
      return h('i', null, value);
    }
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      componentDidCatch() {
        log('did catch');
      }
      render() {
        const {error} = this.state;
        return error !== null
          ? h('em', null, error.message)
          : this.props.children;
      }
    }

    function renderNode(node, value) {
      const {id} = node;
      const text = h('b', {key: 'text', title: value}, id, ' ', value);
      const shown = node.children.filter(({id}) => page.has(`node ${id}`));
      const children = shown.map(child =>
        h(child.kind === 8 ? ClassNode : FunctionNode, {
          key: child.id,
          node: child,
        })
      );
      switch (node.kind) {
        case 0:
          return h('div', {title: value}, text, ...children);
        case 1:
          return h(
            SomeContext,
            {value: `${id} ${value}`},
            h('p', {title: value}, text, ...children, h(ReadsContext))
          );
        case 2: {
          const added = value % 2 ? h('u', null, 'added') : null;
          const stylesheet =
            value % 3 === 2
              ? h('link', {
                  rel: 'stylesheet',
                  precedence: 'default',
                  href: `${id} ${value}`,
                })
              : null;
          return h('div', null, added, stylesheet, text, ...children);
        }
        case 3:
          return h(
            React.Suspense,
            {fallback: h('s', null, 'loading')},
            value % 5 === 3 ? h(Waits, {name: id + value}) : null,
            h('div', null, text, ...children)
          );
        case 4:
          return h(
            ErrorBoundary,
            null,
            h('div', null, text, h(SometimesThrows, {value, id})),
            ...children
          );
        case 5:
          return h(React.Fragment, null, text, value, ...children);
        case 6: {
          const ref = element => {
            log(`ref ${id} ${!!element}`);
            if (element !== null) {
              runPlan(node.inRef, value);
            }
          };
          return h('div', {ref: value % 2 ? ref : null}, text, ...children);
        }
        case 7:
          return h(
            React.Activity,
            {mode: value % 4 === 3 ? 'hidden' : 'visible'},
            h('div', null, text, ...children)
          );
        default:
          return h('div', {title: value >> 1}, ...children, text);
      }
    }

    class ClassNode extends React.Component {
      state = {value: 0};
      componentDidMount() {
        const {id} = this.props.node;
        setters[id] = change =>
          this.setState(
            ({value}) => ({value: change(value)}),
            () => log(`callback ${id}`)
          );
      }
      componentDidUpdate() {
        const {node} = this.props;
        log(`did update ${node.id} ${this.state.value}`);
        runPlan(node.inDidUpdate, this.state.value);
      }
      componentWillUnmount() {
        const {id} = this.props.node;
        log(`will unmount ${id}`);
        delete setters[id];
      }
      render() {
        const {node} = this.props;
        page.rendered(`render ${node.id} ${this.state.value}`);
        return renderNode(node, this.state.value);
      }
    }

    function FunctionNode({node}) {
      const {id} = node;
      const [value, setValue] = React.useState(0);
      page.rendered(`render ${id} ${value}`);
      const plannedFor = React.useRef(-1);
      if (node.inRender && plannedFor.current !== value) {
        plannedFor.current = value;
        runPlan(node.inRender, value);
      }
      React.useLayoutEffect(() => {
        setters[id] = setValue;
        return () => delete setters[id];
      }, [id]);
      // Some of these run after each render.
      const dependencies = node.kind % 2 ? [value] : undefined;
      React.useLayoutEffect(() => {
        const cleanUp = page.effect(`layout ${id} ${value}`);
        runPlan(node.inLayoutEffect, value);
        return cleanUp;
      }, dependencies);
      React.useEffect(() => {
        if (node.hasPassiveEffect) {
          const cleanUp = page.effect(`effect ${id} ${value}`);
          runPlan(node.inPassiveEffect, value);
          return cleanUp;
        }
        return undefined;
      }, [id, node, value]);
      return renderNode(node, value);
    }

    for (const tree of trees) {
      const root = page.createRoot();
      roots.push(root);
      root.render(h(tree.kind === 8 ? ClassNode : FunctionNode, {node: tree}));
    }
    await page.settle();
    page.step('mount');

    const updateSome = () => {
      const targets = [ids[random(ids.length)]];
      while (random(3) === 0) {
        targets.push(ids[random(ids.length)]);
      }
      return () => targets.forEach(id => setters[id]?.(count => count + 1));
    };
    for (let i = 0; i < 14; i++) {
      updatesLeft = 5;
      const kind = random(8);
      const name = `step ${i}, kind ${kind}`;
      if (kind < 3) {
        page.update('urgent', updateSome());
      } else if (kind < 5) {
        page.update(kind === 3 ? 'default' : 'transition', updateSome());
      } else if (kind === 5) {
        // An urgent update in the middle of a transition.
        page.update('transition', updateSome());
        await page.renderUntil(1 + random(3));
        page.update('urgent', updateSome());
      } else if (kind === 6) {
        page.update('default', updateSome());
        page.update('urgent', updateSome());
      } else {
        page.resolve();
        await page.microtasks();
        page.update('default', updateSome());
      }
      page.step(`${name}, right after it`);
      if (random(4) > 0) {
        await page.tasks();
        page.step(`${name}, after its tasks`);
      }
      if (random(3) === 0) {
        await page.settle();
        page.step(`${name}, when everything is done`);
      }
    }
    updatesLeft = 0;
    for (let i = 0; i < 3; i++) {
      page.resolve();
      await page.settle();
    }
    page.step('when everything is loaded');
  },
};

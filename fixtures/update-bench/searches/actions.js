'use strict';

// Transitions of one component, and forms and buttons that run actions. Some finish at once,
// others wait, fail, or show an optimistic value first. What they change can be somewhere
// else, also in another root, and it can suspend, throw, or start the next one in an effect.

const RESULTS = ['now', 'now', 'waits', 'waits', 'fails', 'fails later'];

module.exports = {
  description:
    'transitions of one component, actions, forms and optimistic state',
  count: 700,
  async run(page, random) {
    const {React, ReactDOM, document, log} = page;
    const h = React.createElement;
    const {Event} = document.defaultView;
    const SomeContext = React.createContext('default');

    const nodes = [];
    const setters = {};
    const starters = {};
    let storeValue = 0;
    const listeners = new Set();
    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    // Otherwise, some of these would never end.
    let updatesLeft = 0;
    let actionCount = 0;

    const add = id => setters[id]?.(value => value + 1);

    // Returns what an action does. It's the same one each time that a node starts it.
    const createAction = ({id, action}) => {
      const {result, targets, updatesAfter} = action;
      const finish = () => {
        targets.forEach(add);
        if (result.startsWith('fails')) {
          throw new Error(`action of ${id}`);
        }
      };
      return result === 'now' || result === 'fails'
        ? () => {
            log(`action ${id}`);
            finish();
          }
        : async () => {
            log(`action ${id}`);
            if (updatesAfter) {
              targets.forEach(add);
            }
            await page.load(`action ${actionCount++}`);
            log(`action ${id} goes on`);
            React.startTransition(finish);
          };
    };

    const createNode = depth => {
      const id = `c${nodes.length}`;
      const node = {id, kind: random(12) % 9, layout: random(6), children: []};
      nodes.push(node);
      if (depth > 0) {
        for (let i = random(3); i > 0; i--) {
          node.children.push(createNode(depth - 1));
        }
      }
      return node;
    };
    const trees = [createNode(random(3)), createNode(random(3))];
    const pickId = () => nodes[random(nodes.length)].id;
    for (const node of nodes) {
      node.action = {
        result: RESULTS[random(RESULTS.length)],
        targets: [random(2) === 0 ? node.id : pickId()].concat(
          random(3) === 0 ? pickId() : []
        ),
        updatesAfter: random(3) === 0,
      };
      // What an effect does for every third value.
      node.plan =
        random(4) === 0
          ? {
              remainder: random(3),
              target: pickId(),
              isLayout: random(2) === 0,
              isTransition: random(2) === 0,
            }
          : null;
    }

    const runPlan = ({id, plan}, value, isLayout) => {
      if (
        plan !== null &&
        plan.isLayout === isLayout &&
        value % 3 === plan.remainder &&
        updatesLeft > 0
      ) {
        updatesLeft--;
        log(`> ${id} updates ${plan.target}`);
        if (plan.isTransition) {
          React.startTransition(() => add(plan.target));
        } else {
          add(plan.target);
        }
      }
    };

    const Status = ({id}) => {
      const {pending} = ReactDOM.useFormStatus();
      page.rendered(`render status ${id}`);
      React.useLayoutEffect(
        () => page.effect(`status ${id} ${!!pending}`),
        [id, pending]
      );
      return h('i', null, pending ? 'sends' : 'ready');
    };
    const ReadsContext = () => h('q', null, React.useContext(SomeContext));
    const Waits = ({name}) =>
      h('i', null, React.use(page.load(name)) || 'loaded');
    class Catches extends React.Component {
      state = {error: null, value: this.props.value};
      static getDerivedStateFromError(error) {
        return {error};
      }
      static getDerivedStateFromProps({value}, state) {
        return value === state.value ? null : {error: null, value};
      }
      render() {
        const {error} = this.state;
        return error === null
          ? this.props.children
          : h('em', null, error.message);
      }
    }

    const renderContent = (node, value) => {
      const {id, layout, children} = node;
      const text = h('b', {key: 'text', title: value}, id, ' ', value);
      const shown = children.filter(({id}) => page.has(`node ${id}`));
      const content = shown.map(child => h(Node, {key: child.id, node: child}));
      switch (layout) {
        case 0:
          return h('div', null, text, content);
        case 1:
          return h(
            React.Suspense,
            {fallback: h('s', null, 'loading')},
            value % 4 === 3 ? h(Waits, {name: `${id} ${value}`}) : null,
            h('div', null, text, content)
          );
        case 2:
          return h(
            SomeContext,
            {value: `${id} ${value}`},
            text,
            h(ReadsContext),
            content
          );
        case 3:
          return h(
            'div',
            {title: value},
            value % 2 ? h('u', {key: 'added'}, 'added') : null,
            content,
            text
          );
        case 4:
          return [text, ...content];
        default:
          return h('p', null, h('span', null, text), h(ReadsContext), content);
      }
    };

    const useBasics = (node, value) => {
      const {id} = node;
      page.rendered(`render ${id} ${value}`);
      React.useLayoutEffect(() => {
        const cleanUp = page.effect(`layout ${id} ${value}`);
        runPlan(node, value, true);
        return cleanUp;
      }, [id, node, value]);
      React.useEffect(() => {
        const cleanUp = page.effect(`effect ${id} ${value}`);
        runPlan(node, value, false);
        return cleanUp;
      }, [id, node, value]);
    };
    const useOwnState = ({id}) => {
      const [value, setValue] = React.useState(0);
      React.useLayoutEffect(() => {
        setters[id] = setValue;
        return () => delete setters[id];
      }, [id]);
      return value;
    };
    const useStarter = ({id}, start) => {
      React.useLayoutEffect(() => {
        starters[id] = start;
        return () => delete starters[id];
      });
    };

    const kinds = [
      function UsesTransition({node}) {
        const value = useOwnState(node);
        const [isPending, start] = React.useTransition();
        useBasics(node, value);
        const action = React.useMemo(() => createAction(node), [node]);
        useStarter(node, () => start(action));
        return h('div', {title: isPending}, renderContent(node, value));
      },
      function IsOptimistic({node}) {
        const value = useOwnState(node);
        const [shown, setShown] = React.useOptimistic(value);
        useBasics(node, value);
        const action = React.useMemo(() => createAction(node), [node]);
        useStarter(node, () =>
          React.startTransition(() => {
            setShown(`${value} soon`);
            return action();
          })
        );
        return h('div', {title: shown}, renderContent(node, value));
      },
      function HasActionState({node}) {
        const value = useOwnState(node);
        const action = React.useMemo(() => createAction(node), [node]);
        const [count, run, isPending] = React.useActionState(async previous => {
          await action();
          return previous + 1;
        }, 0);
        useBasics(node, value);
        useStarter(node, () => React.startTransition(run));
        return h(
          'div',
          {title: `${count} ${isPending}`},
          renderContent(node, value)
        );
      },
      function IsForm({node}) {
        const {id} = node;
        const value = useOwnState(node);
        useBasics(node, value);
        const action = React.useMemo(() => createAction(node), [node]);
        const ref = React.useRef(null);
        useStarter(node, () =>
          ref.current.dispatchEvent(
            new Event('submit', {bubbles: true, cancelable: true})
          )
        );
        // Forms can't be in each other, so what's inside comes after it.
        return [
          h(
            'form',
            {key: 'form', ref, action, title: value},
            h('input', {name: 'field', defaultValue: value}),
            h(Status, {id})
          ),
          h('div', {key: 'content'}, renderContent(node, value)),
        ];
      },
      function IsFormWithState({node}) {
        const {id} = node;
        const value = useOwnState(node);
        const action = React.useMemo(() => createAction(node), [node]);
        const [count, run] = React.useActionState(async previous => {
          await action();
          return previous + 1;
        }, 0);
        useBasics(node, value);
        const ref = React.useRef(null);
        useStarter(node, () =>
          ref.current.dispatchEvent(
            new Event('submit', {bubbles: true, cancelable: true})
          )
        );
        return h(
          'div',
          null,
          h(
            'form',
            {ref, action: run},
            h('b', null, count),
            h('div', null, h(Status, {id})),
            value % 2 ? h('input', {name: 'more', defaultValue: count}) : null
          ),
          renderContent(node, value)
        );
      },
      function ReadsStore({node}) {
        const value = useOwnState(node);
        const fromStore = React.useSyncExternalStore(
          subscribe,
          () => storeValue
        );
        useBasics(node, value);
        return h('div', {title: fromStore}, renderContent(node, value));
      },
      function SometimesThrows({node}) {
        const value = useOwnState(node);
        useBasics(node, value);
        if (value % 4 === 2) {
          throw new Error(`from ${node.id}`);
        }
        return renderContent(node, value);
      },
      function CatchesInside({node}) {
        const value = useOwnState(node);
        useBasics(node, value);
        return h(Catches, {value}, renderContent(node, value));
      },
      function IsDeferred({node}) {
        const value = useOwnState(node);
        const deferred = React.useDeferredValue(value);
        useBasics(node, value);
        return h('div', {title: deferred}, renderContent(node, value));
      },
    ];
    function Node({node}) {
      return h(kinds[node.kind], {node});
    }

    for (const tree of trees) {
      const root = page.createRoot();
      root.render(h(Catches, {value: 0}, h(Node, {node: tree})));
    }
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 14; i++) {
      updatesLeft = 4;
      const id = pickId();
      const startIds = page.isForToday
        ? nodes.map(node => node.id)
        : Object.keys(starters);
      const starter = startIds[random(Math.max(1, startIds.length))];
      const kind = random(13);
      switch (kind) {
        case 0:
          page.update('urgent', () => add(id));
          break;
        case 1:
        case 2:
          page.update('transition', () => add(id));
          break;
        case 3: {
          // Both can wait, and the first one has to be first.
          const otherId = pickId();
          page.update('transition', () => add(id));
          if (random(2) === 0) {
            await page.microtasks();
          }
          page.update('transition', () => add(otherId));
          break;
        }
        case 4:
          page.update('transition', () => add(id));
          await page.microtasks();
          page.update('urgent', () => add(pickId()));
          break;
        case 5:
          storeValue++;
          listeners.forEach(listener => listener());
          break;
        case 6:
          page.resolve();
          break;
        default:
          page.update(kind === 7 ? 'urgent' : 'default', () =>
            starters[starter]?.()
          );
      }
      page.step(`${i}: kind ${kind}, right after it`);
      if (random(5) > 0) {
        await page.tasks();
        page.step(`${i}: after its tasks`);
      }
      if (random(3) === 0) {
        await page.settle();
        page.step(`${i}: when everything is done`);
      }
    }
    updatesLeft = 0;
    for (let i = 0; i < 4; i++) {
      page.resolve();
      await page.settle();
    }
    page.step('when everything is loaded');
  },
};

'use strict';

// Trees with everything that has effects, deep inside of elements. They're hidden and shown
// by an Activity or a Suspense boundary, while things in them come and go.

module.exports = {
  description: 'effects and refs in trees that are hidden and shown again',
  count: 450,
  async run(page, random) {
    const {React, ReactDOM, log, load} = page;
    const h = React.createElement;
    const dialogs = page.createContainer();
    const listeners = new Set();
    let storeValue = 0;
    function subscribe(listener) {
      log('subscribe');
      listeners.add(listener);
      return () => {
        log('unsubscribe');
        listeners.delete(listener);
      };
    }

    function WithLayoutEffect({id}) {
      React.useLayoutEffect(() => {
        return page.effect(`layout ${id}`);
      }, [id]);
      return h('i');
    }
    function WithPassiveEffect({id, value}) {
      React.useEffect(() => {
        return page.effect(`effect ${id} ${value}`);
      }, [id, value]);
      return h('i');
    }
    const Waits = ({name}) => h('i', null, React.use(load(name)) || 'loaded');
    function SometimesThrows({value}) {
      if (value % 4 === 3) {
        throw new Error('expected');
      }
      return h(WithLayoutEffect, {id: 'may throw'});
    }

    const contents = {
      layout: WithLayoutEffect,
      passive: WithPassiveEffect,
      insertion({id}) {
        React.useInsertionEffect(() => {
          return page.effect(`insertion ${id}`);
        }, [id]);
        return h('i');
      },
      handle({id}) {
        const ref = React.useCallback(
          handle => log(`handle ${id} ${!!handle}`),
          [id]
        );
        React.useImperativeHandle(ref, () => ({}), []);
        return h('i');
      },
      store: () =>
        h(
          'i',
          null,
          React.useSyncExternalStore(subscribe, () => storeValue)
        ),
      // Nothing but the class itself says that it has something to do.
      onlyUnmount: class extends React.Component {
        componentWillUnmount() {
          log(`will unmount ${this.props.id}`);
        }
        render() {
          return h('i');
        }
      },
      callback: class extends React.Component {
        componentDidMount() {
          const {id} = this.props;
          log(`did mount ${id}`);
          this.setState({}, () => log(`callback ${id}`));
        }
        render() {
          return h('i');
        }
      },
      errorBoundary: class extends React.Component {
        state = {hasError: false};
        static getDerivedStateFromError() {
          return {hasError: true};
        }
        componentDidMount() {
          log(`boundary did mount ${this.props.id}`);
        }
        componentDidUpdate(prevProps) {
          const {value} = this.props;
          const {hasError} = this.state;
          if (hasError && prevProps.value !== value && value % 4 === 0) {
            this.setState({hasError: false});
          }
        }
        componentWillUnmount() {
          log(`boundary will unmount ${this.props.id}`);
        }
        render() {
          const {id, value} = this.props;
          return h(
            'u',
            null,
            this.state.hasError
              ? h(WithLayoutEffect, {id: `${id} error`})
              : h(SometimesThrows, {value})
          );
        }
      },
      ref: ({id}) => h('b', {ref: node => log(`ref ${id} ${!!node}`)}),
      refWithCleanup: ({id}) =>
        h('b', {
          ref() {
            return page.effect(`ref ${id}`);
          },
        }),
      lateRef: ({id, value}) =>
        h(
          'b',
          {ref: value > 2 ? node => log(`late ref ${id} ${!!node}`) : null},
          value
        ),
      meta: ({id}) => h('meta', {name: id, content: 'content'}),
      title: ({id, value}) => h('title', null, `${id} ${value}`),
      link: ({id}) => h('link', {rel: 'icon', href: id}),
      portal: ({id, value}) =>
        h(
          'b',
          null,
          ReactDOM.createPortal(
            h('q', null, h(WithLayoutEffect, {id: `${id} portal`}), value),
            dialogs
          )
        ),
      suspense: ({id, value}) =>
        h(
          React.Suspense,
          {fallback: h(WithLayoutEffect, {id: `${id} fallback`})},
          value % 5 === 2 ? h(Waits, {name: `${id} ${value}`}) : null,
          h('em', null, h(WithLayoutEffect, {id: `${id} content`}))
        ),
      activity: ({id, value}) =>
        h(
          React.Activity,
          {mode: value % 3 ? 'visible' : 'hidden'},
          h(
            'em',
            null,
            h(WithLayoutEffect, {id: `${id} activity`}),
            h(WithPassiveEffect, {id: `${id} activity`, value: value >> 2})
          )
        ),
      input: () => h('input', {autoFocus: true}),
      text: () => 'text',
      plain: ({value}) => h('b', {title: value}, h('i', null, value)),
    };
    const contentNames = Object.keys(contents);

    let nodeCount = 0;
    const nodes = [];
    function createNode(depth) {
      const node = {
        id: `n${nodeCount++}`,
        kind: random(9),
        slots: Array.from({length: 1 + random(2)}, () => ({
          name: contentNames[random(contentNames.length)],
          isShown: random(2) === 0,
        })),
        isHidden: false,
        waitsFor: null,
        update: null,
        children: [],
      };
      nodes.push(node);
      if (depth > 0) {
        for (let i = random(2); i >= 0; i--) {
          node.children.push(createNode(depth - 1));
        }
      }
      return node;
    }
    const tree = createNode(3);
    const everything = {isHidden: false, waitsFor: null};

    const sameElement = h(
      'section',
      null,
      h('p', null, h(WithLayoutEffect, {id: 'same'})),
      h(contents.onlyUnmount, {id: 'same'})
    );
    const renderContent = (node, value) =>
      h(
        'div',
        {title: value},
        node.slots.map(({name, isShown}, i) =>
          isShown
            ? h(contents[name], {
                key: `${i} ${name}`,
                id: `${node.id} ${i}`,
                value,
              })
            : null
        ),
        ...node.children.map(child => renderNode(child, value)),
        node.kind === 8 ? sameElement : null
      );
    function WithState({node, value}) {
      const [count, setCount] = React.useState(0);
      node.update = () => setCount(previous => previous + 1);
      return renderContent(node, value + count);
    }
    const SometimesRenders = React.memo(
      WithState,
      (prevProps, nextProps) => (nextProps.value - prevProps.value) % 2 === 0
    );
    function renderNode(node, value) {
      const key = node.id;
      switch (node.kind) {
        case 3:
          return h(WithState, {key, node, value});
        case 4:
          return h(SometimesRenders, {key, node, value});
        case 5:
          return h(
            React.Activity,
            {key, mode: node.isHidden ? 'hidden' : 'visible'},
            renderContent(node, value)
          );
        case 6:
          return h(
            React.Suspense,
            {key, fallback: h('s', null, 'loading')},
            node.waitsFor && h(Waits, {name: node.waitsFor}),
            renderContent(node, value)
          );
        default:
          return h(React.Fragment, {key}, renderContent(node, value));
      }
    }

    let updateApp;
    function App() {
      const [value, setValue] = React.useState(0);
      updateApp = () => setValue(previous => previous + 1);
      return h(
        'main',
        null,
        h(
          React.Activity,
          {mode: everything.isHidden ? 'hidden' : 'visible'},
          h(
            React.Suspense,
            {fallback: 'loading'},
            everything.waitsFor && h(Waits, {name: everything.waitsFor}),
            h('article', null, renderNode(tree, value))
          )
        )
      );
    }
    page.createRoot().render(h(App));
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 16; i++) {
      const node = nodes[random(nodes.length)];
      const slot = node.slots[random(node.slots.length)];
      const change = random(10);
      const name = `change ${change} of ${node.id}`;
      const toggleWaiting = target =>
        (target.waitsFor = target.waitsFor === null ? `step ${i}` : null);
      page.update(['urgent', 'default', 'transition'][random(3)], () => {
        if (change === 9 && node.update !== null) {
          node.update();
          return;
        }
        if (change < 3) {
          slot.isShown = !slot.isShown;
        } else if (change === 3) {
          node.isHidden = !node.isHidden;
        } else if (change < 6) {
          everything.isHidden = !everything.isHidden;
        } else if (change === 6) {
          toggleWaiting(node);
        } else if (change === 7) {
          toggleWaiting(everything);
        } else if (change === 8) {
          slot.name = contentNames[random(contentNames.length)];
        }
        updateApp();
      });
      if (random(6) === 0) {
        // In the middle of the other one.
        page.update('urgent', () => {
          everything.isHidden = !everything.isHidden;
          updateApp();
        });
      }
      if (random(6) > 0) {
        await page.settle();
      }
      if (random(5) === 0) {
        storeValue++;
        listeners.forEach(listener => listener());
      }
      if (random(4) === 0) {
        page.resolve();
        await page.settle();
      }
      page.step(name);
    }
  },
};

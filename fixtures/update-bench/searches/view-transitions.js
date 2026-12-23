'use strict';

// Which elements get a name for a view transition, and which handlers React calls. Most
// ViewTransitions only show up after a few updates, because React has to notice that there
// are some now, also inside of portals and what's hidden.

const {installViewTransitions} = require('../src/stand-in-view-transitions');

const KINDS = [
  'element',
  'viewTransition',
  'viewTransition',
  'activity',
  'portal',
  'suspense',
  'catches',
  'component',
  'list',
];

module.exports = {
  description: 'names, classes and handlers of view transitions',
  count: 500,
  async run(page, random) {
    const {React, ReactDOM, document, log} = page;
    const {ViewTransition, Activity, Suspense} = React;
    const h = React.createElement;
    installViewTransitions(document.defaultView, log);
    const portals = page.createContainer();
    const setters = new Map();
    const areAllLate = random(3) > 0;

    let nextId = 0;
    const createNode = depth => {
      const kind = KINDS[random(depth > 3 ? 2 : KINDS.length)];
      return {
        id: `n${nextId++}`,
        kind,
        children: Array.from({length: depth > 3 ? 0 : 1 + random(3)}, () =>
          createNode(depth + 1)
        ),
        // In which version it's added, and gets its ViewTransition.
        addedIn: random(3) === 0 ? random(6) : 0,
        animatesFrom: areAllLate ? 1 + random(6) : 0,
        name: random(4) === 0 ? `named ${random(2)}` : undefined,
        className: random(5) === 0 ? 'none' : undefined,
        hasHandlers: random(2) === 0,
        changesText: random(3) === 0,
        waitsOrThrows: random(3) === 0,
      };
    };

    class Catches extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        const {error} = this.state;
        return error === null ? this.props.children : h('i', null, 'caught');
      }
    }
    const Throws = () => {
      throw new Error('from a component');
    };
    const Waits = ({name}) => {
      React.use(page.load(name));
      return h('q', null, 'loaded ', name);
    };

    // Two with the same name at the same time would be a mistake of the app.
    const usedNames = new Set();
    const renderAnimated = (node, content) => {
      const {id, name, className, hasHandlers} = node;
      const props = {key: `animated ${id}`, default: className};
      if (name !== undefined && !usedNames.has(name)) {
        usedNames.add(name);
        props.name = name;
      }
      if (hasHandlers) {
        for (const event of ['onEnter', 'onExit', 'onUpdate', 'onShare']) {
          props[event] = (_, types) => log(`${event} ${id} ${types.join()}`);
        }
      }
      return h(ViewTransition, props, content);
    };

    const renderNode = (node, version) => {
      const {id, kind, children, waitsOrThrows} = node;
      if (version < node.addedIn) {
        return null;
      }
      const content = children.map(child => renderNode(child, version));
      const element = h(
        'div',
        {key: id, title: id},
        node.changesText ? `text ${version}` : 'text',
        content
      );
      switch (kind) {
        case 'viewTransition':
          return version < node.animatesFrom
            ? element
            : renderAnimated(node, element);
        case 'activity': {
          const mode = (version + id.length) % 3 === 0 ? 'hidden' : 'visible';
          return h(Activity, {key: id, mode}, element);
        }
        case 'portal':
          return ReactDOM.createPortal(element, portals, id);
        case 'suspense':
          return h(
            Suspense,
            {key: id, fallback: h('em', null, 'waits')},
            waitsOrThrows && version > 0 && version % 2 === 0
              ? h(Waits, {key: 'waits', name: `${id} ${version}`})
              : null,
            element
          );
        case 'catches':
          return h(
            Catches,
            {key: id},
            waitsOrThrows && version === 3 ? h(Throws, {key: 'throws'}) : null,
            element
          );
        case 'component':
          return h(Component, {key: id, node, content});
        case 'list':
          return h(
            'div',
            {key: id, title: id},
            version % 2 ? content.reverse() : content
          );
        default:
          return element;
      }
    };
    function Component({node, content}) {
      const {id, animatesFrom} = node;
      const [version, setVersion] = React.useState(0);
      React.useLayoutEffect(() => {
        setters.set(id, setVersion);
        return () => setters.delete(id);
      }, [id]);
      const own = h('u', {key: 'own'}, 'own ', version);
      return h(
        'div',
        {title: id},
        version,
        version > 0 && version >= animatesFrom
          ? h(
              ViewTransition,
              {
                key: 'animated',
                onEnter: () => log(`onEnter own ${id}`),
                onUpdate: () => log(`onUpdate own ${id}`),
              },
              own
            )
          : null,
        content
      );
    }

    const apps = [0, 1].map(() => {
      const nodes = Array.from({length: 1 + random(2)}, () => createNode(0));
      const app = {
        update: null,
        App() {
          const [version, setVersion] = React.useState(0);
          app.update = () => setVersion(value => value + 1);
          usedNames.clear();
          return h(
            'main',
            null,
            nodes.map(node => renderNode(node, version))
          );
        },
      };
      return app;
    });
    for (const {App} of apps) {
      const root = page.createRoot();
      page.update(random(2) === 0 ? 'default' : 'transition', () =>
        root.render(h(App))
      );
    }
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 10; i++) {
      const app = apps[random(4) === 0 ? 1 : 0];
      const type = `type ${random(3)}`;
      const ids = Array.from(setters.keys());
      const id = ids[random(Math.max(1, ids.length))];
      const updateOwn = () => setters.get(id)?.(version => version + 1);
      const start = callback =>
        page.update('transition', () => {
          React.addTransitionType(type);
          callback();
        });
      const kind = random(12);
      if (kind < 6) {
        start(app.update);
      } else if (kind === 6) {
        page.update('urgent', app.update);
      } else if (kind === 7) {
        start(app.update);
        await page.microtasks();
        page.update('urgent', updateOwn);
      } else if (kind === 8) {
        start(updateOwn);
      } else if (kind === 9) {
        start(() => apps.forEach(({update}) => update()));
      } else if (kind === 10) {
        start(app.update);
        page.update('urgent', app.update);
      } else {
        page.update('default', app.update);
      }
      await page.settle();
      page.step(`${i}: kind ${kind}`);
      page.resolve();
      await page.settle();
      page.step(`${i}: everything loaded`);
    }
  },
};

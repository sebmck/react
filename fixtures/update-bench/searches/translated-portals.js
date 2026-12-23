'use strict';

// Portals on a page that a browser translated. Several can be in one container, also of two
// roots, and texts hide and show. Each app also runs without a translator, so this knows what
// the page has to say. Only the order of portals in one container can be another one.

const {
  resetTranslation,
  translators,
} = require('../../../packages/react-dom/src/__tests__/utils/translators');

const NEVER = 99;

module.exports = {
  description: 'portals and hidden texts on translated pages',
  isChangedOutside: true,
  count: 600,
  async run(page, random) {
    const {React, ReactDOM, document} = page;
    const h = React.createElement;
    const translate = translators[['Chrome', 'Edge', 'Firefox'][random(3)]];

    let nextId = 0;
    const createPart = depth => {
      const id = nextId++;
      const kind = [
        'text',
        'text',
        'div',
        'div',
        'portal',
        'portal',
        'activity',
        'suspense',
        'component',
        'fragment',
      ][random(depth > 3 ? 2 : 10)];
      return {
        id,
        kind,
        target: random(3),
        from: random(3) === 0 ? random(5) : 0,
        until: random(2) === 0 ? 1 + random(8) : NEVER,
        isDifferent: random(3) === 0,
        children:
          kind === 'text'
            ? []
            : Array.from({length: 1 + random(3)}, () => createPart(depth + 1)),
      };
    };
    const parts = [0, 1].map(() =>
      Array.from({length: 1 + random(3)}, () => createPart(0))
    );
    // In a page that doesn't look translated, React only checks the first few texts of a commit.
    // So in some, many appear before one that changes. They were hidden from the start, so
    // nobody translated them.
    if (random(8) === 0) {
      const createText = () => ({
        ...createPart(4),
        kind: 'text',
        children: [],
        from: 0,
        until: NEVER,
      });
      parts[0].unshift(
        {
          ...createText(),
          kind: 'appears',
          children: Array.from({length: 5 + random(4)}, createText),
        },
        createText(),
        createText()
      );
    }
    const steps = Array.from({length: 9}, () => ({
      kind: random(5),
      root: random(3) === 0 ? 1 : 0,
      isTranslated: random(4) > 0,
    }));

    // What's in each container after each step.
    async function runOnce(isTranslated) {
      const targets = [0, 1, 2].map(() => page.createContainer());
      const setters = [];
      const promises = new Map();
      const Loads = ({name}) => {
        let entry = promises.get(name);
        if (entry === undefined) {
          entry = {};
          entry.promise = new Promise(resolve => (entry.resolve = resolve));
          promises.set(name, entry);
        }
        React.use(entry.promise);
        return `loaded ${name}`;
      };
      const Component = ({children, version}) =>
        children.map(part => renderPart(part, version));
      function renderPart(part, version) {
        const {id, kind, children, isDifferent} = part;
        if (version < part.from || version >= part.until) {
          return null;
        }
        const render = () => children.map(child => renderPart(child, version));
        switch (kind) {
          case 'text':
            return h(
              React.Fragment,
              {key: id},
              id % 2 === 0 ? `t${id}` : `t${id}v${version}`,
              ' ',
              isDifferent ? h('b', null, `b${id}`) : 'z'
            );
          case 'portal':
            return ReactDOM.createPortal(
              render(),
              targets[part.target],
              String(id)
            );
          case 'activity':
            return h(
              React.Activity,
              {key: id, mode: (version + id) % 3 === 0 ? 'hidden' : 'visible'},
              render()
            );
          case 'appears':
            return h(
              React.Activity,
              {key: id, mode: version % 4 === 0 ? 'hidden' : 'visible'},
              render()
            );
          case 'suspense':
            return h(
              React.Suspense,
              {key: id, fallback: h('i', null, 'waits')},
              isDifferent && version % 2 === 1
                ? h(Loads, {name: `${id} ${version}`})
                : null,
              render()
            );
          case 'component':
            return h(Component, {key: id, version}, children);
          default:
            return h(
              kind === 'div' ? 'div' : React.Fragment,
              {key: id},
              render()
            );
        }
      }
      const App = ({index}) => {
        const [version, setVersion] = React.useState(0);
        setters[index] = () => setVersion(previous => previous + 1);
        return h(
          'main',
          null,
          parts[index].map(part => renderPart(part, version))
        );
      };

      const roots = [0, 1].map(index => {
        const root = page.createRoot();
        root.render(h(App, {index}));
        return root;
      });
      const containers = [...roots.map(root => root.container), ...targets];
      const translateAll = () =>
        containers.forEach(container => {
          if (isTranslated && container.textContent.trim() !== '') {
            translate(container);
          }
        });
      const getVisibleTexts = node =>
        node.nodeType === 3
          ? node.data
          : node.style.display === 'none'
            ? ''
            : Array.from(node.childNodes, getVisibleTexts).join('');
      const read = () =>
        containers.map(
          container =>
            getVisibleTexts(container)
              .replace(/[[\]]/g, '')
              .match(/t\d+(v\d+)?|b\d+|loaded \d+ \d+|waits|z/g) || []
        );
      await page.settle();
      translateAll();
      const pages = [];
      for (const {kind, root, isTranslated: isTranslatedAfter} of steps) {
        const update = setters[root];
        const updateOther = setters[1 - root];
        if (kind === 0) {
          page.update('transition', update);
        } else if (kind === 1) {
          page.update('transition', update);
          page.update('urgent', updateOther);
        } else {
          page.update('urgent', update);
        }
        if (kind === 2) {
          promises.forEach(({resolve}) => resolve());
        }
        await page.settle();
        page.checkTrees();
        pages.push(read());
        if (isTranslatedAfter) {
          translateAll();
        }
      }
      page.update('urgent', () => roots.forEach(root => root.unmount()));
      await page.settle();
      pages.push(containers.map(container => [container.textContent]));
      return pages;
    }

    try {
      const expected = await runOnce(false);
      page.step('without a translator');
      const actual = await runOnce(true);
      expected.forEach((containers, step) =>
        containers.forEach((texts, i) => {
          // Only the first two aren't shared.
          const [right, now] = [texts, actual[step][i]].map(list =>
            (i < 2 ? list : list.toSorted()).join(' ')
          );
          if (right !== now) {
            page.fail(
              `after step ${step + 1}, container ${i} has ${now}\n` +
                `    instead of ${right}`
            );
          }
        })
      );
      page.step('translated');
    } finally {
      // The next app has to start with a page that isn't translated.
      resetTranslation();
    }
  },
};

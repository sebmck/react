'use strict';

// Portals into anything that can be their container: elements of other documents, SVG, HTML
// inside of SVG, the body of a page in a frame, and one that has another portal already.
// What's in them comes, goes and moves. Each new node needs the right document and namespace,
// and what's next to a portal needs those from before.

const SVG = 'http://www.w3.org/2000/svg';
const tags = ['p', 'g', 'a', 'span', 'section', 'svg', 'foreignObject', 'math'];
const brokenKinds = ['no type', 'no child', 'no tag', 'throws'];
const wrapperKinds = ['provider', 'boundary', 'activity', 'error boundary'];

// What scripts, extensions and translators do.
function changeOutside(container, random) {
  const {ownerDocument} = container;
  const elements = [container, ...container.querySelectorAll('*')];
  const element = elements[random(elements.length)];
  const added = ownerDocument.createElement('ins');
  switch (random(4)) {
    case 0:
      container.prepend(added);
      break;
    case 1:
      element.append(added);
      break;
    case 2:
      if (element !== container) {
        element.remove();
      }
      break;
    default:
      for (const parent of elements) {
        for (const child of Array.from(parent.childNodes)) {
          if (child.nodeType === 3) {
            const translation = ownerDocument.createElement('font');
            translation.textContent = child.data.toUpperCase();
            child.replaceWith(translation);
          }
        }
      }
  }
}

async function runPortals(page, random, isChangedOutside) {
  const {React, ReactDOM, document} = page;
  const h = React.createElement;
  const Context = React.createContext('none');
  const documents = {
    page: document,
    other: document.implementation.createHTMLDocument(''),
    frame: document.implementation.createHTMLDocument(''),
  };

  const createContainer = () => {
    const parent = page.createContainer();
    const {other, frame} = documents;
    const svg = document.createElementNS(SVG, 'svg');
    switch (random(6)) {
      case 0:
        return other.body.appendChild(other.createElement('section'));
      case 1:
        return other.body.appendChild(other.createElementNS(SVG, 'svg'));
      case 2:
        return frame.body;
      case 3:
        return parent.appendChild(svg);
      case 4:
        parent.appendChild(svg);
        return svg.appendChild(document.createElementNS(SVG, 'foreignObject'));
      default:
        return parent.appendChild(document.createElement('div'));
    }
  };
  const containers = Array.from({length: 1 + random(3)}, createContainer);

  // A node that's created in another document moves to the right one when it's inserted, so
  // only this shows it.
  const created = new Set();
  Object.keys(documents).forEach(name => {
    ['createElement', 'createElementNS'].forEach(method => {
      const target = documents[name];
      const create = Object.getPrototypeOf(document)[method];
      target[method] = function (...args) {
        created.add(`${name} ${args.filter(arg => typeof arg === 'string')}`);
        return create.apply(target, args);
      };
    });
  });

  let nextId = 0;
  const createNode = depth => {
    const id = `node${nextId++}`;
    const tag = tags[random(tags.length)];
    const kind = random(depth > 3 ? 5 : 13);
    if (kind === 0) {
      return {id, kind: brokenKinds[random(brokenKinds.length)]};
    }
    if (kind < 5) {
      return {id, tag, kind: ['text', 'plain', 'plain', 'row'][kind - 1]};
    }
    const children = Array.from({length: random(4)}, () =>
      createNode(depth + 1)
    );
    if (kind < 8) {
      return {id, tag, kind: 'element', children};
    }
    if (kind === 10) {
      const wrapper = wrapperKinds[random(wrapperKinds.length)];
      return {id, kind: wrapper, children};
    }
    if (kind > 10) {
      return {id, kind: 'portal', to: random(containers.length), children};
    }
    return {id, kind: kind === 8 ? 'component' : 'fragment', children};
  };

  // By the id of the component.
  const setExtra = new Map();
  const Row = React.memo(({id, title}) => {
    page.rendered(id);
    const value = React.useContext(Context);
    React.useLayoutEffect(() => page.effect(`layout ${id}`), [id]);
    const ref = React.useCallback(() => page.effect(`ref ${id}`), [id]);
    return h('b', {title, ref}, value);
  });
  function Component({node, version}) {
    page.rendered(node.id);
    const [extra, set] = React.useState([]);
    React.useLayoutEffect(() => {
      setExtra.set(node.id, set);
      return () => setExtra.delete(node.id);
    }, [node.id]);
    return [...node.children, ...extra].map(child => show(child, version));
  }
  function Throws() {
    throw new Error('It throws');
  }
  let didThrow = false;
  class ErrorBoundary extends React.Component {
    state = {error: null};
    static getDerivedStateFromError(error) {
      didThrow = true;
      return {error};
    }
    render() {
      const {error} = this.state;
      return error !== null
        ? h('h1', null, error.name, h('g', null, 'broken'))
        : this.props.children;
    }
  }

  function show(node, version) {
    const {id, kind, tag} = node;
    const isBroken = version % 4 === 3;
    const children = node.children?.map(child => show(child, version));
    const props = {key: id, id, onClick: () => page.log(`click ${id}`)};
    switch (kind) {
      case 'text':
        return h('i', {key: id}, id, version % 3 === 0 ? null : version);
      case 'plain':
        // Elements without a component or a ref have no fibers.
        return h(
          tag,
          {key: id, id, className: version % 2 === 0 ? 'even' : 'odd'},
          version % 2 === 0 ? null : h('u', null, 'x', h('em', null, version)),
          version
        );
      case 'row':
        return h(Row, {key: id, id, title: version % 2});
      case 'element':
        return h(tag, props, children);
      case 'component':
        return h(Component, {key: id, node, version});
      case 'fragment':
        return h(React.Fragment, {key: id}, children);
      case 'provider':
        return h(Context.Provider, {key: id, value: version % 2}, children);
      case 'boundary':
        return h(React.Suspense, {key: id, fallback: null}, children);
      case 'activity':
        return h(React.Activity, {key: id}, children);
      case 'error boundary':
        // It tries again with each version.
        return h(ErrorBoundary, {key: `${id} ${isBroken}`}, children);
      case 'portal':
        return ReactDOM.createPortal(children, containers[node.to], id);
      case 'no type':
        return h(isBroken ? undefined : 'i', {key: id});
      case 'no child':
        return h('i', {key: id}, isBroken ? {} : 'child');
      case 'no tag':
        return h(isBroken ? '<' : 'i', {key: id});
      default:
        return h(isBroken ? Throws : 'i', {key: id});
    }
  }

  let tree = {
    id: 'app',
    kind: 'component',
    children: [
      createNode(0),
      {
        id: 'portal',
        kind: 'portal',
        to: 0,
        children: [createNode(1), createNode(1), createNode(2)],
      },
      createNode(0),
    ],
  };
  let version = 0;
  let setApp;
  function App() {
    const [app, set] = React.useState({tree, version});
    setApp = set;
    return h(
      'main',
      null,
      h(ErrorBoundary, {key: app.version}, show(app.tree, app.version))
    );
  }

  const step = description => {
    const lines = [];
    const add = (parent, indentation) => {
      for (const child of parent.childNodes) {
        if (child.nodeType !== 1) {
          lines.push(indentation + child.data);
          continue;
        }
        const {localName, namespaceURI, id} = child;
        const type = namespaceURI.split('/').pop();
        lines.push(`${indentation}<${localName} ${id}> ${type}`);
        add(child, `${indentation}  `);
        if (child.ownerDocument !== parent.ownerDocument) {
          page.fail(`${localName} ${id} is of another document`);
        }
      }
    };
    containers.forEach((container, i) => {
      lines.push(`container ${i}`);
      add(container, '  ');
    });
    lines.forEach(page.log);
    if (!didThrow) {
      // How much was created before something threw doesn't matter.
      Array.from(created).sort().forEach(page.log);
    }
    created.clear();
    didThrow = false;
    page.step(description);
  };

  page.createRoot().render(h(App));
  await page.settle();
  step('mount');

  // The ones in a portal are more likely.
  const getParents = () => {
    const all = [];
    const inPortals = [];
    const add = (node, isInPortal) => {
      if (node.children !== undefined) {
        (isInPortal ? inPortals : all).push(node);
        node.children.forEach(child =>
          add(child, isInPortal || node.kind === 'portal')
        );
      }
    };
    add(tree, false);
    return inPortals.length > 0 && random(4) > 0 ? inPortals : all;
  };
  const clone = node => ({...node, children: node.children?.map(clone)});
  const changeTree = () => {
    // A transition that waits still has the one from before.
    tree = clone(tree);
    version++;
    for (let i = 1 + random(3); i > 0; i--) {
      const parents = getParents();
      const {children} = parents[random(parents.length)];
      const at = random(children.length + 1);
      switch (random(5)) {
        case 0:
          children.splice(at, 1 + random(2));
          break;
        case 1:
          children.reverse();
          break;
        case 2:
          children.unshift(...children.splice(-1));
          break;
        default:
          children.splice(at, 0, createNode(1 + random(3)));
      }
    }
    return {tree, version};
  };
  const changeComponent = () => {
    const ids = Array.from(setExtra.keys());
    if (ids.length > 0) {
      const extra = random(2) === 0 ? [] : [createNode(2)];
      setExtra.get(ids[random(ids.length)])(extra);
    }
  };

  for (let i = 0; i < 6; i++) {
    if (isChangedOutside && random(3) === 0) {
      changeOutside(containers[random(containers.length)], random);
      created.clear();
    }
    const app = changeTree();
    switch (random(4)) {
      case 0:
        page.update('urgent', () => setApp(app));
        break;
      case 1:
        page.update('urgent', changeComponent);
        page.update('urgent', () => setApp(app));
        break;
      case 2:
        page.update('transition', () => {
          changeComponent();
          setApp(app);
        });
        break;
      default:
        page.update('transition', () => setApp(app));
        await page.renderUntil(1 + random(6));
        page.update('urgent', changeComponent);
    }
    await page.settle();
    const elements = containers.flatMap(container =>
      Array.from(container.querySelectorAll('[id]'))
    );
    if (elements.length > 0) {
      const {Event} = document.defaultView;
      elements[random(elements.length)].dispatchEvent(
        new Event('click', {bubbles: true})
      );
    }
    step(`version ${version}`);
  }
}

module.exports = {
  description: 'the document, namespace and place of what is in portals',
  count: 1500,
  run: (page, random) => runPortals(page, random, false),
  runPortals,
};

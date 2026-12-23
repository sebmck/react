'use strict';

// Apps as they were written before hooks: classes with all lifecycles, models that call
// forceUpdate, root.render() instead of state, roots and plugins inside of elements, forms
// that keep their own values, and code that changes elements of React.
//
// Compared with React today, about 1 of 150 apps differ in the order of two commits, for one
// reason: after a transition, a root that's inside of another one can commit before an update
// from componentDidUpdate of the outer one. Here it comes after it, like without a transition.

const {createRandom} = require('../src/compare-runs');

// Without what's in roots of its own. After a transition, they can commit before or after another
// update of the root around them.
function getText(node) {
  const copy = node?.cloneNode(true);
  copy?.querySelectorAll('[data-root]').forEach(root => root.remove());
  return copy?.textContent;
}

async function runOlderApp(page, random, canTakeNodes, addWidgets) {
  const {React, ReactDOM, document} = page;
  const {Event} = document.defaultView;
  const h = React.createElement;
  const pick = list => list[random(list.length)];
  // Components decide with this, because they can render more often in one of the builds.
  const chance = (id, name, count) =>
    createRandom(
      Array.from(`${id} ${name}`).reduce(
        (sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1e6,
        7
      )
    )(count) === 0;

  // A model that calls who listens, like in Backbone.
  const createModel = () => {
    const listeners = new Set();
    return {
      value: 0,
      items: Array.from({length: random(5)}, (_, i) => i),
      on: listener => listeners.add(listener),
      off: listener => listeners.delete(listener),
      change() {
        this.value++;
        Array.from(listeners).forEach(listener => listener());
      },
    };
  };
  const models = Array.from({length: 1 + random(2)}, createModel);
  const instances = new Map();
  let nextId = 0;

  // What all of them have.
  class Base extends React.Component {
    constructor(props) {
      super(props);
      const {id, value} = props;
      this.state = {count: 0, value, own: 'none'};
      this.renders = 0;
      this.node = null;
      this.setNode = node => {
        page.log(`${id} ref ${node === null ? 'null' : node.localName}`);
        this.node = node;
      };
      // These keep the instance, and are called from outside of React.
      this.onChange = () => {
        if (chance(id, 'forces', 2)) {
          this.forceUpdate();
        } else {
          this.setState(({count}) => ({count: count + 1}));
        }
      };
      this.onEvent = () =>
        this.setState({own: `event ${this.props.value}`}, () =>
          page.log(`${id} callback ${this.state.own}`)
        );
    }
    componentDidMount() {
      const {id, model} = this.props;
      page.log(`${id} did mount ${getText(this.node)}`);
      this.isMounted_ = true;
      instances.set(id, this);
      model.on(this.onChange);
      document.addEventListener('custom', this.onEvent);
      if (chance(id, 'measures', 3)) {
        this.setState({own: `measured ${this.node?.childNodes.length}`});
      }
      if (chance(id, 'waits', 3)) {
        this.timer = setTimeout(() => {
          this.setState({own: 'later'});
          this.setState({count: 100}, () => page.log(`${id} later`));
        }, 100);
      }
    }
    componentDidUpdate(previousProps, previousState, snapshot) {
      const {id, value} = this.props;
      page.log(
        `${id} did update ${previousProps.value} ${previousState.count} ` +
          `${previousState.own} ${snapshot} ${getText(this.node)}`
      );
      if (previousProps.value !== value && chance(id, 'follows', 3)) {
        this.setState({value});
      }
    }
    componentWillUnmount() {
      const {id, model} = this.props;
      page.log(`${id} will unmount ${this.node?.isConnected}`);
      instances.delete(id);
      model.off(this.onChange);
      document.removeEventListener('custom', this.onEvent);
      clearTimeout(this.timer);
    }
    render() {
      const {id, kind, children} = this.props;
      this.renders++;
      page.rendered(id);
      return kinds[kind](this, children);
    }
  }
  class WithSnapshot extends Base {
    static getDerivedStateFromProps({value}, state) {
      return value > 3 && state.own === 'none' ? {own: 'derived'} : null;
    }
    getSnapshotBeforeUpdate(previousProps, previousState) {
      page.log(`${this.props.id} snapshot ${previousState.count}`);
      return `${this.node?.childNodes.length} ${getText(this.node)}`;
    }
  }
  class WithUnsafe extends Base {
    UNSAFE_componentWillMount() {
      page.rendered(`${this.props.id} will mount`);
      this.setState({own: 'before mounting'});
    }
    UNSAFE_componentWillReceiveProps(nextProps) {
      page.rendered(`${this.props.id} will receive`);
      if (nextProps.value !== this.props.value) {
        this.setState({value: `received ${nextProps.value}`});
      }
    }
    UNSAFE_componentWillUpdate() {
      page.rendered(`${this.props.id} will update`);
    }
  }
  class WithShould extends Base {
    static defaultProps = {title: 'default title'};
    shouldComponentUpdate(nextProps, nextState) {
      return (
        nextProps.value % 3 !== 0 ||
        nextState.count !== this.state.count ||
        nextState.own !== this.state.own
      );
    }
  }
  class Pure extends React.PureComponent {}
  Object.getOwnPropertyNames(Base.prototype).forEach(name => {
    if (name !== 'constructor') {
      Pure.prototype[name] = Base.prototype[name];
    }
  });
  class WithPure extends Pure {
    constructor(props) {
      super(props);
      // Bound in the constructor.
      this.state = {count: 0, value: props.value, own: 'pure'};
      this.setNode = node => (this.node = node);
      this.onChange = this.onChange.bind(this);
      this.onEvent = this.onEvent.bind(this);
    }
    onChange() {
      this.setState({count: this.props.model.value});
    }
    onEvent() {
      this.forceUpdate(() => page.log(`${this.props.id} forced`));
    }
  }
  class WithCatch extends Base {
    componentDidCatch(error) {
      page.log(`${this.props.id} did catch ${error.message}`);
      this.setState({error: error.message});
    }
    render() {
      return this.state.error !== undefined
        ? h('p', {ref: this.setNode}, this.state.error)
        : super.render();
    }
  }
  class Throws extends React.Component {
    componentDidMount() {
      if (this.props.value % 5 === 4) {
        throw new Error('It throws when it mounts');
      }
    }
    render() {
      if (this.props.value % 5 === 3) {
        throw new Error('It throws when it renders');
      }
      return h('i', null, 'fine');
    }
  }
  const types = [
    ...[Base, WithSnapshot, WithSnapshot, WithUnsafe, WithUnsafe],
    ...[WithShould, WithPure, WithCatch],
  ];

  // An own root in an element of another one.
  class OwnRoot extends React.Component {
    componentDidMount() {
      this.root = page.createRoot(this.node);
      this.renderInside();
    }
    componentDidUpdate() {
      this.renderInside();
    }
    renderInside() {
      const {id, value} = this.props;
      this.root.render(
        h(
          'b',
          null,
          h(Inside, {id, value}),
          chance(id, 'long', 2) ? value : null
        )
      );
      page.log(`${id} rendered inside`);
    }
    componentWillUnmount() {
      const {root} = this;
      if (chance(this.props.id, 'later', 2)) {
        setTimeout(() => root.unmount(), 0);
      } else {
        root.unmount();
      }
    }
    render() {
      page.rendered(this.props.id);
      return h('div', {'data-root': '', ref: node => (this.node = node)});
    }
  }
  function Inside({id, value}) {
    page.rendered(`${id} inside`);
    React.useEffect(() => page.effect(`${id} inside`), [id]);
    return h('u', null, `inside ${value}`);
  }

  // Creates and fills its own nodes, like a jQuery plugin or a map.
  class Plugin extends React.Component {
    componentDidMount() {
      const {id, value} = this.props;
      this.node.innerHTML = `<b class="plugin">${id} ${value}</b>`;
      this.button = document.createElement('button');
      this.button.onclick = () => this.props.model.change();
      this.node.appendChild(this.button);
      this.node.classList.add('ready');
      this.node.style.top = '1px';
    }
    componentDidUpdate() {
      this.node.firstChild.textContent = `now ${this.props.value}`;
    }
    componentWillUnmount() {
      page.log(`${this.props.id} has ${this.node.childNodes.length} nodes`);
      if (chance(this.props.id, 'empties', 2)) {
        this.node.textContent = '';
      }
    }
    render() {
      const {id, value} = this.props;
      page.rendered(id);
      return h('div', {
        ref: node => (this.node = node),
        title: `plugin ${value}`,
        // It only writes that if it changes.
        className: value % 4 === 3 ? 'changed' : 'plugin',
        style: {width: value % 2},
      });
    }
  }

  // A dialog in a node that the app adds and removes.
  class Dialog extends React.Component {
    constructor(props) {
      super(props);
      this.container = document.createElement('div');
      this.container.id = `dialog ${props.id}`;
    }
    componentDidMount() {
      dialogs.append(this.container);
    }
    componentWillUnmount() {
      this.container.remove();
    }
    render() {
      page.rendered(this.props.id);
      return ReactDOM.createPortal(
        h('p', null, this.props.value, this.props.children),
        this.container
      );
    }
  }

  const kinds = {
    text: ({state, props, setNode}) =>
      h('p', {ref: setNode, title: props.title}, `${state.own} ${state.count}`),
    values: ({state, props, setNode}) =>
      h('p', {ref: setNode}, state.value, ' ', props.value, ' ', state.own),
    // A new function each time, so it's called for each update.
    'ref each time': (instance, children) =>
      h(
        'div',
        {
          ref: node => {
            page.log(`${instance.props.id} new ref ${node?.localName}`);
            instance.node = node;
          },
        },
        instance.state.count,
        children
      ),
    list: ({props, setNode, state}, children) =>
      h(
        'ul',
        {ref: setNode, 'data-own': state.own},
        props.model.items.map(item => h('li', {key: item}, `item ${item}`)),
        children
      ),
    'list without keys': ({props, setNode}) =>
      h(
        'ul',
        {ref: setNode},
        ...props.model.items.map(item => h('li', null, item, h('i', null, 'x')))
      ),
    form: ({props, setNode, state}) =>
      h(
        'form',
        {ref: setNode, onSubmit: event => event.preventDefault()},
        h('input', {name: 'text', defaultValue: `text ${props.value}`}),
        h('input', {
          type: 'checkbox',
          name: 'box',
          defaultChecked: props.value % 2 === 0,
        }),
        h('textarea', {name: 'area', defaultValue: `area ${props.value}`}),
        h(
          'select',
          {name: 'select', defaultValue: 'b'},
          h('option', {value: 'a'}, 'a'),
          h('option', {value: 'b'}, state.count)
        )
      ),
    editable: ({setNode, state}) =>
      h(
        'div',
        {
          ref: setNode,
          contentEditable: true,
          suppressContentEditableWarning: true,
        },
        `edit ${state.count}`
      ),
    'editable html': ({setNode, state}) =>
      h('div', {
        ref: setNode,
        contentEditable: true,
        dangerouslySetInnerHTML: {__html: `<b>html</b> ${state.count >> 1}`},
      }),
    around: ({setNode, state}, children) =>
      h(
        'section',
        {ref: setNode, className: `own-${state.count % 3}`},
        children
      ),
    nothing: ({setNode, state, props}) =>
      props.value % 2 === 0 ? null : h('p', {ref: setNode}, state.own),
  };
  const kindNames = Object.keys(kinds);

  // In a real browser, there's more, see compare-older-apps-in-browser.js.
  const widgets =
    addWidgets?.((id, before) => {
      const from = nodes.findIndex(node => node.id === id);
      const to = nodes.findIndex(node => node.id === before);
      if (from !== -1 && to !== -1) {
        nodes.splice(to, 0, ...nodes.splice(from, 1));
        renderAll();
      }
    }) ?? null;

  const createNode = depth => {
    const id = `node${nextId++}`;
    const node = {id, model: pick(models), type: null, kind: '', children: []};
    const type = random(12);
    if (type < 7) {
      node.type = pick(types);
      node.kind = pick(kindNames);
    } else {
      node.type =
        [OwnRoot, Plugin, Plugin, Dialog, 'element'][type - 7] ?? Dialog;
    }
    if (type === 11) {
      node.type = WithCatch;
      node.kind = 'around';
      node.throws = true;
    }
    if (widgets !== null && random(3) > 0) {
      node.type = widgets.type;
      node.kind = widgets.pickKind();
    }
    if (depth < 2) {
      node.children = Array.from({length: random(4)}, () =>
        createNode(depth + 1)
      );
    }
    return node;
  };
  const dialogs = page.createContainer();
  let nodes = Array.from({length: 1 + random(4)}, () => createNode(0));
  let value = 0;

  const show = ({id, type, kind, model, children, throws}) => {
    const shown = children.map(show);
    if (throws) {
      shown.push(h(Throws, {key: 'throws', value}));
    }
    return type === 'element'
      ? h('section', {key: id, id, title: `title ${value % 3}`}, value, shown)
      : h(type, {key: id, id, kind, model, value}, shown);
  };
  // Without any state above them.
  const root = page.createRoot();
  const renderAll = () => root.render(h('main', null, nodes.map(show)));
  const finishStep = async description => {
    await page.settle();
    await widgets?.settle();
    const elements = widgets?.read() ?? [];
    page.step(description);
    page.steps.at(-1).elements = elements;
  };
  renderAll();
  await finishStep('mount');

  // What other code does with elements of React. Most of that works, as long as it doesn't
  // take away any.
  const changeElements = () => {
    const elements = Array.from(
      root.container.querySelectorAll(
        // Without what's in fields, which React sets again.
        'main, main :not(.plugin, .plugin *, textarea, select *)'
      )
    );
    const element = pick(elements);
    if (element === undefined) {
      return 'no element';
    }
    const own = document.createElement('ins');
    own.textContent = 'own';
    switch (random(canTakeNodes ? 15 : 9)) {
      case 0:
        element.append(own);
        return `append to ${element.localName}`;
      case 1:
        element.classList.add('own');
        element.setAttribute('data-more', 'own');
        return 'add attributes';
      case 2:
        element.removeAttribute(pick(['title', 'class', 'style', 'data-own']));
        return 'remove an attribute';
      case 3:
        element.style.display = pick(['none', '']);
        return 'hide or show';
      case 4: {
        // Takes it out, does something, and puts it back.
        const {parentNode, nextSibling} = element;
        element.remove();
        element.title = 'detached';
        parentNode.insertBefore(element, nextSibling);
        return 'take out and put back';
      }
      case 5:
        element.addEventListener('click', () => page.log('own click'));
        return 'listen';
      case 6:
        if (element.childNodes.length === 0) {
          element.innerHTML = '<ins>own html</ins>';
          return 'fill an empty one';
        }
        return 'nothing';
      case 7:
        element.prepend(own);
        return `prepend to ${element.localName}`;
      case 8:
        element.before(own);
        return `insert before ${element.localName}`;
      case 9:
        element.remove();
        return `remove ${element.localName}`;
      case 10:
        element.replaceWith(own);
        own.append(element);
        return `wrap ${element.localName}`;
      case 11:
        element.textContent = '';
        return `empty ${element.localName}`;
      case 12:
        element.innerHTML = '<ins>own html</ins>';
        return `replace the content of ${element.localName}`;
      case 13: {
        const target = pick(elements);
        if (!element.contains(target)) {
          target.append(...element.children);
        }
        return 'move somewhere else';
      }
      default:
        element.append(...Array.from(element.childNodes).reverse());
        return `reverse in ${element.localName}`;
    }
  };
  const useFields = () => {
    const fields = Array.from(
      // Not those that other code took out of their form.
      document.querySelectorAll('form :is(input, textarea, select)')
    );
    const editable = Array.from(document.querySelectorAll('[contenteditable]'));
    if (random(3) === 0 && editable.length > 0) {
      const element = pick(editable);
      // What a browser does while someone types.
      const text = element.firstChild;
      if (text?.nodeType === 3) {
        text.data += ' typed';
      } else {
        element.append('typed');
      }
      return 'edit';
    }
    if (fields.length === 0) {
      return 'no field';
    }
    const field = pick(fields);
    switch (random(3)) {
      case 0:
        field.form.reset();
        return 'reset';
      case 1:
        field.form.dispatchEvent(
          new Event('submit', {bubbles: true, cancelable: true})
        );
        return 'submit';
      default:
        if (field.type === 'checkbox') {
          field.click();
        } else {
          field.value = field.localName === 'select' ? 'a' : `typed ${value}`;
          field.dispatchEvent(new Event('input', {bubbles: true}));
        }
        return 'type';
    }
  };
  const changeNodes = () => {
    const parents = [nodes];
    const add = node => {
      parents.push(node.children);
      node.children.forEach(add);
    };
    nodes.forEach(add);
    const list = pick(parents);
    const at = random(list.length + 1);
    switch (random(4)) {
      case 0:
        list.splice(at, 1);
        break;
      case 1:
        list.reverse();
        break;
      default:
        list.splice(at, 0, createNode(1));
    }
  };
  const updates = {
    'render again': () => {
      value++;
      renderAll();
    },
    'render other nodes': () => {
      changeNodes();
      value++;
      renderAll();
    },
    'render twice': () => {
      value++;
      renderAll();
      changeNodes();
      renderAll();
    },
    'change a model': () => {
      const {items} = pick(models);
      items.splice(random(3), random(3), nextId++);
      items.reverse();
      pick(models).change();
    },
    'an event': () => document.dispatchEvent(new Event('custom')),
    'call an instance': () => {
      const instance = pick(Array.from(instances.values()));
      if (instance === undefined) {
        return;
      }
      const {id} = instance.props;
      switch (random(4)) {
        case 0:
          instance.state.own = 'changed directly';
          instance.forceUpdate(() => page.log(`${id} forced`));
          break;
        case 1:
          instance.setState({own: 'from outside'});
          instance.setState(
            (state, props) => ({own: `${state.own} ${props.value}`}),
            () => page.log(`${id} called back ${instance.state.own}`)
          );
          break;
        case 2:
          instance.setState(null, () => page.log(`${id} nothing`));
          break;
        default:
          instance.setState({count: instance.state.count + 1});
          instance.setState({count: instance.state.count + 1});
      }
    },
    'click a button': () =>
      pick(Array.from(document.querySelectorAll('button')))?.click(),
    'unmount and mount again': () => {
      root.render(null);
      renderAll();
    },
  };
  const names = Object.keys(updates);

  for (let i = 0; i < 8; i++) {
    const what = [];
    if (widgets !== null) {
      for (let j = random(4); j > 0; j--) {
        what.push(await widgets.use());
      }
      // It may have rendered, and the browser needs a frame to notice.
      await page.settle();
      await widgets.settle();
    }
    if (random(2) === 0) {
      what.push(changeElements());
    }
    if (random(3) === 0) {
      what.push(useFields());
    }
    const name =
      widgets !== null && random(2) === 0 ? 'render other nodes' : pick(names);
    what.push(name);
    switch (random(5)) {
      case 0:
        page.update('default', updates[name]);
        break;
      case 1:
        setTimeout(updates[name], 50);
        break;
      case 2: {
        page.update('transition', updates[name]);
        await page.renderUntil(1 + random(6));
        const other = pick(names);
        what.push(`paused, ${other}`);
        page.update('urgent', updates[other]);
        break;
      }
      case 3:
        page.update('transition', updates[name]);
        break;
      default:
        page.update('urgent', updates[name]);
    }
    await page.settle();
    document
      .querySelectorAll('input, textarea, select')
      .forEach(({localName, value: shown, checked}) =>
        page.log(`${localName} has ${shown} ${checked}`)
      );
    await finishStep(what.join(', '));
  }
}

module.exports = {
  description:
    'apps that are written as before hooks, and change elements themselves',
  count: 1000,
  run: (page, random) => runOlderApp(page, random, false),
  runOlderApp,
};

'use strict';

// What older-apps.js gets in a real browser: elements that lose something if they're moved or
// created again, and what people do with them. jsdom has none of that.

// The page has another clock.
const {setTimeout: setRealTimeout} = globalThis;
const nextFrame = () =>
  new Promise(resolve => requestAnimationFrame(() => resolve()));

const styles = `
@keyframes turn { from { opacity: 0.1; } to { opacity: 1; } }
.animated { animation: turn 1000s linear; }
.changes { transition: margin-left 1000s linear; }
.scrolls { height: 30px; width: 100px; overflow: auto; }
.scrolls > div { height: 1000px; width: 1000px; }
iframe { width: 50px; height: 20px; }`;

// A second of silence, without anything to load.
function getSound() {
  const size = 8000;
  const view = new DataView(new ArrayBuffer(44 + size));
  const write = (at, text) =>
    Array.from(text).forEach((letter, i) =>
      view.setUint8(at + i, letter.charCodeAt(0))
    );
  write(0, 'RIFF');
  view.setUint32(4, 36 + size, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  write(36, 'data');
  view.setUint32(40, size, true);
  new Uint8Array(view.buffer, 44).fill(128);
  return `data:audio/wav;base64,${btoa(
    String.fromCharCode(...new Uint8Array(view.buffer))
  )}`;
}

// Something covers it, so nobody can click on it.
const MISSED = 'missed';

function createWidgets(page, random, log, moveNode) {
  const {React} = page;
  const h = React.createElement;
  const pick = list => list[random(list.length)];
  const sound = getSound();
  const style = document.createElement('style');
  style.textContent = styles;
  document.head.append(style);
  const mounted = new Map();

  // Which elements and animations were there before. Each has a number.
  const numbers = new WeakMap();
  let lastNumber = 0;
  const getNumber = object => {
    const number = numbers.get(object);
    if (number !== undefined) {
      return `#${number}`;
    }
    numbers.set(object, ++lastNumber);
    return `new #${lastNumber}`;
  };
  const getName = node =>
    node.nodeType === 3
      ? `"${node.data}" ${getNumber(node)}`
      : `${node.localName} ${getNumber(node)}`;

  let records = [];
  const observer = new MutationObserver(more => records.push(...more));
  observer.observe(document.documentElement, {childList: true, subtree: true});
  ['focusin', 'focusout', 'load', 'toggle', 'close'].forEach(type =>
    document.addEventListener(
      type,
      ({target}) =>
        (type.startsWith('focus') ? events : laterEvents).push(
          `${type} ${target.localName}`
        ),
      true
    )
  );
  // A frame that was taken out and put back has another window, which loads again.
  const loadedWindows = new WeakMap();
  document.addEventListener(
    'load',
    ({target}) => {
      if (target.localName === 'iframe') {
        loadedWindows.set(target, target.contentWindow);
      }
    },
    true
  );
  let events = [];
  // Browsers do these later, so their order isn't always the same.
  let laterEvents = [];

  const kinds = {
    scrolls: {
      render: (props, ref, children) =>
        h('div', {ref, className: 'scrolls'}, h('div', null, children)),
      use(node) {
        node.scrollTop = 1 + random(500);
        node.scrollLeft = random(50);
      },
      read: node => `${node.scrollTop} ${node.scrollLeft}`,
    },
    frame: {
      render: ({value}, ref) =>
        h('iframe', {ref, srcDoc: '<p>frame</p>', title: value}),
      use(node) {
        node.contentDocument.body.textContent = `typed ${random(9)}`;
      },
      read: node => node.contentDocument?.body?.textContent,
    },
    sound: {
      render: ({value}, ref) =>
        h('audio', {ref, src: sound, loop: true, muted: true, title: value}),
      use: node => node.play().catch(() => {}),
      read: node => (node.paused ? 'paused' : 'plays'),
    },
    animated: {
      render: ({value}, ref, children) =>
        h('div', {ref, className: 'animated', title: value}, value, children),
      use() {},
      read: readAnimations,
    },
    changes: {
      render: ({value}, ref, children) =>
        h(
          'div',
          {ref, className: 'changes', style: {marginLeft: (value >> 1) * 50}},
          children
        ),
      use(node) {
        node.getBoundingClientRect();
      },
      read: readAnimations,
    },
    dialog: {
      render: ({value}, ref, children) => h('dialog', {ref}, value, children),
      use(node) {
        if (node.open) {
          node.close();
        } else {
          node.showModal();
        }
      },
      read: node => `${node.open} ${node.matches(':modal')}`,
    },
    popover: {
      render: ({value}, ref, children) =>
        h('div', {ref, popover: 'manual'}, value, children),
      use: node => node.togglePopover(),
      read: node => node.matches(':popover-open'),
    },
    details: {
      render: ({value}, ref, children) =>
        h('details', {ref}, h('summary', null, value), children),
      use(node) {
        node.open = !node.open;
      },
      read: node => node.open,
    },
    'late element': {
      render: ({id, value}, ref, children) =>
        h('late-element', {ref, name: id, title: value}, children),
      use() {
        if (customElements.get('late-element') === undefined) {
          customElements.define('late-element', LateElement);
        }
      },
      read: node => node.matches(':defined'),
    },
    field: {
      render: ({value}, ref) =>
        h('input', {ref, defaultValue: `text ${value}`}),
      use: type,
      read: readField,
    },
    area: {
      render: ({value}, ref) =>
        h('textarea', {ref, defaultValue: `text ${value}`}),
      use: type,
      read: readField,
    },
    'controlled field': {
      render: ({value}, ref, _, {text, setText}) =>
        h('input', {
          ref,
          value: text,
          title: value,
          onChange: event => setText(event.target.value.replace('a', 'b')),
        }),
      use: type,
      read: readField,
    },
    choice: {
      // All of them are one group, so putting in one that's checked changes the others.
      render: ({id}, ref) =>
        h(
          'p',
          {ref},
          h('input', {type: 'radio', name: 'choice', defaultChecked: true}),
          h('input', {type: 'radio', name: 'choice', value: id})
        ),
      async use(node) {
        const place = await getPlace(node.lastChild);
        if (place === null) {
          return MISSED;
        }
        await window.useMouse('click', ...place);
      },
      read: node => Array.from(node.children, ({checked}) => checked).join(),
    },
    editable: {
      render: (props, ref) =>
        h(
          'div',
          {ref, contentEditable: true, suppressContentEditableWarning: true},
          'text to edit ',
          h('b', null, 'and more')
        ),
      use: type,
      read: node => node.textContent,
    },
    selected: {
      render: ({value}, ref) =>
        h('p', {ref, title: value}, 'some ', h('i', null, 'text'), ' here'),
      use(node) {
        getSelection().setBaseAndExtent(node.firstChild, 2, node.lastChild, 3);
      },
      read: () => '',
    },
    draggable: {
      render: ({id, value}, ref, children) =>
        h(
          'div',
          {
            ref,
            draggable: true,
            onDragStart: event => event.dataTransfer.setData('text/plain', id),
            onDragOver: event => event.preventDefault(),
            onDrop(event) {
              event.preventDefault();
              event.stopPropagation();
              moveNode(event.dataTransfer.getData('text/plain'), id);
            },
          },
          value,
          children
        ),
      async use(node) {
        const target = pick(
          Array.from(document.querySelectorAll('[draggable]'))
        );
        const from = await getPlace(node);
        const to = await getPlace(target);
        if (from === null || to === null) {
          return MISSED;
        }
        await window.useMouse('drag', ...from, ...to);
      },
      read: () => '',
    },
  };
  const kindNames = Object.keys(kinds);

  class LateElement extends HTMLElement {
    static observedAttributes = ['title'];
    connectedCallback() {
      events.push(`connected ${this.getAttribute('name')}`);
    }
    disconnectedCallback() {
      events.push(`disconnected ${this.getAttribute('name')}`);
    }
    attributeChangedCallback(name, previous, next) {
      events.push(`${this.getAttribute('name')} from ${previous} to ${next}`);
    }
  }
  function readAnimations(node) {
    return node.getAnimations().map(getNumber).join();
  }
  function readField(node) {
    return `${node.value} ${node.selectionStart} ${node.selectionEnd}`;
  }
  // Clicks into it, and types there.
  async function type(node) {
    const place = await getPlace(node);
    if (place === null) {
      return MISSED;
    }
    await window.useMouse('click', ...place);
    if (node.selectionStart !== undefined) {
      const at = random(node.value.length + 1);
      node.setSelectionRange(at, at + random(3));
    }
    await window.typeText(pick(['a', 'xy', 'z']));
  }
  // Where someone can click on it, or null if it can't be seen there.
  async function getPlace(node) {
    node.scrollIntoView({block: 'nearest'});
    await nextFrame();
    const {left, top, width, height} = node.getBoundingClientRect();
    const place = [
      Math.round(left + Math.min(width / 2, 8)),
      Math.round(top + Math.min(height / 2, 8)),
    ];
    const found = document.elementFromPoint(...place);
    return found !== null && (found === node || node.contains(found))
      ? place
      : null;
  }

  class Widget extends React.Component {
    constructor(props) {
      super(props);
      this.setNode = node => (this.node = node);
      this.state = {
        text: 'first text',
        setText: text => this.setState({text}),
      };
    }
    componentDidMount() {
      mounted.set(this.props.id, this);
    }
    componentWillUnmount() {
      mounted.delete(this.props.id);
    }
    render() {
      const {kind, children} = this.props;
      return kinds[kind].render(this.props, this.setNode, children, this.state);
    }
  }

  return {
    type: Widget,
    pickKind: () => pick(kindNames),

    async use() {
      const widgets = Array.from(mounted.values());
      if (widgets.length === 0) {
        return 'nothing to use';
      }
      const {node, props} = pick(widgets);
      if (!node.isConnected) {
        return `${props.kind} isn't in the page`;
      }
      try {
        if ((await kinds[props.kind].use(node)) === MISSED) {
          return `miss ${props.kind}`;
        }
      } catch (error) {
        // For example a dialog in one that's closed.
        return `use ${props.kind}: ${error.name}`;
      }
      return `use ${props.kind}`;
    },

    // Until frames have loaded, and what a browser does later is done.
    async settle() {
      await nextFrame();
      for (let i = 0; i < 500; i++) {
        const isLoading = Array.from(
          document.querySelectorAll('iframe, audio')
        ).some(node =>
          node.localName === 'audio'
            ? node.readyState < 2 && node.error === null
            : loadedWindows.get(node) !== node.contentWindow
        );
        if (!isLoading) {
          break;
        }
        await new Promise(resolve => setRealTimeout(resolve, 10));
      }
      await nextFrame();
      await nextFrame();
    },

    // What the browser knows about them, and what happened to the elements.
    read() {
      records.push(...observer.takeRecords());
      // React writes the default value of a <textarea> again, also if it's the same.
      const changes = records
        .filter(({target}) => target.localName !== 'textarea')
        .flatMap(({addedNodes, removedNodes}) => [
          ...Array.from(removedNodes, node => ['-', node]),
          ...Array.from(addedNodes, node => ['+', node]),
        ]);
      records = [];
      const elements = Array.from(
        document.querySelectorAll('body *'),
        element => `${element.localName} ${getNumber(element)}`
      );
      changes
        .map(([sign, node]) => `${sign} ${getName(node)}`)
        .sort()
        .forEach(log);
      [...events, ...laterEvents.sort()].forEach(log);
      events = [];
      laterEvents = [];
      mounted.forEach(({node, props}) =>
        log(`${props.id} ${props.kind} ${kinds[props.kind].read(node)}`)
      );
      const selection = getSelection();
      log(
        `selection ${selection} ${selection.anchorNode?.nodeName} ` +
          `${selection.anchorOffset} ${selection.focusOffset}`
      );
      log(`focus ${getName(document.activeElement ?? document.body)}`);
      return elements;
    },
  };
}

module.exports = {createWidgets};

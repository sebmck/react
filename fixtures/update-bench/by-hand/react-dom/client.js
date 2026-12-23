'use strict';

// The changes of the page in each benchmark, by hand. See ../react/index.js.

const {
  byHand: {effects, onUpdate, record, replay},
} = require('react');

function createRoot(container) {
  return {
    render({type: App, props}) {
      const {output, results} = record(App, props);
      const {type} = output;
      // The setter stays the same, so only the value is new.
      const [state] = results;
      const renderAgain = value => {
        state[0] = value;
        return replay(App, props, results);
      };
      if (type === 'p') {
        showElement(container, output, renderAgain);
      } else if (type === 'table') {
        showRows(container, output, renderAgain);
      } else {
        showNested(container, output, renderAgain);
      }
    },
    unmount() {
      container.textContent = '';
    },
  };
}

// <p title={value} />, or <p>{value} times</p>.
function showElement(container, {props}, renderAgain) {
  const element = document.createElement('p');
  container.append(element);
  if (props.children !== undefined) {
    const [value, text] = props.children;
    const node = document.createTextNode(value);
    element.append(node, text);
    onUpdate(nextValue => {
      node.data = renderAgain(nextValue).props.children[0];
    });
    return;
  }
  element.setAttribute('title', props.title);
  onUpdate(value => {
    element.setAttribute('title', renderAgain(value).props.title);
  });
}

// The same, with components around it that only have one child.
function showNested(container, output, renderAgain) {
  const render = ({type, props}) => {
    while (typeof type === 'function') {
      ({type, props} = type(props));
    }
    return props.title;
  };
  const element = document.createElement('p');
  element.setAttribute('title', render(output));
  container.append(element);
  onUpdate(value => {
    element.setAttribute('title', render(renderAgain(value)));
  });
}

// <tr><td>{id}</td><td><a>{label}</a></td></tr>
function createRow({type, props}) {
  const [first, second] = type.memoized(props).props.children;
  const row = document.createElement('tr');
  const id = document.createElement('td');
  id.textContent = first.props.children;
  const cell = document.createElement('td');
  const link = document.createElement('a');
  link.textContent = second.props.children.props.children;
  cell.appendChild(link);
  row.appendChild(id);
  row.appendChild(cell);
  return row;
}

function showRows(container, output, renderAgain) {
  const table = document.createElement('table');
  const body = document.createElement('tbody');
  body.setAttribute('title', output.props.children.props.title);
  table.append(body);
  container.append(table);
  onUpdate(value => {
    const rows = renderAgain(value).props.children.props.children;
    if (rows.length === 0) {
      body.textContent = '';
    } else if (body.firstChild === null) {
      for (const row of rows) {
        body.appendChild(createRow(row));
      }
    } else {
      throw new Error(
        'Only creating and removing all rows is written by hand.'
      );
    }
  });
}

// The first card with a button for its details. That's the one that's clicked.
let card = null;
const mounts = [];
let isInBoundary = false;

function renderChildren(children, isAgain) {
  if (Array.isArray(children)) {
    for (const child of children) {
      renderChildren(child, isAgain);
    }
  } else if (typeof children === 'object' && children !== null) {
    renderElement(children, isAgain);
  }
}

// Calls each component below an element. What they return is on the page already.
function renderElement({type, props}, isAgain) {
  if (typeof type === 'string') {
    if (type === 'Suspense') {
      if (isInBoundary) {
        // It isn't around what was clicked, so it can wait.
        return;
      }
      isInBoundary = true;
    }
    renderChildren(props.children, isAgain);
  } else if (typeof type === 'function') {
    if (!type.prototype?.isClass) {
      renderChildren(type(props), isAgain);
    } else if (!isAgain) {
      const component = new type(props);
      renderChildren(component.render(), isAgain);
      if (component.componentDidMount) {
        mounts.push(component);
      }
    }
  } else if (type.memoized === undefined) {
    // Each context of this app only has one provider, which is around everything.
    type.value = props.value;
    renderChildren(props.children, isAgain);
  } else if (!isAgain) {
    if (card === null && props.task !== undefined) {
      card = {type: type.memoized, props, ...record(type.memoized, props)};
      renderChildren(card.output, isAgain);
    } else {
      renderChildren(type.memoized(props), isAgain);
    }
  }
}

const getCardChildren = output => output.props.children.props.children;
const getButton = output => getCardChildren(output).at(-1).props.children[1];

// Once someone clicks, this calls everything around it once, like React has to: each
// component could have read something else than on the server. Then it calls that card and
// what's in it again.
function hydrateRoot(container, element) {
  container.addEventListener('click', event => {
    renderElement(element, false);
    mounts.forEach(component => component.componentDidMount());
    effects.forEach(effect => effect());

    const state = card.results[1];
    onUpdate(isExpanded => {
      state[0] = isExpanded;
      const output = replay(card.type, card.props, card.results);
      renderChildren(output, true);
      const {props} = getCardChildren(output)[2];
      const details = document.createElement('p');
      details.className = props.className;
      details.textContent = props.children;
      const button = event.target.closest('button');
      const article = button.closest('article');
      article.insertBefore(details, article.children[2]);
      button.setAttribute(
        'aria-expanded',
        getButton(output).props['aria-expanded']
      );
    });
    getButton(card.output).props.onClick(event);
  });
}

module.exports = {createRoot, hydrateRoot};

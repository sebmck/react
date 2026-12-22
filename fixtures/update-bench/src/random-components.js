'use strict';

/**
 * Components for random apps, for what both `compare-apps` and `compare-hydration` need:
 * everything that can be a child in JSX, text that people edit, forms with actions, and
 * everything that can throw an error.
 *
 * What's different in the two comes from `tools`:
 *
 * - `log`, `trackRender`, `renderChildren` and `ThemeContext` of the app
 * - `useCounter(id)`: the number of the component that updates increase
 * - `getPathProps(id)`: props that say which component an element is from
 * - `createPortal(children)`: a portal to somewhere outside of the app
 * - `isHydrated`: whether the app starts with HTML from a server
 * - `waitForAction()`: a promise that the app resolves later in the same step
 */
function createSharedComponents(React, tools) {
  const {createElement} = React;
  const {log, trackRender, useCounter, renderChildren, ThemeContext} = tools;
  const {getPathProps, createPortal, waitForAction, isHydrated} = tools;

  // Has state, so it shows whether it's still the same one.
  function Leaf({id, value}) {
    trackRender(id);
    const [first] = React.useState(value);
    React.useLayoutEffect(() => {
      log(`leaf ${id} ${value}`);
      return () => log(`leaf cleanup ${id} ${value}`);
    }, [id, value]);
    return createElement('small', null, first, '-', value);
  }

  function* GeneratorComponent({n}) {
    yield createElement('b', {key: 'b'}, n);
    yield 'from a generator';
  }

  const elementWithoutChanges = createElement('b', {title: 'same'}, 'same');

  // What people write between two tags. Most of it is also what a component can return.
  const LazyLeaf = React.lazy(() => Promise.resolve({default: Leaf}));
  const promisedText = Promise.resolve('from a promise');

  const childShapes = [
    () => createElement('b', null),
    () => 'text',
    () => null,
    (id, n) => createElement('i', {title: n}, n),
    () => '',
    (id, n) => createElement(Leaf, {id: id + '/leaf', value: n}),
    () => 0,
    (id, n) => n,
    // {isOpen && <b />}
    () => false,
    () => elementWithoutChanges,
    (id, n) => 'text ' + n,
    () => undefined,
    // <></>, with one child, and with several.
    () => createElement(React.Fragment, null),
    (id, n) => createElement(React.Fragment, null, n),
    (id, n) =>
      createElement(
        React.Fragment,
        null,
        createElement(Leaf, {id: id + '/leaf', value: n}),
        n % 2 === 0 ? 'even' : createElement('b', null)
      ),
    (id, n) => createElement(React.Fragment, {key: 'k' + (n % 2)}, 'keyed'),
    // {items.map(item => <i key={item} />)}
    () => [],
    (id, n) => [createElement('i', {key: n % 3}, n)],
    (id, n) =>
      Array.from({length: n % 4}, (_, i) =>
        createElement(Leaf, {key: i, id: `${id}/leaf${i}`, value: n})
      ),
    // Texts that are next to each other, as in `Hello {name}!`.
    (id, n) => ['Hello ', n, '!'],
    (id, n) => [
      [createElement('b', {key: 'b'}, n), null],
      n % 2 === 0 ? [] : ['nested'],
    ],
    (id, n) => createElement(n % 2 === 0 ? 'b' : 'i', null, 'other type'),
    (id, n) => createElement('b', {key: 'k' + (n % 3)}, 'other key'),
    (id, n) => BigInt(n),
    (id, n) => new Set([createElement('b', {key: n % 2}, n), 'in a set']),
    // These suspend the first time.
    (id, n) =>
      createElement(
        React.Suspense,
        {fallback: 'loading'},
        createElement(LazyLeaf, {id: id + '/lazy', value: n})
      ),
    () => createElement(React.Suspense, {fallback: 'loading'}, promisedText),
    // The same as reading the context.
    () => ThemeContext,
    // An iterator as a child can only be read once, so React doesn't support that. But a
    // component can be a generator.
    (id, n) => createElement(GeneratorComponent, {n}),
    () => createPortal(createElement('i', null, 'portal')),
  ];

  // Each state has another one, and they're in another order in each node.
  function getShape(node, id, state, place) {
    const count = childShapes.length;
    const index =
      (node.id * 7 +
        place * 11 +
        state * (1 + ((node.id + place) % (count - 1)))) %
      count;
    return childShapes[index](`${id}/${place}`, state);
  }

  // Elements that treat their children in another way than most.
  function renderSpecialElement(node, state) {
    const isOpen = state % 2 === 0;
    switch (node.id % 7) {
      case 0:
        return createElement(
          'select',
          {value: 'o' + (state % 3), onChange() {}},
          createElement('option', {value: 'o0'}, 'number ', state),
          isOpen ? createElement('option', {value: 'o1'}, state) : null,
          createElement(
            'optgroup',
            {label: 'group'},
            createElement('option', {value: 'o2'}, isOpen ? 'open' : null)
          )
        );
      case 1:
        return createElement(
          'table',
          null,
          isOpen ? createElement('caption', null, state) : null,
          createElement(
            'tbody',
            null,
            createElement(
              'tr',
              null,
              createElement('td', null, isOpen && state)
            )
          )
        );
      case 2:
        return createElement(
          'svg',
          {viewBox: `0 0 ${state} 1`},
          isOpen
            ? createElement('g', null, createElement('path', {d: 'M0'}))
            : null,
          createElement(
            'foreignObject',
            null,
            isOpen ? createElement('b', null, state) : 'text'
          )
        );
      case 3:
        // Only its first children matter. React without this branch loses them when it
        // hydrates, so then it's another prop.
        return isHydrated
          ? createElement('textarea', {defaultValue: 'text ' + state})
          : createElement(
              'textarea',
              {readOnly: true},
              isOpen ? 'text ' + state : state
            );
      case 4:
        return createElement(
          'noscript',
          null,
          isOpen ? createElement('b', null, state) : 'text'
        );
      case 5:
        return createElement(
          'div',
          isOpen ? {dangerouslySetInnerHTML: {__html: '<b>html</b>'}} : null,
          ...(isOpen ? [] : [createElement('i', null, state)])
        );
      default:
        return createElement('template', null, isOpen ? 'text' : null);
    }
  }

  function ReturnsShape({node, id, state}) {
    trackRender(id);
    return getShape(node, id, state, 5);
  }

  function AllKindsOfChildren({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const shape = place => getShape(node, id, state, place);
    return createElement(
      'section',
      getPathProps(id),
      // The most common one: {isOpen ? <b /> : 'text'}
      createElement(
        'p',
        null,
        childShapes[state % 2 === 0 ? node.id % 4 : (node.id >> 2) % 9](
          id,
          state
        )
      ),
      createElement('p', null, shape(0)),
      node.variant === 0
        ? createElement('h4', {title: state}, shape(1))
        : createElement('h4', null, shape(1), shape(2), 'text', shape(3)),
      node.variant === 1
        ? createElement(React.Fragment, null, shape(4))
        : shape(4),
      createElement(ReturnsShape, {node, id: id + '/returns', state}),
      renderSpecialElement(node, state),
      renderChildren(node, id, value)
    );
  }

  // Starts again when it's clicked.
  class Boundary extends React.Component {
    state = {message: null};

    static getDerivedStateFromError(error) {
      return {message: error.message};
    }

    componentDidCatch(error) {
      log(`caught ${this.props.id} ${error.message}`);
    }

    render() {
      const {message} = this.state;
      return message === null
        ? this.props.children
        : createElement(
            'strong',
            {onClick: () => this.setState({message: null})},
            message
          );
    }
  }

  // People change what's in it without React knowing. Some apps save that in their state,
  // and render the same text again.
  function EditableText({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    const [text, setText] = React.useState('text');
    return createElement(
      'div',
      {
        ...getPathProps(id),
        contentEditable: state % 5 !== 4,
        suppressContentEditableWarning: true,
        title: state,
        onInput(event) {
          const {textContent} = event.currentTarget;
          log(`edited ${id} ${textContent}`);
          if (node.variant < 2) {
            setText(textContent);
          }
        },
      },
      node.variant === 0 ? text : ['b', state % 2 === 0 ? text : null, state]
    );
  }

  function FormStatus() {
    // Older versions only have it in React DOM, which the server doesn't load here.
    const {pending, data} = tools.useFormStatus();
    return createElement(
      'small',
      null,
      pending ? 'sends ' + data.get('name') : 'idle'
    );
  }

  function FormWithAction({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const [result, submit, isPending] = React.useActionState(
      async (previous, data) => {
        log(`action ${id} ${previous} ${data.get('name')} ${data.get('by')}`);
        if (node.variant > 0) {
          await waitForAction();
        }
        if (node.variant === 2 && previous % 3 === 1) {
          throw new Error('the action failed in ' + id);
        }
        log(`action done ${id} ${previous}`);
        return previous + 1;
      },
      0
    );
    const [optimistic, setOptimistic] = React.useOptimistic(result);
    React.useLayoutEffect(() => {
      log(`form ${id} ${result} ${optimistic} ${isPending}`);
    }, [id, result, optimistic, isPending]);
    return createElement(
      'form',
      {
        ...getPathProps(id),
        action: node.passesValue
          ? submit
          : data => {
              setOptimistic(result + 100);
              submit(data);
            },
        onSubmit(event) {
          log(`submit ${id}`);
          if (state % 4 === 3) {
            event.preventDefault();
          }
        },
        onReset: () => log(`reset ${id}`),
      },
      createElement('input', {name: 'name', defaultValue: 'n' + result}),
      createElement('input', {
        name: 'agrees',
        type: 'checkbox',
        defaultChecked: result % 2 === 1,
      }),
      createElement('button', {name: 'by', value: 'first'}, 'send'),
      createElement(
        'button',
        {
          name: 'by',
          value: 'second',
          disabled: isPending && node.variant === 1,
          formAction: async data => {
            log(`other action ${id} ${data.get('name')} ${state}`);
            await waitForAction();
            log(`other action done ${id} ${state}`);
          },
        },
        'send'
      ),
      createElement(FormStatus),
      // Only one text, because a reset of the form replaces what's in here. The last
      // release then keeps old texts in the page.
      createElement('output', null, `${result}/${optimistic}/${state}`),
      isPending ? createElement('em', null, 'sending') : null,
      renderChildren(node, id, value)
    );
  }

  function SafeForm(props) {
    return createElement(
      Boundary,
      {id: props.id},
      createElement(FormWithAction, props)
    );
  }

  const LazyError = React.lazy(() =>
    Promise.reject(new Error('the code did not load'))
  );
  let rejectedChild = null;
  // Not before it's needed, because nothing handles the error until then.
  const getRejectedChild = () =>
    (rejectedChild ??= Promise.reject(new Error('the data did not load')));

  function ThrowsWhenRendered({id}) {
    trackRender(id);
    throw new Error('thrown by ' + id);
  }

  // Throws in one of the effects, when it's there or when it's removed.
  function ThrowsInEffect({id, type, isCleanup}) {
    trackRender(id);
    const effect = () => {
      log(`${type} that throws ${id}`);
      if (!isCleanup) {
        throw new Error(`${type} of ${id}`);
      }
      return () => {
        log(`cleanup of ${type} that throws ${id}`);
        throw new Error(`cleanup of ${type} of ${id}`);
      };
    };
    React[type](effect, [id]);
    return 'effect';
  }

  function ThrowsInUpdater({id}) {
    trackRender(id);
    const [count, setCount] = React.useState(0);
    React.useLayoutEffect(() => {
      setCount(() => {
        throw new Error('updater of ' + id);
      });
    }, [id]);
    return count;
  }

  class ThrowsInClass extends React.Component {
    componentDidMount() {
      if (this.props.where === 'componentDidMount') {
        throw new Error('componentDidMount of ' + this.props.id);
      }
    }
    componentWillUnmount() {
      log(`willUnmount ${this.props.id}`);
      if (this.props.where === 'componentWillUnmount') {
        throw new Error('componentWillUnmount of ' + this.props.id);
      }
    }
    render() {
      trackRender(this.props.id);
      return createElement('i', null, this.props.where);
    }
  }

  const inEffect = (type, isCleanup) => id =>
    createElement(ThrowsInEffect, {id, type, isCleanup});
  const inClass = where => id => createElement(ThrowsInClass, {id, where});
  const inSuspense = child =>
    createElement(React.Suspense, {fallback: 'loading'}, child);

  const errorShapes = [
    id => createElement(ThrowsWhenRendered, {id}),
    // Objects can't be children.
    () => ({a: 1}),
    () => [createElement('b', {key: 'b'}), {a: 1}],
    () => inSuspense(createElement(LazyError)),
    () => inSuspense(getRejectedChild()),
    function* () {
      yield createElement('b', {key: 'b'});
      throw new Error('thrown by an iterator');
    },
    // An import that doesn't exist.
    () => createElement(undefined),
    // This one has no fiber of its own before it throws.
    () => createElement('p', null, createElement('b', null, {a: 1})),
    id =>
      createElement('b', {
        ref() {
          throw new Error('ref in ' + id);
        },
      }),
    id =>
      createElement('b', {
        ref: () => () => {
          throw new Error('cleanup of a ref in ' + id);
        },
      }),
    () => createElement('br', null, 'text'),
    inEffect('useInsertionEffect', false),
    inEffect('useLayoutEffect', false),
    inEffect('useEffect', false),
    inEffect('useLayoutEffect', true),
    inEffect('useEffect', true),
    id => createElement(ThrowsInUpdater, {id}),
    inClass('componentDidMount'),
    inClass('componentWillUnmount'),
  ];

  function ThrowsSometimes({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const shape = errorShapes[(node.id * 5 + state) % errorShapes.length];
    return createElement(
      'dfn',
      {
        ...getPathProps(id),
        title: state,
        onClick() {
          log(`click ${id} ${state}`);
          if (node.variant === 1) {
            throw new Error('click in ' + id);
          }
        },
      },
      createElement(Leaf, {id: id + '/before', value: state}),
      state % 3 === 2
        ? shape(id + '/error')
        : createElement(Leaf, {id: id + '/instead', value: state}),
      renderChildren(node, id, value)
    );
  }

  function ErrorsOfChildren({node, id, value}) {
    return createElement(
      Boundary,
      {id},
      createElement(ThrowsSometimes, {node, id, value})
    );
  }

  return {
    Leaf,
    AllKindsOfChildren,
    EditableText,
    FormWithAction: SafeForm,
    ErrorsOfChildren,
  };
}

// Actions wait until the step of the app lets them continue.
function createWaitingActions() {
  const waiting = [];
  return {
    wait: () => new Promise(resolve => waiting.push(resolve)),
    // Returns false if there was none.
    finish() {
      const count = waiting.length;
      waiting.splice(0).forEach(resolve => resolve());
      return count > 0;
    },
  };
}

function usesForms(features) {
  return features.includes('forms') || features.includes('editable');
}

// Picks something that a person does with a form or with text that can be edited.
// Returns null if there's nothing like that on the page. An action has to be done at the
// end of its step, because transitions wait for it in React without this branch.
// ReactDOMOverlappingActionsFuzz-test.js checks several at once.
function pickFormStep({random, window}, root) {
  const elements = [...root.querySelectorAll('form, [contenteditable="true"]')];
  if (elements.length === 0) {
    return null;
  }
  const index = random(elements.length);
  const element = elements[index];
  const choice = random(4);
  if (element.localName === 'form') {
    const field = element.querySelector('input[name=name]');
    const text = 'typed' + random(100);
    return {
      description: `submit form ${index} with ${text} and button ${choice}`,
      run() {
        field.value = text;
        // There can be another form inside.
        const buttons = [...element.querySelectorAll('button[name=by]')].filter(
          button => button.form === element
        );
        // With the enter key, there's no button. Our browser can only submit a form
        // with an event.
        const event = new window.SubmitEvent('submit', {
          bubbles: true,
          cancelable: true,
          submitter: buttons[choice],
        });
        element.dispatchEvent(event);
      },
    };
  }
  return {
    description: `edit text ${index} in way ${choice}`,
    run() {
      const {document} = window;
      const text = [...element.childNodes].find(node => node.nodeType === 3);
      if (choice === 0 || text === undefined) {
        element.append(document.createTextNode(' added'));
      } else if (choice === 1) {
        text.data += ' typed';
      } else if (choice === 2) {
        // The enter key.
        text.splitText(text.data.length >> 1);
        text.after(document.createElement('br'));
      } else {
        text.data = '';
      }
      element.dispatchEvent(new window.Event('input', {bubbles: true}));
    },
  };
}

module.exports = {
  createSharedComponents,
  createWaitingActions,
  usesForms,
  pickFormStep,
};

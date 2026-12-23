'use strict';

// Apps that change an object that they already rendered with, and render again: the props of
// an element, a style, the state of a component, or the value of a context. And one element
// that's in several places, or moves from one to another.

module.exports = {
  description:
    'objects that are changed in place, and elements in several places',
  canAppFail: true,
  count: 1500,
  async run(page, random) {
    if (page.isDevelopment) {
      // React freezes them there, so nobody can change them.
      return;
    }
    const {React, ReactDOM} = page;
    const h = React.createElement;
    const pick = list => list[random(list.length)];
    const Tick = React.createContext(0);
    const Value = React.createContext(null);

    // What the app changes. Each element and component reads some of these.
    let nextId = 0;
    const createObject = () => ({
      text: `text ${nextId++}`,
      count: random(10),
      title: `title ${random(10)}`,
      className: pick(['a', 'b', undefined]),
      hidden: random(4) === 0,
      style: {width: random(9), color: pick(['red', 'blue']), '--size': '1'},
      nested: {text: `nested ${nextId++}`, list: ['x', 'y']},
      handlers: random(5),
    });
    const objects = Array.from({length: 1 + random(3)}, createObject);

    const updates = new Map();
    // Two renders of one update get the same.
    let nextCount = 0;
    const useUpdates = (id, callbacks) => {
      React.useContext(Tick);
      React.useLayoutEffect(() => {
        updates.set(id, callbacks);
        return () => {
          if (updates.get(id) === callbacks) {
            updates.delete(id);
          }
        };
      });
    };

    // Everything that can be on the page. Each gets an object that may have changed.
    const show = {
      text: ({text, count}) => h('p', null, text, ' ', count),
      'only text': ({text}) => h('p', null, text),
      attributes: ({title, className, hidden, count}) =>
        h('p', {title, className, hidden, 'data-count': count}, 'text'),
      style: ({style}) => h('p', {style}, 'style'),
      'style and text': ({style, text}) => h('p', {style}, h('b', null, text)),
      'copied style': ({style}) => h('p', {style: {...style}}),
      html: object =>
        h('p', {
          dangerouslySetInnerHTML: (object.html ??= {__html: 'html'}),
        }),
      list: ({nested}) =>
        h(
          'ul',
          null,
          nested.list.map(item => h('li', {key: item}, item))
        ),
      input: ({text, hidden}) =>
        h('input', {value: text, checked: hidden, onChange() {}}),
      select: object =>
        h(
          'select',
          {
            multiple: true,
            value: (object.selected ??= ['1']),
            onChange() {},
          },
          h('option', {value: '1'}, 1),
          h('option', {value: '2'}, 2)
        ),
      handler: ({handlers}) =>
        h('button', {onClick: () => page.log(`click ${handlers}`)}, 'x'),
    };
    const kinds = Object.keys(show);

    function WithProps({id, object, kind}) {
      page.rendered(id);
      const [, force] = React.useReducer(count => count + 1, 0);
      useUpdates(id, [() => force()]);
      React.useEffect(() => page.effect(`effect ${id}`), [id, object.text]);
      return show[kind](object);
    }
    function WithSpreadProps({id, kind, ...object}) {
      page.rendered(id);
      const [, force] = React.useReducer(count => count + 1, 0);
      useUpdates(id, [() => force()]);
      return show[kind](object);
    }
    function WithState({id, object, kind}) {
      page.rendered(id);
      const [state, setState] = React.useState(object);
      const [, force] = React.useReducer(count => count + 1, 0);
      useUpdates(id, [
        () => force(),
        // The same object, so nothing has to change.
        () => setState(state),
        () =>
          setState(previous => {
            previous.count = nextCount;
            return {...previous};
          }),
      ]);
      const text = React.useMemo(() => state.text, [state]);
      return h(React.Fragment, null, text, show[kind](state));
    }
    function WithReducer({id, object, kind}) {
      page.rendered(id);
      const [state, dispatch] = React.useReducer(
        (previous, isNew) => {
          previous.title = `reduced ${isNew}`;
          return isNew ? {...previous} : previous;
        },
        {...object}
      );
      const [, force] = React.useReducer(count => count + 1, 0);
      useUpdates(id, [
        () => dispatch(true),
        () => dispatch(false),
        () => {
          dispatch(false);
          force();
        },
      ]);
      return show[kind](state);
    }
    function WithContext({id, kind}) {
      page.rendered(id);
      const [, force] = React.useReducer(count => count + 1, 0);
      useUpdates(id, [() => force()]);
      return show[kind](React.useContext(Value));
    }
    class WithClass extends React.Component {
      static contextType = Tick;
      state = this.props.object;
      componentDidMount() {
        const change = () => {
          this.state.count++;
          this.state.style.width++;
        };
        updates.set(this.props.id, [
          () => this.forceUpdate(),
          () => {
            change();
            this.setState(this.state);
          },
          () => {
            change();
            this.setState({});
          },
          () => {
            change();
            this.forceUpdate();
          },
        ]);
      }
      componentWillUnmount() {
        updates.delete(this.props.id);
      }
      componentDidUpdate(previousProps, previousState) {
        page.log(`did update ${this.props.id} ${previousState.count}`);
      }
      render() {
        page.rendered(this.props.id);
        return show[this.props.kind](this.state);
      }
    }
    class WithPure extends React.PureComponent {
      static contextType = Tick;
      componentDidMount() {
        updates.set(this.props.id, [() => this.forceUpdate()]);
      }
      componentWillUnmount() {
        updates.delete(this.props.id);
      }
      render() {
        page.rendered(this.props.id);
        return show[this.props.kind](this.props.object);
      }
    }
    const Memo = React.memo(WithProps);
    const MemoByText = React.memo(
      WithProps,
      (previous, next) => previous.object.text === next.object.text
    );
    const types = [
      ...[WithProps, WithSpreadProps, WithState, WithReducer, WithContext],
      ...[WithClass, WithPure, Memo, MemoByText],
    ];

    // Elements that stay the same object.
    const shared = Array.from({length: 1 + random(3)}, (_, i) => {
      const kind = pick(kinds);
      const object = pick(objects);
      return random(2) === 0
        ? h('div', {key: `shared ${i}`}, `shared ${i}`, show[kind](object))
        : h(pick(types), {
            key: `shared ${i}`,
            id: `shared${i}`,
            object,
            kind,
            ...(random(3) === 0 ? object : null),
          });
    });

    const createPart = () => {
      const id = `part${nextId++}`;
      const object = pick(objects);
      const kind = pick(kinds);
      const type = pick(types);
      // Objects of props that the app keeps. createElement copies them.
      const props = {id, object, kind, ...(random(3) === 0 ? object : null)};
      return {
        id,
        object,
        kind,
        type,
        props,
        shared: random(shared.length),
        how: pick([
          ...['element', 'element', 'component', 'component', 'component'],
          ...['same props', 'cloned', 'shared', 'shared twice', 'in a portal'],
        ]),
      };
    };
    let parts = Array.from({length: 2 + random(4)}, createPart);
    const showPart = part => {
      const {id, object, kind, type, props, how} = part;
      const key = id;
      const same = shared[part.shared];
      switch (how) {
        case 'element':
          return h('section', {key}, show[kind](object));
        case 'component':
          return h(type, {key, id, object, kind});
        case 'same props':
          return h(type, {...props, key});
        case 'cloned':
          return React.cloneElement(same, {key, title: object.title});
        case 'shared':
          return h('section', {key}, same);
        case 'shared twice':
          return h('section', {key}, same, h('i', null, same));
        default:
          part.container ??= page.createContainer();
          return h(
            'section',
            {key},
            ReactDOM.createPortal(show[kind](object), part.container),
            ReactDOM.createPortal(same, part.container)
          );
      }
    };

    function App() {
      page.rendered('app');
      const [shown, setParts] = React.useState(parts);
      const [tick, setTick] = React.useState(0);
      const [, force] = React.useReducer(count => count + 1, 0);
      React.useLayoutEffect(() => {
        updates.set('app', [() => force()]);
        updates.set('tick', [() => setTick(count => count + 1)]);
        updates.set('parts', [() => setParts(parts)]);
      }, []);
      return h(
        Tick.Provider,
        {value: tick},
        h(
          Value.Provider,
          {value: objects[0]},
          h('main', null, shown.map(showPart))
        )
      );
    }

    const change = () => {
      const object = pick(objects);
      const name = pick([
        ...['text', 'count', 'title', 'className', 'hidden', 'handlers'],
        ...['style', 'style', 'nested', 'html', 'selected', 'new style'],
      ]);
      switch (name) {
        case 'style':
          switch (random(4)) {
            case 0:
              delete object.style[pick(['width', 'color', '--size'])];
              break;
            case 1:
              object.style.height = random(9);
              break;
            case 2:
              object.style['--size'] = String(random(9));
              break;
            default:
              object.style.width = random(9);
          }
          break;
        case 'new style':
          object.style = {...object.style, top: random(9)};
          break;
        case 'nested':
          object.nested.list.splice(random(3), random(2), `${nextId++}`);
          break;
        case 'html':
          if (object.html !== undefined) {
            object.html.__html = `html ${random(9)}`;
          }
          break;
        case 'selected':
          if (object.selected !== undefined) {
            object.selected.splice(0, 1, pick(['1', '2']));
          }
          break;
        case 'hidden':
          object.hidden = !object.hidden;
          break;
        case 'text':
          object.text = `text ${nextId++}`;
          break;
        default:
          object[name] = random(9);
      }
      return name;
    };
    const changeParts = () => {
      parts = parts.slice();
      const at = random(parts.length + 1);
      switch (random(4)) {
        case 0:
          parts.splice(at, 1);
          break;
        case 1:
          parts.splice(at, 0, createPart());
          break;
        case 2:
          parts.reverse();
          break;
        default:
          // The same element in another place.
          parts = parts.map(part => ({
            ...part,
            shared: (part.shared + 1) % shared.length,
          }));
      }
    };
    const update = () => {
      switch (random(6)) {
        case 0:
          updates.get('app')[0]();
          return 'the parent';
        case 1:
          updates.get('tick')[0]();
          return 'the context';
        case 2:
          changeParts();
          updates.get('parts')[0]();
          return 'the parts';
        default: {
          const ids = Array.from(updates.keys());
          const id = pick(ids);
          nextCount = random(9);
          pick(updates.get(id))();
          return id;
        }
      }
    };

    const {container, render} = page.createRoot();
    render(h(App));
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 8; i++) {
      const what = [change()];
      if (random(2) === 0) {
        what.push(change());
      }
      const how = pick(['urgent', 'urgent', 'default', 'transition', 'paused']);
      if (how === 'paused') {
        page.update('transition', () => what.push(update()));
        await page.renderUntil(1 + random(5));
        what.push(change());
        if (random(2) === 0) {
          page.update('urgent', () => what.push(update()));
        }
      } else {
        page.update(how, () => what.push(update()));
      }
      await page.settle();
      container.querySelectorAll('button').forEach(button => button.click());
      container
        .querySelectorAll('input, option')
        .forEach(({value, checked, selected}) =>
          page.log(`field ${value} ${checked} ${selected}`)
        );
      page.step(`${how}: ${what.join(', ')}`);
    }
  },
};

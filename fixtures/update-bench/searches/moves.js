'use strict';

// Lists whose rows move, come and go, next to rows that change on their own.

module.exports = {
  description: 'rows that move, come and go, with everything that a row can be',
  count: 900,
  async run(page, random) {
    const {React, ReactDOM, log, load} = page;
    const h = React.createElement;
    const setters = {};
    const dialogs = page.createContainer();
    const SomeContext = React.createContext(0);

    const Waits = () => React.use(load('never'));
    const kinds = [
      function Counter({id, value}) {
        const [count, setCount] = React.useState(0);
        setters[id] = setCount;
        React.useLayoutEffect(() => {
          return page.effect(`mount ${id}`);
        }, [id]);
        React.useEffect(() => log(`effect ${id} ${value}`), [id, value]);
        const ref = value % 2 ? node => log(`ref ${id} ${!!node}`) : null;
        return h('i', {ref}, id, value, '.', count);
      },
      class SeveralNodes extends React.Component {
        state = {count: 0};
        componentDidMount() {
          setters[this.props.id] = change =>
            this.setState(({count}) => ({count: change(count)}));
          log(`did mount ${this.props.id}`);
        }
        componentDidUpdate(prevProps) {
          log(`did update ${this.props.id} ${prevProps.value}`);
        }
        componentWillUnmount() {
          log(`will unmount ${this.props.id}`);
        }
        render() {
          const {id, value} = this.props;
          return [
            h('b', {key: 1}, id),
            value % 2 ? h('em', {key: 2}) : null,
            `text ${this.state.count}`,
          ];
        }
      },
      React.memo(function ReadsContext({id}) {
        const value = React.useContext(SomeContext);
        React.useLayoutEffect(() => {
          return page.effect(`layout ${id} ${value}`);
        }, [id, value]);
        return h('s', null, id, value);
      }),
      function SometimesNothing({id, value}) {
        return value % 3 ? h('u', null, id) : null;
      },
      function WithPortal({id, value}) {
        const dialog = ReactDOM.createPortal(h('q', null, id, value), dialogs);
        return h('p', null, h('b', {title: value}, dialog), id);
      },
      function WithBoundary({id, value}) {
        return h(
          React.Suspense,
          {fallback: h('q', null, 'loading')},
          value % 7 === 5 ? h(Waits) : h('a', null, id, value)
        );
      },
      function Field({id, value}) {
        return h('input', {name: id, value: `${id} ${value}`, onChange() {}});
      },
    ];

    // The kind of a row never changes.
    function createRow(id, value) {
      const code = id.charCodeAt(0);
      const kind = code % 10;
      if (kind < kinds.length) {
        return h(kinds[kind], {key: id, id, value: value >> code % 2});
      }
      switch (kind) {
        case 7:
          return h('li', {key: id, title: value}, id, h('u', null, value));
        case 8:
          return h(
            React.Fragment,
            {key: id},
            h('i', null, id),
            value % 2 ? h(kinds[0], {id: `${id} inside`, value}) : null,
            String(value)
          );
        default:
          return h('li', {key: id}, h('input', {defaultValue: id}));
      }
    }

    const isInList = random(3) > 0;
    function App({ids, value}) {
      const rows = ids.map(id =>
        id === null ? null : id === 'text' ? id + value : createRow(id, value)
      );
      return h(
        SomeContext,
        {value: value >> 2},
        h(
          'main',
          {title: value},
          isInList ? h('ul', {title: value}, rows) : rows,
          h('q', null, value)
        )
      );
    }

    const size = 3 + random(random(5) === 0 ? 22 : 8);
    const allIds = 'abcdefghijklmnopqrstuvwxyz'.slice(0, size + 3).split('');
    let ids = [];
    const insert = id => ids.splice(random(ids.length + 1), 0, id);
    const takeOne = () => ids.splice(random(ids.length), 1)[0];

    function changeSomeRows() {
      const unused = allIds.filter(id => !ids.includes(id));
      for (let i = random(3); i >= 0; i--) {
        const change = random(6);
        if (change < 3 && ids.length > 1) {
          insert(takeOne());
        } else if (change === 3 && ids.length > 0) {
          takeOne();
        } else if (change === 4 && unused.length > 0) {
          insert(unused.splice(random(unused.length), 1)[0]);
        } else {
          insert(random(2) ? null : 'text');
        }
      }
    }

    const root = page.createRoot();
    for (let value = 0; value < 9; value++) {
      const change = value === 0 ? 7 : random(8);
      if (change === 7) {
        ids = [];
        allIds.filter(() => random(3) > 0).forEach(insert);
      } else if (change === 0) {
        ids.reverse();
      } else {
        changeSomeRows();
      }
      const fields = root.container.querySelectorAll('input');
      if (fields.length > 0 && random(2)) {
        const field = fields[random(fields.length)];
        field.focus();
        field.setSelectionRange(1, 2);
      }
      const newIds = ids.slice();
      const updateFirst = random(3) === 0 ? setters[newIds[0]] : undefined;
      page.update('urgent', () => {
        updateFirst?.(count => count + 1);
        root.render(h(App, {ids: newIds, value}));
      });
      page.step(`show ${newIds}`);
      const id = newIds[random(newIds.length || 1)];
      if (setters[id] !== undefined && random(2)) {
        page.update('urgent', () => setters[id](count => count + 1));
        page.step(`update ${id}`);
      }
    }
  },
};

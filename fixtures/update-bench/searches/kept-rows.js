'use strict';

// Rows with forms, fields and classes, while a transition pauses and other updates commit in
// between. What a row has from an earlier commit can't count again: a form only resets after
// it was submitted, and what someone typed since stays.

module.exports = {
  description: 'rows that are kept while other updates commit in between',
  count: 600,
  async run(page, random) {
    const {React, document} = page;
    const h = React.createElement;

    let nextId = 0;
    const createRow = depth => {
      const kind = [
        'form',
        'class',
        'group',
        'group',
        'still form',
        'class and form',
        'class and form',
      ][random(7)];
      return {
        id: `row${nextId++}`,
        kind: kind === 'group' && depth > 0 ? 'class' : kind,
        value: 0,
        rows:
          kind === 'group' && depth === 0
            ? Array.from({length: 1 + random(4)}, () => createRow(1))
            : [],
      };
    };
    let rows = Array.from({length: 2 + random(7)}, () => createRow(0));

    // By the id of the form.
    const typed = new Map();
    const submitted = new Set();
    let setRows;
    let setTitle;
    const setCounts = new Map();

    const useEffects = id => {
      React.useLayoutEffect(() => page.effect(`layout ${id}`), [id]);
      React.useEffect(() => page.effect(`effect ${id}`), [id]);
    };
    const useCount = id => {
      const [count, setCount] = React.useState(0);
      setCounts.set(id, () => setCount(previous => previous + 1));
      return count;
    };
    // It changes other rows, and React resets the form in the same commit.
    const changeOthers = () =>
      setRows(previous =>
        previous.map((row, i) =>
          i % 2 === 0 ? {...row, value: row.value + 1} : row
        )
      );
    function Form({id, value}) {
      const count = useCount(id);
      useEffects(id);
      page.rendered(`form ${id}`);
      return h(
        'form',
        {id, action: changeOthers},
        h('input', {name: 'text'}),
        value,
        count
      );
    }
    const StillForm = React.memo(Form);
    class Scrolls extends React.Component {
      state = {count: 0};
      componentDidMount() {
        const {id} = this.props;
        setCounts.set(id, () =>
          this.setState(({count}) => ({count: count + 1}))
        );
        this.cleanUp = page.effect(`did mount ${id}`);
      }
      getSnapshotBeforeUpdate() {
        page.log(`snapshot ${this.props.id}`);
        return null;
      }
      componentDidUpdate() {}
      componentWillUnmount() {
        this.cleanUp();
      }
      render() {
        page.rendered(`class ${this.props.id}`);
        return h('p', null, this.props.value, this.state.count);
      }
    }
    function Group({id, value, children}) {
      const count = useCount(id);
      page.rendered(`group ${id}`);
      return h(
        'ul',
        {id},
        children.map(row => renderRow({...row, value: value + count}))
      );
    }
    function renderRow({id, kind, value, rows: children}) {
      switch (kind) {
        case 'form':
          return h(Form, {key: id, id, value});
        case 'still form':
          return h(StillForm, {key: id, id});
        case 'class':
          return h(Scrolls, {key: id, id, value});
        case 'group':
          return h(Group, {key: id, id, value, children});
        default:
          return h(
            'section',
            {key: id},
            h(Scrolls, {id: `${id}-class`, value}),
            h(StillForm, {id})
          );
      }
    }
    function App() {
      const [current, set] = React.useState(rows);
      const [title, change] = React.useState(0);
      setRows = set;
      setTitle = change;
      return h('main', null, h('h1', null, title), current.map(renderRow));
    }

    const {container, render} = page.createRoot();
    render(h(App));
    await page.settle();
    page.step('mount');

    const findForms = () => Array.from(container.querySelectorAll('form'));
    const check = () => {
      for (const form of findForms()) {
        const text = typed.get(form.id);
        const {value} = form.firstChild;
        if (submitted.has(form.id)) {
          if (value !== '') {
            page.fail(`${form.id} was submitted, but still has ${value}`);
          }
          typed.delete(form.id);
        } else if (text !== undefined && value !== text) {
          page.fail(`${form.id} has "${value}" instead of ${text}`);
        }
      }
      submitted.clear();
    };
    const type = () => {
      const forms = findForms().filter(({id}) => !submitted.has(id));
      if (forms.length > 0) {
        const form = forms[random(forms.length)];
        const text = `typed ${random(1000)}`;
        form.firstChild.value = text;
        typed.set(form.id, text);
      }
    };
    const submit = () => {
      const forms = findForms();
      if (forms.length > 0) {
        const form = forms[random(forms.length)];
        submitted.add(form.id);
        const {Event} = document.defaultView;
        form.dispatchEvent(
          new Event('submit', {bubbles: true, cancelable: true})
        );
      }
    };
    const changeRows = () => {
      const next = rows.slice();
      const at = random(next.length + 1);
      switch (random(4)) {
        case 0:
          next.splice(at, 1);
          break;
        case 1:
          next.splice(at, 0, createRow(0));
          break;
        case 2:
          next.unshift(...next.splice(at, 1));
          break;
        default:
          return next.map(row => ({...row, value: row.value + 1}));
      }
      return next;
    };
    const count = () => {
      const ids = rows
        .flatMap(row => [row, ...row.rows])
        .map(({id, kind}) => (kind === 'class and form' ? `${id}-class` : id));
      // One that hasn't rendered yet has no state.
      setCounts.get(ids[random(ids.length)])?.();
    };

    for (let i = 0; i < 5; i++) {
      type();
      type();
      page.update('transition', () => {
        if (random(3) === 0) {
          rows = changeRows();
          setRows(rows);
        } else {
          count();
          count();
        }
      });
      await page.renderUntil(random(8));
      for (let j = random(4); j > 0; j--) {
        switch (random(5)) {
          case 0:
            page.update('urgent', count);
            break;
          case 1:
            page.update('urgent', () => setTitle(title => title + 1));
            break;
          case 2:
            rows = changeRows();
            page.update('urgent', () => setRows(rows));
            break;
          default:
            submit();
            await page.microtasks();
        }
        type();
      }
      await page.settle();
      check();
      page.step('a transition that paused, and other updates');
    }
  },
};

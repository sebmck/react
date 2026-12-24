'use strict';

// Small lists where rows are removed in a transition. Before that commits, something urgent
// mounts in one of them, moves, or updates. Often there are no other effects, so nothing
// else makes a commit look for some. In some, an element that's there already gets a ref with
// an update, and that has to be cleaned up when its row goes.

const EFFECTS = ['layout', 'effect', 'ref', 'nothing'];

module.exports = {
  description: 'what mounts or changes in rows whose removal is paused',
  count: 1500,
  async run(page, random) {
    const {React} = page;
    const h = React.createElement;
    const toggles = {};
    let setRows;
    let setOther;

    const effects = [EFFECTS[random(4)], EFFECTS[random(4)]];
    const hasLateRef = random(3) === 0;
    function Content({id}) {
      const has = kind => effects.includes(kind);
      React.useLayoutEffect(
        () => (has('layout') ? page.effect(`layout ${id}`) : undefined),
        [id]
      );
      const ref = React.useCallback(() => page.effect(`ref ${id}`), [id]);
      return h('i', {ref: has('ref') ? ref : null}, id);
    }
    // Only this one has a passive effect, also for React.
    function ContentWithEffect({id}) {
      React.useEffect(() => page.effect(`effect ${id}`), [id]);
      return h(Content, {id});
    }
    function Toggle({id}) {
      const [isShown, setShown] = React.useState(false);
      page.rendered(`toggle ${id}`);
      toggles[id] = setShown;
      const lateRef = React.useCallback(
        () => page.effect(`late ref ${id}`),
        [id]
      );
      const content = effects.includes('effect') ? ContentWithEffect : Content;
      if (hasLateRef) {
        // Nothing else says that there's something to clean up.
        return h('b', {ref: isShown ? lateRef : null});
      }
      return h('b', null, isShown ? h(content, {id}) : null);
    }
    const Wrapper = ({children}) => children;
    const MemoToggle = React.memo(Toggle);
    const depth = random(4);
    const isMemo = random(2) === 0;
    const renderRow = id => {
      let row = h(isMemo ? MemoToggle : Toggle, {id});
      for (let i = 0; i < depth; i++) {
        row = h(i % 2 ? Wrapper : 'span', null, row);
      }
      return row;
    };
    // Rows with keys, or one place for each that can be empty.
    const hasKeys = random(2) === 0;
    const ids = [0, 1, 2, 3].slice(0, 1 + random(4));
    function Slow({value}) {
      page.rendered('slow');
      return value;
    }
    function App() {
      const [rows, setState] = React.useState(ids);
      setRows = setState;
      page.rendered('app');
      return [
        h(
          'ul',
          {key: 'rows'},
          hasKeys
            ? rows.map(id => h('li', {key: id}, renderRow(id)))
            : ids.map(id =>
                rows.includes(id) ? h('li', {key: id}, renderRow(id)) : null
              )
        ),
        ...[1, 2, 3].map(key => h(Slow, {key, value: rows.join()})),
      ];
    }
    function Other() {
      const [value, setValue] = React.useState(0);
      setOther = setValue;
      page.rendered('other');
      return value;
    }
    page.createRoot().render([h(Other, {key: 1}), h(App, {key: 2})]);
    await page.settle();
    page.step('mount');

    for (let i = 0; i < 8; i++) {
      const rows = ids.filter(() => random(2) === 0);
      if (random(3) === 0) {
        rows.reverse();
      }
      const withOther = random(3) > 0;
      page.update('transition', () => {
        setRows(rows);
        if (withOther) {
          setOther(value => value + 1);
        }
      });
      for (let j = random(3); j >= 0; j--) {
        await page.renderUntil(1 + random(4));
        const id = ids[random(ids.length)];
        page.update(random(4) > 0 ? 'urgent' : 'default', () =>
          toggles[id](isShown => !isShown)
        );
      }
      page.step(`${i}: show ${rows.join()}, interrupted`);
      await page.settle();
      page.step(`${i}: show ${rows.join()}`);
    }
  },
};

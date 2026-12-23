'use strict';

// Hidden Activities and fallbacks inside of each other. Something in there gets updates and
// has actions that are still running, while everything around it renders with the same
// content. An update in there has a lane, and so does what waits to be rendered later. If one
// of them is lost, or taken for another one, the content stays old until something else
// changes it. So this looks at it while it's still hidden, because showing it can repair that.
//
// Some of the data never comes, but a later update makes it unneeded. If that's lost, the page
// waits for the old data, and stays hidden forever.

const kinds = [
  ...['state', 'state', 'transition', 'transition', 'form'],
  ...['deferred', 'context', 'waits', 'waits'],
];
const wrappers = ['element', 'title', 'component', 'memo', 'title and memo'];

module.exports = {
  description: 'hidden content that stays old while other things render',
  count: 1500,
  async run(page, random) {
    const {React} = page;
    const h = React.createElement;
    const Theme = React.createContext(0);

    // What each component has to show in the end, and how to set it.
    const expected = new Map();
    const setters = new Map();
    let updateCount = 0;

    // Everything else that something has asked for.
    const names = new Set();
    const load = name => {
      names.add(name);
      return page.load(name);
    };
    const resolveAll = () => names.forEach(name => page.resolveName(name));
    const needsOldData = value => value % 3 === 1;

    const useSetter = (id, set) =>
      React.useState(() => setters.set(id, set) && null);
    const show = (id, value, isPending) => {
      page.rendered(id);
      return h('b', null, `${id} is ${value}.`, isPending ? 'pending' : '');
    };
    const components = {
      state({id}) {
        const [value, setValue] = React.useState(0);
        useSetter(id, setValue);
        return show(id, value);
      },
      transition({id}) {
        const [value, setValue] = React.useState(0);
        const [isPending, startTransition] = React.useTransition();
        useSetter(id, next =>
          startTransition(async () => {
            setValue(next);
            await load(`action ${next}`);
          })
        );
        return show(id, value, isPending);
      },
      form({id}) {
        const [value, submit, isPending] = React.useActionState(
          async (_, next) => {
            await load(`action ${next}`);
            return next;
          },
          0
        );
        useSetter(id, next => React.startTransition(() => submit(next)));
        return show(id, value, isPending);
      },
      deferred({id}) {
        const [value, setValue] = React.useState(0);
        useSetter(id, setValue);
        return show(id, React.useDeferredValue(value));
      },
      context: ({id}) => show(id, React.use(Theme)),
      waits({id}) {
        const [value, setValue] = React.useState(0);
        // This has nothing to do with the data, but it's in the same component.
        const [, setOther] = React.useState(0);
        useSetter(id, setValue);
        useSetter(`other ${id}`, setOther);
        // The data is needed below, so this one is done, and React keeps it.
        return h(OldData, {id, value});
      },
    };
    function OldData({id, value}) {
      if (needsOldData(value)) {
        React.use(page.load(`never ${id} ${value}`));
      }
      return show(id, value);
    }
    const Section = ({children}) => h('section', null, children);
    const MemoSection = React.memo(Section);
    const wrap = (wrapper, version, children) => {
      switch (wrapper) {
        case 'element':
          return h('div', null, children);
        case 'title':
          return h('div', {title: version}, h('p', {title: version}, children));
        case 'component':
          return h(Section, null, children);
        case 'memo':
          return h(MemoSection, {version}, children);
        default:
          return h(MemoSection, {version}, h('p', {title: version}, children));
      }
    };
    const Data = ({name}) => React.use(load(name));

    const boxes = [];
    function createBox(depth) {
      const id = `box${boxes.length}`;
      const box = {
        id,
        isActivity: random(4) > 0,
        wrapper: wrappers[random(wrappers.length)],
        // These are the same elements in each version of the content.
        elements: Array.from({length: 1 + random(3)}, (_, i) => {
          const kind = kinds[random(kinds.length)];
          const componentId = `${kind} ${id}-${i}`;
          expected.set(componentId, 0);
          return h(components[kind], {key: i, id: componentId});
        }),
        hasData: random(2) === 0,
        inner: null,
        contents: new Map(),
      };
      boxes.push(box);
      box.inner = depth < 2 && random(3) > 0 ? createBox(depth + 1) : null;
      return box;
    }

    // The newest state of the app, and how to set each part of it. They're separate, because
    // transitions of the same state always finish together.
    let latest = {count: 0, theme: 0, isHidden: {}, versions: {}};
    const setLatest = {};
    // What's in a box is the same element until something in there changes.
    function renderBox(box, state) {
      const version = state.versions[box.id] ?? 0;
      const inner = boxes.slice(boxes.indexOf(box));
      const key = JSON.stringify(
        inner.map(({id}) => [state.versions[id], state.isHidden[id]])
      );
      if (!box.contents.has(key)) {
        box.contents.set(
          key,
          h(
            'div',
            null,
            wrap(box.wrapper, version, box.elements),
            box.inner === null ? null : renderBox(box.inner, state),
            box.hasData && version > 0
              ? h(Data, {name: `data ${box.id} ${version}`})
              : null
          )
        );
      }
      const content = box.contents.get(key);
      return box.isActivity
        ? h(
            React.Activity,
            {mode: state.isHidden[box.id] ? 'hidden' : 'visible'},
            content
          )
        : h(React.Suspense, {fallback: `${box.id} waits`}, content);
    }
    // Next to the pages, so that they don't render with it. Nothing shows a fallback for this, so
    // an update waits for it as a whole.
    let setOutside;
    function Outside() {
      const [value, setValue] = React.useState(0);
      setOutside = setValue;
      return value > 0 ? h(Data, {name: `outside ${value}`}) : null;
    }
    const box = createBox(0);
    function App() {
      const state = {};
      for (const name in latest) {
        [state[name], setLatest[name]] = React.useState(latest[name]);
      }
      return h(
        Theme.Provider,
        {value: state.theme},
        h(
          'main',
          {title: state.count},
          h('i', null, `count is ${state.count}.`),
          renderBox(box, state),
          h(Outside)
        )
      );
    }
    const root = page.createRoot();
    root.render(h(App));
    await page.settle();
    page.step('mount');

    const changeApp = (priority, changes) => {
      latest = {...latest, ...changes};
      page.update(priority, () => {
        for (const name in changes) {
          setLatest[name](changes[name]);
        }
      });
    };
    const anyBox = () => boxes[random(boxes.length)].id;
    const anyPriority = () => ['urgent', 'default', 'transition'][random(3)];
    const actions = [];
    const ids = Array.from(expected.keys()).filter(id => setters.has(id));

    // Most of it is hidden from the start, that's what this is about.
    const isHidden = Object.fromEntries(
      boxes.map(({id}) => [id, random(3) > 0])
    );
    changeApp('urgent', {isHidden});
    if (random(3) > 0) {
      await page.settle();
    }
    const waitingIds = ids.filter(id => id.startsWith('waits'));
    // Changes something that can wait for old data, together with something else.
    const waitingId = waitingIds[random(Math.max(1, waitingIds.length))];
    const changeOldData = (priority, isWaiting, changeMore) => {
      const id = waitingId;
      while (needsOldData(++updateCount) !== isWaiting);
      const value = updateCount;
      if (id !== undefined) {
        expected.set(id, value);
      }
      page.update(priority, () => {
        changeMore(value);
        setters.get(id)?.(value);
      });
    };
    // One action can start after another one, and each has data of its own.
    const finish = async () => {
      for (let i = 0; i < 12; i++) {
        resolveAll();
        await page.settle();
      }
    };
    const check = description => {
      const text = root.container.textContent;
      const checkText = part => {
        if (!text.includes(part)) {
          page.fail(`${description}: it's missing "${part}" in "${text}"`);
        }
      };
      checkText(`count is ${latest.count}.`);
      expected.forEach((value, id) =>
        checkText(
          `${id} is ${id.startsWith('context') ? latest.theme : value}.`
        )
      );
    };
    // Two updates of a hidden page that have the same priority, while showing it waits for old
    // data. The others come in between.
    const plan =
      random(2) === 0
        ? ['show', 'other', 'count', 'wait outside', 'count', 'check']
        : [];
    for (let i = 6 + random(14); i > 0; i--) {
      const planned = random(4) > 0 ? plan.shift() : undefined;
      const kind =
        {show: 16, other: 20, count: 17, 'wait outside': 18, check: 19}[
          planned
        ] ?? random(21);
      if (kind < 6) {
        changeApp(anyPriority(), {count: ++updateCount});
      } else if (kind < 10 && ids.length > 0) {
        const id = ids[random(ids.length)];
        const value = ++updateCount;
        expected.set(id, value);
        actions.push(value);
        page.update(random(3) > 0 ? 'default' : 'urgent', () =>
          setters.get(id)(value)
        );
      } else if (kind < 11 && actions.length > 0) {
        const [value] = actions.splice(random(actions.length), 1);
        page.resolveName(`action ${value}`);
      } else if (kind < 12) {
        const id = anyBox();
        const versions = {...latest.versions, [id]: ++updateCount};
        changeApp(anyPriority(), {versions});
      } else if (kind < 13) {
        const id = anyBox();
        changeApp(anyPriority(), {
          isHidden: {...latest.isHidden, [id]: !latest.isHidden[id]},
        });
      } else if (kind < 14) {
        changeApp(anyPriority(), {theme: ++updateCount});
      } else if (kind < 15) {
        resolveAll();
      } else if (kind === 16) {
        latest = {...latest, isHidden: {}};
        changeOldData('transition', true, () => setLatest.isHidden({}));
      } else if (kind === 17) {
        changeApp('transition', {count: ++updateCount});
      } else if (kind === 18) {
        changeOldData('default', false, value => setOutside(value));
      } else if (kind === 20) {
        page.update('default', () =>
          setters.get(`other ${waitingId}`)?.(++updateCount)
        );
      } else if (kind === 19) {
        // Anything that comes later could repair it.
        await finish();
        if (!waitingIds.some(id => needsOldData(expected.get(id)))) {
          check('in between');
        }
      } else {
        page.letTimePass(400);
        // A task that's too late can't be paused, see `renderUntil`.
        await page.tasks();
      }
      if (planned !== undefined && random(4) > 0) {
        // Until it only waits for data.
        await page.tasks();
      } else if (random(5) > 0) {
        await page.renderUntil(1 + random(8));
      } else if (random(3) === 0) {
        await page.settle();
      }
      page.step(`${i} left, kind ${kind}`);
    }

    ids
      .filter(id => needsOldData(expected.get(id)) && id.startsWith('waits'))
      .forEach(id => {
        while (needsOldData(++updateCount));
        const value = updateCount;
        expected.set(id, value);
        page.update('default', () => setters.get(id)(value));
      });
    await finish();
    page.step('everything finished');
    check('while it is hidden');
    changeApp('urgent', {isHidden: {}});
    await finish();
    page.step('everything is visible');
    check('once it is visible');
  },
};

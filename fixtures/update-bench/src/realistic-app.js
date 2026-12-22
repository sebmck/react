// An app like many people have: an online shop's tasks, orders and news. The memory
// and the speed scenarios both use it, so that they're about the same thing.
//
// `App` and everything it imports also run on a server, and render the same every
// time. `openApp` and `hydrateApp` put it into a page and return functions that use
// it like a person would. Each of them sends real events, and returns a function that
// says whether the page shows the result:
//
//   const app = openApp(container, {page: 'tasks'});
//   await waitUntil(app.isOpen);
//   await waitUntil(app.search('form'));
//   app.close();
//
// React handles a click or a key press as soon as the code that sent it is done. With
// `flushSync(() => app.search('form'))` it's done earlier. The pages are:
//
//   tasks       The ordinary page. About 1,800 elements up to 14 deep, and 790 components.
//   products    A list of 1,000 with a search field.
//   orders      A table of 1,000 rows with 10 cells each.
//   feed        News that grows by 50 with each click.
//   tabs        Two task lists. The one that isn't shown stays in an Activity.
//   dashboard   100 parts that each wait for their own data in a Suspense boundary.
//   page-1 to page-20   Lists, forms, details, dashboards and texts of all sizes.
//
// Why 1,800 elements: half of the pages in the HTTP Archive have fewer than 594, and
// one in ten has more than 1,716 (almanac.httparchive.org/en/2024/markup, on phones).
// Those are all kinds of websites, and an app tends to have more on a page. The 20
// other pages have between 200 and 940, so they're closer to the middle.

import {Suspense, startTransition, useCallback, useMemo, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot, hydrateRoot} from 'react-dom/client';
import {
  Badge,
  Button,
  DataContext,
  ErrorBoundary,
  Icon,
  Link,
  Menu,
  NavigationContext,
  SettingsContext,
  StarContext,
  ThemeContext,
  countRender,
  createDataCache,
  createStarStore,
  rendering,
  useMountCount,
  useStarCount,
} from './realistic-components';
import {OTHER_PAGES, PAGES, POSTS_PER_PORTION} from './realistic-pages';

export {OTHER_PAGES, PAGES, rendering, createDataCache};

function Header({onChangeTheme, onChangeNames, showNames, theme}) {
  countRender('Header');
  const starCount = useStarCount();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  return (
    <header className="top">
      <Link to="tasks">Example Shop</Link>
      <nav>
        <Link to="orders">Orders</Link>
        <Link to="products">Products</Link>
        <Link to="feed">News</Link>
      </nav>
      <div className="actions">
        <Badge kind="stars">{`${starCount} starred`}</Badge>
        <label>
          <input
            type="checkbox"
            name="show-names"
            checked={showNames}
            onChange={onChangeNames}
          />
          <span>Names</span>
        </label>
        <Button data-action="theme" onClick={onChangeTheme}>
          {theme}
        </Button>
        <Button data-action="user-menu" onClick={() => setIsMenuOpen(true)}>
          Account
        </Button>
        {isMenuOpen && (
          <Menu
            items={['Profile', 'Settings', 'Help', 'Sign out']}
            onSelect={closeMenu}
            onClose={closeMenu}
          />
        )}
      </div>
    </header>
  );
}

function Sidebar() {
  countRender('Sidebar');
  return (
    <aside>
      <nav>
        <ul>
          {OTHER_PAGES.map(name => (
            <li key={name}>
              <Link to={name}>
                <Icon name="page" />
                <span>{name}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}

function MountedPage({page}) {
  useMountCount();
  const Page = PAGES[page];
  return <Page />;
}

function PageContent({page}) {
  return (
    <main data-page={page}>
      <div className="content">
        <ErrorBoundary key={page}>
          <Suspense fallback={null}>
            <MountedPage page={page} />
          </Suspense>
        </ErrorBoundary>
      </div>
    </main>
  );
}

export function App({firstPage, data, navigate = startTransition}) {
  countRender('App');
  const [page, setPage] = useState(firstPage);
  const [theme, setTheme] = useState('light');
  const [showNames, setShowNames] = useState(true);
  const [stars] = useState(createStarStore);
  // Links to a task or an order lead to the first page of the others here.
  const goTo = useCallback(
    name => navigate(() => setPage(name in PAGES ? name : 'page-1')),
    [navigate]
  );
  const navigation = useMemo(() => ({page, goTo}), [page, goTo]);
  const settings = useMemo(() => ({showNames}), [showNames]);
  return (
    <DataContext value={data}>
      <StarContext value={stars}>
        <NavigationContext value={navigation}>
          <SettingsContext value={settings}>
            <ThemeContext value={theme}>
              <div className={`app ${theme}`}>
                <Header
                  theme={theme}
                  showNames={showNames}
                  onChangeTheme={() =>
                    setTheme(theme === 'light' ? 'dark' : 'light')
                  }
                  onChangeNames={() => setShowNames(!showNames)}
                />
                <div className="layout">
                  <Sidebar />
                  <PageContent page={page} />
                </div>
              </div>
            </ThemeContext>
          </SettingsContext>
        </NavigationContext>
      </StarContext>
    </DataContext>
  );
}

// Waits until a check returns true. An update that never arrives is an error.
export async function waitUntil(isDone) {
  // Not performance.now(), because pause-rendering.js can stop that.
  const end = Date.now() + 10000;
  while (!isDone()) {
    if (Date.now() > end) {
      throw new Error(`This never happened: ${isDone}`);
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}

function changeValue(field, value) {
  // React notices if someone sets the value of a field, unless it's done like this.
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    'value'
  ).set.call(field, value);
  const type = field.tagName === 'SELECT' ? 'change' : 'input';
  field.dispatchEvent(new Event(type, {bubbles: true}));
}

function createActions(container, root) {
  const find = selector => {
    const element = container.querySelector(selector);
    if (element === null) {
      throw new Error(`There's no ${selector}.`);
    }
    return element;
  };
  const isThere = selector => container.querySelector(selector) !== null;
  // Dialogs and menus are in portals, so they're not in the container.
  const isShown = role => document.querySelector(`[role=${role}]`) !== null;
  const pressEscape = () =>
    document.dispatchEvent(
      new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})
    );
  // The list or table that isn't in a hidden tab.
  const findList = selector =>
    [...container.querySelectorAll(selector)].find(
      element => element.closest('[data-panel][style*="display"]') === null
    );
  const clickAndCheck = (element, attribute) => {
    const before = element.getAttribute(attribute);
    element.click();
    return () => element.getAttribute(attribute) !== before;
  };

  return {
    isOpen: () => isThere('main .content > *') && !isThere('.loading'),
    close() {
      flushSync(() => root.unmount());
      if (container.childNodes.length > 0) {
        throw new Error("The app wasn't removed.");
      }
    },
    goTo(page) {
      find(`a[href="/${page}"]`).click();
      return () => isThere(`main[data-page="${page}"]`) && !isThere('.loading');
    },
    // Changes the context that most components read.
    changeTheme() {
      const button = find('[data-action=theme]');
      const before = button.textContent;
      button.click();
      return () =>
        button.textContent !== before && !isThere(`.button.${before}`);
    },
    // Shows or hides the name next to each picture.
    toggleNames() {
      const areShown = isThere('.person .name');
      find('[name=show-names]').click();
      return () => isThere('.person .name') !== areShown;
    },

    // The page with tasks, and the one with tabs.
    search(text) {
      const field = findList('[name=search]');
      changeValue(field, text);
      return () => findList('[data-query]').dataset.query === text;
    },
    // Only that the text is in the field. The list can still be the old one.
    hasTyped: text => findList('[name=search]').value === text,
    filter(status) {
      changeValue(findList('[name=status-filter]'), status);
      return () => findList('[data-status]').dataset.status === status;
    },
    sortByDate() {
      const list = findList('.cards');
      const before = list.dataset.oldestFirst;
      findList('[name=oldest-first]').click();
      return () => list.dataset.oldestFirst !== before;
    },
    toggleStep(number) {
      const steps = container.querySelectorAll('.steps input');
      const step = steps[number % steps.length];
      const progress = step.closest('article').querySelector('.progress');
      const before = progress.textContent;
      step.click();
      return () => progress.textContent !== before;
    },
    toggleDetails(number) {
      const buttons = container.querySelectorAll(
        'article footer [aria-expanded]'
      );
      return clickAndCheck(buttons[number % buttons.length], 'aria-expanded');
    },
    toggleStar(number) {
      const buttons = container.querySelectorAll('[aria-label=Star]');
      return clickAndCheck(buttons[number % buttons.length], 'aria-pressed');
    },
    openDialog(number) {
      const buttons = container.querySelectorAll('article footer button');
      // The last button of each card.
      buttons[(number * 2 + 1) % buttons.length].click();
      return () => isShown('dialog');
    },
    closeDialog() {
      pressEscape();
      return () => !isShown('dialog');
    },
    typeInDialog(text) {
      const field = document.querySelector('[role=dialog] [name=title]');
      changeValue(field, text);
      return () => field.value === text && field.getAttribute('value') === text;
    },
    openMenu(number) {
      const buttons = container.querySelectorAll('[aria-haspopup=menu]');
      buttons[number % buttons.length].click();
      return () => isShown('menu');
    },
    closeMenu() {
      pressEscape();
      return () => !isShown('menu');
    },

    // The table.
    sortTable(column) {
      const table = find('.orders');
      const {column: oldColumn, descending} = table.dataset;
      find(`[data-sort=${column}]`).click();
      return () =>
        table.dataset.column === column &&
        (oldColumn !== column || table.dataset.descending !== descending);
    },
    selectOrder(number) {
      const row = container.querySelectorAll('.orders tbody tr')[number];
      row.querySelector('input').click();
      return () => row.getAttribute('aria-selected') === 'true';
    },

    // The feed.
    loadMore() {
      const count = container.querySelectorAll('.post').length;
      find('[data-action=load-more]').click();
      return () =>
        container.querySelectorAll('.post').length ===
        count + POSTS_PER_PORTION;
    },

    // The tabs.
    openTab(tab) {
      find(`[data-tab=${tab}]`).click();
      return () =>
        findList('[data-panel]')?.dataset.panel === tab && !isThere('.loading');
    },
  };
}

// `data` is a cache from `createDataCache`, for example to decide when something
// arrives. Without one, each request takes 5 to 25 ms. `navigate` opens another page,
// in a transition if it isn't set.
export function openApp(
  container,
  {page, data = createDataCache('timers'), navigate}
) {
  const root = createRoot(container);
  root.render(<App firstPage={page} data={data} navigate={navigate} />);
  return createActions(container, root);
}

// The container needs the HTML from realistic-server.js for the same page. Some parts
// hydrate later than the rest, and `isOpen` waits for them.
export function hydrateApp(container, {page}) {
  const partCount = 1 + container.querySelectorAll('.comments, .widget').length;
  rendering.mountedParts = 0;
  const root = hydrateRoot(
    container,
    <App firstPage={page} data={createDataCache('done')} />,
    {
      onRecoverableError(error) {
        // Otherwise it would measure something else than hydration.
        throw error;
      },
    }
  );
  return {
    ...createActions(container, root),
    isOpen: () => rendering.mountedParts === partCount,
  };
}

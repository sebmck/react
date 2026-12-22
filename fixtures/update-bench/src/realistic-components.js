// What the pages of the realistic app have in common: the small components that a
// design system has, its contexts, a store outside of React, and loading data.

import {
  Component,
  PureComponent,
  createContext,
  memo,
  use,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {createPortal} from 'react-dom';
import {NOW} from './realistic-data';

// How often each component rendered, so that a benchmark can prove what happened.
// `onRender` is called for each of them, for example to pause a render.
export const rendering = {counts: {}, onRender: null, mountedParts: 0};

export function countRender(name) {
  rendering.counts[name] = (rendering.counts[name] ?? 0) + 1;
  rendering.onRender?.(name);
}

// Whether the parts of a page that hydrate on their own are done.
export function useMountCount() {
  useEffect(() => {
    rendering.mountedParts++;
  }, []);
}

export const ThemeContext = createContext('light');
export const SettingsContext = createContext(null);
export const NavigationContext = createContext(null);
export const StarContext = createContext(null);
export const DataContext = createContext(null);

// What someone starred. Many apps have a store like this from a library.
export function createStarStore() {
  let starred = new Set();
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getStarred: () => starred,
    toggle(id) {
      starred = new Set(starred);
      if (!starred.delete(id)) {
        starred.add(id);
      }
      listeners.forEach(listener => listener());
    },
  };
}

export function useStar(id) {
  const store = useContext(StarContext);
  const getSnapshot = () => store.getStarred().has(id);
  const isStarred = useSyncExternalStore(
    store.subscribe,
    getSnapshot,
    getSnapshot
  );
  const toggle = useCallback(() => store.toggle(id), [store, id]);
  return [isStarred, toggle];
}

export function useStarCount() {
  const store = useContext(StarContext);
  const getSnapshot = () => store.getStarred().size;
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

// Data that's loaded once and then stays there, like in many libraries. `loading` is
//   'done'    It's all there from the start, like on the server or while hydrating.
//   'timers'  Each request takes 5 to 25 ms.
//   'manual'  A request is done when someone calls `finish(key)`.
export function createDataCache(loading) {
  const requests = new Map();
  const finishers = new Map();
  return {
    load(key, create) {
      let request = requests.get(key);
      if (request === undefined) {
        if (loading === 'done') {
          request = {status: 'fulfilled', value: create(), then() {}};
        } else {
          request = new Promise(resolve => {
            const finish = () => resolve(create());
            if (loading === 'manual') {
              finishers.set(key, finish);
            } else {
              setTimeout(finish, 5 + ((requests.size * 7) % 20));
            }
          });
        }
        requests.set(key, request);
      }
      return request;
    },
    getWaiting: () => [...finishers.keys()],
    finish(key) {
      finishers.get(key)();
      finishers.delete(key);
    },
  };
}

export function useData(key, create) {
  return use(useContext(DataContext).load(key, create));
}

const ICON_PATHS = {
  star: 'M8 1l2 5h5l-4 3 2 5-5-3-5 3 2-5-4-3h5z',
  more: 'M2 7h2v2H2zM7 7h2v2H7zM12 7h2v2h-2z',
  close: 'M3 3l10 10M13 3L3 13',
  arrow: 'M4 6l4 4 4-4',
  page: 'M3 1h7l3 3v11H3z',
};

export const Icon = memo(function Icon({name}) {
  countRender('Icon');
  return (
    <svg className="icon" width="16" height="16" viewBox="0 0 16 16">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
});

export function Button({kind = 'plain', icon, children, ...props}) {
  countRender('Button');
  const theme = useContext(ThemeContext);
  return (
    <button type="button" {...props} className={`button ${kind} ${theme}`}>
      {icon !== undefined && <Icon name={icon} />}
      {children !== undefined && <span className="label">{children}</span>}
    </button>
  );
}

export function Avatar({person}) {
  countRender('Avatar');
  const {showNames} = useContext(SettingsContext);
  return (
    <span className="person">
      <span className="avatar" title={person.name}>
        {person.initials}
      </span>
      {showNames && <span className="name">{person.name}</span>}
    </span>
  );
}

export function Badge({kind, children}) {
  countRender('Badge');
  const theme = useContext(ThemeContext);
  return (
    <span className={`badge ${theme}`} data-kind={kind}>
      {children}
    </span>
  );
}

export function Link({to, children, ...props}) {
  countRender('Link');
  const {page, goTo} = useContext(NavigationContext);
  const handleClick = event => {
    event.preventDefault();
    goTo(to);
  };
  return (
    <a
      {...props}
      href={`/${to}`}
      aria-current={page === to ? 'page' : undefined}
      onClick={handleClick}>
      {children}
    </a>
  );
}

export function Tooltip({text, children}) {
  countRender('Tooltip');
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();
  return (
    <span
      className="tooltip-target"
      aria-describedby={isOpen ? id : undefined}
      onMouseEnter={() => setIsOpen(true)}
      onMouseLeave={() => setIsOpen(false)}>
      {children}
      {isOpen && (
        <span role="tooltip" id={id}>
          {text}
        </span>
      )}
    </span>
  );
}

export function Field({label, hint, children}) {
  countRender('Field');
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="control">{children(id)}</div>
      {hint !== undefined && <p className="hint">{hint}</p>}
    </div>
  );
}

export function TextField({label, hint, name, value, onChange}) {
  countRender('TextField');
  return (
    <Field label={label} hint={hint}>
      {id => (
        <input
          id={id}
          name={name}
          type="text"
          value={value}
          onChange={event => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

export function SelectField({label, name, value, options, onChange}) {
  countRender('SelectField');
  return (
    <Field label={label}>
      {id => (
        <select
          id={id}
          name={name}
          value={value}
          onChange={event => onChange(event.target.value)}>
          {options.map(option => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

// All dates on the page share one timer. It never fires while something is measured.
const dateListeners = new Set();
let dateTimer = null;

function subscribeToTime(listener) {
  dateListeners.add(listener);
  dateTimer ??= setInterval(
    () => dateListeners.forEach(update => update()),
    3600 * 1000
  );
  return () => {
    dateListeners.delete(listener);
    if (dateListeners.size === 0) {
      clearInterval(dateTimer);
      dateTimer = null;
    }
  };
}

// Older code, that nobody has rewritten to use hooks.
export class RelativeDate extends PureComponent {
  state = {now: NOW};

  componentDidMount() {
    this.unsubscribe = subscribeToTime(() => this.setState({now: NOW}));
  }

  componentWillUnmount() {
    this.unsubscribe();
  }

  render() {
    countRender('RelativeDate');
    const {date} = this.props;
    const days = Math.round((this.state.now - date) / (24 * 3600 * 1000));
    return (
      <time dateTime={new Date(date).toISOString()}>
        {days === 0 ? 'today' : `${days} days ago`}
      </time>
    );
  }
}

export class ErrorBoundary extends Component {
  state = {error: null};

  static getDerivedStateFromError(error) {
    return {error};
  }

  render() {
    if (this.state.error !== null) {
      return <p role="alert">{String(this.state.error)}</p>;
    }
    return this.props.children;
  }
}

export function Section({title, actions, children}) {
  countRender('Section');
  const [isOpen, setIsOpen] = useState(true);
  return (
    <section className="section">
      <header>
        <h2>{title}</h2>
        <div className="actions">
          {actions}
          <Button
            icon="arrow"
            aria-expanded={isOpen}
            aria-label="Show or hide"
            onClick={() => setIsOpen(!isOpen)}
          />
        </div>
      </header>
      {isOpen && <div className="section-content">{children}</div>}
    </section>
  );
}

function useKey(key, callback) {
  useEffect(() => {
    const handleKeyDown = event => {
      if (event.key === key) {
        callback();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [key, callback]);
}

export function Dialog({title, onClose, children}) {
  countRender('Dialog');
  const ref = useRef(null);
  const titleId = useId();
  useKey('Escape', onClose);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    ref.current.focus();
    return () => previous?.focus?.();
  }, []);
  return createPortal(
    <div className="dialog-background">
      <div
        ref={ref}
        role="dialog"
        aria-labelledby={titleId}
        aria-modal="true"
        tabIndex={-1}>
        <header>
          <h2 id={titleId}>{title}</h2>
          <Button icon="close" aria-label="Close" onClick={onClose} />
        </header>
        {children}
      </div>
    </div>,
    document.body
  );
}

function MenuItem({item, isActive, onHover, onSelect}) {
  countRender('MenuItem');
  return (
    <li
      role="menuitem"
      className={isActive ? 'active' : ''}
      onMouseEnter={() => onHover(item)}
      onClick={() => onSelect(item)}>
      <Icon name="page" />
      <span>{item}</span>
    </li>
  );
}

export function Menu({items, onSelect, onClose}) {
  countRender('Menu');
  const [active, setActive] = useState(items[0]);
  useKey('Escape', onClose);
  return createPortal(
    <ul role="menu">
      {items.map(item => (
        <MenuItem
          key={item}
          item={item}
          isActive={item === active}
          onHover={setActive}
          onSelect={onSelect}
        />
      ))}
    </ul>,
    document.body
  );
}

// Marks what someone searched for.
export function Highlight({text, query}) {
  countRender('Highlight');
  const parts = useMemo(() => {
    const start = text.toLowerCase().indexOf(query.toLowerCase());
    if (query === '' || start === -1) {
      return null;
    }
    const end = start + query.length;
    return [text.slice(0, start), text.slice(start, end), text.slice(end)];
  }, [text, query]);
  return (
    <span className="text">
      {parts === null ? (
        text
      ) : (
        <>
          <span>{parts[0]}</span>
          <mark>{parts[1]}</mark>
          <span>{parts[2]}</span>
        </>
      )}
    </span>
  );
}

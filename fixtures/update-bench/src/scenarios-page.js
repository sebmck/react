// A page for the realistic app that has what the others don't: numbers that keep
// changing, and cards that someone can drag.

import {memo, useCallback, useState, useSyncExternalStore} from 'react';
import {createMany, createTask, formatPrice} from './realistic-data';
import {
  Avatar,
  Badge,
  Icon,
  Section,
  countRender,
} from './realistic-components';
import {PAGES} from './realistic-pages';

const LIVE_COUNT = 20;
const CARD_COUNT = 40;

// Prices that a server sends. Each row reads one of them.
const prices = createMany(i => 100 + i, LIVE_COUNT);
const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function changePrices(step) {
  prices.forEach((_, i) => (prices[i] = 100 + i + step));
  listeners.forEach(listener => listener());
}

function LivePrice({index}) {
  countRender('LivePrice');
  const price = useSyncExternalStore(subscribe, () => prices[index]);
  return (
    <td>
      <span className="price" data-price={price}>
        {formatPrice(price)}
      </span>
    </td>
  );
}

const LiveRow = memo(function LiveRow({index}) {
  countRender('LiveRow');
  return (
    <tr>
      <td>
        <Icon name="page" />
      </td>
      <td>{`Product ${index + 1}`}</td>
      <td>
        <Badge kind="live">live</Badge>
      </td>
      <LivePrice index={index} />
    </tr>
  );
});

function LivePrices() {
  return (
    <Section title="Prices">
      <table className="prices">
        <tbody>
          {createMany(i => i, LIVE_COUNT).map(i => (
            <LiveRow key={i} index={i} />
          ))}
        </tbody>
      </table>
    </Section>
  );
}

const DraggableCard = memo(function DraggableCard({task, x, y, onGrab}) {
  countRender('DraggableCard');
  return (
    <li
      className="draggable"
      style={{transform: `translate(${x}px, ${y}px)`}}
      onPointerDown={() => onGrab(task.id)}>
      <header>
        <Icon name="page" />
        <strong>{task.title}</strong>
      </header>
      <p>{task.text}</p>
      <Avatar person={task.person} />
      <Badge kind={task.status}>{task.status}</Badge>
    </li>
  );
});

function Board() {
  countRender('Board');
  const [tasks] = useState(() => createMany(createTask, CARD_COUNT));
  const [grabbed, setGrabbed] = useState(null);
  const [{x, y}, setPosition] = useState({x: 0, y: 0});
  const grab = useCallback(id => {
    setGrabbed(id);
    setPosition({x: 0, y: 0});
  }, []);
  return (
    <Section title="Board">
      <ul
        className="board"
        onPointerMove={event => {
          if (grabbed !== null) {
            setPosition({x: event.clientX, y: event.clientY});
          }
        }}
        onPointerUp={() => setGrabbed(null)}>
        {tasks.map(task => (
          <DraggableCard
            key={task.id}
            task={task}
            x={task.id === grabbed ? x : 0}
            y={task.id === grabbed ? y : 0}
            onGrab={grab}
          />
        ))}
      </ul>
    </Section>
  );
}

// The rest of the page is the ordinary one.
const TasksPage = PAGES.tasks;

PAGES.live = function LivePage() {
  return (
    <>
      <LivePrices />
      <Board />
      <TasksPage />
    </>
  );
};

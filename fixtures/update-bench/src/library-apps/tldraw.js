// tldraw with 60 shapes.
import {createRoot} from 'react-dom/client';
import {Tldraw} from 'tldraw';
import {defineApp, waitFor} from './define-app';

let editor;

function handleMount(mounted) {
  editor = mounted;
  editor.createShapes(
    Array.from({length: 60}, (_, i) => ({
      type: 'geo',
      x: (i % 10) * 120,
      y: Math.floor(i / 10) * 110,
      props: {w: 90, h: 80},
    }))
  );
}

defineApp({
  open(container) {
    container.style.cssText = 'position: fixed; inset: 0';
    createRoot(container).render(<Tldraw onMount={handleMount} />);
    return waitFor('.tl-shape');
  },
  actions: {
    'choose a tool': i =>
      editor.setCurrentTool(i % 2 === 0 ? 'draw' : 'select'),
    'select all': i => (i % 2 === 0 ? editor.selectAll() : editor.selectNone()),
    theme: i =>
      editor.user.updateUserPreferences({
        colorScheme: i % 2 === 0 ? 'dark' : 'light',
      }),
    'move a shape': i =>
      editor.nudgeShapes([editor.getCurrentPageShapes()[3].id], {
        x: i % 2 === 0 ? 10 : -10,
        y: 0,
      }),
  },
});

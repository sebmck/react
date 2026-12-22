// How library-apps.js uses each of the apps next to this file. An app has:
//
//   open(container)   Renders it, and resolves when it shows its content.
//   actions           What someone does in it, by name. Each one runs many times in a
//                     row, and gets how often it ran before. An even and an odd run
//                     together leave the app as it was.

export const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Long enough for the effects, timers and requests of an update.
const SETTLE_MS = 60;

export function find(selector) {
  const element = document.querySelector(selector);
  if (element === null) {
    throw new Error(`There's no ${selector}.`);
  }
  return element;
}

export async function waitFor(selector) {
  for (let i = 0; i < 500; i++) {
    if (document.querySelector(selector) !== null) {
      return;
    }
    await wait(20);
  }
  throw new Error(`${selector} never appeared.`);
}

export function type(selector, value) {
  const field = find(selector);
  // React notices if someone sets the value of a field, unless it's done like this.
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    'value'
  ).set.call(field, value);
  field.dispatchEvent(new Event('input', {bubbles: true}));
}

export function defineApp({open, actions}) {
  window.renderCount = 0;
  window.actionNames = Object.keys(actions);
  window.openApp = async () => {
    const container = document.createElement('div');
    document.body.append(container);
    await open(container);
    await wait(500);
  };
  window.runAction = async (name, from, times) => {
    for (let i = from; i < from + times; i++) {
      const before = window.renderCount;
      await actions[name](i);
      await wait(SETTLE_MS);
      if (window.isCounting && window.renderCount === before) {
        throw new Error(`Nothing rendered in "${name}".`);
      }
    }
  };
  // Without what's different each time, like the ids of useId.
  window.getPage = () =>
    document.body.innerHTML.replace(
      /_r_\w+_|:r\w+:|blob:[^"]+|shape:[\w-]+/g,
      'some-id'
    );
}

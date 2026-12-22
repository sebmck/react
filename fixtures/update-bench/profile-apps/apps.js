'use strict';

// The apps and what someone does in them, for metrics.js and batch.js.

const fs = require('fs');
const path = require('path');
const {bundleWithBuild} = require('../builds');

const click = (selector, more) => ({click: selector, ...more});
const press = (key, focus, more) => ({press: key, focus, ...more});

// What to click or press the even times and the odd times, so that two of them leave the
// app as it was. The names are those of library-apps, which does the same without a mouse
// or keys. `shows` is there once the update is on the page, if that's not the next paint.
const INPUTS = {
  realistic: {
    typing: ['f', 'Backspace'].map(key => press(key, '[name=search]')),
    theme: [click('[data-action=theme]')],
    navigation: ['page-3', 'tasks'].map(page =>
      click(`a[href="/${page}"]`, {shows: `main[data-page="${page}"]`})
    ),
    'checkbox in a card': [click('.steps input')],
  },
  'react-admin': {
    // The list waits until nobody types for half a second.
    'typing a letter': ['P', 'Backspace'].map(key =>
      press(key, 'input[name=q]', {settle: 750})
    ),
    theme: [click('[aria-label="Toggle light/dark mode"]')],
    navigation: [
      click('tbody tr:nth-child(2) a[aria-label="Edit"]', {
        shows: 'input[name=email]',
        settle: 400,
      }),
      click('a[href="#/people"]', {shows: 'tbody tr', settle: 400}),
    ],
    'checkbox in a row': [click('tbody tr:nth-child(3) input[type=checkbox]')],
  },
  antd: {
    typing: ['P', 'Backspace'].map(key => press(key, '#query')),
    // The table is over a part of it, so the mouse can't get there.
    theme: [press('Space', '#dark', {settle: 500})],
    navigation: [
      click('li[data-menu-id$="cards"]', {shows: '.ant-card-extra'}),
      click('li[data-menu-id$="people"]', {shows: 'tbody tr'}),
    ],
    'checkbox in a row': [click('tbody tr:nth-child(5) input[type=checkbox]')],
  },
  tldraw: {
    'choose a tool': ['d', 'v'].map(key => press(key, '.tl-container')),
    'select all': ['ControlOrMeta+a', 'Escape'].map(key =>
      press(key, '.tl-container')
    ),
  },
};

// These have no key or button that's quick to get to, so they have no times. Everything
// else is measured for them too.
const WITHOUT_INPUT = {tldraw: ['theme', 'move a shape']};

// What's there once an app is open.
const CONTENT = {
  realistic: 'main .content > *',
  'react-admin': 'tbody tr',
  antd: 'tbody tr',
  tldraw: '.tl-shape',
};

const APPS = Object.keys(INPUTS);

const getActions = app => [
  ...Object.keys(INPUTS[app]),
  ...(WITHOUT_INPUT[app] ?? []),
];

// `antd` is all of that app, and `antd/theme` one action.
function parseSelected(args) {
  const selected = new Map();
  for (const arg of args.length === 0 ? APPS : args) {
    const [app, action] = arg.split('/');
    if (INPUTS[app] === undefined) {
      throw new Error(`There's no app ${app}: ${APPS.join(', ')}`);
    }
    if (action !== undefined && !getActions(app).includes(action)) {
      throw new Error(`${app} has only: ${getActions(app).join(', ')}`);
    }
    selected.set(
      app,
      action ? [...(selected.get(app) ?? []), action] : getActions(app)
    );
  }
  return selected;
}

const toFileName = (...parts) => parts.join('~').replace(/[^\w.~-]+/g, '-');

// Bundles an app with each build. The scripts stay in the folder of the results, so that
// a machine without the packages can use them too.
async function bundleApp(builds, app, folder, options) {
  fs.mkdirSync(folder, {recursive: true});
  const packages = path.resolve(process.env.PACKAGES ?? '.', 'node_modules');
  if (app === 'tldraw') {
    fs.copyFileSync(
      path.join(packages, 'tldraw/tldraw.css'),
      path.join(folder, 'tldraw.css')
    );
  }
  for (const [version, build] of Object.entries(builds)) {
    const {text} = await bundleWithBuild(build, `src/library-apps/${app}.js`, {
      nodePaths: [packages],
      define: {'process.env': '{}', global: 'window'},
      // Like in an app, where the browser can compile it while it loads.
      format: 'esm',
      ...options,
    });
    fs.writeFileSync(path.join(folder, `${app}-${version}.js`), text);
  }
}

// `a2` is the first build again.
function readApp(folder, app, version) {
  const name = `${app}-${version === 'b' ? 'b' : 'a'}.js`;
  const css = path.join(folder, `${app}.css`);
  return {
    script: fs.readFileSync(path.join(folder, name), 'utf8'),
    css: fs.existsSync(css) ? fs.readFileSync(css, 'utf8') : '',
  };
}

module.exports = {
  INPUTS,
  CONTENT,
  getActions,
  parseSelected,
  toFileName,
  bundleApp,
  readApp,
};

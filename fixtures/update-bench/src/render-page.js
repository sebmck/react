'use strict';

const path = require('path');
const {PassThrough} = require('stream');
const esbuild = require('esbuild');
const {
  createAppState,
  createComponents,
  getRequest,
} = require('./random-hydration-app');

// Puts the server renderer and its React into a single script, because it needs
// the React of its own build.
async function loadServer(folder) {
  const result = await esbuild.build({
    stdin: {
      contents: `module.exports = {
        React: require('react'),
        ReactDOM: require('react-dom'),
        ReactDOMServer: require('react-dom/server.node'),
      };`,
      resolveDir: folder,
    },
    alias: {
      react: path.join(folder, 'react'),
      'react-dom': path.join(folder, 'react-dom'),
    },
    define: {'process.env.NODE_ENV': '"production"'},
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  new Function('module', 'require', result.outputFiles[0].text)(
    module,
    require
  );
  return module.exports;
}

async function waitForServer() {
  // Its work and its output are each scheduled with setImmediate.
  for (let i = 0; i < 4; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

// Renders the app to HTML once. Both builds hydrate the same HTML, in the same
// pieces: `shell` is there first, and each of `laterHTML` comes when some more
// data was there on the server.
async function renderPage({React, ReactDOM, ReactDOMServer}, tree, random) {
  const hasSuspenseList = Boolean(
    React.SuspenseList || React.unstable_SuspenseList
  );
  const app = createAppState(true);
  app.hasSuspenseList = hasSuspenseList;
  const App = createComponents({React, ReactDOM}, app);
  const output = new PassThrough();
  let html = '';
  output.setEncoding('utf8');
  output.on('data', text => {
    html += text;
  });

  await new Promise((resolve, reject) => {
    const stream = ReactDOMServer.renderToPipeableStream(
      React.createElement(App, {tree, value: 0}),
      {
        onShellReady() {
          stream.pipe(output);
          resolve();
        },
        onShellError: reject,
        // The client reports these.
        onError() {},
      }
    );
  });
  await waitForServer();
  const shell = html;

  const laterHTML = [];
  while (true) {
    const waiting = [...app.requests.keys()].filter(
      id => !getRequest(app, id).isDone
    );
    if (waiting.length === 0) {
      break;
    }
    html = '';
    getRequest(app, waiting[random(waiting.length)]).resolve();
    await waitForServer();
    if (html !== '') {
      laterHTML.push(html);
    }
  }
  return {shell, laterHTML, lateOnClient: app.lateOnClient, hasSuspenseList};
}

// The same for any app. `createElement` gets a function for its data. The first part is what
// the page starts with, and each of the others comes when some more data is there.
async function renderToParts({renderToPipeableStream}, createElement, random) {
  const requests = new Map();
  const load = name => {
    let request = requests.get(name);
    if (request === undefined) {
      request = {};
      request.promise = new Promise(resolve => (request.resolve = resolve));
      requests.set(name, request);
    }
    return request.promise;
  };
  const output = new PassThrough();
  let html = '';
  output.setEncoding('utf8');
  output.on('data', text => {
    html += text;
  });
  let shellError = null;
  const stream = renderToPipeableStream(createElement(load), {
    onShellReady() {
      stream.pipe(output);
    },
    onShellError(error) {
      shellError = error;
    },
    // The client reports these.
    onError() {},
  });
  const parts = [];
  const done = new Set();
  while (true) {
    await waitForServer();
    if (shellError !== null) {
      throw shellError;
    }
    if (html !== '') {
      parts.push(html);
      html = '';
    }
    const waiting = [...requests.keys()].filter(name => !done.has(name));
    if (waiting.length === 0) {
      return parts;
    }
    const name = waiting[random(waiting.length)];
    done.add(name);
    requests.get(name).resolve();
  }
}

module.exports = {loadServer, renderPage, renderToParts};

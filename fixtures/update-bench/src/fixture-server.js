'use strict';

// Serves one fixture with one build, in its own process, so that each build has
// its own React on the server. Only check-fixtures.js starts this, with:
//
// - folder: what the browser can load
// - renderFile: renders the page on the server. Without it, there's an
//   index.html in the folder.
// - scriptDelay: how many ms the browser has to wait for a script

const fs = require('fs');
const http = require('http');
const path = require('path');

const CONTENT_TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml',
};

const {folder, renderFile, scriptDelay} = JSON.parse(process.argv[2]);

let renderOnServer = null;
if (renderFile !== undefined) {
  const exports = require(renderFile);
  renderOnServer = exports.default || exports;
}

function sendFile(file, response) {
  response.setHeader(
    'Content-Type',
    CONTENT_TYPES[path.extname(file)] || 'application/octet-stream'
  );
  response.end(fs.readFileSync(file));
}

const server = http.createServer((request, response) => {
  const {pathname} = new URL(request.url, 'http://localhost');
  const file = path.join(folder, pathname);
  if (pathname !== '/' && fs.existsSync(file) && fs.statSync(file).isFile()) {
    const delay = pathname.endsWith('.js') ? scriptDelay : 0;
    setTimeout(() => sendFile(file, response), delay);
  } else if (path.extname(pathname) !== '') {
    response.statusCode = 404;
    response.end();
  } else if (renderOnServer !== null) {
    // The fixtures expect a response from Express.
    response.send = body => response.end(body);
    renderOnServer(request.url, response);
  } else {
    // The fixture picks what to show by the path.
    sendFile(path.join(folder, 'index.html'), response);
  }
});

// The system picks a free port.
server.listen(0, () => process.send({port: server.address().port}));

// Don't stay behind if check-fixtures.js was stopped.
process.on('disconnect', () => process.exit());

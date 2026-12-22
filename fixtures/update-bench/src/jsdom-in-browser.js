'use strict';

// compare-apps.js makes a new document with jsdom for each app. In a browser, each app
// gets a new page instead, so this only has to fill it.
class JSDOM {
  constructor(html) {
    document.body.innerHTML = html.replace(/^.*<body>|<\/body>$/g, '');
    this.window = window;
    // The page closes with its context.
    window.close = () => {};
  }
}

const {port1, port2} = new MessageChannel();
const callbacks = [];
port1.onmessage = () => callbacks.shift()();
window.setImmediate = callback => {
  callbacks.push(callback);
  port2.postMessage(null);
};

module.exports = {JSDOM};

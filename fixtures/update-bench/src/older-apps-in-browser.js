'use strict';

// Runs one of the apps of searches/older-apps.js in the page that this is in.

const {createRandom} = require('./compare-runs');
const {createWidgets} = require('./older-apps-widgets');
const {runApp} = require('../searches/page');
const {runOlderApp} = require('../searches/older-apps');

function runInPage(code, seed, isDevelopment) {
  const search = {
    run(page, random) {
      const {log} = page;
      // `yarn search older-apps` compares what's called.
      page.log = () => {};
      page.rendered = name => page.Scheduler.log(name);
      return runOlderApp(page, random, false, moveNode =>
        createWidgets(page, random, log, moveNode)
      );
    },
  };
  return runApp(search, {createReact: new Function(code)}, createRandom(seed), {
    isDevelopment,
    isDocument: false,
    neverPauses: true,
  });
}

module.exports = {runInPage};

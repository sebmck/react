'use strict';

// What find-slow.js puts into a page to count the instructions of an app.

const {installClock, startApp} = require('./run-slow-app');

const clock = installClock(() => Scheduler.unstable_now());
const Scheduler = require('scheduler');
const React = require('react');
const ReactDOM = require('react-dom');
const ReactDOMClient = require('react-dom/client');

const {port1, port2} = new MessageChannel();
let callback = null;
port1.onmessage = () => callback();
const scheduleTask = newCallback => {
  callback = newCallback;
  port2.postMessage(null);
};

let doLastStep;
window.start = async (app, html) => {
  const instance = {React, ReactDOM, ReactDOMClient, Scheduler};
  const doStep = startApp(instance, app, {
    window,
    clock,
    scheduleTask,
    html,
    onRecoverableError() {},
  });
  for (const step of app.steps) {
    await doStep(step);
  }
  doLastStep = () => doStep(app.steps[app.steps.length - 1]);
};
window.repeat = async times => {
  for (let i = 0; i < times; i++) {
    await doLastStep();
  }
};

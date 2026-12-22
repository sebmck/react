'use strict';

// What Babel and TypeScript make of `import React from 'react'`.
Object.defineProperty(exports, '__esModule', {value: true});
function interopRequireDefault(module) {
  return module && module.__esModule ? module : {default: module};
}
const React = interopRequireDefault(require('react'));
const {Context} = require('commonjs-library');

class LibraryClass extends React.default.Component {
  render() {
    return React.default.createElement('b', null, 'class ' + this.context);
  }
}
LibraryClass.contextType = Context;

exports.React = React.default;
exports.LibraryClass = LibraryClass;

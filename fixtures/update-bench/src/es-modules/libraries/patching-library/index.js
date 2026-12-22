'use strict';

// Tools do this to see every element, or to change them.
const React = require('react');
const createElement = React.createElement;

exports.types = [];
React.createElement = function (type) {
  exports.types.push(type);
  return createElement.apply(this, arguments);
};

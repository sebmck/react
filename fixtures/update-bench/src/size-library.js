'use strict';

// Many libraries on npm still import React like this. A bundler then can't tell which
// parts of it they use.
const React = require('react');

exports.useToggle = () => React.useReducer(value => !value, false);

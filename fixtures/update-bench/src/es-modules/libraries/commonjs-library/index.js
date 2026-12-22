'use strict';

const React = require('react');
const {jsx} = require('react/jsx-runtime');
const {createPortal} = require('react-dom');
const compilerRuntime = require('react/compiler-runtime');

exports.React = React;
exports.compilerRuntime = compilerRuntime;
exports.Context = React.createContext('missing');
exports.useLibrary = () => {
  const [state] = React.useState('state');
  return state + ' ' + React.useContext(exports.Context);
};
exports.Portal = ({to, children}) => createPortal(jsx('i', {children}), to);

// These names don't exist anymore. This library works until it uses them.
import {
  createFactory,
  PropTypes,
  useState,
  // Only canary or experimental versions had these.
  experimental_useEffectEvent,
  unstable_addTransitionType,
} from 'react';
import {findDOMNode, render} from 'react-dom';

export const missing = [
  createFactory,
  PropTypes,
  experimental_useEffectEvent,
  unstable_addTransitionType,
  findDOMNode,
  render,
];
export const existing = useState;

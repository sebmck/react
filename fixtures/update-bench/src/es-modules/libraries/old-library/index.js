// These names don't exist anymore. This library works until it uses them.
import {createFactory, PropTypes, useState} from 'react';
import {findDOMNode, render} from 'react-dom';

export const missing = [createFactory, PropTypes, findDOMNode, render];
export const existing = useState;

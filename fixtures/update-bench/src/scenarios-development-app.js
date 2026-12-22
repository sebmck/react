// The same as scenarios-app.js, with what a bundler adds for Fast Refresh. Its
// runtime has to be there before React starts.

import './scenarios-refresh';
import './scenarios-app';
import {cloneElement} from 'react';
import {performReactRefresh, register} from 'react-refresh/runtime';
import {Badge} from './realistic-components';

register(Badge, 'Badge');

// What happens after someone saves a file: there's a new version of the component, and
// it replaces the one on the page. The state stays.
window.editBadge = number => {
  register(function EditedBadge(props) {
    return cloneElement(Badge(props), {'data-edited': number});
  }, 'Badge');
  performReactRefresh();
};

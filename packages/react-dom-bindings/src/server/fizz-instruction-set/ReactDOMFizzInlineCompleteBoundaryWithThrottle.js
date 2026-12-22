/* eslint-disable dot-notation */
import {
  createThrottledCompleteBoundary,
  revealThrottledBoundaries,
  scheduleFrame,
} from './ReactDOMFizzInstructionSetShared';

window['$RQ'] = scheduleFrame;
window['$RV'] = revealThrottledBoundaries;
window['$RC'] = createThrottledCompleteBoundary();

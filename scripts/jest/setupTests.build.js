'use strict';

jest.mock('scheduler', () => jest.requireActual('scheduler/unstable_mock'));

global.__unmockReact = () => jest.unmock('react');

// Tests can't turn this off in a build. See isDeep in the reconciler.
global.isFlatRun = process.env.FLAT !== '0';

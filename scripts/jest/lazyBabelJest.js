'use strict';

// Jest loads all transformers in each process. This only loads Babel once there's a
// file for it, because few tests need one.
module.exports = {
  createTransformer(options) {
    let transformer;
    const getTransformer = () => {
      if (transformer === undefined) {
        transformer = require('babel-jest').createTransformer(options);
      }
      return transformer;
    };
    return {
      canInstrument: true,
      getCacheKey: (...args) => getTransformer().getCacheKey(...args),
      process: (...args) => getTransformer().process(...args),
    };
  },
};

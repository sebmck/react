'use strict';

const fs = require('fs');
const path = require('path');

const IMPLEMENTATION = 'ReactFiberHydration.js';
const START = 'function createHydrationImplementation(';

// An app that never hydrates doesn't have the code for it, but it has every call to it
// with its name, and minifiers don't shorten the names of properties. Nothing else uses
// these, so the ES modules have short names instead.
module.exports = function shortenHydrationNames() {
  const source = fs.readFileSync(
    path.join(
      __dirname,
      '../../../packages/react-reconciler/src',
      IMPLEMENTATION
    ),
    'utf8'
  );
  const names = [
    ...source.slice(source.indexOf(START)).matchAll(/^ {4}(\w+),$/gm),
  ].map(([, name]) => name);
  return {
    name: 'shorten-hydration-names',
    transform(code, id) {
      if (path.basename(id) === IMPLEMENTATION) {
        const missing = new Set(names);
        code = code.replace(
          /^( {4})(\w+)(,?)$/gm,
          (line, space, name, comma) =>
            missing.delete(name)
              ? `${space}h${names.indexOf(name)}: ${name}${comma}`
              : line
        );
        if (missing.size > 0) {
          throw new Error(`Couldn't rename ${[...missing].join(', ')}.`);
        }
        return code;
      }
      return code.replace(/\bhydration\.(\w+)/g, (_, name) => {
        if (!names.includes(name)) {
          throw new Error(`${name} isn't in ${IMPLEMENTATION}.`);
        }
        return `hydration.h${names.indexOf(name)}`;
      });
    },
  };
};

'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Minifiers shorten the names of variables, but not those of properties, because they
// can't know who else reads them. We do: most fields of a fiber, a root or a hook are only
// read by the bundle that they're in. So the production builds give those short names.
//
// A field gets one if a type of the reconciler declares it, and nobody else could mean the
// same name. These keep theirs:
//
// - what browsers and JavaScript have,
// - what's in a package that shares objects with the reconciler, such as `react`,
// - what's in a string, because it can be read with that,
// - what starts with an underscore, because React adds those to objects of others.
//
// internal-fields-check.js finds out if that's wrong for a field.

const fs = require('fs');
const path = require('path');
const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const hermes = require('hermes-parser');
const checkInternalFields = require('./internal-fields-check');
const shortNames = require('../shortFieldNames.json');

const PACKAGES = path.join(__dirname, '../../../packages');

const OTHER_SOURCES = [
  'react/src',
  'react-client/src',
  'react-dom/src',
  'react-dom-bindings/src/shared',
  'react-dom-bindings/src/events/ReactSyntheticEventType.js',
  'react-is/src',
  'scheduler/src',
  'shared',
  'use-sync-external-store/src',
];

// These are only in types of browsers for things that the bundle never touches.
const NOT_OF_BROWSER = ['child', 'dependencies', 'flags', 'index', 'return', 'tag'];

const IS_FOR_OTHER_RENDERERS = /\.(fb|native|custom|noop|test|art|markup|fabric)\.js$/;

function getSourceFiles(entry) {
  const location = path.join(PACKAGES, entry);
  if (location.endsWith('.js')) {
    return [location];
  }
  return fs
    .readdirSync(location, {recursive: true})
    .filter(
      file =>
        file.endsWith('.js') &&
        !file.includes('__tests__') &&
        !IS_FOR_OTHER_RENDERERS.test(file)
    )
    .sort()
    .map(file => path.join(location, file));
}

function visit(node, callback) {
  if (Array.isArray(node)) {
    for (const child of node) {
      visit(child, callback);
    }
  } else if (node !== null && typeof node === 'object') {
    if (typeof node.type === 'string') {
      callback(node);
    }
    for (const key in node) {
      if (key !== 'parent' && key !== 'loc' && key !== 'range') {
        visit(node[key], callback);
      }
    }
  }
}

function visitSource(entry, callback) {
  for (const file of getSourceFiles(entry)) {
    const code = fs.readFileSync(file, 'utf8');
    visit(hermes.parse(code, {flow: 'all', sourceType: 'module'}), callback);
  }
}

function getKey({key, computed}) {
  return computed ? null : (key.name ?? key.value);
}

// All fields of all types in the reconciler.
function getDeclaredFields() {
  const names = new Set();
  visitSource('react-reconciler/src', node => {
    if (node.type === 'TypeAlias') {
      visit(node.right, ({type, ...property}) => {
        if (type === 'ObjectTypeProperty') {
          names.add(getKey(property));
        }
      });
    }
  });
  return names;
}

function getNamesOfOthers() {
  const names = new Set();
  for (const entry of OTHER_SOURCES) {
    visitSource(entry, node => {
      switch (node.type) {
        case 'MemberExpression':
          if (!node.computed) {
            names.add(node.property.name);
          }
          break;
        case 'Property':
        case 'PropertyDefinition':
        case 'MethodDefinition':
        case 'ObjectTypeProperty':
          names.add(getKey(node));
          break;
      }
    });
  }
  const libraries = path.dirname(require.resolve('typescript'));
  const browserNames = new Set();
  for (const file of fs.readdirSync(libraries)) {
    if (/^lib\.(dom|es).*\.d\.ts$/.test(file)) {
      const code = fs.readFileSync(path.join(libraries, file), 'utf8');
      for (const [, name] of code.matchAll(
        /^\s+(?:readonly |get |set )?([a-zA-Z_$]\w*)\??\s*[(:<]/gm
      )) {
        browserNames.add(name);
      }
    }
  }
  for (const name of NOT_OF_BROWSER) {
    browserNames.delete(name);
    names.delete(name);
  }
  return new Set([...names, ...browserNames]);
}

let internalFields = null;

// Everything that may be shortened, if a bundle doesn't have it in a string.
function getInternalFields() {
  if (internalFields === null) {
    const namesOfOthers = getNamesOfOthers();
    internalFields = new Set(
      [...getDeclaredFields()].filter(
        name =>
          name !== null && !name.startsWith('_') && !namesOfOthers.has(name)
      )
    );
  }
  return internalFields;
}

// Finds the names of all properties in a bundle, and where they are.
function findFields(code) {
  const fields = [];
  const strings = new Set();
  const addKey = ({node}) => {
    if (!node.computed && node.key.type === 'Identifier') {
      const {name, start, end} = node.key;
      fields.push({name, start, end, isShorthand: node.shorthand === true});
    }
  };
  traverse(parse(code, {sourceType: 'unambiguous'}), {
    MemberExpression({node: {computed, property}}) {
      if (!computed) {
        const {name, start, end} = property;
        fields.push({name, start, end, isShorthand: false});
      }
    },
    ObjectProperty: addKey,
    ObjectMethod: addKey,
    ClassMethod: addKey,
    ClassProperty: addKey,
    StringLiteral({node}) {
      strings.add(node.value);
    },
  });
  fields.sort((a, b) => a.start - b.start);
  return {fields, strings};
}

const FIRST_CHARACTERS = 'etnoraislcudpmhgfvybwxkSTREAPICDLMOFNUHBGVWzjqXKYZQJ$_';

function* getFreeNames(taken) {
  for (const character of FIRST_CHARACTERS) {
    if (!taken.has(character)) {
      yield character;
    }
  }
  for (const first of FIRST_CHARACTERS) {
    for (const second of FIRST_CHARACTERS) {
      if (!taken.has(first + second)) {
        yield first + second;
      }
    }
  }
}

// The names in the file were found by trying many, for what compresses best. Fields that
// aren't in it get those that are left, the most frequent ones first.
function chooseNames({fields, strings}) {
  const internal = getInternalFields();
  const counts = new Map();
  for (const {name} of fields) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const isInternal = name =>
    (internal.has(name) || /^h\d+$/.test(name)) && !strings.has(name);
  const taken = new Set([...counts.keys()].filter(name => !isInternal(name)));
  const names = new Map();
  const missing = [];
  for (const name of [...counts.keys()].filter(isInternal)) {
    const shortName = shortNames[name];
    if (shortName !== undefined && !taken.has(shortName)) {
      names.set(name, shortName);
      taken.add(shortName);
    } else {
      missing.push(name);
    }
  }
  missing.sort((a, b) => counts.get(b) - counts.get(a) || (a < b ? -1 : 1));
  const freeNames = getFreeNames(taken);
  for (const name of missing) {
    names.set(name, freeNames.next().value);
  }
  return names;
}

function renameFields(code, {fields}, names) {
  let result = '';
  let position = 0;
  for (const {name, start, end, isShorthand} of fields) {
    const shortName = names.get(name);
    if (shortName !== undefined) {
      result +=
        code.slice(position, start) +
        shortName +
        (isShorthand ? `: ${name}` : '');
      position = end;
    }
  }
  return result + code.slice(position);
}

function shortenInternalFields() {
  return {
    name: 'shorten-internal-fields',
    renderChunk(code) {
      const found = findFields(code);
      const names = chooseNames(found);
      const {CHECK_INTERNAL_FIELDS} = process.env;
      return {
        code: CHECK_INTERNAL_FIELDS
          ? checkInternalFields(code, names, CHECK_INTERNAL_FIELDS)
          : renameFields(code, found, names),
      };
    },
  };
}

module.exports = {
  shortenInternalFields,
  findFields,
  chooseNames,
  renameFields,
};

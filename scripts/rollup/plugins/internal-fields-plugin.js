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
// - what the bundle never reads, because then it's there for someone else,
// - what DevTools read, and libraries that many people use,
// - what starts with an underscore, because React adds those to objects of others.
//
// internal-fields-check.js finds out if that's wrong for a field.
//
// The short names are in shortFieldNames.json, so that every bundle has the same ones, and
// DevTools can know them. A field that's missing there keeps its name.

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
const NOT_OF_BROWSER = [
  'child',
  'dependencies',
  'flags',
  'index',
  'return',
  'tag',
];

// react-three-fiber and react-konva read these in production, with a library called its-fine,
// to give context to what they render. Without that, their apps would break.
const READ_BY_LIBRARIES = [
  'alternate',
  'child',
  'elementType',
  'memoizedState',
  'return',
  'sibling',
  'stateNode',
  'tag',
];

// DevTools read these of what a production build gives them. For the other fields that they
// need, they look into shortFieldNames.json.
const READ_BY_DEVTOOLS = [
  'dehydrated',
  'firstContext',
  'isDehydrated',
  'isInitial',
  'memoizedValue',
  'passiveEffectDuration',
  'renderId',
];

// These names have to stay on the objects. In an ES module, a bundler can
// still shorten a constant that holds the name. Only do this for fields that
// occur often enough to save space even after gzip.
const FREQUENT_FIELDS = ['memoizedState', 'stateNode', 'alternate'];

const IS_FOR_OTHER_RENDERERS =
  /\.(fb|native|custom|noop|test|art|markup|fabric)\.js$/;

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
  return new Set([
    ...names,
    ...browserNames,
    ...READ_BY_LIBRARIES,
    ...READ_BY_DEVTOOLS,
  ]);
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

// Finds the names of all properties in a bundle, where they are, and which ones it reads.
function findFields(code) {
  const fields = [];
  const strings = new Set();
  const read = new Set();
  const addKey = ({node, parent}) => {
    if (!node.computed && node.key.type === 'Identifier') {
      const {name, start, end} = node.key;
      fields.push({name, start, end, isShorthand: node.shorthand === true});
      if (parent.type === 'ObjectPattern') {
        read.add(name);
      }
    }
  };
  traverse(parse(code, {sourceType: 'unambiguous'}), {
    MemberExpression({node, parent}) {
      if (!node.computed) {
        const {name, start, end} = node.property;
        fields.push({name, start, end, isShorthand: false, isAccess: true});
        const isOnlyWritten =
          parent.type === 'AssignmentExpression' &&
          parent.left === node &&
          parent.operator === '=';
        if (!isOnlyWritten) {
          read.add(name);
        }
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
  return {fields, strings, read};
}

// If a bundle never reads a field, it's there for someone else.
function findInternalFields({fields, strings, read}) {
  const internal = getInternalFields();
  return new Set(
    fields
      .map(({name}) => name)
      .filter(
        name => internal.has(name) && read.has(name) && !strings.has(name)
      )
  );
}

function checkNames(found) {
  const internal = findInternalFields(found);
  const names = new Set(found.fields.map(({name}) => name));
  for (const [name, shortName] of Object.entries(shortNames)) {
    if (names.has(name) && !internal.has(name)) {
      throw new Error(
        `The field ${name} can't have a short name anymore, because others could ` +
          'read it. Remove it from scripts/rollup/shortFieldNames.json.'
      );
    }
    if (names.has(name) && names.has(shortName)) {
      throw new Error(
        `The short name ${shortName} of ${name} is also the name of another field. ` +
          'Change it in scripts/rollup/shortFieldNames.json.'
      );
    }
  }
}

function renameFields(code, {fields}, names, useConstants = false) {
  const constants = new Map();
  if (useConstants) {
    for (const name of FREQUENT_FIELDS) {
      const binding = 'field$' + name;
      // A local with the same name would hide the constant.
      if (!code.includes(binding)) {
        constants.set(name, binding);
      }
    }
  }
  const used = new Set();
  let result = '';
  let position = 0;
  for (const {name, start, end, isShorthand, isAccess} of fields) {
    const shortName = names.get(name);
    if (shortName !== undefined) {
      result +=
        code.slice(position, start) +
        shortName +
        (isShorthand ? `: ${name}` : '');
      position = end;
    } else if (isAccess && constants.has(name) && code[start - 1] === '.') {
      used.add(name);
      result +=
        code.slice(position, start - 1) + '[' + constants.get(name) + ']';
      position = end;
    }
  }
  if (used.size > 0) {
    const declarations = Array.from(
      used,
      name => constants.get(name) + ' = ' + JSON.stringify(name)
    );
    result = 'const ' + declarations.join(', ') + ';\n' + result;
  }
  return result + code.slice(position);
}

function shortenInternalFields(useConstants) {
  const names = new Map(Object.entries(shortNames));
  return {
    name: 'shorten-internal-fields',
    renderChunk(code) {
      const found = findFields(code);
      checkNames(found);
      const {CHECK_INTERNAL_FIELDS} = process.env;
      return {
        code: CHECK_INTERNAL_FIELDS
          ? checkInternalFields(code, names, CHECK_INTERNAL_FIELDS)
          : renameFields(code, found, names, useConstants),
      };
    },
  };
}

module.exports = {
  shortenInternalFields,
  findFields,
  findInternalFields,
  renameFields,
};

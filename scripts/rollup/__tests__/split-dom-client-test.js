/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const {parse} = require('@babel/parser');
const {splitDOMClient} = require('../plugins/split-dom-client');

describe('splitting the DOM client', () => {
  it('moves a whole chain of helpers and keeps the public exports on the client', () => {
    const {client, helpers} = splitDOMClient(
      `
        import {read} from 'other';
        var mount = (function(node) { return getName(node); });
        const field = 'name';
        function getName(node) { return node[field]; }
        function root() { return mount(read()); }
        export {root as createRoot};
      `,
      './helpers.js'
    );
    const {body} = parse(client, {sourceType: 'module'}).program;
    const dependency = body.find(
      node =>
        node.type === 'ImportDeclaration' &&
        node.source.value === './helpers.js'
    );
    expect(dependency.specifiers.map(spec => spec.local.name)).toEqual([
      'mount',
    ]);
    expect(client).toContain("import {read} from 'other'");
    expect(client).toContain('function root()');
    expect(client).toContain('export {root as createRoot}');
    expect(client).not.toContain('function getName(');
    expect(helpers).toContain('var mount = (function(node)');
    expect(helpers).toContain("const field = 'name'");
    expect(helpers).toContain('function getName(');
    expect(helpers).not.toContain('createRoot');
    expect(helpers).not.toContain('read');
    const exported = parse(helpers, {sourceType: 'module'})
      .program.body.filter(node => node.type === 'ExportNamedDeclaration')
      .flatMap(node => node.specifiers.map(spec => spec.exported.name));
    expect(exported).toEqual(['mount']);
  });

  it('keeps a re-exported helper accessible through its public name', () => {
    const {client, helpers} = splitDOMClient(
      `/* @license React */
        function makeRoot(node) { return node; }
        export {makeRoot as createRoot};
      `,
      './helpers.js'
    );
    expect(client).toContain('/* @license React */');
    expect(helpers).toContain('/* @license React */');
    expect(client).toContain('export {makeRoot as createRoot}');
    expect(client).not.toContain('function makeRoot(');
    expect(helpers).toContain('function makeRoot(');
    expect(helpers).not.toContain('createRoot');
    // Parsing the client also checks that the local export exists.
    parse(client, {sourceType: 'module'});
  });

  it('keeps readers and writers of client state and their callers together', () => {
    const result = splitDOMClient(
      `
        let current = null;
        function get() { return current; }
        function set(value) { current = value; }
        function read() { return get(); }
        function write(value) { set(value); }
        export {read, write};
      `,
      './helpers.js'
    );
    expect(result).toBe(null);
  });

  it('keeps reassigned function bindings and their callers in the client', () => {
    const result = splitDOMClient(
      `
        function render() { return null; }
        function run() { return render(); }
        function replace(next) { render = next; }
        export {run, replace};
      `,
      './helpers.js'
    );
    expect(result).toBe(null);
  });

  it('distinguishes a parameter from the client binding that it shadows', () => {
    const {client, helpers} = splitDOMClient(
      `
        let state = 0;
        function double(state) { return state * 2; }
        function next() { return double(state++); }
        export {next};
      `,
      './helpers.js'
    );
    expect(helpers).toContain('function double(state)');
    expect(client).toContain('function next()');
  });

  it('moves self-contained cycles and leaves cycles that depend on an import', () => {
    const {client, helpers} = splitDOMClient(
      `
        import {limit} from 'other';
        function even(n) { return n === 0 || odd(n - 1); }
        function odd(n) { return n !== 0 && even(n - 1); }
        function first(n) { return second(n); }
        function second(n) { return n > limit ? first(n - 1) : even(n); }
        export {first};
      `,
      './helpers.js'
    );
    expect(helpers).toContain('function even(');
    expect(helpers).toContain('function odd(');
    expect(client).toContain('function first(');
    expect(client).toContain('function second(');
  });

  it('does not hoist the initialization of a later function expression', () => {
    const result = splitDOMClient(
      `
        const before = read();
        var later = (function() { return 1; });
        function read() { return later; }
        export {before, read};
      `,
      './helpers.js'
    );
    expect(result).toBe(null);
  });

  it('keeps code that depends on its original module or scope in one file', () => {
    ['import.meta.url', 'eval(name)'].forEach(expression => {
      expect(
        splitDOMClient(
          `function read(name) { return ${expression}; } export {read};`,
          './helpers.js'
        )
      ).toBe(null);
    });
  });
});

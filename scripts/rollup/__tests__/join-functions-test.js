/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

/* eslint-disable no-new-func */

const {joinFunctionsIn} = require('../plugins/join-functions-plugin');

// Joins all functions that can be joined.
function join(code, maxAddedCharacters = Infinity) {
  const names = Array.from(
    code.matchAll(/^function (\w+)/gm),
    ([, name]) => name
  );
  const calls = {};
  // Only calls that are there count, and these functions only call those after them.
  names.forEach((name, i) => {
    calls[name] = names.slice(i + 1);
  });
  return joinFunctionsIn(
    code,
    {everyUpdate: calls, someUpdates: {}},
    maxAddedCharacters
  );
}

function run(code) {
  return new Function(`
    const events = [];
    const log = value => {
      if (events.length > 2000) throw new Error('Too long');
      // Texts could get very long, because programs add them to each other.
      events.push(typeof value === 'string' ? value.length % 1000 : value);
      return typeof value === 'string' ? value.slice(0, 20) : value;
    };
    let state = 1;
    let other = 2;
    ${code}
    const results = [];
    for (const [a, b] of [[0, 1], [3, 0], [-2, 5]]) {
      try {
        results.push(main(a, b));
      } catch (error) {
        results.push('threw ' + error.message);
      }
    }
    return JSON.stringify([results, events, state, other]);
  `)();
}

function expectSameResult(code, maxAddedCharacters) {
  const joined = join(code, maxAddedCharacters);
  const result = run(joined);
  const expected = run(code);
  if (result !== expected) {
    throw new Error(`${code}\n\nbecame\n\n${joined}\n\n${expected}\n${result}`);
  }
  return joined;
}

const countCalls = (code, name) =>
  code.split(`${name}(`).length -
  1 -
  (code.includes(`function ${name}(`) ? 1 : 0);

describe('joining functions', () => {
  it('replaces calls in every place where that keeps the order', () => {
    const joined = expectSameResult(`
function main(a, b) {
  let result = log(a) + get(b);
  if (get(1) > 1 && log('and') && get(2)) result += 1;
  result = get(3) || log('or');
  const chosen = a > 0 ? get(4) : log('else');
  switch (get(a)) {
    case 1:
      get(5);
      break;
    default:
      result += 1;
  }
  log([1, 2].concat(log(6), chosen).length);
  state = log(7) - get(8);
  return -get(result);
}
function get(value) {
  log('get');
  if (value > 2) return value * state++;
  for (let i = 0; i < 3; i++) {
    if (i === value) return i;
  }
  return value;
}`);
    expect(countCalls(joined, 'get')).toBe(0);
  });

  it('evaluates each argument once, also if it is not used', () => {
    const joined = expectSameResult(`
function main(a, b) {
  return twice(log(a)) + second(log(1), log(2), log(3)) + first();
}
function twice(value) {
  return value + value;
}
function second(unused, value) {
  return value;
}
function first(missing) {
  return missing === undefined ? 1 : 2;
}`);
    expect(countCalls(joined, 'twice')).toBe(0);
    expect(countCalls(joined, 'second')).toBe(0);
  });

  it('keeps the value of an argument if the function changes where it came from', () => {
    expectSameResult(`
function main(a, b) {
  change(state, a);
  return change(a, state) + state;
}
function change(before, value) {
  state = value + 10;
  before += state;
  return before;
}`);
  });

  it('does not mix up variables with the same name', () => {
    expectSameResult(`
function main(value, other) {
  const lanes = value + 1;
  {
    const state = 5;
    log(read(lanes) + state);
  }
  // This moves in front of what read() does, which means the other variable with that name.
  return (other || 1) - read(other);
}
function read(rest) {
  const lanes = rest * 2;
  const value = {rest, lanes, state};
  return value.rest + value.lanes + value.state + other;
}`);
  });

  it('leaves functions alone that are more than statements', () => {
    const code = `
function main(a, b) {
  return keepsVariable(a)() + usesArguments(a, b) + usesThis.call({a}) + rare(a);
}
function keepsVariable(value) {
  return () => value;
}
function usesArguments() {
  return arguments.length;
}
function usesThis() {
  return this.a;
}
/** @noinline */
function rare(value) {
  return value;
}`;
    const joined = expectSameResult(code);
    for (const name of ['keepsVariable', 'usesArguments', 'rare']) {
      expect(countCalls(joined, name)).toBe(1);
    }
  });

  it('leaves recursive functions alone', () => {
    const code = `
function even(n) {
  return n === 0 ? true : odd(n - 1);
}
function odd(n) {
  return n === 0 ? false : even(n - 1);
}`;
    const joined = joinFunctionsIn(
      code,
      {everyUpdate: {even: ['odd'], odd: ['even']}, someUpdates: {}},
      Infinity
    );
    expect(countCalls(joined, 'even')).toBe(1);
    expect(countCalls(joined, 'odd')).toBe(1);
  });

  it('ignores names that do not exist anymore', () => {
    const joined = joinFunctionsIn(
      'function a() {\n  return b();\n}\nfunction b() {\n  return 1;\n}',
      {everyUpdate: {a: ['gone', 'b'], gone: ['b']}, someUpdates: {old: ['a']}},
      Infinity
    );
    expect(countCalls(joined, 'b')).toBe(0);
  });

  it('does not change what random functions do', () => {
    const programs = Number(process.env.PROGRAMS || 300);
    const first = Number(process.env.FIRST_PROGRAM || 1);
    for (let seed = first; seed < first + programs; seed++) {
      expectSameResult(createProgram(seed), 1500);
    }
  });
});

// Functions that call those after them, with everything that joining has to handle.
function createProgram(seed) {
  let random = seed * 7919 + 17;
  const next = count => {
    random = (Math.imul(random, 1103515245) + 12345) & 0x7fffffff;
    return (random >> 8) % count;
  };
  const pick = list => list[next(list.length)];
  const count = 3 + next(4);
  const functions = [];
  for (let index = 0; index < count; index++) {
    let labels = 0;
    // Few names, so that many of them are the same.
    const names = ['a', 'b', 'c', 'd', 'e'];
    const params = index === 0 ? ['a', 'b'] : names.slice(0, next(4));

    const value = (scope, depth) => {
      const simple = () =>
        pick(scope.concat(scope, 'state', 'other', String(next(4))));
      if (depth > 2) {
        return simple();
      }
      const inner = () => value(scope, depth + 1);
      const callee = index + 1 + next(count);
      const call = () =>
        callee < count
          ? `f${callee}(${Array.from({length: next(4)}, inner).join(', ')})`
          : `log(${inner()})`;
      switch (next(14)) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4:
          return call();
        case 5:
          return `(${inner()} ${pick(['-', '&', '<', '===', '!=='])} ${inner()})`;
        case 6:
          return `(${inner()} ${pick(['&&', '||', '??'])} ${inner()})`;
        case 7:
          return `(${inner()} ? ${inner()} : ${inner()})`;
        case 8:
          return `${pick(['!', '- ', '~', 'typeof '])}${inner()}`;
        case 9:
          return `log(${inner()})`;
        case 10: {
          const name = pick([...scope, 'x']);
          return name === 'x'
            ? `({x: ${inner()}}).x`
            : `({${name}, x: 1}).${name}`;
        }
        case 11:
          return `[${inner()}, ${inner()}].length`;
        default:
          return simple();
      }
    };

    const block = (scope, depth, inLoop) => {
      // What's declared here, but only what comes after can use it.
      const own = [];
      let visible = scope;
      const statements = [];
      for (let i = 0, length = 1 + next(4); i < length; i++) {
        const statement = () => {
          const v = () => value(visible, 0);
          const nested = isLoop =>
            depth > 2 ? `{ log(${v()}); }` : block(visible, depth + 1, isLoop);
          switch (next(13)) {
            case 0:
            case 1: {
              const name = pick(names);
              if (
                own.includes(name) ||
                (depth === 0 && params.includes(name))
              ) {
                return `log(${v()});`;
              }
              // It can't be used before in the same block.
              const isUsed = statements.some(it =>
                new RegExp(`\\b${name}\\b`).test(it)
              );
              const init = value(
                visible.filter(it => it !== name),
                0
              );
              if (isUsed) {
                return `log(${v()});`;
              }
              own.push(name);
              visible = Array.from(new Set(visible.concat(name)));
              return `let ${name} = ${init};`;
            }
            case 2:
              return `${pick([...visible, 'state', 'other'])} = ${v()};`;
            case 3:
              return `state = (state + ${v()}) & 255;`;
            case 4:
            case 5:
              return `if (${v()}) ${nested(inLoop)}`;
            case 6:
              return `if (${v()}) ${nested(inLoop)} else ${nested(inLoop)}`;
            case 7: {
              const variable = `i${labels++}`;
              return `for (let ${variable} = 0; ${variable} < 3; ${variable}++) ${nested(true)}`;
            }
            case 8:
              return `switch (${v()}) { case 1: ${nested(inLoop)} case 2: log(${v()}); break; default: log(${v()}); }`;
            case 9:
              return inLoop ? pick(['break;', 'continue;']) : `return ${v()};`;
            case 10:
              return next(3) === 0 ? 'return;' : `return ${v()};`;
            case 11:
              return `try { log(${v()}); if (${v()}) return ${v()}; } finally { log(${v()}); }`;
            default:
              return `${v()};`.replace(/^[{(\[]/, ';$&');
          }
        };
        statements.push(statement());
      }
      return `{ ${statements.join('\n')} }`;
    };
    functions.push(
      `function ${index === 0 ? 'main' : `f${index}`}(${params.join(', ')}) ${block(params, 0, false)}`
    );
  }
  return functions.join('\n');
}

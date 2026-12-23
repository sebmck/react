/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

/* eslint-disable no-new-func */

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  joinFunctions,
  joinFunctionsIn,
  getAddedCharacters,
} = require('../plugins/join-functions-plugin');

// Joins all functions that can be joined, or only the shortest ones.
function join(code, maxAddedCharacters = Infinity) {
  const functions = code.split(/^(?=function )/m).filter(it => it !== '\n');
  const updates = {};
  functions.forEach(text => {
    const [, name] = /^function (\w+)/.exec(text) ?? [];
    updates[name] = Array.from(
      text.replace(/^function \w+/, '').matchAll(/(\w+)\(/g),
      ([, called]) => called
    );
  });
  let total = 0;
  const joined = Array.from(getAddedCharacters(code, updates))
    .sort((a, b) => a[1] - b[1])
    .filter(([, added]) => (total += added) <= maxAddedCharacters)
    .map(([name]) => name);
  return joinFunctionsIn(code, {updates, joined}).code;
}

function run(code) {
  return new Function(`'use strict';
    const events = [];
    const log = value => {
      if (events.length > 2000) throw new Error('Too long');
      // Texts could get very long, because programs add them to each other.
      events.push(typeof value === 'string' ? value.length % 1000 : value);
      return typeof value === 'string' ? value.slice(0, 20) : value;
    };
    let state = 1;
    let other = 2;
    // Calls and loops use this up, so that each program ends.
    let fuel = 400;
    const isOn = () => fuel-- > 0;
    const holder = {
      extra: 1,
      who() {
        return this === undefined ? 'nobody' : this === holder ? 'holder' : 'other';
      },
    };
    ${code}
    const results = [];
    for (const [a, b] of [[0, 1], [3, 0], [-2, 5]]) {
      try {
        fuel = 400;
        holder.extra = 1;
        results.push(main(a, b));
      } catch (error) {
        results.push('threw ' + error.message);
      }
    }
    return JSON.stringify([results, events, state, other, fuel, holder]);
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

  it('does not make a RegExp again each time a function uses it', () => {
    expectSameResult(`
function main(a, b) {
  const count = countMatches(/a/g, 'abaca');
  return count;
}
function countMatches(expression, text) {
  let count = 0;
  while (isOn() && expression.exec(text) !== null) {
    count++;
  }
  return count;
}`);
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
  log(change(a, change(1, a++)));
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

  it('forgets what a function wanted to return if finally throws', () => {
    expectSameResult(`
function main(a, b) {
  // Not in an array, because nothing is joined there.
  const first = getValue(a);
  const second = getValue(b);
  const third = leaveLoop(a);
  const fourth = restore(a);
  return [first, second, third, fourth].map(String).join();
}
function getValue(value) {
  try {
    try {
      return log('value');
    } finally {
      if (value < 2) throw new Error('stop');
    }
  } catch (error) {
    log('caught');
  }
}
function leaveLoop(value) {
  for (let i = 0; i < 2; i++) {
    try {
      return log('value');
    } finally {
      if (value < 2) break;
    }
  }
}
function restore(value) {
  try {
    return log(value + 1);
  } finally {
    state = 1;
  }
}`);
  });

  it('finds a variable of the module behind several others with its name', () => {
    expectSameResult(`
function main(a, b) {
  const state = 10;
  {
    const state = 20;
    {
      const state = 30;
      const result = read();
      log(result + state);
    }
    log(state);
  }
  return state;
}
function read() {
  if (state > 99) return 0;
  return state;
}`);
  });

  it('only uses the value of what a function returns', () => {
    expectSameResult(`
function main(a, b) {
  log(getMethod()());
  log(getMethod()\`\`);
  log(delete getMethod());
  log(typeof holder.who);
  getText(a);
  return (getMissing().value, 1);
}
function getMethod() {
  return holder.who;
}
function getText(value) {
  return \`\${log(value)}\`;
}
function getMissing() {
  return holder.missing?.nested;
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
    ['keepsVariable', 'usesArguments', 'rare'].forEach(name => {
      expect(countCalls(joined, name)).toBe(1);
    });
  });

  it('leaves recursive functions alone', () => {
    const code = `
function even(n) {
  return n === 0 ? true : odd(n - 1);
}
function odd(n) {
  return n === 0 ? false : even(n - 1);
}`;
    const joined = joinFunctionsIn(code, {
      updates: {even: ['odd'], odd: ['even']},
      joined: ['even', 'odd'],
    }).code;
    expect(countCalls(joined, 'even')).toBe(1);
    expect(countCalls(joined, 'odd')).toBe(1);
  });

  it('ignores calls that do not exist anymore', () => {
    const {code} = joinFunctions({
      updates: {a: ['gone', 'b'], gone: ['b'], old: ['a']},
      joined: ['b'],
    }).renderChunk(
      'function a() {\n  return b();\n}\nfunction b() {\n  return 1;\n}'
    );
    expect(countCalls(code, 'b')).toBe(0);
  });

  it('stops if something that was joined before is not joined anywhere', () => {
    const plugin = joinFunctions({updates: {a: ['b']}, joined: ['b']});
    const b = 'function b() {\n  return 1;\n}';
    // It has another name.
    expect(() =>
      plugin.renderChunk(
        'function a() {\n  return c();\n}\nfunction c() {\n  return 1;\n}'
      )
    ).toThrow("there's no function with that name anymore");
    // So does the one that calls it.
    expect(() =>
      plugin.renderChunk(`function c() {\n  return b();\n}\n${b}`)
    ).toThrow('none of the functions in `updates` calls it anymore');
    // Another function came in between.
    expect(() =>
      plugin.renderChunk(
        `function a() {\n  return c();\n}\nfunction c() {\n  return b();\n}\n${b}`
      )
    ).toThrow('yarn start-functions');
    // It isn't a declaration anymore.
    expect(() =>
      plugin.renderChunk('function a() {\n  return b();\n}\nconst b = () => 1;')
    ).toThrow("there's no function with that name anymore");
  });

  it('uses another list, so that making one never changes ours', () => {
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'join-functions-')),
      'list.json'
    );
    fs.writeFileSync(
      file,
      JSON.stringify({start: [], updates: {a: ['b']}, joined: ['b']})
    );
    process.env.START_FUNCTIONS = file;
    try {
      jest.resetModules();
      const {code} = require('../plugins/join-functions-plugin')
        .joinFunctions()
        .renderChunk(
          'function a() {\n  return b();\n}\nfunction b() {\n  return 1;\n}'
        );
      expect(countCalls(code, 'b')).toBe(0);
    } finally {
      delete process.env.START_FUNCTIONS;
      fs.rmSync(path.dirname(file), {recursive: true});
    }
  });

  it('stops if something that was joined before cannot be joined anymore', () => {
    const list = {
      updates: {a: ['b']},
      joined: ['b'],
    };
    const joinWith = text =>
      joinFunctions(list).renderChunk(
        `function a() {\n  return b(1);\n}\n${text}`
      ).code;
    const joined = joinWith('function b(value) {\n  return value;\n}');
    expect(countCalls(joined, 'b')).toBe(0);
    expect(() =>
      joinWith('function b(value) {\n  return () => value;\n}')
    ).toThrow('there is another function in it');
    expect(() =>
      joinWith('function b(value) {\n  return value ? a() : 1;\n}')
    ).not.toThrow();
    list.updates.b = ['a'];
    expect(() =>
      joinWith('function b(value) {\n  return value ? a() : 1;\n}')
    ).toThrow('it can call itself');
  });

  it('does not change what random functions do', () => {
    const programs = +(process.env.PROGRAMS || 300);
    const first = +(process.env.FIRST_PROGRAM || 1);
    for (let seed = first; seed < first + programs; seed++) {
      expectSameResult(createProgram(seed), 5000);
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
  // These only return a property, so what's around a call could mean the property itself.
  const getters = Array.from({length: count}, (_, index) =>
    index > 0 && next(5) === 0 ? pick(['who', 'extra']) : null
  );
  for (let index = 0; index < count; index++) {
    if (getters[index] !== null) {
      functions.push(
        `function f${index}(${pick(['', 'a'])}) { return holder.${getters[index]}; }`
      );
      continue;
    }
    let labels = 0;
    // Few names, so that many of them are the same.
    const names = ['a', 'b', 'c', 'd', 'e', 'other', 'state'];
    const params = index === 0 ? ['a', 'b'] : names.slice(0, next(4));
    const isPlain = next(10) > 0;
    const parameters = params.map(name =>
      isPlain || next(2) === 0 ? name : `${name} = log(${next(4)})`
    );

    const value = (scope, depth) => {
      const simple = () =>
        pick(scope.concat(scope, 'state', 'other', String(next(4))));
      if (depth > 2) {
        return simple();
      }
      const inner = () => value(scope, depth + 1);
      const callee = index + 1 + next(count);
      const call = () => {
        const list = Array.from({length: next(4)}, inner).join(', ');
        return callee < count
          ? `f${callee}(${list})`
          : index > 0 && next(25) === 0
            ? // It can also call itself, or one that calls it.
              `(isOn() ? f${1 + next(count - 1)}(${list}) : 0)`
            : `log(${inner()})`;
      };
      switch (next(20)) {
        case 17:
          return `\`${'$'}{${inner()}}\``;
        case 18:
        case 19: {
          const getter = getters.findIndex(
            (it, i) => i > index && it !== null && next(2) === 0
          );
          return getter === -1
            ? simple()
            : getters[getter] === 'who'
              ? pick([`f${getter}()()`, `f${getter}()\`\``])
              : pick([`delete f${getter}()`, `(f${getter}() + 1)`]);
        }
        case 14:
          return `(${inner()}, ${inner()})`;
        case 15:
          return `log(...[${inner()}, ${inner()}])`;
        case 16:
          return scope.length > 0 ? `${pick(scope)}++` : simple();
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
      for (let i = 0, length = 1 + next(index === 0 ? 4 : 3); i < length; i++) {
        const statement = () => {
          const v = () => value(visible, 0);
          const nested = isLoop =>
            depth > (index === 0 ? 2 : 1)
              ? `{ log(${v()}); }`
              : block(visible, depth + 1, isLoop);
          switch (next(25)) {
            // Finally can leave a function in another way than what it wanted to return.
            case 22: {
              const label = `leave${labels++}`;
              const leave = `if (${v()}) ${pick([`throw new Error('left')`, `break ${label}`, `continue ${label}`])};`;
              const inside = `try { if (${v()}) { return ${v()}; } log(${v()}); } finally { ${leave} }`;
              return `${label}: for (let k${labels} = 0; k${labels} < 2 && isOn(); k${labels}++) { ${pick([inside, `try { ${inside} } catch (error) { log(${v()}); }`])} }`;
            }
            // A call that is a statement of its own.
            case 23:
            case 24: {
              const callee = index + 1 + next(count);
              return callee < count
                ? `${pick(['', 'state = ', 'other = '])}f${callee}(${v()}, ${v()});`
                : `log(${v()});`;
            }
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
              if (isUsed || new RegExp(`\\b${name}\\b`).test(init)) {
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
              return `for (let ${variable} = 0; ${variable} < 3 && isOn(); ${variable}++) ${nested(true)}`;
            }
            case 12: {
              if (index > 0 && next(8) > 0) {
                return `log(${v()});`;
              }
              // Functions that each have their own variable of the loop.
              const id = labels++;
              const used = pick([...visible, 'state']);
              return `const list${id} = []; for (let i${id} = 0; i${id} < 2; i${id}++) { const own${id} = ${v()}; list${id}.push(() => log([i${id}, own${id}, ${used}].length + i${id}) + (${used} === own${id} ? 1 : 2)); } state = list${id}.reduce((sum, it) => sum + it(), 0);`;
            }
            case 13:
              return `throw new Error(typeof ${v()});`;
            case 14:
            case 15:
              return `try ${nested(inLoop)} catch (error) ${nested(inLoop)}`;
            case 16:
              return `try ${nested(inLoop)} finally ${nested(inLoop)}`;
            case 17: {
              const id = labels++;
              return `const {length: length${id}, [0]: first${id}} = [${v()}, ${v()}]; log(length${id} + (first${id} === undefined ? 0 : 1));`;
            }
            case 18:
              return `for (const item${labels} of [${v()}, ${v()}]) { log(item${labels++}); ${v()}; }`;
            case 19:
              return `while (isOn() && ${v()}) ${nested(true)}`;
            case 20: {
              const label = `outer${labels++}`;
              return `${label}: for (let j${labels} = 0; j${labels} < 2 && isOn(); j${labels}++) { if (${v()}) ${pick(['continue', 'break'])} ${label}; ${v()}; }`;
            }
            case 21:
              return `${pick([...visible, 'state'])} ${pick(['-=', '|=', '&&=', '??='])} ${v()};`;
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
      `function ${index === 0 ? 'main' : `f${index}`}(${parameters.join(', ')}) ${block(params, 0, false)}`
    );
  }
  return functions.join('\n');
}

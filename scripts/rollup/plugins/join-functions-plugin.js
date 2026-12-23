'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */
// In tests, Babel only supports arrays in these loops.

// Puts functions that every small update goes through into the ones that call them. A
// browser compiles and optimizes each function on its own, and an update of one component
// goes through more of ours than of React's before. So the first updates took longer,
// although less code runs.
//
// Closure already does this for most functions with a single caller, because that makes the
// file smaller. This is for the others. It makes the file larger, so it only takes those
// that an update needs, up to MAX_ADDED_CHARACTERS: first those that every small update
// needs, then those that some need, and of both the shortest ones first.
//
// Which ones that are is in startFunctions.json. It only has names, and one that doesn't
// exist anymore does nothing. So an old list only makes this less useful.
//
// It has to run before Closure, because it needs code with statements, and because Closure
// shortens what this leaves behind.

const {
  parseSync,
  transformFromAstSync,
  traverse,
  types: t,
} = require('@babel/core');
const LIST = require('../startFunctions.json');

const MAX_ADDED_CHARACTERS = 4000;
// Closure would put a function that no update needs into one that every update needs, if
// that's its only caller. Then browsers compile both. So those that are longer stay out.
const MAX_RARE_CHARACTERS = 300;

const BABEL_OPTIONS = {babelrc: false, configFile: false, compact: false};

const isUndefined = node => t.isIdentifier(node, {name: 'undefined'});
const createIdentifier = name => t.identifier(name);

function hasNoInlineComment({leadingComments}) {
  return (leadingComments ?? []).some(({value}) => /@noinline/.test(value));
}

// About how long a function is once an app has minified it. It only depends on the code, so
// each machine makes the same choices.
function getMinifiedLength(functionPath) {
  return functionPath
    .toString()
    .replace(/\/\*[^]*?\*\/|\/\/.*/g, '')
    .replace(/(?<![\w$.])[a-z_$][\w$]*(?![\w$(])/gi, word =>
      t.isValidIdentifier(word) ? 'x' : word
    )
    .replace(/\s+/g, ' ')
    .replace(/ ?([^\w$ ]) ?/g, '$1').length;
}

// Whether something has the same value for as long as the function around it runs.
function isConstant({node, scope}) {
  return (
    (t.isLiteral(node) && !t.isTemplateLiteral(node)) ||
    isUndefined(node) ||
    (node.type === 'Identifier' &&
      scope.getBinding(node.name)?.constant === true)
  );
}

// Whether another function can't change something.
function isStable(path) {
  if (isConstant(path) || path.node.type !== 'Identifier') {
    return isConstant(path);
  }
  const binding = path.scope.getBinding(path.node.name);
  const {node: caller} = path.getFunctionParent();
  return (
    binding !== undefined &&
    !binding.scope.path.isProgram() &&
    binding.constantViolations.every(
      violation => violation.getFunctionParent()?.node === caller
    )
  );
}

// Some functions can't be a part of another one, or aren't worth the code for it.
function canJoin(functionPath) {
  const {node} = functionPath;
  let result =
    !node.async &&
    !node.generator &&
    !hasNoInlineComment(node) &&
    node.params.every(({type}) => type === 'Identifier');
  functionPath.traverse({
    // A function in it could keep variables of the other one in memory.
    'Function|Class|ThisExpression|MetaProperty'() {
      result = false;
    },
    Identifier({node: {name}}) {
      if (name === 'arguments') {
        result = false;
      }
    },
    VariableDeclaration({node: {kind}}) {
      if (kind === 'var') {
        result = false;
      }
    },
  });
  return result;
}

// Whether what comes after a statement never runs.
function alwaysExits(statement) {
  switch (statement?.type) {
    case 'ReturnStatement':
    case 'ThrowStatement':
      return true;
    case 'BlockStatement':
      return statement.body.some(alwaysExits);
    case 'IfStatement':
      return (
        alwaysExits(statement.consequent) && alwaysExits(statement.alternate)
      );
    default:
      return false;
  }
}

function hasReturn(node) {
  let result = false;
  t.traverseFast(node, ({type}) => {
    result = result || type === 'ReturnStatement';
  });
  return result;
}

function getStatements(node) {
  return node === null
    ? []
    : node.type === 'BlockStatement'
      ? node.body
      : [node];
}

// Statements of the called function are in the middle of another one now. So where they
// returned, they have to go on with what comes after the call. `createResult` returns the
// statements for a value that was returned.
function replaceReturns(statements, createResult, createBreak) {
  const result = [];
  const next = list => replaceReturns(list, createResult, createBreak);
  for (let i = 0; i < statements.length; i++) {
    const statement = statements[i];
    const rest = statements.slice(i + 1);
    if (!hasReturn(statement)) {
      result.push(statement);
      if (alwaysExits(statement)) {
        return result;
      }
      continue;
    }
    if (statement.type === 'ReturnStatement') {
      return [...result, ...createResult(statement.argument)];
    }
    if (statement.type === 'BlockStatement' && rest.length === 0) {
      return [...result, t.blockStatement(next(statement.body))];
    }
    if (statement.type === 'IfStatement') {
      const {test, consequent, alternate} = statement;
      // If one branch returns, only the other one gets to the rest.
      const isRestInElse = rest.length === 0 || alwaysExits(consequent);
      if (isRestInElse || alwaysExits(alternate)) {
        const branches = [getStatements(consequent), getStatements(alternate)];
        const branch = branches[isRestInElse ? 1 : 0];
        if (rest.length > 0) {
          branches[isRestInElse ? 1 : 0] = [
            ...(branch.some(it => t.isDeclaration(it))
              ? [t.blockStatement(branch)]
              : branch),
            ...rest,
          ];
        }
        const [thenStatements, elseStatements] = branches.map(next);
        return [
          ...result,
          t.ifStatement(
            test,
            t.blockStatement(thenStatements),
            elseStatements.length === 0
              ? null
              : t.blockStatement(elseStatements)
          ),
        ];
      }
    }
    result.push(replaceReturnsInside(statement, createResult, createBreak));
  }
  return result;
}

// The same for a loop, or anything else that has to be left with a `break`.
function replaceReturnsInside(node, createResult, createBreak) {
  if (node.type === 'ReturnStatement') {
    return t.blockStatement([...createResult(node.argument), createBreak()]);
  }
  const replace = child =>
    child && replaceReturnsInside(child, createResult, createBreak);
  for (const key of t.VISITOR_KEYS[node.type]) {
    const child = node[key];
    node[key] = Array.isArray(child) ? child.map(replace) : replace(child);
  }
  return node;
}

class FunctionJoiner {
  constructor(code) {
    this.ast = parseSync(code, {...BABEL_OPTIONS, sourceType: 'module'});
    this.functions = new Map();
    this.references = new Map();
    this.nameCount = 0;
    traverse(this.ast, {
      Program: program => {
        for (const path of program.get('body')) {
          if (path.isFunctionDeclaration()) {
            const {name} = path.node.id;
            this.functions.set(name, path);
            this.references.set(
              name,
              program.scope.getBinding(name).referencePaths
            );
          }
        }
        program.stop();
      },
    });
  }

  getCode() {
    return transformFromAstSync(this.ast, undefined, BABEL_OPTIONS).code;
  }

  createName(name) {
    return `${name.replace(/\$join\d+$/, '')}$join${++this.nameCount}`;
  }

  // What has to run before a call, so that the call can become statements in front of the
  // statement that it's in. Returns null if that isn't possible.
  findPlace(call) {
    let steps = [];
    let path = call;
    while (true) {
      const {parentPath, parent, key} = path;
      switch (parent.type) {
        case 'ExpressionStatement':
        case 'IfStatement':
        case 'ReturnStatement':
        case 'SwitchStatement':
        case 'ThrowStatement': {
          const {type} = parentPath.parent;
          return /^(BlockStatement|IfStatement|SwitchCase)$/.test(type)
            ? {statement: parentPath, steps}
            : null;
        }
        case 'VariableDeclarator': {
          const declaration = parentPath.parentPath;
          return declaration.node.declarations.length === 1 &&
            declaration.parentPath.isBlockStatement()
            ? {statement: declaration, steps}
            : null;
        }
        case 'UnaryExpression':
          break;
        case 'BinaryExpression':
          if (key === 'right') {
            steps = [{type: 'before', path: parentPath.get('left')}, ...steps];
          }
          break;
        case 'LogicalExpression':
          if (key === 'right') {
            steps = [{type: 'logical', path: parentPath}, ...steps];
          }
          break;
        case 'ConditionalExpression':
          if (key !== 'test') {
            steps = [{type: 'conditional', path: parentPath, key}, ...steps];
          }
          break;
        case 'AssignmentExpression': {
          const left = parentPath.get('left');
          const isSimple =
            left.isIdentifier() ||
            (left.isMemberExpression({computed: false}) &&
              isStable(left.get('object')));
          if (key !== 'right' || parent.operator !== '=' || !isSimple) {
            return null;
          }
          break;
        }
        case 'MemberExpression':
          if (key !== 'object') {
            return null;
          }
          break;
        case 'CallExpression': {
          const callArguments = parentPath.get('arguments');
          if (
            path.listKey !== 'arguments' ||
            !isConstant(parentPath.get('callee')) ||
            callArguments.some(argument => argument.isSpreadElement())
          ) {
            return null;
          }
          steps = [
            ...callArguments
              .slice(0, key)
              .map(argument => ({type: 'before', path: argument})),
            ...steps,
          ];
          break;
        }
        default:
          return null;
      }
      path = parentPath;
    }
  }

  // What a function uses from outside of it has to mean the same at a call. So variables
  // there that have the same name get another one.
  renameVariablesAround(call) {
    const functionPath = this.functions.get(call.node.callee.name);
    const names = new Set();
    functionPath.traverse({
      Identifier({node: {name}, scope}) {
        const binding = scope.getBinding(name);
        if (binding === undefined || binding.scope.path.isProgram()) {
          names.add(name);
        }
      },
    });
    for (const name of Array.from(names)) {
      const binding = call.scope.getBinding(name);
      if (binding !== undefined && !binding.scope.path.isProgram()) {
        binding.scope.rename(name, this.createName(name));
      }
    }
  }

  // Copies a function for a call. All variables get new names, so that none of them means
  // something else there.
  copyFunction(name, call) {
    const {node} = this.functions.get(name);
    let copy = null;
    traverse(t.file(t.program([t.cloneNode(node)])), {
      FunctionDeclaration(path) {
        copy = path;
        path.stop();
      },
    });
    // This has to come before arguments are put into the copy. They can have the same name
    // as a variable in it.
    const parameters = copy.node.params.map(({name: parameter}) =>
      copy.scope.getOwnBinding(parameter)
    );
    const scopes = new Set([copy.scope]);
    copy.traverse({
      Scope({scope}) {
        scopes.add(scope);
      },
    });
    for (const scope of Array.from(scopes)) {
      for (const variable of Object.keys(scope.bindings)) {
        scope.rename(variable, this.createName(variable));
      }
    }
    const callArguments = call.get('arguments');
    const declarations = [];
    const {params} = copy.node;
    parameters.forEach(({constant, referencePaths}, i) => {
      const argument = callArguments[i];
      if (argument !== undefined && constant && isConstant(argument)) {
        for (const reference of referencePaths) {
          reference.replaceWith(t.cloneNode(argument.node));
        }
        return;
      }
      declarations.push(
        t.variableDeclaration(constant ? 'const' : 'let', [
          t.variableDeclarator(
            params[i],
            argument === undefined
              ? createIdentifier('undefined')
              : argument.node
          ),
        ])
      );
    });
    for (const argument of callArguments.slice(params.length)) {
      declarations.push(t.expressionStatement(argument.node));
    }
    return {declarations, statements: copy.node.body.body};
  }

  // Replaces a call with what the function does. Returns whether that was possible.
  join(call) {
    const {name} = call.node.callee;
    const {body} = this.functions.get(name).node.body;
    if (call.node.arguments.some(argument => t.isSpreadElement(argument))) {
      return false;
    }
    // Before anything else, because this only finds what's still in its place.
    this.renameVariablesAround(call);
    if (body.length === 1 && t.isReturnStatement(body[0]) && body[0].argument) {
      const {declarations, statements} = this.copyFunction(name, call);
      if (declarations.length === 0) {
        call.replaceWith(statements[0].argument);
        return true;
      }
    }
    const place = this.findPlace(call);
    if (place === null) {
      return false;
    }
    const {statement, steps} = place;
    const {node} = statement;
    const isReturned =
      node.type === 'ReturnStatement' && node.argument === call.node;
    const isIgnored =
      node.type === 'ExpressionStatement' && node.expression === call.node;
    const list = this.createStatements(steps, () =>
      isReturned
        ? this.createReturningStatements(call)
        : this.createJoinedStatements(call, isIgnored)
    );
    if (!isReturned && !isIgnored) {
      list.push(node);
    }
    if (statement.parentPath.isBlockStatement()) {
      statement.replaceWithMultiple(list);
    } else {
      statement.replaceWith(t.blockStatement(list));
    }
    return true;
  }

  createReturningStatements(call) {
    const {declarations, statements} = this.copyFunction(
      call.node.callee.name,
      call
    );
    return [
      t.blockStatement([
        ...declarations,
        ...statements,
        ...(statements.some(alwaysExits) ? [] : [t.returnStatement()]),
      ]),
    ];
  }

  createJoinedStatements(call, isIgnored) {
    const {declarations, statements} = this.copyFunction(
      call.node.callee.name,
      call
    );
    const result = this.createName('result');
    const label = this.createName('joined');
    let needsLabel = false;
    const block = t.blockStatement([
      ...declarations,
      ...replaceReturns(
        statements,
        value => {
          if (isIgnored) {
            return value === null || t.isIdentifier(value) || t.isLiteral(value)
              ? []
              : [t.expressionStatement(value)];
          }
          return [
            createAssignment(result, value ?? createIdentifier('undefined')),
          ];
        },
        () => {
          needsLabel = true;
          return t.breakStatement(createIdentifier(label));
        }
      ),
    ]);
    const joined = needsLabel
      ? t.labeledStatement(createIdentifier(label), block)
      : block;
    if (isIgnored) {
      return [joined];
    }
    call.replaceWith(createIdentifier(result));
    return [createVariable('let', result), joined];
  }

  // What's evaluated before a call has to stay before it, and a call that's in a condition
  // has to stay in it.
  createStatements([step, ...rest], create) {
    if (step === undefined) {
      return create();
    }
    const {type, path, key} = step;
    const {node} = path;
    if (type === 'before' && isStable(path)) {
      return this.createStatements(rest, create);
    }
    const name = this.createName('value');
    if (type === 'before') {
      path.replaceWith(createIdentifier(name));
      return [
        createVariable('const', name, node),
        ...this.createStatements(rest, create),
      ];
    }
    const inside = this.createStatements(rest, create);
    path.replaceWith(createIdentifier(name));
    if (type === 'logical') {
      const {operator, left, right} = node;
      const value = createIdentifier(name);
      return [
        createVariable('let', name, left),
        t.ifStatement(
          operator === '&&'
            ? value
            : operator === '||'
              ? t.unaryExpression('!', value)
              : t.binaryExpression('==', value, t.nullLiteral()),
          t.blockStatement([...inside, createAssignment(name, right)])
        ),
      ];
    }
    const createBranch = branch =>
      t.blockStatement([
        ...(branch === key ? inside : []),
        createAssignment(name, node[branch]),
      ]);
    return [
      createVariable('let', name),
      t.ifStatement(
        node.test,
        createBranch('consequent'),
        createBranch('alternate')
      ),
    ];
  }
}

function createVariable(kind, name, value) {
  return t.variableDeclaration(kind, [
    t.variableDeclarator(createIdentifier(name), value),
  ]);
}

function createAssignment(name, value) {
  return t.expressionStatement(
    t.assignmentExpression('=', createIdentifier(name), value)
  );
}

// The name of the function at the top of the file that a reference is a call in, or null.
function getCaller(reference) {
  const {node, parent} = reference;
  const caller = reference.getFunctionParent();
  return t.isCallExpression(parent, {callee: node}) &&
    caller?.isFunctionDeclaration() &&
    caller.parentPath.isProgram()
    ? caller.node.id.name
    : null;
}

// Puts functions behind those that they call. Then what's joined is complete already.
function sortByCalls(calls) {
  const sorted = new Set();
  const visited = new Set();
  const visit = name => {
    if (!visited.has(name)) {
      visited.add(name);
      (calls.get(name) ?? []).forEach(visit);
      sorted.add(name);
    }
  };
  Array.from(calls.keys()).forEach(visit);
  return Array.from(sorted);
}

function isRecursive(name, calls) {
  const seen = new Set();
  const pending = [...(calls.get(name) ?? [])];
  while (pending.length > 0) {
    const called = pending.pop();
    if (!seen.has(called)) {
      seen.add(called);
      pending.push(...(calls.get(called) ?? []));
    }
  }
  return seen.has(name);
}

function joinFunctionsIn(
  code,
  {everyUpdate, someUpdates},
  maxAddedCharacters = MAX_ADDED_CHARACTERS
) {
  const joiner = new FunctionJoiner(code);
  const {functions, references} = joiner;
  const calls = new Map();
  for (const list of [everyUpdate, someUpdates]) {
    for (const [name, called] of Object.entries(list)) {
      if (functions.has(name)) {
        calls.set(name, [
          ...(calls.get(name) ?? []),
          ...called.filter(it => functions.has(it)),
        ]);
      }
    }
  }
  const functionsInEveryUpdate = new Set(Object.values(everyUpdate).flat());
  const functionsInUpdates = sortByCalls(calls);

  const candidates = [];
  for (const name of functionsInUpdates) {
    const all = references.get(name);
    const inUpdates = all.filter(reference =>
      calls.get(getCaller(reference))?.includes(name)
    );
    if (
      inUpdates.length > 0 &&
      !isRecursive(name, calls) &&
      canJoin(functions.get(name))
    ) {
      const copies =
        inUpdates.length - (inUpdates.length === all.length ? 1 : 0);
      const added = getMinifiedLength(functions.get(name)) * copies;
      candidates.push({
        name,
        inUpdates,
        added,
        isRare: functionsInEveryUpdate.has(name) ? 0 : 1,
      });
    }
  }
  candidates.sort(
    (a, b) =>
      a.isRare - b.isRare || a.added - b.added || (a.name < b.name ? -1 : 1)
  );
  let total = 0;
  for (const {inUpdates, added} of candidates) {
    total += added;
    if (total > maxAddedCharacters) {
      break;
    }
    // All calls or none, because browsers still have to compile it for a single one. Copies
    // of a call have this too, so what's joined doesn't lose it.
    for (const {node} of inUpdates) {
      node.extra = {isJoined: true};
    }
  }

  for (const [name, path] of Array.from(functions)) {
    const [reference, ...others] = references.get(name);
    if (
      reference !== undefined &&
      others.length === 0 &&
      !functionsInUpdates.includes(name) &&
      functionsInUpdates.includes(getCaller(reference)) &&
      !hasNoInlineComment(path.node) &&
      getMinifiedLength(path) > MAX_RARE_CHARACTERS
    ) {
      path.addComment('leading', '* @noinline ');
    }
  }

  for (const name of functionsInUpdates) {
    const path = functions.get(name);
    const impossible = new Set();
    while (true) {
      let call = null;
      path.traverse({
        CallExpression(callPath) {
          const {callee} = callPath.node;
          if (callee.extra?.isJoined && !impossible.has(callee)) {
            call = callPath;
            callPath.stop();
          }
        },
      });
      if (call === null) {
        break;
      }
      if (joiner.join(call)) {
        path.scope.crawl();
      } else {
        impossible.add(call.node.callee);
      }
    }
  }
  return joiner.getCode();
}

function joinFunctions() {
  return {
    name: 'join-functions',
    renderChunk(code) {
      return Object.keys(LIST.everyUpdate).length === 0
        ? null
        : {code: joinFunctionsIn(code, LIST)};
    },
  };
}

module.exports = {joinFunctions, joinFunctionsIn};

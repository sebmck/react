'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */
// In tests, Babel only supports arrays in these loops.

// Puts functions that every small update goes through into the ones that call them. A
// browser compiles and optimizes each function on its own, and an update of one component
// goes through more of ours than of React's before. So the first updates took longer,
// although less code runs.
//
// Closure already does this for most functions with a single caller, because that makes the
// file smaller. This is for the others. It makes the file larger, so it only takes those in
// `joined` of startFunctions.json, and only puts them where `updates` says that a small
// update calls them. fixtures/update-bench/start-functions.js chooses them.
//
// If one of those in `joined` isn't there anymore, or changed in a way that this doesn't
// support, the build stops and says why. Otherwise updates would get slower again and nobody
// would notice. In `updates`, names that don't exist anymore do nothing.
//
// It has to run before Closure, because it needs code with statements, and because Closure
// shortens what this leaves behind.

const {
  parseSync,
  transformFromAstSync,
  traverse,
  types: t,
} = require('@babel/core');
// The script that makes the list also builds with others.
const LIST = require(process.env.START_FUNCTIONS || '../startFunctions.json');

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
    // Each time a RegExp literal runs, it makes a new object, with a lastIndex of its own.
    (t.isLiteral(node) &&
      !t.isTemplateLiteral(node) &&
      !t.isRegExpLiteral(node)) ||
    isUndefined(node) ||
    (node.type === 'Identifier' &&
      scope.getBinding(node.name)?.constant === true)
  );
}

// Whether something has the same value after everything else in its statement ran, also
// after a call of another function.
function isStable(path) {
  if (isConstant(path) || path.node.type !== 'Identifier') {
    return isConstant(path);
  }
  const binding = path.scope.getBinding(path.node.name);
  const {node: caller} = path.getFunctionParent();
  const {node: statement} = path.getStatementParent();
  return (
    binding !== undefined &&
    !binding.scope.path.isProgram() &&
    binding.constantViolations.every(
      violation =>
        violation.getFunctionParent()?.node === caller &&
        violation.node !== statement &&
        violation.findParent(({node}) => node === statement) === null
    )
  );
}

// Some functions can't be a part of another one, or aren't worth the code for it. Returns
// why, or null.
function getObstacle(functionPath) {
  const {node} = functionPath;
  if (node.async || node.generator) {
    return 'it is async or a generator';
  }
  if (hasNoInlineComment(node)) {
    return 'it has a @noinline comment';
  }
  if (node.params.some(({type}) => type !== 'Identifier')) {
    return 'a parameter has a default value or a pattern';
  }
  let obstacle = null;
  functionPath.traverse({
    'Function|Class'() {
      // It could keep variables of the function that calls this one in memory.
      obstacle = 'there is another function in it';
    },
    'ThisExpression|MetaProperty'() {
      obstacle = 'it uses `this` or `new.target`';
    },
    Identifier({node: {name}}) {
      if (name === 'arguments') {
        obstacle = 'it uses `arguments`';
      }
    },
    TryStatement(path) {
      const {finalizer} = path.node;
      // `finally` can throw, and something around it can catch that. Or it leaves a loop with
      // `break`. Then the function goes on, and must not return the value from before.
      const canGoOn =
        path.findParent(parent => parent.node.handler) !== null ||
        contains(finalizer, /^(Break|Continue)Statement$/);
      if (finalizer !== null && hasReturn(path.node) && canGoOn) {
        obstacle = 'it can go on after a `return` because of a `finally`';
      }
    },
    VariableDeclaration({node: {kind}}) {
      if (kind === 'var') {
        obstacle = 'it uses `var`';
      }
    },
  });
  return obstacle;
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

function contains(node, expectedType) {
  let result = false;
  t.traverseFast(node, ({type}) => {
    result = result || expectedType.test(type);
  });
  return result;
}

const hasReturn = node => contains(node, /^ReturnStatement$/);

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

// Whether what's around a call would do something else with `a.b` than with its value:
// `a.b()` has `a` as `this`, and `delete a.b` removes it.
function dependsOnReference({node, parent}) {
  return (
    parent.callee === node ||
    parent.tag === node ||
    t.isUnaryExpression(parent, {operator: 'delete'})
  );
}

const PURE_BUILTIN_CALLEES = new Set([
  'Array.isArray',
  'Object.is',
  'Math.clz32',
  'Object.prototype.hasOwnProperty.call',
]);

function isPureBuiltinCallee(path, paramCount) {
  if (path.isMemberExpression() && PURE_BUILTIN_CALLEES.has(path.toString())) {
    return true;
  }
  return paramCount <= 1 && isConstant(path);
}

// Whether a single-return expression evaluates its parameters at most once,
// unconditionally, in left-to-right order, with no side effects before or
// between them, so non-constant arguments can be substituted directly.
function canSubstituteLinearExpression(exprPath, params, callArguments) {
  if (callArguments.length > params.length) {
    return false;
  }
  const paramIndex = new Map(params.map((p, i) => [p.name, i]));
  let nextParam = 0;
  const seen = new Set();
  const isUnusedOk = index =>
    callArguments[index] === undefined || isConstant(callArguments[index]);
  function walk(path) {
    const {node} = path;
    if (
      t.isLiteral(node) &&
      !t.isTemplateLiteral(node) &&
      !t.isRegExpLiteral(node)
    ) {
      return true;
    }
    if (node.type === 'Identifier') {
      const idx = paramIndex.get(node.name);
      if (idx !== undefined) {
        if (idx < nextParam || seen.has(idx)) {
          return false;
        }
        for (let j = nextParam; j < idx; j++) {
          if (!isUnusedOk(j)) {
            return false;
          }
        }
        seen.add(idx);
        nextParam = idx + 1;
        return true;
      }
      return isConstant(path);
    }
    if (node.type === 'UnaryExpression') {
      return node.operator !== 'delete' && walk(path.get('argument'));
    }
    if (node.type === 'BinaryExpression') {
      return walk(path.get('left')) && walk(path.get('right'));
    }
    if (node.type === 'CallExpression') {
      return (
        isPureBuiltinCallee(path.get('callee'), params.length) &&
        path.get('arguments').every(arg => !arg.isSpreadElement() && walk(arg))
      );
    }
    return false;
  }
  if (!walk(exprPath)) {
    return false;
  }
  for (let j = nextParam; j < params.length; j++) {
    if (!isUnusedOk(j)) {
      return false;
    }
  }
  return true;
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
          if (parent.operator === 'delete') {
            return null;
          }
          break;
        case 'BinaryExpression':
          if (key === 'right') {
            const left = parentPath.get('left');
            if (!isStable(left)) {
              steps = [{type: 'before', path: left}, ...steps];
            }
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
              .filter(argument => !isStable(argument))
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
      // Several scopes around the call can have one.
      let binding = call.scope.getBinding(name);
      while (binding !== undefined && !binding.scope.path.isProgram()) {
        binding.scope.rename(name, this.createName(name));
        binding = call.scope.getBinding(name);
      }
    }
  }

  // Copies a function for a call. All variables and labels get new names, so that none of them means
  // something else there.
  copyFunction(name, call, directSubstitute = false) {
    const {node} = this.functions.get(name);
    let copy = null;
    traverse(t.file(t.program([t.cloneNode(node)])), {
      FunctionDeclaration(path) {
        copy = path;
        path.stop();
      },
    });
    const labels = new Map();
    copy.traverse({
      'LabeledStatement|BreakStatement|ContinueStatement': ({
        node: {label},
      }) => {
        if (label !== null) {
          const newName = labels.get(label.name) ?? this.createName(label.name);
          labels.set(label.name, newName);
          label.name = newName;
        }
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
      if (
        constant &&
        (directSubstitute || (argument !== undefined && isConstant(argument)))
      ) {
        for (const reference of referencePaths) {
          reference.replaceWith(
            argument === undefined
              ? createIdentifier('undefined')
              : t.cloneNode(argument.node)
          );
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
    if (
      body.length === 1 &&
      t.isReturnStatement(body[0]) &&
      body[0].argument &&
      !dependsOnReference(call)
    ) {
      const fnPath = this.functions.get(name);
      const isLinear = canSubstituteLinearExpression(
        fnPath.get('body.body.0.argument'),
        fnPath.node.params,
        call.get('arguments')
      );
      const {declarations, statements} = this.copyFunction(
        name,
        call,
        isLinear
      );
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
            const doesNothing =
              value === null ||
              t.isIdentifier(value) ||
              (t.isLiteral(value) && !t.isTemplateLiteral(value));
            return doesNothing ? [] : [t.expressionStatement(value)];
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

// Net characters added per joined call site: the body that replaces the call,
// minus the call itself.
function getJoinedCopyLength(functionPath) {
  const {body} = functionPath.node.body;
  const callLength = 3 + Math.max(0, functionPath.node.params.length * 2 - 1);
  const bodyLength =
    body.length === 1 &&
    body[0].type === 'ReturnStatement' &&
    body[0].argument !== null
      ? getMinifiedLength(functionPath.get('body.body.0.argument'))
      : getMinifiedLength(functionPath.get('body')) - 2;
  return Math.max(1, bodyLength - callLength);
}

// The functions that updates call and that can be put into their callers, with those calls and
// about how much longer that makes the file. And why it isn't possible for others.
function findJoinableFunctions({functions, references}, updates) {
  const calls = new Map();
  for (const [name, called] of Object.entries(updates)) {
    if (functions.has(name)) {
      calls.set(
        name,
        called.filter(it => functions.has(it))
      );
    }
  }
  const functionsInUpdates = sortByCalls(calls);
  const joinable = new Map();
  const obstacles = new Map();
  for (const name of functionsInUpdates) {
    const all = references.get(name);
    const inUpdates = all.filter(reference =>
      calls.get(getCaller(reference))?.includes(name)
    );
    const obstacle = isRecursive(name, calls)
      ? 'it can call itself'
      : getObstacle(functions.get(name));
    if (obstacle !== null) {
      obstacles.set(name, obstacle);
    } else if (inUpdates.length > 0) {
      const copies =
        inUpdates.length - (inUpdates.length === all.length ? 1 : 0);
      joinable.set(name, {
        inUpdates,
        added: getJoinedCopyLength(functions.get(name)) * copies,
      });
    }
  }
  return {functionsInUpdates, joinable, obstacles};
}

// How many characters the file gets longer for each function that can be joined.
function getAddedCharacters(code, updates) {
  const {joinable} = findJoinableFunctions(new FunctionJoiner(code), updates);
  return new Map(Array.from(joinable, ([name, {added}]) => [name, added]));
}

// Returns the new code, and why some of those in `joined` couldn't be joined.
function joinFunctionsIn(code, {updates, joined}) {
  const joiner = new FunctionJoiner(code);
  const {functions, references} = joiner;
  const {functionsInUpdates, joinable, obstacles} = findJoinableFunctions(
    joiner,
    updates
  );
  for (const name of joined) {
    if (!functions.has(name)) {
      obstacles.set(name, "there's no function with that name anymore");
    } else if (!joinable.has(name) && !obstacles.has(name)) {
      obstacles.set(
        name,
        'none of the functions in `updates` calls it anymore'
      );
    }
    // All calls or none, because browsers still have to compile it for a single one. Copies
    // of a call have this too, so what's joined doesn't lose it.
    for (const {node} of joinable.get(name)?.inUpdates ?? []) {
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
        const {callee} = call.node;
        impossible.add(callee);
        obstacles.set(
          callee.name,
          `${name}() calls it in the middle of something else that has to happen ` +
            "before it, or in a loop's condition. Put the result into a variable first"
        );
      }
    }
  }
  return {
    code: joiner.getCode(),
    obstacles: new Map(
      Array.from(obstacles).filter(([name]) => joined.includes(name))
    ),
  };
}

function joinFunctions(list = LIST) {
  return {
    name: 'join-functions',
    renderChunk(chunk) {
      const {code, obstacles} = joinFunctionsIn(chunk, list);
      for (const [name, obstacle] of obstacles) {
        throw new Error(
          `The build made ${name}() a part of the functions that call it, so that small ` +
            `updates are faster. That isn't possible anymore, because ${obstacle}. ` +
            'Change that, or run `yarn start-functions` in fixtures/update-bench if it has ' +
            'to be like that.'
        );
      }
      return {code};
    },
  };
}

module.exports = {joinFunctions, joinFunctionsIn, getAddedCharacters};

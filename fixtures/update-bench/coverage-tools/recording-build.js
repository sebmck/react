'use strict';

// Makes a copy of a build that writes down which functions and branches ran, and which
// features each test or app used.

const fs = require('fs');
const path = require('path');
const {parse} = require('@babel/parser');
const {FAST_BUILD_MARKER} = require('../build');
const {CodeInserter} = require('./insert');
const {PARSER_OPTIONS, findPoints} = require('./points');
const {createRecorder} = require('./recorder');
const features = require('./features');

const FILES =
  /^(react|react-dom|react-server-dom-webpack|scheduler)\/(cjs|esm)\/([^/]*)\.(production|development)\.js$/;

// Development files are inside of a function, in an `if`.
function getStatements({body}, isDevelopment) {
  const condition = body.find(({type}) => type === 'IfStatement');
  if (!isDevelopment || condition === undefined) {
    return body;
  }
  const {consequent} = condition;
  const {expression} = consequent.body?.[0] ?? consequent;
  const call =
    expression?.type === 'LogicalExpression' ? expression.right : expression;
  return call?.callee?.body?.body ?? body;
}

function addFeatures(inserter, statements, isComplete) {
  const functions = new Map();
  for (const statement of statements) {
    const declaration = statement.declaration ?? statement;
    if (declaration?.type === 'FunctionDeclaration') {
      functions.set(declaration.id.name, declaration);
    }
  }
  for (const [feature, places] of Object.entries(features)) {
    for (const place of places) {
      const name = place.in ?? place;
      const node = functions.get(name);
      let position = node === undefined ? -1 : node.body.start + 1;
      if (node !== undefined && place.after !== undefined) {
        const index = inserter.code.indexOf(place.after, node.start);
        position =
          index === -1 || index > node.end ? -1 : index + place.after.length;
      }
      if (position !== -1) {
        inserter.open(position, `$f(${JSON.stringify(feature)});`);
      } else if (isComplete) {
        throw new Error(
          `There's no ${name}() anymore, which said that an app uses ${feature}. ` +
            'Change that in coverage-tools/features.js.'
        );
      }
    }
  }
}

function addPoints(inserter, points) {
  points.forEach(({kind, node}, i) => {
    const count = `$c(${i})`;
    if (kind === 'no else') {
      inserter.close(node.consequent.end, ` else ${count};`);
    } else if (kind === 'case') {
      const {test, start} = node;
      const end = test ? inserter.getRange(test).end : start;
      inserter.open(inserter.code.indexOf(':', end) + 1, `${count};`);
    } else if (node.type === 'BlockStatement') {
      const directive = node.directives.at(-1);
      inserter.open(directive ? directive.end : node.start + 1, `;${count};`);
    } else if (kind === 'if' || kind === 'else') {
      inserter.open(node.start, `{${count};`);
      inserter.close(node.end, '}');
    } else {
      inserter.wrapExpression(node, `(${count},`, ')');
    }
  });
}

function addRecording(code, {name, file, folder, url}) {
  const {ast, points} = findPoints(code);
  const inserter = new CodeInserter(code);
  const isDevelopment = /\.development\.js$/.test(file);
  const isClient = /^react-dom-client\./.test(path.basename(file));
  if (points.length === 0) {
    return {code, points};
  }
  if (isClient || /^react-dom-server/.test(path.basename(file))) {
    // Before the points, so that this is in front of them.
    addFeatures(
      inserter,
      getStatements(ast.program, isDevelopment),
      isClient && !isDevelopment
    );
  }
  addPoints(inserter, points);
  const start = ast.program.directives.at(-1)?.end ?? 0;
  inserter.open(
    start,
    createRecorder({
      name,
      side: isClient ? 'client' : 'server',
      folder,
      url,
      count: points.length,
    })
  );
  const result = inserter.toString();
  // A mistake here would only show much later.
  parse(result, PARSER_OPTIONS);
  return {
    code: result,
    points: points.map(point => ({
      key: point.key,
      functionName: point.functionName,
      kind: point.kind,
      condition: point.condition,
      line: point.line,
      isRemoved: point.isRemoved,
    })),
  };
}

// `folder` is where it writes what ran, and `writesTo` how the processes see that folder.
function makeRecordingBuild({build, result, folder, writesTo = folder, url}) {
  fs.rmSync(result, {recursive: true, force: true});
  fs.cpSync(build, result, {recursive: true});
  // It behaves the same, so benchmarks can run it, but their times mean nothing.
  fs.rmSync(path.join(result, FAST_BUILD_MARKER), {force: true});
  fs.rmSync(folder, {recursive: true, force: true});
  fs.mkdirSync(folder, {recursive: true});
  const files = {};
  for (const file of fs.readdirSync(result, {recursive: true})) {
    const match = file.match(FILES);
    // For require() in a bundler, there are files that only load an ES module.
    if (match === null || match[3].endsWith('.bundler')) {
      continue;
    }
    const [, packageName, , fileName, mode] = match;
    // An ES module can have its code in another file, and only be an entry itself.
    const entry = fileName.replace(/\.(exports|default)$/, '');
    const name = file.replace(/[/.]/g, '_');
    const target = path.join(result, file);
    const {code, points} = addRecording(fs.readFileSync(target, 'utf8'), {
      name,
      file,
      folder: writesTo,
      url,
    });
    fs.writeFileSync(target, code);
    // The CommonJS and the ES module are the same code, so they count as one.
    files[name] = {file: `${packageName}/${entry}`, mode, points};
  }
  fs.writeFileSync(path.join(folder, 'points.json'), JSON.stringify(files));
}

module.exports = {makeRecordingBuild};

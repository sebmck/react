'use strict';

const ClosureCompiler = require('google-closure-compiler').compiler;
const {promisify} = require('util');
const fs = require('fs');
const tmp = require('tmp');
const writeFileAsync = promisify(fs.writeFile);

function compile(flags) {
  return new Promise((resolve, reject) => {
    const closureCompiler = new ClosureCompiler(flags);
    closureCompiler.run(function (exitCode, stdOut, stdErr) {
      if (!stdErr) {
        resolve(stdOut);
      } else {
        reject(new Error(stdErr));
      }
    });
  });
}

// Closure would try to load what a file imports. So it doesn't get to see the
// imports, and assigns the exports like in CommonJS until it's done. Exports keep
// a name of their own, because Closure can use the original one for something else.
function takeOutModuleSyntax(code) {
  let imports = '';
  code = code.replace(/^import .*;\n/gm, statement => {
    imports += statement;
    return '';
  });
  code = code.replace(/^export \{(.*)\};$/m, (_, names) =>
    names
      .split(',')
      .map(name => {
        const [local, exported = local] = name.trim().split(' as ');
        return `exports.${exported} = ${local};`;
      })
      .join('\n')
  );
  if (/^(import|export)\b/m.test(code)) {
    throw new Error('Found an import or export that Closure would break.');
  }
  return [imports, code];
}

function putBackModuleSyntax(imports, code) {
  const names = [];
  code = code.replace(/\bexports\.(\w+)\s*=\s*/g, (_, name) => {
    names.push(name);
    return `var export_${name} = `;
  });
  const exported = names.map(name => `export_${name} as ${name}`).join(', ');
  return `${imports}${code}\nexport { ${exported} };\n`;
}

module.exports = function closure(flags = {}) {
  return {
    name: 'scripts/rollup/plugins/closure-plugin',
    async renderChunk(code, chunk, options) {
      const inputFile = tmp.fileSync();
      const isESM = options.format === 'es';
      let imports = '';
      if (isESM) {
        [imports, code] = takeOutModuleSyntax(code);
      }

      // Tell Closure what JS source file to read, and optionally what sourcemap file to write
      const finalFlags = {
        ...flags,
        js: inputFile.name,
      };

      await writeFileAsync(inputFile.name, code, 'utf8');
      let compiledCode = await compile(finalFlags);
      if (isESM) {
        compiledCode = putBackModuleSyntax(imports, compiledCode);
      }

      inputFile.removeCallback();
      return {code: compiledCode};
    },
  };
};

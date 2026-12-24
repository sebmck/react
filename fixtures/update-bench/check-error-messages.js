'use strict';

/**
 * Checks what errors say in production.
 *
 *   node check-error-messages.js <build of React today> <build>
 *
 * An error only has a number there, and a link to a page that explains it. That page has the
 * texts of React today. So each number has to mean the same, and be put into the same link.
 * An error with a new text needs a number, or the text is in the file of each app.
 *
 * It exits with 1 if one of them is wrong. A number that React today doesn't have is only
 * listed: its page is empty until React has it too.
 */

const {execFileSync} = require('child_process');
const fs = require('fs');
const path = require('path');

const CODES = 'scripts/error-codes/codes.json';
const REPOSITORY = path.resolve(__dirname, '../..');

// Returns the numbers and the texts of all errors, and the functions that make the link.
function readErrors(folder) {
  const numbers = new Set();
  const texts = new Set();
  const functions = new Set();
  for (const name of ['react', 'react-dom']) {
    for (const format of ['cjs', 'esm']) {
      const location = path.join(folder, name, format);
      const files = fs.existsSync(location) ? fs.readdirSync(location) : [];
      for (const file of files) {
        // A server doesn't have to be small, so its errors have their text.
        if (!/production.*\.js$/.test(file) || /server/.test(file)) {
          continue;
        }
        const code = fs.readFileSync(path.join(location, file), 'utf8');
        for (const [, number] of code.matchAll(
          /\bformatProdErrorMessage\w*\(\s*(\d+)/g
        )) {
          numbers.add(number);
        }
        for (const [, text] of code.matchAll(
          /\bError\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/g
        )) {
          texts.add(text);
        }
        for (const [source] of code.matchAll(
          /^function formatProdErrorMessage\w*\([^]*?^}/gm
        )) {
          functions.add(source);
        }
      }
    }
  }
  return {numbers, texts, functions};
}

const getLink = source =>
  new Function(`return (${source})`)()(1, 'an argument & more', 2);

function main() {
  const [todayFolder, folder] = process.argv.slice(2);
  if (folder === undefined) {
    console.error('Usage: node check-error-messages.js <React today> <build>');
    process.exit(2);
  }
  const today = readErrors(todayFolder);
  const ours = readErrors(folder);
  const git = (...args) =>
    execFileSync('git', args, {cwd: REPOSITORY, encoding: 'utf8'}).trim();
  // React today is where this branch began.
  const commit = git('merge-base', 'HEAD', 'main');
  const textsOfToday = JSON.parse(git('show', `${commit}:${CODES}`));
  const ourTexts = JSON.parse(
    fs.readFileSync(path.join(REPOSITORY, CODES), 'utf8')
  );

  const report = (title, isRight) => {
    console.log(`${title}: ${isRight ? 'right' : 'WRONG'}`);
    if (!isRight) {
      process.exitCode = 1;
    }
  };
  const newNumbers = [];
  for (const number of ours.numbers) {
    if (number in textsOfToday) {
      report(`error ${number}`, ourTexts[number] === textsOfToday[number]);
    } else {
      newNumbers.push(number);
    }
  }
  const links = new Set([...today.functions].map(getLink));
  for (const source of ours.functions) {
    report(`the link ${getLink(source)}`, links.has(getLink(source)));
  }
  for (const text of ours.texts) {
    if (!today.texts.has(text)) {
      report(`${text} without a number`, false);
    }
  }
  if (newNumbers.length > 0) {
    console.log(`\nReact today doesn't have: ${newNumbers.join(', ')}`);
  }
}

main();

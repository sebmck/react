'use strict';

/**
 * Makes one HTML file to try by hand what happens after a browser translated a page.
 *
 *   node make-translated-page.js <file.html> <build of React today> <build of this branch>
 *
 * The page has both next to each other, and says what to do.
 */

const fs = require('fs');
const path = require('path');
const {findBuilds, bundleWithBuild} = require('./builds');

// [name, button, what should happen]
const CASES = [
  ['number', 'Add a light', 'The number goes up with each click.'],
  [
    'status',
    'Switch the light',
    'The first sentence says on or off, in turns. There is never more than one.',
  ],
  [
    'remove',
    'Remove or add the first sentence',
    'Only the second sentence stays. The next click brings the first one back, once.',
  ],
  [
    'insert',
    'Add or remove something in front',
    'New text in italics appears in front of the first sentence, and goes again.',
  ],
  [
    'list',
    'Change the order',
    'Cherries move from the end to the start and back. Each fruit is there once.',
  ],
  [
    'field',
    'Remove or add the label',
    'Type something first. Only the text in front of the field goes, and what you typed stays.',
  ],
  [
    'hydrate',
    'Start the app',
    'Click this once. The text stays translated. Then the button in the box adds a message ' +
      'with each click. With React today, the text turns German for a moment.',
  ],
];
const COLUMNS = ['today', 'ours'];

const HTML_FROM_SERVER =
  '<div><p>Diese Seite kam fertig vom Server. Du hast <!-- -->1<!-- --> Nachrichten.</p>' +
  '<button>Noch eine Nachricht</button></div>';

const STYLE = `
  body { font: 16px/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 70rem; padding: 0 1rem; color: #1a1a1a; background: #fff; }
  section { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem 1rem; margin: 1.5rem 0; }
  section > header { grid-column: 1 / -1; }
  .box { border: 1px solid #bbb; border-radius: 8px; padding: .5rem 1rem; min-height: 5rem; }
  .box h3 { margin: 0; font-size: .8rem; color: #555; }
  .result { color: #b00020; font-weight: 600; margin: 0; }
  button { font: inherit; }
`;

function render(scripts) {
  const sections = CASES.map(
    ([name, button, expected], i) => `
  <section>
    <header translate="no" class="notranslate">
      <button data-case="${name}">${i + 1}. ${button}</button> ${expected}
    </header>
    ${COLUMNS.map(
      column => `<div class="box" id="${column}-${name}">
      <h3 translate="no" class="notranslate">${column === 'today' ? 'React today' : 'This branch'}</h3>
      <div class="app">${name === 'hydrate' ? HTML_FROM_SERVER : ''}</div>
      <p class="result notranslate" translate="no"></p>
    </div>`
    ).join('\n    ')}
  </section>`
  ).join('');
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Eine Seite zum Übersetzen</title>
<style>${STYLE}</style>
</head>
<body>
  <div translate="no" class="notranslate">
    <h1>Try React on a translated page</h1>
    <ol>
      <li>Translate this page to English. Chrome: right-click, Translate to English. Safari: the
        translate button in the address bar, or View, Translation.</li>
      <li>Wait until the German text in the boxes is English.</li>
      <li>Click buttons 1 to 6 two or three times each, and number 7 once. New text can be German for a moment.
        That is expected, until the browser translates it too.</li>
      <li>The right box should always do what is written next to the button. A box that turns
        empty or shows red text is an app that broke. Reload to start again.</li>
    </ol>
  </div>
  <p>Das ist eine kleine Seite auf Deutsch. Sie zeigt, was passiert, wenn ein Browser den Text
    übersetzt und die Anwendung danach weiterläuft. Bitte übersetze sie zuerst.</p>
${sections}
${scripts
  .map(
    (script, i) => `<script>
${script.replace(/<\/script/g, '<\\/script')}
(window.columns = window.columns || []).push(addColumn('${COLUMNS[i]}'));
</script>`
  )
  .join('\n')}
<script>
document.addEventListener('click', event => {
  const button = event.target.closest('[data-case]');
  if (button !== null) {
    columns.forEach(run => run(button.dataset.case));
    button.disabled = button.dataset.case === 'hydrate';
  }
});
</script>
</body>
</html>
`;
}

async function main() {
  const [file, ...folders] = process.argv.slice(2);
  const builds = findBuilds(folders);
  if (builds.length !== 2) {
    console.error(
      'Usage: node make-translated-page.js <file.html> <React today> <this branch>'
    );
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    const {text} = await bundleWithBuild(build, 'src/translated-page-app.js', {
      minify: true,
      charset: 'utf8',
    });
    scripts.push(text);
  }
  fs.writeFileSync(file, render(scripts));
  console.log(`Open ${path.resolve(file)} in Chrome and in Safari.`);
}

main();

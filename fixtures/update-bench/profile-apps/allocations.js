'use strict';

// What React and the app allocate in one action, from what index.js saved:
//
//   node profile-apps/allocations.js <folder> <app/action> [phase]

const fs = require('fs');
const {readModules, isReact} = require('./samples');
const {TIMES} = require('./run');

const toFileName = text => text.replace(/[^\w.]+/g, '-');

function getAllocations(folder, action, version, phase) {
  const app = action.startsWith('react-admin')
    ? 'react-admin'
    : action.split('/')[0];
  const modules = readModules(
    fs.readFileSync(`${folder}/app-${app}-${version}.js`, 'utf8')
  );
  const file = `${folder}/${toFileName(`allocations/${action}/${version}/0`)}.json`;
  const head = JSON.parse(fs.readFileSync(file, 'utf8'))[phase];
  const totals = {React: 0, app: 0};
  const sites = new Map();
  const visit = ({callFrame, selfSize, children}, owner) => {
    const {functionName, url, lineNumber} = callFrame;
    const isApp = url.endsWith('app.js');
    // A built-in function belongs to who called it.
    const next = isApp
      ? {isReact: isReact(modules[lineNumber + 1] ?? ''), name: functionName}
      : owner;
    if (next !== null && selfSize > 0) {
      const size = selfSize / 1e3 / (TIMES[phase] ?? 1);
      totals[next.isReact ? 'React' : 'app'] += size;
      if (next.isReact) {
        sites.set(next.name, (sites.get(next.name) ?? 0) + size);
      }
    }
    for (const child of children) {
      visit(child, next);
    }
  };
  visit(head, null);
  return {totals, sites};
}

if (require.main === module) {
  const [folder, action, phase = 'warm'] = process.argv.slice(2);
  for (const version of ['a', 'b']) {
    const {totals, sites} = getAllocations(folder, action, version, phase);
    const top = [...sites].sort((x, y) => y[1] - x[1]).slice(0, 14);
    console.log(
      `${action}, ${phase}, ${version}: React ${totals.React.toFixed(0)} KB, app ${totals.app.toFixed(0)} KB: ${top.map(([name, size]) => `${name || '(anonymous)'} ${size.toFixed(0)}`).join(', ')}`
    );
  }
}

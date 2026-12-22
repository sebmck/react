'use strict';

// How often the functions of React are called in one action, from what index.js saved:
//
//   node profile-apps/calls.js <folder> <app/action> [phase]

const fs = require('fs');
const {readModules, isReact} = require('./samples');
const {TIMES} = require('./run');

const toFileName = text => text.replace(/[^\w.]+/g, '-');

function getCalls(folder, action, version, phase) {
  const app = action.startsWith('react-admin')
    ? 'react-admin'
    : action.split('/')[0];
  const script = fs.readFileSync(`${folder}/app-${app}-${version}.js`, 'utf8');
  const modules = readModules(script);
  const starts = [0];
  for (
    let i = script.indexOf('\n');
    i !== -1;
    i = script.indexOf('\n', i + 1)
  ) {
    starts.push(i + 1);
  }
  const getLine = offset => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return low + 1;
  };
  const file = `${folder}/${toFileName(`calls/${action}/${version}/0`)}.json`;
  const calls = JSON.parse(fs.readFileSync(file, 'utf8'))[phase];
  const result = {React: new Map(), app: 0, functions: {React: 0, app: 0}};
  for (const [name, offset, count] of calls) {
    if (isReact(modules[getLine(offset)] ?? '')) {
      result.React.set(
        name,
        (result.React.get(name) ?? 0) + count / (TIMES[phase] ?? 1)
      );
      result.functions.React++;
    } else {
      result.app += count / (TIMES[phase] ?? 1);
      result.functions.app++;
    }
  }
  return result;
}

module.exports = {getCalls};

if (require.main === module) {
  const [folder, action, phase = 'warm'] = process.argv.slice(2);
  const [a, b] = ['a', 'b'].map(version =>
    getCalls(folder, action, version, phase)
  );
  const sum = ({React}) => [...React.values()].reduce((x, y) => x + y, 0);
  console.log(
    `== ${action}, ${phase}: calls of React ${sum(a).toFixed(0)} / ${sum(b).toFixed(0)}, of the app ${a.app.toFixed(0)} / ${b.app.toFixed(0)}`
  );
  console.log(
    `   different functions: React ${a.functions.React} / ${b.functions.React}, app ${a.functions.app} / ${b.functions.app}`
  );
  const show = ({React}) =>
    [...React]
      .sort((x, y) => y[1] - x[1])
      .slice(0, Number(process.env.TOP || 25))
      .map(([name, count]) => `${name || '(anonymous)'} ${count.toFixed(0)}`)
      .join(', ');
  console.log(`   a: ${show(a)}`);
  console.log(`   b: ${show(b)}`);
}

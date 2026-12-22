'use strict';

// Reads V8's log of a run: which code it threw away and why, which accesses of a property
// see too many shapes, and what it optimized, with which functions in it.

const fs = require('fs');
const readline = require('readline');
const {readModules, isReact} = require('./samples');

const cleanName = name =>
  name.replace(/^exports?[._]|\$\d+$/g, '') || '(anonymous)';

// Returns, for each phase, how often each of these happened in React.
async function readEngineLog(folder) {
  const script = fs.readFileSync(`${folder}/app.js`, 'utf8');
  const modules = readModules(script);
  // Positions in the log have no name, so this looks for the function around them.
  const lines = script.split('\n');
  const getFunction = line => {
    for (let i = line - 1; i >= 0; i--) {
      const match =
        /^\s{0,6}(?:async )?function\*? ([\w$]+)|\b([\w$.]+) = function\b|^\s{0,2}(?:var |const |\}, )?([\w$]+) = (?:function|\()/.exec(
          lines[i]
        );
      if (match) {
        return cleanName(match[1] ?? match[2] ?? match[3]);
      }
    }
    return '(anonymous)';
  };
  const phases = {};
  let phase;
  const start = name => {
    phase = phases[name] = {
      thrownAway: {},
      megamorphic: {},
      optimized: {},
      inlined: {},
      optimizing: {React: 0, app: 0},
    };
  };
  start('before');
  const add = (object, key, amount = 1) => {
    object[key] = (Object.hasOwn(object, key) ? object[key] : 0) + amount;
  };
  const names = new Map();
  const optimized = new Map();
  const log = readline.createInterface({
    input: fs.createReadStream(`${folder}/v8.log`),
  });
  for await (const line of log) {
    const fields = line.split(',');
    if (fields[0] === 'code-creation') {
      const phaseName = /PHASE_(\w+)/.exec(line)?.[1];
      if (phaseName !== undefined) {
        if (phases[phaseName] === undefined) {
          start(phaseName);
        }
        continue;
      }
      const match = /^(\S*) \S*app\.js:(\d+):\d+/.exec(fields[6]);
      if (match) {
        const isOurs = isReact(modules[Number(match[2])] ?? '');
        const name = cleanName(match[1]);
        names.set(fields[7], {name, isOurs});
        const tier = /^[*+]/.exec(fields[8] ?? '')?.[0];
        if (tier && isOurs) {
          add(
            phase.optimized,
            `${name}, ${tier === '*' ? 'TurboFan' : 'Maglev'}`
          );
          if (tier === '*') {
            optimized.set(fields[4], name);
          }
        }
      }
    } else if (fields[0] === 'code-source-info' && optimized.has(fields[1])) {
      const outer = optimized.get(fields[1]);
      optimized.delete(fields[1]);
      phase.inlined[outer] = [
        ...new Set(
          (fields[7] ?? '')
            .split('S')
            .map(address => names.get(address)?.name)
            .filter(Boolean)
        ),
      ].sort();
    } else if (fields[0] === 'code-deopt') {
      const row = Number(/<[^<>]*?:(\d+):\d+>/.exec(line)?.[1]);
      if (isReact(modules[row] ?? '')) {
        // Every call of it that was going on counts, so this is only for each place.
        phase.thrownAway[`${getFunction(row)}: ${fields.at(-1)}`] = 1;
      }
    } else if (fields[0] === 'function' && fields[1] === 'turbofan') {
      const last = [...names.values()].findLast(
        ({name}) => name === cleanName(fields[7])
      );
      if (last) {
        add(phase.optimizing, last.isOurs ? 'React' : 'app', Number(fields[5]));
      }
    } else if (/IC$/.test(fields[0]) && fields[6] === 'N') {
      const row = Number(fields[3]);
      if (isReact(modules[row] ?? '')) {
        phase.megamorphic[`${getFunction(row)}: ${fields[8]}`] = 1;
      }
    }
  }
  delete phases.before;
  return phases;
}

module.exports = {readEngineLog, cleanName};

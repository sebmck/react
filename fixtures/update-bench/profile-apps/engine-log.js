'use strict';

// Reads V8's log of a run: which code was thrown away and how often, which accesses of
// a property see too many shapes, and what was compiled.
//
//   node profile-apps/engine-log.js <folder of a run> [phase]

const fs = require('fs');
const readline = require('readline');
const {readModules, isReact} = require('./samples');

async function readLog(folder) {
  const modules = readModules(fs.readFileSync(`${folder}/app.js`, 'utf8'));
  const phases = {};
  let phase = null;
  const maps = new Map();
  const start = name => {
    phase = phases[name] = {
      deopts: new Map(),
      sites: new Map(),
      compiled: new Map(),
      created: {},
      tiers: new Map(),
    };
  };
  start('before');
  const describe = (line, name) => {
    const file = modules[line] ?? '';
    return {
      isReact: isReact(file),
      file: file.replace(/^.*node_modules\//, ''),
      name,
      line,
    };
  };
  const lines = readline.createInterface({
    input: fs.createReadStream(`${folder}/v8.log`),
  });
  for await (const line of lines) {
    const fields = line.split(',');
    switch (fields[0]) {
      case 'code-creation': {
        const name = fields.slice(6).join(',');
        const marker = /PHASE_(\w+)/.exec(name);
        if (marker) {
          if (phases[marker[1]] === undefined) {
            start(marker[1]);
          }
          break;
        }
        const match = /^(.*?) (?:\S*app\.js)?:(\d+):(\d+)/.exec(name);
        const tier = /,([*+^~])'?$/.exec(line)?.[1] ?? '';
        if (match) {
          const key = `${match[1]}:${match[2]}`;
          const entry = phase.tiers.get(key) ?? {
            ...describe(Number(match[2]), match[1]),
            tiers: '',
          };
          entry.tiers += tier;
          phase.tiers.set(key, entry);
        }
        break;
      }
      case 'code-deopt': {
        // time, size, code, inlining id, script offset, type, location, reason
        const text = fields.slice(6).join(',');
        const position = /<(?:[^<>]*app\.js)?:(\d+):(\d+)/.exec(text);
        const reason = fields[fields.length - 1];
        const type = fields[6];
        const key = `${position?.[1]}:${position?.[2]} ${type} ${reason}`;
        const entry = phase.deopts.get(key) ?? {
          ...describe(Number(position?.[1])),
          type,
          reason,
          count: 0,
        };
        entry.count++;
        phase.deopts.set(key, entry);
        break;
      }
      case 'function': {
        const [, kind, , from, to, took, , name] = fields;
        const entry = phase.compiled.get(kind) ?? {
          count: 0,
          characters: 0,
          ms: 0,
        };
        entry.count++;
        entry.characters += to - from;
        entry.ms += Number(took);
        phase.compiled.set(kind, entry);
        break;
      }
      case 'map-details':
        if (!maps.has(fields[2])) {
          maps.set(fields[2], fields.slice(3).join(',').slice(0, 400));
        }
        break;
      default:
        if (/IC$/.test(fields[0])) {
          // pc, time, line, column, old state, new state, map, name, modifier, reason
          const [kind, , , row, column, from, to, map, name] = fields;
          const key = `${row}:${column} ${kind} ${name}`;
          const entry = phase.sites.get(key) ?? {
            ...describe(Number(row), name),
            kind,
            column,
            states: '',
            maps: new Set(),
          };
          entry.states += to;
          entry.maps.add(map);
          phase.sites.set(key, entry);
        }
    }
  }
  return {phases, maps};
}

// Names of the functions, because the log only has positions.
function createNamer(folder) {
  const lines = fs.readFileSync(`${folder}/app.js`, 'utf8').split('\n');
  return line => {
    for (let i = line - 1; i >= 0 && i > line - 1500; i--) {
      const match =
        /^ {0,6}(?:async )?function\*? ([\w$]+)|^ {0,8}(?:var |const )?([\w$.]+) = (?:async )?(?:function|\()/.exec(
          lines[i]
        );
      if (match) {
        return `${match[1] ?? match[2]}: ${lines[line - 1]?.trim().slice(0, 90)}`;
      }
    }
    return lines[line - 1]?.trim().slice(0, 90);
  };
}

module.exports = {readLog, createNamer};

if (require.main === module) {
  const [folder, only] = process.argv.slice(2);
  readLog(folder).then(({phases, maps}) => {
    const getName = createNamer(folder);
    for (const [name, {deopts, sites, compiled, tiers}] of Object.entries(
      phases
    )) {
      if (only !== undefined && only !== name) {
        continue;
      }
      console.log(`\n== ${name}`);
      for (const [kind, {count, characters, ms}] of compiled) {
        console.log(
          `  ${kind}: ${count}, ${(characters / 1e3).toFixed(0)} KB of source, ${ms.toFixed(1)} ms`
        );
      }
      for (const owner of [true, false]) {
        const all = [...deopts.values()].filter(
          entry => entry.isReact === owner
        );
        console.log(
          `  Deoptimizations in ${owner ? 'React' : 'the app'}: ${all.reduce((sum, {count}) => sum + count, 0)}`
        );
        for (const entry of all
          .sort((a, b) => b.count - a.count)
          .slice(0, owner ? 30 : 6)) {
          console.log(
            `    ${entry.count}x ${entry.type} ${entry.reason} | ${getName(entry.line)}`
          );
        }
      }
      const states = [...sites.values()].filter(
        entry => entry.isReact && /[N]$/.test(entry.states)
      );
      console.log(`  Sites in React that became megamorphic: ${states.length}`);
      for (const entry of states.slice(0, 60)) {
        console.log(
          `    ${entry.kind} .${entry.name} ${entry.maps.size} maps | ${getName(entry.line)}`
        );
      }
      const count = {};
      for (const entry of tiers.values()) {
        if (entry.isReact) {
          for (const tier of entry.tiers) {
            count[tier] = (count[tier] ?? 0) + 1;
          }
        }
      }
      console.log(`  Code for React: ${JSON.stringify(count)}`);
      const again = [...tiers.values()].filter(
        entry => entry.isReact && (entry.tiers.match(/[*+]/g)?.length ?? 0) > 2
      );
      console.log(
        `  Optimized more than twice: ${again.map(entry => `${entry.name} ${entry.tiers}`).join(', ')}`
      );
    }
  });
}

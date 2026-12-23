'use strict';

// Adds up samples: what the page did, whose code it was, and which function.

const {readSamples} = require('./samples');

// A function can also be called `constructor`, which every object already has.
const add = (object, key, amount = 1) => {
  object[key] = (Object.hasOwn(object, key) ? object[key] : 0) + amount;
};

// Everything that React did for the app, by which of its functions is the innermost.
// For what a function calls, like appendChild or a built-in, that's the function.
async function summarize(folder, processId, parts) {
  const phases = {};
  const result = await readSamples(folder, processId, sample => {
    const phase = ((phases[sample.phase] ??= {})[sample.counter] ??= {
      total: 0,
      otherThreads: 0,
      what: {},
      owners: {},
      parts: {},
      tiers: {React: {}, app: {}},
      self: {React: {}, app: {}, builtin: {}},
      withCalls: {React: {}, app: {}},
      builtinsOfReact: {},
      inclusive: {},
      events: {},
      forced: {},
    });
    if (sample.thread !== undefined) {
      phase.otherThreads++;
      return;
    }
    phase.total++;
    const {frames, isNative, event} = sample;
    const ownerIndex = frames.findIndex(({kind}) => kind !== 'builtin');
    const owner = frames[ownerIndex];
    // There's no event around a microtask that runs after an evaluate().
    const what =
      sample.what === 'nothing' && owner !== undefined ? 'script' : sample.what;
    // A layout that script asked for.
    if (what !== 'script') {
      add(phase.what, what);
      if (owner !== undefined) {
        add(phase.forced, `${what}: ${owner.kind}`);
        if (what === 'garbage collection' || what === 'compiling') {
          add(phase.forced, `${what}: ${owner.kind} ${owner.name}`);
        }
      }
      return;
    }
    if (owner === undefined) {
      add(phase.what, 'browser, around script');
      add(phase.events, event.type ?? event.name);
      return;
    }
    const leaf = frames[0];
    const how = isNative
      ? 'native'
      : leaf.kind === 'builtin'
        ? 'builtin'
        : 'own';
    add(phase.what, owner.kind);
    add(phase.owners, `${owner.kind}, ${how}`);
    if (leaf.kind === 'builtin' && !isNative) {
      add(phase.self.builtin, `${leaf.name} < ${owner.kind}`);
      if (owner.kind === 'React') {
        add(phase.builtinsOfReact, `${leaf.name} < ${owner.name}`);
      }
    }
    if (owner.kind === 'harness') {
      return;
    }
    // A function without a name belongs to the one around it.
    const named =
      owner.kind === 'React'
        ? (frames
            .slice(ownerIndex)
            .find(
              ({kind, name}) => kind === 'React' && name !== '(anonymous)'
            ) ?? owner)
        : owner;
    const name = named === owner ? owner.name : `(anonymous) in ${named.name}`;
    if (how === 'own') {
      add(phase.self[owner.kind], name);
      add(phase.tiers[owner.kind], owner.tier);
    } else {
      add(phase.tiers[owner.kind], how);
    }
    add(
      phase.withCalls[owner.kind],
      owner.kind === 'app'
        ? `${owner.name} ${owner.file.replace(/^.*node_modules\//, '')}`
        : name
    );
    if (owner.kind === 'React') {
      add(
        phase.parts,
        `${parts.get(named.name.replace(/^exports?[._]|\$\d+$/g, '')) ?? 'unknown'}`
      );
    }
    const seen = new Set();
    for (const {kind, name} of frames) {
      if (kind === 'React' && !seen.has(name)) {
        seen.add(name);
        add(phase.inclusive, name);
      }
    }
  });
  // How much the browser had to do, which can change although React does the same.
  const work = {};
  const marks = Object.entries(result.marks);
  for (const {start, name, amount} of result.events) {
    if (/^(UpdateLayoutTree|Layout|Paint|MinorGC|MajorGC)$/.test(name)) {
      const [phase] = marks.filter(([, time]) => time <= start).at(-1) ?? [];
      const all = (work[phase] ??= {});
      add(all, name);
      add(all, `${name}: elements`, amount);
    }
  }
  return {phases, work};
}

module.exports = {summarize};

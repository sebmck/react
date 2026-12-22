'use strict';

// Shows which functions make one build faster or slower than another. rows.js and
// updates.js use it with PROFILE=1.

const fs = require('fs');
const path = require('path');
const {withNewPage} = require('./builds');

const PROFILED_UPDATES = 200;
const PROFILE_FOLDER = path.join(__dirname, 'profiles');
const FUNCTIONS_SHOWN = 20;

function addTo(map, name, amount) {
  map.set(name, (map.get(name) || 0) + amount);
}

// The time in each function, without what it called.
function getTimes(profile, updates) {
  const names = new Map(
    profile.nodes.map(({id, callFrame}) => [
      id,
      callFrame.functionName || '(anonymous)',
    ])
  );
  const times = new Map();
  profile.samples.forEach((id, i) => {
    const name = names.get(id);
    if (name !== '(idle)' && name !== '(program)' && name !== '(root)') {
      addTo(times, name, profile.timeDeltas[i] / updates);
    }
  });
  return times;
}

function getCalls(coverage, updates) {
  const calls = new Map();
  for (const {functions} of coverage.result) {
    for (const {functionName, ranges} of functions) {
      addTo(calls, functionName || '(anonymous)', ranges[0].count / updates);
    }
  }
  return calls;
}

// `mount` prepares a page, and `update` updates it a number of times.
async function profileBuild(build, script, label, mount, update) {
  const record = callback =>
    withNewPage(script, async page => {
      await mount(page);
      const session = await page.context().newCDPSession(page);
      await session.send('Profiler.enable');
      return callback(page, session);
    });

  const profile = await record(async (page, session) => {
    await session.send('Profiler.setSamplingInterval', {interval: 100});
    await session.send('Profiler.start');
    await update(page, PROFILED_UPDATES);
    return (await session.send('Profiler.stop')).profile;
  });
  // Counting calls makes everything slower, so it isn't done at the same time. A few
  // updates are enough, because each one does the same.
  const counted = 4;
  const coverage = await record(async (page, session) => {
    await session.send('Profiler.startPreciseCoverage', {callCount: true});
    await update(page, counted);
    return session.send('Profiler.takePreciseCoverage');
  });

  const fileName = `${build.name}-${label.replace(/[^a-z0-9]+/gi, '-')}.cpuprofile`;
  fs.mkdirSync(PROFILE_FOLDER, {recursive: true});
  fs.writeFileSync(
    path.join(PROFILE_FOLDER, fileName),
    JSON.stringify(profile)
  );
  return {
    fileName,
    times: getTimes(profile, PROFILED_UPDATES),
    calls: getCalls(coverage, counted),
  };
}

// Prints the functions with the largest difference between the first and the last
// build. With one build, those are the slowest ones.
async function printProfiles(builds, scripts, label, mount, update) {
  const results = [];
  for (let i = 0; i < builds.length; i++) {
    results.push(
      await profileBuild(builds[i], scripts[i], label, mount, update)
    );
  }
  const last = results[results.length - 1];
  const first = builds.length > 1 ? results[0] : {times: new Map()};
  const getDifference = name =>
    (last.times.get(name) || 0) - (first.times.get(name) || 0);
  const names = new Set(results.flatMap(({times}) => [...times.keys()]));
  const sorted = [...names].sort(
    (a, b) => Math.abs(getDifference(b)) - Math.abs(getDifference(a))
  );

  const formatTime = time => (time / 1000).toFixed(3).padStart(12);
  const printRow = (name, getTime, getCount) =>
    console.log(
      name.slice(0, 43).padEnd(44) +
        results.map(result => formatTime(getTime(result))).join('') +
        results.map(result => getCount(result).padStart(16)).join('')
    );
  console.log(`\n${label}`);
  console.log(
    'in one update'.padEnd(44) +
      builds.map(({name}) => `${name} ms`.padStart(12)).join('') +
      builds.map(({name}) => `${name} calls`.padStart(16)).join('')
  );
  printRow(
    'everything',
    ({times}) => [...times.values()].reduce((a, b) => a + b, 0),
    () => ''
  );
  for (const name of sorted.slice(0, FUNCTIONS_SHOWN)) {
    printRow(
      name,
      ({times}) => times.get(name) || 0,
      // The garbage collector and built-in functions aren't counted.
      ({calls}) => (calls.has(name) ? String(Math.round(calls.get(name))) : '-')
    );
  }
  console.log(
    `Saved: ${results.map(({fileName}) => `profiles/${fileName}`).join(', ')}`
  );
}

module.exports = {printProfiles};

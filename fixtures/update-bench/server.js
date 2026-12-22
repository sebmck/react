'use strict';

// Measures how long it takes to render HTML, and how large it is.
//
//   node server.js <build> [another build] [--only shop string]
//
// It only needs Node. Each build needs react-dom/server, and has its own
// processes that take turns. To compare with other libraries, set PREACT to a
// folder that has preact and preact-render-to-string in its node_modules.
//
//   ROUNDS=9      Processes for each build.
//   PROFILE=1     Print the slowest functions instead.
//   SAVE=<file>   Keep every measurement in a file.

const {execFileSync} = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {createRequire} = require('module');
const {Writable} = require('stream');
const {createPages} = require('./src/server-pages');

const TIME_PER_CASE = Number(process.env.TIME || 400);

// React suggests boundaries for a large page, but the page is complete.
function isAboutSize(error) {
  return error.message.startsWith('This rendered a large document');
}

function getReactCases(root) {
  // In the repository, react-dom would find another copy of React.
  const Module = require('module');
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    return resolve.call(
      this,
      /^(react|react-dom|scheduler)(\/|$)/.test(request)
        ? path.join(root, request)
        : request,
      ...rest
    );
  };
  const React = require('react');
  const {jsx} = require('react/jsx-runtime');
  const node = require('react-dom/server.node');
  const edge = require('react-dom/server.edge');
  const pages = createPages({...React, jsx});
  const outputs = {
    // V8 only puts a string together once something reads it, so the work of
    // sending it is included for these too.
    string: page => Buffer.from(node.renderToString(page())),
    static: page => Buffer.from(node.renderToStaticMarkup(page())),
    node: page =>
      new Promise((done, failed) => {
        const chunks = [];
        const destination = new Writable({
          write(chunk, encoding, callback) {
            chunks.push(chunk);
            callback();
          },
          final(callback) {
            callback();
            done(Buffer.concat(chunks));
          },
        });
        const {pipe} = node.renderToPipeableStream(page(), {
          onError(error) {
            if (!isAboutSize(error)) {
              failed(error);
            }
          },
          onShellReady() {
            pipe(destination);
          },
        });
      }),
    web: async page => {
      const stream = await edge.renderToReadableStream(page(), {
        onError(error) {
          if (!isAboutSize(error)) {
            console.error(error);
            process.exit(1);
          }
        },
      });
      const chunks = [];
      for await (const chunk of stream) {
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },
  };
  const cases = {};
  for (const name in pages) {
    for (const output in outputs) {
      if (
        name === 'suspended' &&
        (output === 'string' || output === 'static')
      ) {
        continue;
      }
      cases[`${name} ${output}`] = () => outputs[output](pages[name]);
    }
  }
  return cases;
}

function getPreactCases(root) {
  const load = createRequire(path.join(root, 'index.js'));
  const preact = load('preact');
  const {renderToString} = load('preact-render-to-string');
  const {jsx} = load('preact/jsx-runtime');
  const pages = createPages({
    jsx,
    ...load('preact/hooks'),
    createContext: preact.createContext,
  });
  const cases = {};
  for (const name in pages) {
    cases[`${name} string`] = () => Buffer.from(renderToString(pages[name]()));
  }
  return cases;
}

async function runCases(kind, root, only) {
  const cases = kind === 'preact' ? getPreactCases(root) : getReactCases(root);
  const results = {};
  for (const name of Object.keys(cases)) {
    const words = name.split(' ');
    if (only.length > 0 && !only.every(word => words.includes(word))) {
      continue;
    }
    const render = cases[name];
    const html = await render();
    // Let it get optimized first.
    let end = performance.now() + TIME_PER_CASE;
    while (performance.now() < end) {
      await render();
    }
    const times = [];
    end = performance.now() + TIME_PER_CASE;
    while (performance.now() < end || times.length < 5) {
      const start = performance.now();
      await render();
      times.push(performance.now() - start);
    }
    results[name] = {
      time: getMedian(times),
      bytes: Buffer.byteLength(html),
      gzip: zlib.gzipSync(html).length,
      hash: crypto.createHash('sha1').update(html).digest('hex').slice(0, 8),
    };
  }
  return results;
}

async function profile(root, only) {
  const cases = getReactCases(root);
  const {Session} = require('inspector/promises');
  for (const name of Object.keys(cases)) {
    if (
      only.length > 0 &&
      !only.every(word => name.split(' ').includes(word))
    ) {
      continue;
    }
    const render = cases[name];
    const warm = performance.now() + 500;
    while (performance.now() < warm) {
      await render();
    }
    const session = new Session();
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', {interval: 200});
    await session.post('Profiler.start');
    const end = performance.now() + 3000;
    let count = 0;
    while (performance.now() < end) {
      await render();
      count++;
    }
    const {profile: result} = await session.post('Profiler.stop');
    session.disconnect();
    const times = new Map();
    const nodes = new Map(result.nodes.map(node => [node.id, node]));
    result.samples.forEach((id, i) => {
      const {functionName, url} = nodes.get(id).callFrame;
      const label =
        (functionName || '(anonymous)') +
        (url.includes('react') || url === ''
          ? ''
          : ' [' + path.basename(url) + ']');
      times.set(label, (times.get(label) || 0) + result.timeDeltas[i] / 1000);
    });
    console.log(`\n${name}, ms per render`);
    for (const [label, time] of [...times]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 32)) {
      console.log(`  ${(time / count).toFixed(3).padStart(8)}  ${label}`);
    }
  }
}

function getMedian(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function main(roots, only) {
  const rounds = Number(process.env.ROUNDS || 5);
  const versions = roots.map(root => ({
    name: path.basename(root),
    kind: 'react',
    root: path.resolve(root),
    runs: [],
  }));
  if (process.env.PREACT) {
    versions.push({
      name: 'preact',
      kind: 'preact',
      root: path.resolve(process.env.PREACT),
      runs: [],
    });
  }
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < versions.length; i++) {
      const version = versions[(i + round) % versions.length];
      const output = execFileSync(
        process.execPath,
        [__filename, '--child', version.kind, version.root, ...only],
        {env: {...process.env, NODE_ENV: 'production'}, encoding: 'utf8'}
      );
      version.runs.push(JSON.parse(output));
    }
  }
  if (process.env.SAVE) {
    fs.writeFileSync(process.env.SAVE, JSON.stringify(versions, null, 2));
  }
  for (const name of Object.keys(versions[0].runs[0])) {
    console.log(`\n${name}`);
    for (const {name: version, runs} of versions) {
      if (runs[0][name] === undefined) {
        continue;
      }
      const times = runs.map(run => run[name].time);
      const {bytes, gzip, hash} = runs[0][name];
      console.log(
        `  ${version.padEnd(14)} ${getMedian(times).toFixed(2).padStart(7)} ms` +
          `  (${Math.min(...times).toFixed(2)} to ${Math.max(...times).toFixed(2)})` +
          `  ${(bytes / 1000).toFixed(1)} KB, ${(gzip / 1000).toFixed(1)} gzipped  ${hash}`
      );
    }
  }
}

const args = process.argv.slice(2);
if (args[0] === '--child') {
  runCases(args[1], args[2], args.slice(3)).then(results =>
    process.stdout.write(JSON.stringify(results))
  );
} else {
  const onlyIndex = args.indexOf('--only');
  const roots = onlyIndex === -1 ? args : args.slice(0, onlyIndex);
  const only = onlyIndex === -1 ? [] : args.slice(onlyIndex + 1);
  if (roots.length === 0) {
    console.error(
      'Usage: node server.js <build> [another build] [--only shop]'
    );
    process.exit(2);
  }
  if (process.env.PROFILE === '1') {
    process.env.NODE_ENV = 'production';
    profile(path.resolve(roots[0]), only);
  } else {
    main(roots, only);
  }
}

'use strict';

// Serves pages that were made for an old version of Next.js, which comes with a React of
// its own. They only need its links, its router and a font. library-tests.js copies this
// to /tmp, and it uses the esbuild of the library. It runs in the folder with the pages.

const fs = require('fs');
const http = require('http');
const path = require('path');
const {createRequire} = require('module');

const esbuild = createRequire(
  fs.realpathSync('/mnt/library/node_modules/tsup/package.json')
)('esbuild');

const NEXT = {
  'next/link': `
    import * as React from 'react';
    export default function Link(props) {
      return React.createElement('a', {...props, onClick(event) {
        event.preventDefault();
        history.pushState(null, '', props.href);
        dispatchEvent(new Event('popstate'));
      }});
    }`,
  'next/router': `
    export function useRouter() {
      return {isReady: true, query: Object.fromEntries(new URLSearchParams(location.search))};
    }`,
};

function findPages(folder) {
  return fs
    .readdirSync(folder, {recursive: true})
    .filter(
      file => /\.tsx$/.test(file) && !/(^|\/)(_app|layout)\.tsx$/.test(file)
    )
    .map(file => {
      const route = file
        .replace(/\.tsx$/, '')
        .replace(/(^|\/)(page|index)$/, '');
      return `${JSON.stringify('/' + route)}: () => import('./${folder}/${file}')`;
    });
}

const folder = fs.existsSync('pages') ? 'pages' : 'src/app';
const css = fs.readFileSync(
  folder === 'pages' ? 'style.css' : 'pages.css',
  'utf8'
);
const entry = `
  import * as React from 'react';
  import {createRoot} from 'react-dom/client';
  const pages = {${findPages(folder).join(',')}};
  const root = createRoot(document.getElementById('root'));
  async function show() {
    const {default: Page} = await pages[location.pathname]();
    React.startTransition(() => root.render(<Page key={location.pathname} />));
  }
  addEventListener('popstate', show);
  show();
`;

esbuild
  .build({
    stdin: {contents: entry, resolveDir: process.cwd(), loader: 'tsx'},
    bundle: true,
    write: false,
    outdir: '/pages',
    jsx: 'automatic',
    // The library and the pages can have different versions, which are the same build now.
    alias: {
      react: path.resolve('node_modules/react'),
      'react-dom': path.resolve('node_modules/react-dom'),
    },
    define: {'process.env.NODE_ENV': '"development"'},
    plugins: [
      {
        name: 'next',
        setup(build) {
          build.onResolve({filter: /^next\//}, ({path: name}) => ({
            path: name,
            namespace: 'next',
          }));
          build.onLoad({filter: /.*/, namespace: 'next'}, ({path: name}) => ({
            contents: NEXT[name],
            resolveDir: process.cwd(),
          }));
        },
      },
    ],
  })
  .then(({outputFiles}) => {
    const getOutput = extension =>
      outputFiles.find(file => file.path.endsWith(extension))?.text || '';
    http
      .createServer((request, response) => {
        const isScript = request.url === '/pages.js';
        response.setHeader(
          'Content-Type',
          isScript ? 'text/javascript' : 'text/html; charset=utf-8'
        );
        response.end(
          isScript
            ? getOutput('.js')
            : `<!DOCTYPE html><meta name="viewport" content="width=device-width">` +
                `<style>${css}${getOutput('.css')}</style><body><div id="root"></div>` +
                `<script src="/pages.js"></script></body>`
        );
      })
      .listen(3000);
  });

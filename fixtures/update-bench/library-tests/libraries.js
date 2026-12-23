'use strict';

// The libraries that library-tests.js runs the tests of, and how.
//
//   repository, tag, commit   Where it is. The commit has to be the one of the tag.
//   edits                     Changes to its files: [file, text, replacement].
//   install                   Always without the scripts of its packages.
//   build                     What the tests need.
//   suites                    Their commands write a report to /tmp/result.json. $FILES
//                             is empty, or the files to run again. The biggest are first.
//   different                 Tests that fail on purpose, or because they check
//                             something that may change, such as how often a component
//                             renders. With a space at the end, it's the start of the names.
//   known                     Tests that fail with React's production files, although they
//                             shouldn't, or in a race, with the reason. They don't fail the script, but it always
//                             prints them. This isn't for what's different on purpose.
//   cores                     How many processes a suite uses, if it isn't 4.
//   production                Runs before the suites with --production, for libraries that
//                             have their own copy of React's renderer. So they test our
//                             `react` and `scheduler`, not our renderer. The files are
//                             back afterwards.
//
// today.json has the tests that already fail with React today.

const PNPM_LOCKFILE = 'aube install --ignore-scripts --frozen-lockfile';
const AUBE = 'aube install --ignore-scripts --no-frozen-lockfile';
const YARN = 'yarn install --ignore-scripts --frozen-lockfile';
const YARN_BERRY =
  'YARN_NODE_LINKER=node-modules yarn install --immutable --mode=skip-build';
const VITEST =
  'vitest run --reporter=json --outputFile.json=/tmp/result.json $FILES';
const JEST =
  '--reporters=/tmp/jest-reporter.js --maxWorkers=$CORES --coverage=false $FILES';

// The packages without React can't differ.
const LEXICAL = VITEST.replace('$FILES', '${FILES:-packages/lexical-react/}');

const PLAYWRIGHT =
  'PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/result.json' +
  ' playwright test --reporter=json --workers=$CORES $FILES';
// Next.js 13 has its own React.
const WITHOUT_NEXT = [
  'playwright.config.ts',
  'npm run dev',
  'node /tmp/pages-server.js',
];

const ACTIONS =
  'Actions that start in different events do not wait for each other';
const RENDERS = 'It counts renders, and there are fewer';

module.exports = {
  zustand: {
    repository: 'pmndrs/zustand',
    tag: 'v5.1.1',
    commit: '599b8d288c51ce2b395bbeb27f2f6f53bef2fbc9',
    install: PNPM_LOCKFILE,
    suites: {zustand: {command: VITEST}},
  },
  jotai: {
    repository: 'pmndrs/jotai',
    tag: 'v2.20.3',
    commit: '3e0b9ffad54b2fbedf2165a82d06ae6bcf1ebd67',
    install: PNPM_LOCKFILE,
    suites: {jotai: {command: VITEST}},
  },
  'react-redux': {
    repository: 'reduxjs/react-redux',
    tag: 'v9.3.2',
    commit: '7b9c302c827718ea4abd6dc66ba3dccce38495b2',
    install: PNPM_LOCKFILE,
    suites: {'react-redux': {command: VITEST}},
  },
  'react-query': {
    repository: 'TanStack/query',
    tag: '@tanstack/react-query@5.108.9',
    commit: '40991b1632e48d50b43c0016fdf4253bd78bc62e',
    install: PNPM_LOCKFILE,
    suites: {
      'react-query': {
        folder: 'packages/react-query',
        command: `${VITEST} --typecheck.enabled=false`,
      },
    },
  },
  'react-virtual': {
    repository: 'TanStack/virtual',
    tag: '@tanstack/react-virtual@3.15.4',
    commit: '8fdfad5ea9277a2fde2627e2b165068e69a27f6f',
    install: PNPM_LOCKFILE,
    build: 'cd packages/virtual-core && ../../node_modules/.bin/vite build',
    suites: {
      'react-virtual': {
        folder: 'packages/react-virtual',
        command: `${VITEST} --typecheck.enabled=false`,
      },
      'react-virtual in Chromium, production': {
        folder: 'packages/react-virtual',
        command: PLAYWRIGHT,
      },
    },
  },
  'react-window': {
    repository: 'bvaughn/react-window',
    tag: '2.5.7',
    commit: '3a905d94303ce3c77394f1a16c956fd33d80d862',
    install: PNPM_LOCKFILE,
    suites: {'react-window': {command: VITEST}},
  },
  'react-spring': {
    repository: 'pmndrs/react-spring',
    tag: 'v10.1.2',
    commit: '59b1e5306402d3039120e2da464b66e10b1a1aa1',
    install: PNPM_LOCKFILE,
    suites: {
      'react-spring': {command: `${VITEST} --project unit --project e2e`},
    },
  },
  'floating-ui': {
    repository: 'floating-ui/floating-ui',
    tag: '@floating-ui/react@0.27.20',
    commit: '12d94738472e922e1b3fa31b02b2b61b9ed77e6a',
    install: PNPM_LOCKFILE,
    build:
      '(cd config && tsc -b) && for name in utils core dom react-dom; do' +
      ' (cd packages/$name && rollup -c) || exit 1; done',
    suites: {'floating-ui': {folder: 'packages/react', command: VITEST}},
  },
  radix: {
    repository: 'radix-ui/primitives',
    tag: '1.6.7',
    commit: '9aebdd45abd447b84092ecf20f8bcd27f2398c36',
    // aube only accepts patches with a version. This one is for releases.
    edits: [
      ['pnpm-workspace.yaml', /^patchedDependencies:\n.*\n/m, ''],
      ['pnpm-lock.yaml', /^patchedDependencies:\n.*\n\n/m, ''],
    ],
    install: PNPM_LOCKFILE,
    suites: {radix: {command: VITEST}},
  },
  'headless-ui': {
    repository: 'tailwindlabs/headlessui',
    tag: '@headlessui/react@v2.2.10',
    commit: 'd13526d02a2de92c4ad7b62c15cd980636543fe2',
    install: PNPM_LOCKFILE,
    suites: {
      'headless-ui': {
        folder: 'packages/@headlessui-react',
        command: `jest ${JEST}`,
      },
    },
  },
  swr: {
    repository: 'vercel/swr',
    tag: 'v2.5.1',
    commit: '7173e55b2a175dee455612c5fa067383345c392f',
    install: PNPM_LOCKFILE,
    suites: {swr: {command: `jest ${JEST}`}},
  },
  motion: {
    repository: 'motiondivision/motion',
    tag: 'v12.43.0',
    commit: 'a4ef40a5dd378205a41dbb19e7fad04e3280607f',
    install: YARN_BERRY,
    build:
      'for name in motion-utils motion-dom; do' +
      ' (cd packages/$name && tsc -p . && rollup -c) || exit 1; done;' +
      ' cd packages/framer-motion && tsc --noEmitOnError -p . && rollup -c',
    suites: {
      motion: {
        folder: 'packages/framer-motion',
        command: `jest --config jest.config.json ${JEST}`,
      },
    },
  },
  'base-ui': {
    repository: 'mui/base-ui',
    tag: 'v1.10.0',
    commit: '37df60d928737a60a7068da7adf8e7513147ee25',
    install: PNPM_LOCKFILE,
    suites: {
      'base-ui in Chromium': {
        cores: 8,
        command: `VITEST_ENV=chromium ${VITEST} --project @base-ui/react`,
      },
      'base-ui': {
        cores: 8,
        command: `VITEST_ENV=jsdom ${VITEST} --project @base-ui/react`,
      },
      'base-ui in Chromium, production': {
        command:
          'export NODE_ENV=production;' +
          ' vite build --config test/e2e/vite.config.mjs &&' +
          ' { serve test/e2e -p 5173 >/dev/null 2>&1 & } &&' +
          ' until curl -s localhost:5173 >/dev/null; do sleep 0.2; done &&' +
          ` VITEST_ENV=chromium ${VITEST} --project e2e`,
      },
    },
  },
  mui: {
    repository: 'mui/material-ui',
    tag: 'v9.6.0',
    commit: '595a6eb64f2c629d0bfaaad43aca86862e963d7c',
    install: AUBE,
    suites: {
      mui: {cores: 6, command: `TEST_SCOPE=node ${VITEST}`},
      'mui in Chromium': {
        cores: 6,
        command: `TEST_SCOPE=browser ${VITEST}`,
        different: {
          'onLoad of an empty iframe is called, right after the commit': [
            '<Modal /> focus focus stealing does not steal focus from other frames',
          ],
        },
      },
    },
  },
  'react-aria': {
    repository: 'adobe/react-spectrum',
    tag: '@adobe/react-spectrum@3.47.8',
    commit: 'dc1ebd8570b660daea0af0212b12fe1e3b348fa0',
    install: YARN_BERRY,
    build:
      'for name in ui workflow; do' +
      ' yarn workspace @spectrum-icons/$name make-icons &&' +
      ' yarn workspace @spectrum-icons/$name build-icons || exit 1; done',
    suites: {
      'react-aria': {
        cores: 8,
        known: {
          'TableView drag and drop should only count the selected keys that exist in the collection when dragging and dropping':
            'A race that React today loses as often: 5 of 7 times each.',
        },
        command: `jest ${JEST}`,
      },
    },
  },
  'user-event': {
    repository: 'testing-library/user-event',
    tag: 'v14.6.1',
    commit: 'd42954be66484bcf78486a298cc37f8a7c9e4bea',
    edits: [['pnpm-workspace.yaml', null, 'overrides:\n  rollup: 2.79.2\n']],
    install: AUBE,
    suites: {
      'user-event': {command: `kcd-scripts test --watch=false ${JEST}`},
    },
  },
  'testing-library': {
    repository: 'testing-library/react-testing-library',
    tag: 'v16.3.3',
    commit: '20ce75f2907ca0e5c5a8ae595c0e9a4e368c7800',
    // There's no lockfile, and aube doesn't trust how newer versions were published.
    edits: [['pnpm-workspace.yaml', null, 'overrides:\n  rollup: 2.79.2\n']],
    install: AUBE,
    suites: {
      'testing-library': {
        command: `kcd-scripts test --watch=false ${JEST}`,
        different: {
          'act rejects a task later, and the test does not wait for it': [
            'cleans up IS_REACT_ACT_ENVIRONMENT if its async callback throws',
          ],
        },
      },
    },
  },
  downshift: {
    repository: 'downshift-js/downshift',
    tag: 'v9.6.0',
    commit: '21bd223b4e0d89e310651ad0eefc4ccb0cc39afb',
    edits: [
      ['pnpm-workspace.yaml', null, 'overrides:\n  detect-port: 1.6.0\n'],
    ],
    install: AUBE,
    suites: {
      downshift: {
        command: `kcd-scripts test --watch=false ${JEST}`,
        different: {
          'onMouseLeave is called if the element under the mouse was removed': [
            'props stateReducer is called only once on item selection',
          ],
        },
      },
    },
  },
  'react-hook-form': {
    repository: 'react-hook-form/react-hook-form',
    tag: 'v7.94.0',
    commit: '236477d0660dc03c99f8f194a0c3399dce7fe229',
    install: PNPM_LOCKFILE,
    suites: {
      'react-hook-form': {
        command: `jest --config ./scripts/jest/jest.config.js ${JEST}`,
        different: {
          'onChange is called for the same text again after a reset': [
            'useWatch return defaultValue with shouldUnregister set to true and keepDefaultValues',
          ],
          [RENDERS]: [
            'useWatch fieldArray with shouldUnregister true watch correct input update with single field array input',
          ],
        },
      },
    },
  },
  'react-router': {
    repository: 'remix-run/react-router',
    tag: 'react-router@8.5.5',
    commit: 'd4bd6c3d8dfc34c4bb8fe4f0329edbf02e38585d',
    install: AUBE,
    build: 'cd packages/react-router && tsdown',
    suites: {
      'react-router': {
        folder: 'packages/react-router',
        command:
          'node --experimental-vm-modules --no-warnings' +
          ` ../../node_modules/jest/bin/jest.js ${JEST}`,
        different: {
          // Some of these only fail because an action of the ones before never ends.
          [ACTIONS]: ['react transitions '],
          [RENDERS]: [
            'createMemoryRouter defer freezes the UI for aborted deferreds',
          ],
          'A <link> moves into the head when it hydrates': [
            'preserves the server nonce without hydration warnings for page descriptor data and module links',
            'preserves the server nonce without hydration warnings for RSC page descriptor data link',
          ],
        },
      },
    },
  },
  'react-three-fiber': {
    repository: 'pmndrs/react-three-fiber',
    tag: 'v9.8.2',
    commit: 'd74622ea8ed717f7212d7e19d65ff3e325508389',
    install: YARN,
    // It has its own copy of react-reconciler, with changes.
    build: 'preconstruct dev && vite build',
    production:
      `sed -i 's/process.env.NODE_ENV/"production"/g'` +
      ' packages/fiber/react-reconciler/index.js &&' +
      " sed -i 's/ queueMicrotask(callback)/" +
      ' (globalThis as any)[Symbol.for("react.production-act")].queueMicrotask(callback)/\'' +
      ' packages/fiber/src/core/reconciler.tsx &&' +
      ' ! grep -q process.env.NODE_ENV packages/fiber/react-reconciler/index.js &&' +
      ' grep -q react.production-act packages/fiber/src/core/reconciler.tsx',
    suites: {'react-three-fiber': {command: `jest ${JEST}`}},
  },
  'react-pdf': {
    repository: 'diegomura/react-pdf',
    tag: '@react-pdf/renderer@4.9.2',
    commit: '3d0e2dad461f4896e40794932ebcd39e60da24b7',
    install: YARN,
    build: 'lerna run build',
    production:
      `sed -i 's/process.env.NODE_ENV/"production"/g'` +
      ' packages/reconciler/lib/reconciler-*.js &&' +
      ' ! grep -q process.env.NODE_ENV packages/reconciler/lib/reconciler-*.js',
    suites: {
      'react-pdf': {folder: 'packages/renderer', command: VITEST},
    },
  },
  lexical: {
    repository: 'facebook/lexical',
    tag: 'v0.54.0',
    commit: '25b882554ddecda9f7834ba5395b0c3f28e72bcd',
    // aube doesn't trust how some packages of these were published.
    edits: [
      [
        'pnpm-workspace.yaml',
        /^packages:\n(  - .*\n)+/,
        "packages:\n  - 'packages/*'\n  - '!packages/lexical-playground'\n" +
          "  - '!packages/lexical-website'\n  - '!packages/lexical-website-new'\n" +
          "  - '!packages/lexical-devtools'\n",
      ],
    ],
    install: AUBE,
    suites: {
      lexical: {command: `${LEXICAL} --project unit`},
      'lexical in Chromium': {command: `${LEXICAL} --project browser`},
    },
  },
  slate: {
    repository: 'ianstormtaylor/slate',
    tag: 'slate-react@0.148.0',
    commit: 'b976c400dfadf9f8308e853d09262590974813d9',
    install: YARN_BERRY,
    build:
      'NODE_ENV=production rollup --config ./config/rollup/rollup.config.js' +
      ' --bundleConfigAsCjs',
    suites: {slate: {command: `jest --config jest.config.js ${JEST}`}},
  },
  'react-prosemirror': {
    repository: 'handlewithcarecollective/react-prosemirror',
    tag: 'v4.0.2',
    commit: 'b52c45869c4c31dd339b8f87cffab6b5524d7737',
    // It's tested with React 18, and needs the react-reconciler of the same version.
    edits: [
      ['package.json', '"react": "^18.2.0"', '"react": "19.2.0"'],
      ['package.json', '"react-dom": "^18.2.0"', '"react-dom": "19.2.0"'],
      [
        'package.json',
        '"react-reconciler": "^0.29.0"',
        '"react-reconciler": "0.33.0"',
      ],
      // aube doesn't trust how newer versions were published.
      ['pnpm-workspace.yaml', null, "overrides:\n  '@yarnpkg/libzip': 3.2.1\n"],
    ],
    install: AUBE,
    // Its other tests don't work with Node 26.
    suites: {
      'react-prosemirror in Chromium': {
        command: `${VITEST} --project chromium-desktop --project pixel-7`,
      },
    },
  },
  'hello-pangea-dnd': {
    repository: 'hello-pangea/dnd',
    tag: 'v18.0.1',
    commit: '410173402853654f64436d116d68e3f89359d496',
    install: PNPM_LOCKFILE,
    suites: {
      'hello-pangea-dnd': {
        command: `jest --config ./jest.config.ts ${JEST}`,
        different: {
          'The first root listens to pageshow on the window, once and for good':
            ['with: mouse should remove all window listeners when unmounting'],
        },
      },
    },
  },
  'tanstack-router': {
    repository: 'TanStack/router',
    tag: '@tanstack/react-router@1.171.0',
    commit: 'b8fbe03407df72f2c951a40b66255a47ff70635a',
    // The examples and end-to-end tests have hundreds of packages.
    edits: [
      ['pnpm-workspace.yaml', /^ *- '(benchmarks|examples|e2e)\/.*\n/gm, ''],
    ],
    install: AUBE,
    build:
      'for name in history router-core; do' +
      ' (cd packages/$name && vite build) || exit 1; done',
    suites: {
      'tanstack-router': {
        folder: 'packages/react-router',
        command: `${VITEST} --typecheck.enabled=false`,
      },
    },
  },
  ariakit: {
    repository: 'ariakit/ariakit',
    tag: '@ariakit/react@0.4.44',
    commit: 'a1059065757c2e94ddbf959333251290c0bc67e0',
    install: PNPM_LOCKFILE,
    suites: {
      ariakit: {cores: 8, command: `${VITEST} --project react --project dom`},
    },
  },
  apollo: {
    repository: 'apollographql/apollo-client',
    tag: '@apollo/client@4.3.12',
    commit: 'f653ad4309a6f14aa515a50b3aa6cdf33d79339b',
    install: PNPM_LOCKFILE,
    suites: {
      apollo: {
        // Both click, and expect that everything is done before data arrives 10 ms later.
        known: {
          'works with startTransition to change variables':
            'React today loses it less often: 36 of 208 times, and 114 of 208. On a server with' +
            ' more to do, it was 107 and 174 of 216. The first fallback of a page takes longer,' +
            ' because more functions compile for it.',
          '`fetchMore` works with startTransition to allow React to show stale UI until finished suspending':
            'React today loses it too: 31 of 208 times, and 33 of 208. On a server with more to' +
            ' do, it was 44 and 78 of 216.',
          '`refetch` works with startTransition to allow React to show stale UI until finished suspending':
            'React today loses it too: 30 of 208 times, and 45 of 208. On a server with more to' +
            ' do, it was 54 and 85 of 216.',
          'useSuspenseQuery `refetch` works with startTransition to allow React to show stale UI until finished suspending':
            'A race that React today loses as often: 6 of 36 times, and 6 of 37.',
        },
        command:
          'node --expose-gc --experimental-import-meta-resolve --no-warnings' +
          ' node_modules/jest/bin/jest.js --config ./config/jest.config.ts' +
          ` --selectProjects 'ReactDOM 19' ${JEST}`,
        different: {
          'It has the exact text of the scripts in the HTML, which also work in a hidden tab':
            [
              'prerenderToNodeStream: AbortSignal times out during render - can be resumed with `resumeAndPrerender`',
            ],
        },
      },
    },
  },
  'tanstack-table': {
    repository: 'TanStack/table',
    tag: '@tanstack/react-table@9.3.7',
    commit: '32ff83bb6abdad2cc5d7b91ab3ea7bfefcaadbb6',
    edits: [['pnpm-workspace.yaml', /^ *- '?"?(examples|docs)\/.*\n/gm, '']],
    install: AUBE,
    // It fails at the end, because it checks the package with pnpm.
    build: 'cd packages/table-core && (tsdown || test -d dist)',
    suites: {
      'tanstack-table': {
        folder: 'packages/react-table',
        command: `${VITEST} --typecheck.enabled=false`,
      },
    },
  },
  'tanstack-form': {
    repository: 'TanStack/form',
    tag: '@tanstack/react-form@1.33.6',
    commit: '9e4588b8109c52bb37f378367f10434116d5a27d',
    edits: [['pnpm-workspace.yaml', /^ *- '?"?examples\/.*\n/gm, '']],
    install: AUBE,
    build: 'rm -r examples; cd packages/form-core && vite build',
    suites: {
      'tanstack-form': {
        folder: 'packages/react-form',
        // It wants Chrome on CI.
        command: `CI= ${VITEST} --typecheck.enabled=false --coverage.enabled=false`,
      },
    },
  },
  cmdk: {
    repository: 'pacocoursey/cmdk',
    tag: 'v1.1.1',
    commit: 'fb4ea04e9ec211777fbb39c6104e3c5f2ee107d2',
    edits: [
      WITHOUT_NEXT,
      ['playwright.config.ts', 'Desktop Safari', 'Desktop Chrome'],
    ],
    install: PNPM_LOCKFILE,
    build: 'cd cmdk && tsup src',
    suites: {'cmdk in Chromium': {command: PLAYWRIGHT}},
  },
  vaul: {
    repository: 'emilkowalski/vaul',
    tag: 'v1.1.2',
    commit: '73d06cdd3fd990bf4b83214cfe240c246908af0d',
    edits: [
      WITHOUT_NEXT,
      // For esbuild.
      [
        'package.json',
        '"devDependencies": {',
        '"devDependencies": {"tsup": "8.0.1",',
      ],
    ],
    // aube can't read this old lockfile.
    install: `rm pnpm-lock.yaml && ${AUBE}`,
    build:
      'tsup src/index.tsx --format esm,cjs --no-dts && cd test &&' +
      ' tailwindcss -i src/app/globals.css -o pages.css',
    suites: {'vaul in Chromium': {command: `${PLAYWRIGHT} --project Pixel`}},
  },
};

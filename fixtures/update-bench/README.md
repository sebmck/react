# Update Benchmark

Compares two or more builds of React: how long updates take, how large React is, and whether random apps behave the same.

## Prerequisites

Install the dependencies of the repository, then those of the fixture:

```sh
yarn install
cd fixtures/update-bench
yarn install
yarn playwright install chromium
```

Then make a build of each version you want to compare. This needs Java, like every build of React:

```sh
yarn build-react /tmp/before main
yarn build-react /tmp/after
```

The first one builds a branch or commit, the second one your files as they are now. Both work in a temporary copy, so nothing in your checkout changes. `DEV=1` makes a development build.

## Scripts

Each takes the folders of the builds. The first is what the others are compared to.

| Script | Purpose |
| --- | --- |
| `yarn rows /tmp/before /tmp/after` | How long an update of 4,000 rows takes, for each kind of row in [src/row-kinds.js](src/row-kinds.js). `--only plain portal` runs some of them, and `ROUNDS=9` more rounds than 5. `PROFILE=1` records a CPU profile of each instead. |
| `yarn lists /tmp/before /tmp/after` | Adding and removing thousands of elements, how many are created, and updates of deep trees. |
| `yarn memory /tmp/before /tmp/after` | The memory that 10,000 rows take when mounted, updated, paused in the middle of a render, interrupted repeatedly, and unmounted. |
| `yarn interruptions /tmp/before /tmp/after` | How long a page takes to open in a transition, with and without someone typing, and how often its components render. |
| `yarn hydration /tmp/before /tmp/after` | How long it takes to hydrate 10,000 rows, the first time in a page and after it ran before. |
| `yarn development /tmp/before /tmp/after` | How long development builds take to mount, update and hydrate an ordinary app, also next to production builds. `DEVTOOLS=1` attaches a debugger like an open DevTools does, which makes each error that React creates much slower. |
| `yarn size /tmp/before /tmp/after` | The size of `react-dom/client` in an app, minified and gzipped. |
| `yarn compare-apps /tmp/before /tmp/after` | Runs random apps with two builds, interrupts their renders, and compares the DOM, the order of effects and events, and errors. The top of [compare-apps.js](compare-apps.js) has its options. |

## Reading the results

- Times are in ms, so lower is better. `1.20x` is how many times faster a build is than the first one.
- Times only mean something on a machine that isn't doing anything else. Compare a build with a copy of itself to see how large a difference can be by chance.
- `rows` measures rendering and committing. The rows are hidden, so layout and painting aren't in it.
- `compare-apps` exits with 1 if anything was different. That isn't always a bug, for example if one build has less left to render after an interruption.
- With the feature `viewtransition`, a build where `setProp` in `ReactDOMComponent.js` counts a changed `ref` as a mutation has more elements in its transitions than one where it doesn't.

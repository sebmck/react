# About this branch

**I want React to be as small and as fast as possible, without changing how it behaves.** This branch is where I'm trying that.

It started as [react/react#38863](https://github.com/react/react/pull/38863). Unfinished renders continue instead of starting over, and every node has one fiber instead of two. Those two changes made a lot of other things possible, so this branch keeps pulling on them: less code, less memory, and maybe answers to a few problems that people have had with React for years. Some of that will turn out to be a bad idea, and then it says so here.

**All of the work on this branch was done by Claude Opus 5.6**, directed by [@sebmck](https://github.com/sebmck). The exceptions are [a commit by Aiden Bai](https://github.com/sebmck/react/commit/8461c88e6a) and [a pull request by Suvesh Moza](https://github.com/sebmck/react/pull/1). [Others](#people) found bugs and changed the design with their questions.

I'm not on the React team, and I don't know if any of this will end up in React. The code, tests, fixtures and notes are all here for anyone who finds them useful.

What works so far, compared to React today:

- **You can type while a page opens.** The page takes 0.98 s to open instead of 5.9 s, because typing doesn't make React start over.
- **It needs less memory.** 10,000 rows take 25% less after a few updates.
- **Long lists are fast to fill.** In React today, twice as many rows take four times as long.
- **It behaves the same.** Random apps ran the same in 199 of 200 cases. The last one shows one view transition too many.

What doesn't: **it's larger.** `react-dom/client` is 90.5 KB in an app instead of 77.0 KB, minified and gzipped. Everyone pays for that, so getting it down is [really important](#priorities). [Status](#status) has the rest.

What's being looked into:

- **Size.** Remove what one fiber per node makes unnecessary, simplify the rest of React's source, and let apps ship only what they use.
- **Speed.** Plain elements without fibers, fewer renders that change nothing, a faster development build and faster server rendering.
- **Old problems.** Hydration that doesn't run every component, stores that work with transitions, components that can move to another parent, forms, and [React's open issues](#reacts-open-issues).

All of these are in [Experiments](#experiments), with the answers we have.

<!-- contents -->

- [Use it in your app](#use-it-in-your-app)
- [This has to stay React](#this-has-to-stay-react)
- [Goal](#goal)
- [Milestones](#milestones)
- [Not in scope](#not-in-scope)
- [Priorities](#priorities)
- [How it works](#how-it-works)
- [Status](#status)
- [Decisions](#decisions)
- [Ideas](#ideas)
- [Experiments](#experiments)
- [Fuzzing](#fuzzing)
- [Benchmarking](#benchmarking)
- [Profiling](#profiling)
- [Tests](#tests)
- [Working in parallel](#working-in-parallel)
- [How to help](#how-to-help)
- [People](#people)
- [Bugs fixed on this branch](#bugs-fixed-on-this-branch)
- [React issues that this fixes](#react-issues-that-this-fixes)
- [React's open issues](#reacts-open-issues)
- [Lessons and dead ends](#lessons-and-dead-ends)

<!-- /contents -->

## Use it in your app

Put these two links in your `package.json` and install. It's the same for aube, pnpm, yarn and npm:

```json
{
  "dependencies": {
    "react": "https://github.com/sebmck/react/releases/download/one-update-path-e9f3e9fd74/react-e9f3e9fd74.tgz",
    "react-dom": "https://github.com/sebmck/react/releases/download/one-update-path-e9f3e9fd74/react-dom-e9f3e9fd74.tgz"
  }
}
```

They're the stable channel of React 19.3.0. Always use both from the same [release](https://github.com/sebmck/react/releases). `React.version` shows which one you have.

**Turn off the React DevTools extension you have installed.** It doesn't work with this branch: it shows the wrong components, and it can even break the page. DevTools have to be built from this branch too, see [their README](packages/react-devtools-extensions/README.md#local-development).

Please don't use this in production. If something in your app breaks, that's what we need to know, so [open an issue](https://github.com/sebmck/react/issues).

## This has to stay React

**An app must not notice that it runs on this branch, except that it's faster and uses less memory.** This comes before everything else here, also before speed.

- **React's semantics don't change.** The same updates give the same page, with the same effects, refs, lifecycles, events and errors, in the same order. Something may only differ if it's clearly better, and then it's listed under [Decisions](#decisions).
- **React's tests decide.** Don't change what a test expects to make it pass. The only exception is a component that renders fewer times than before, because its work was kept.
- **It works in the browsers that people use today.** Nothing may rely on something that isn't in all of them, such as `AsyncContext`.
- **It doesn't need a compiler.** Everything has to work with plain JSX. The React Compiler keeps working, but nothing here may depend on it.
- **The tooling doesn't change.** That's Flow, the build, the test and lint setup, the release channels and all dependencies. Whoever knows how to work on React knows how to work on this. DevTools and the test renderer read fibers directly, so they had to learn about updates without one, but they work the same for the people who use them.
- **No new APIs, options or flags** outside of [Experiments](#experiments).

## Goal

**Make React as small and as fast as possible, without changing how it behaves.**

These are the ways to get there. The first started this branch, and the others became possible because of it:

- **One way to update.** An update is a list of changes, and there's one way to compare, render and commit, not a fast one and a slow one.
- **Remove what two trees needed.** Hooks, update queues and effects still have parts that are only there because React used to keep two fibers for each node.
- **Keep less in memory.** Most fibers are for plain elements like `<b>`, which have nothing to remember. They may not need one at all.
- **Simplify the rest of what ships.** That's events, properties, forms, hydration, scheduling and everything else in `react-dom/client`, also if it's older than this branch.
- **Solve what wasn't possible before.** Several problems that people have with React may have an answer now, see [Experiments](#experiments).

## Milestones

When the branch got somewhere, in Central Time. The numbers are from that day, so later work may have changed them. [Status](#status) has the current ones.

| When          | Commit                                                                             | What                                                               | Metric                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Dec 19, 00:55 | [`31ed0e3`](https://github.com/sebmck/react/commit/31ed0e357c)                     | An interrupted render continues instead of starting over           | 2,000 rows interrupted 8 times: 2,000 component calls instead of 9,992                                                                       |
| Dec 19, 05:22 | [`a8e0fa0`](https://github.com/sebmck/react/commit/a8e0fa0016)                     | Every node has one permanent fiber                                 | Updating one of 10,000 rows: 0.02 ms instead of 0.48. 42% less memory after updating all of them, but that update took 8.2 ms instead of 6.4 |
| Dec 19, 08:25 | [`1792105`](https://github.com/sebmck/react/commit/1792105749)                     | Both work together                                                 |                                                                                                                                              |
| Dec 19, 16:19 | [`adcb519`](https://github.com/sebmck/react/commit/adcb51928d)                     | Plain elements update without a temporary fiber                    | Updating all 10,000 rows is faster than in React today for the first time, by 9%                                                             |
| Dec 20, 05:05 | [`ccd916d`](https://github.com/sebmck/react/commit/ccd916da07)                     | An update goes straight to the only child with work                | Updating one of 10,000 rows: 0.004 ms instead of 0.03 before                                                                                 |
| Dec 20, 14:33 | [`66804d5`](https://github.com/sebmck/react/commit/66804d5937)                     | Content that waits for data doesn't render over and over           | The main thread was 96% busy before, for a page that looked done                                                                             |
| Dec 21, 03:58 | [`9140a8c`](https://github.com/sebmck/react/commit/9140a8c73d)                     | Components render while their parent's children are compared       | 4,000 rows that are split into components update in 22 to 44% less time than in React today                                                  |
| Dec 21, 21:52 | [`08d4df2`](https://github.com/sebmck/react/commit/08d4df26e1)                     | The flags are gone, so there's only one way to update              |                                                                                                                                              |
| Dec 22, 01:51 | [`c1b94d3`](https://github.com/sebmck/react/commit/c1b94d35b5)                     | Interruptions don't add up in memory                               | 10,000 rows after 10 interruptions: 22 MB instead of 73 before. React today needs 21                                                         |
| Dec 22, 03:10 | [`4864af3`](https://github.com/sebmck/react/commit/4864af3ae7)                     | What T3 Code found is fixed                                        | `setState` in a component with 1,200 hooks: 58 ns instead of 2,382 before. React today needs 227                                             |
| Dec 22, 03:40 | [Release](https://github.com/sebmck/react/releases/tag/one-update-path-e9f3e9fd74) | The first packages that an app can install                         | `react-dom/client` is 90.5 KB in an app. React today is 77.0                                                                                 |
| Dec 22, 03:52 | [`dcb2d48`](https://github.com/sebmck/react/commit/dcb2d48ec2)                     | The first pull request from someone else is merged, by Suvesh Moza |                                                                                                                                              |

## Not in scope

- **Converting React to TypeScript.** It stays in Flow.

## Priorities

Check every change for these:

1. **React's semantics stay the same, and its test suite passes.** See above. Development and production also take the same path, so that what people test is what they ship.
2. **Algorithmic complexity.** The work for an update grows with what changed, and never faster than the number of nodes. Two bugs here were quadratic, and small benchmarks didn't show either. So measure with twice and four times as many nodes, not only one size, and look for a search or an array insert inside of a loop. Recursion counts too, because trees can be deeper than the stack.
3. **Simplification.** Fewer concepts, special cases and lines. Prefer deleting code over adding a faster path next to it. If two pieces of code do nearly the same, they should become one.

4. **Bundle size.** This is the biggest problem of this branch. Everyone who opens a page downloads React, also if they never notice that updates are faster. The bundle is 17% larger than React's today, and the goal is to make it smaller than that. Measure it with `yarn size` for every change to React's code, and write the difference in the commit. If a change makes it larger, it has to be worth that, and a small speedup for a rare case isn't.

Nothing gets slower either. A measured slowdown is the next thing to fix.

What we work on, in this order:

1. Bugs, and anything that behaves differently than React today without a reason
2. Bundle size, by removing code that isn't needed anymore
3. Slowdowns, and work that grows faster than the tree
4. One way to compare children, and one way to commit
5. Experiments that this design makes possible

## How it works

1. **One permanent fiber per node.** It's what's on the page. React keeps two today, and takes turns between them.
2. **Temporary fibers.** A render only creates them where it needs to remember something. After the commit and its effects, their content moves into the permanent ones.
3. **A list of changes.** If only props, text or simple children changed, there are no fibers for that. The changes go in a list on the nearest fiber that the render does have, in the order in which React visits the tree. The commit goes through the list.
4. **Components that render early.** While React compares the children of a parent, it also renders the components in there. If one only returned changed elements, its state goes in the list too. If it needs more, for example because it suspended, it continues with a fiber, and isn't called again.
5. **Paused renders.** An interrupted render is kept. When it continues, only what changed in the meantime begins again.

These are all in `packages/react-reconciler/src`. Start with the first two:

| File                          | What's in it                                        |
| ----------------------------- | --------------------------------------------------- |
| `ReactFiberPermanentTree.js`  | Moving finished work into the permanent fibers      |
| `ReactFiberDirectUpdates.js`  | The list, and comparing children for it             |
| `ReactFiberDirectChildren.js` | Adding and removing nodes through the list          |
| `ReactFiberEarlyRender.js`    | Rendering components while their parent is compared |
| `ReactFiberPausedRender.js`   | Keeping and continuing a render                     |

### What always has to be true

If you change one of these on purpose, change it here too. They were checked with React's tests in development. The last two don't hold yet, and could hide a bug.

1. Every child of a work fiber has the right `return` before anything walks through it, also if the permanent fiber shares its children.
2. The list of changes is in the order of the tree. For each parent, removed nodes come first, then new indexes, then everything inside. Children come before their parent.
3. During a commit, `alternate` of a permanent fiber is the finished work. After its content has moved, it's `null`, unless a paused render still has work for that node.
4. If a parent remembers its only child with work, no other child has work.
5. Before a parent is skipped, its `childLanes` have the lanes of all its children.
6. At the end of a render, nothing counts as revealed or changed anymore, such as providers with a new value.
7. A hint can only make something faster. If all hints are ignored, the result is the same.
8. If adding something fails, its parent is tried again once, with a fiber.
9. **Not yet:** a list that's cleared leaves none of its flags behind.
10. **Not yet:** only finished work can be reached from a permanent fiber.

## Status

Last updated December 22, 2026. Update this in the same commit as the work that changes it.

| Compared to React today                 | Result                                 | Measured on the latest code?                     |
| --------------------------------------- | -------------------------------------- | ------------------------------------------------ |
| Updating 4,000 rows                     | Faster for all 36 kinds of rows        | No, has to be repeated with nothing else running |
| Filling an empty list with 16,000 rows  | About 50 times faster                  | No, same                                         |
| Opening a page while someone types      | 0.98 s instead of 5.9 s                | Yes                                              |
| Hydrating 10,000 rows                   | About the same                         | No, only a short run                             |
| Memory after updating 10,000 rows       | 15.7 MB instead of 21.0 MB             | Yes                                              |
| Memory after 10 interruptions           | 22.3 MB instead of 21.3 MB             | Yes                                              |
| `react-dom/client` in an app, gzipped   | 90.5 KB instead of 77.0 KB, 17% larger | Yes                                              |
| Random apps with every feature          | 199 of 200 behave the same             | Yes                                              |
| Full test suite in all release channels | Only [known failures](#tests)          | No, related tests only since the last fixes      |

### In progress

| Work                                                                             | State                                                                                              |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Bundle size, on three branches                                                   | The largest savings are 3.2 KB in React DOM and 2.3 KB in the reconciler. Being tested, not merged |
| Mounting, hydrating and moving: what's still slower than it could be             | Measuring                                                                                          |
| An extra view transition if an urgent update hides what another one was changing | Open                                                                                               |
| Random apps for hydration                                                        | Written, being tested                                                                              |
| ES modules in the same packages, so that apps only ship what they use            | They work, and are being tested                                                                    |
| DevTools that work with this branch, and released ones that don't attach to it   | Being tested                                                                                       |
| Faster tests and builds                                                          | Being looked into                                                                                  |

### Known gaps

- Hydrating a `SuspenseList` still renders its rows twice.
- The entries of the list are five unnamed slots in one array, two loops compare children in nearly the same way, and the list has its own code for the commit.
- **React DevTools** that are already released don't work with this branch. They read fibers directly and don't know about updates without one, so components go missing from the tree, and the Profiler shows wrong times. They also change fibers, for example when they highlight a component, and that can break the page. Only the version on this branch knows how this React works.
- **React Native** was only tested with its test suites, not in an app.
- **Safari and Firefox** haven't been tested at all, only Chromium.

## Decisions

Don't change these without asking. If one changes, update it here.

| Decision                                                                        | Why                                                                                                                            |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| There are no flags for one tree or for resuming                                 | Two versions of everything made each change harder to get right. The pull request still has the flags                          |
| Fixes made here don't go into the pull request                                  | It stays as it is, and this branch moves on without it                                                                         |
| Lists move the same rows as in React today                                      | Moving fewer is faster, but then other rows move, and that can reset an iframe, a video or the focus                           |
| A `ref` that changed doesn't count as a change to the page in a view transition | An inline `ref` is new in every render, so boundaries were animated although they look the same. This differs from React today |
| If something suspends, what finished next to it doesn't render again            | That's the point of keeping unfinished work. Some tests expect fewer renders because of it                                     |
| After 100 levels, comparing continues from a fiber                              | It's recursive, and a deep tree would overflow the stack                                                                       |
| A render that can pause adds at most 200 elements at once without fibers        | They're all created in one go, and that would block the page                                                                   |

## Ideas

Check this before you try something, and add what you found, also if it didn't work. Most of these were measured on the pull request, so the numbers only compare the two sides of one row.

Worth continuing:

| Idea                                                                                                                                                                | What we know                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| No fibers at all for plain elements like `<li><b /></li>` ([`sebmck/elements-without-fibers`](https://github.com/sebmck/react/tree/sebmck/elements-without-fibers)) | Mounting 10,000 rows: 19.6 → 15.8 ms, and a third less memory. The bundle gets 3.5 KB larger |

Worth continuing, but not on this branch, because they need a compiler:

| Idea                                                                                                                                                    | What we know                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| A compiler that splits JSX into a template and its values ([`sebmck/element-templates`](https://github.com/sebmck/react/tree/sebmck/element-templates)) | Faster in every case, for example updating every row in 5.8 instead of 10.6 ms. A prototype |

Didn't work out:

| Idea                                                    | Why not                                                                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Reuse temporary fibers from a pool                      | 6.5 instead of 6.6 ms, and it keeps 0.4 MB                                                                                 |
| Smaller permanent fibers                                | Each field saves 2% of the memory, but updates deep in the tree got 37% slower, because the two kinds had different shapes |
| Start a render at the component that changed            | The way down only takes about 10 µs in a normal app, and it would need another way to commit                               |
| Remember what components returned, and render from that | It creates all DOM nodes again, so it isn't faster                                                                         |
| Clear a list in one step                                | No difference if every row is still cleaned up                                                                             |
| Clean up removed rows when the browser is idle          | Saves at most 2.5 of 16 ms, and keeps them in memory for longer                                                            |
| One fiber for a component and the element it returns    | Would save at most 2 of 6 MB, and hooks, refs and errors would all need to know which of the two they mean                 |

## Experiments

Larger problems that this design may make possible. Each has its own branch, and nothing from there comes here before its question is answered. "Not worth it" is an answer too. Write it down here with the reason.

| Question                                                                                                                                  | Branch                           | Answer                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can a commit pause? The page can't be half updated, and layout effects expect to see all of it. So which parts are independent?           | Tests only                       | **Not worth it.** React's part of a commit takes about 1 to 10 ms for 10,000 components. Most of the rest is the browser's layout, which React can't split. Only passive effects could pause, but that broke ordinary code, and updates didn't show any sooner                                                                                                                     |
| Can React hydrate a page without running every component? Event handlers, state and effects only exist after a component has run.         | `sebmck/wip-lazy-hydration`      | **Not completely.** Without a compiler, nobody knows a component's handlers and effects before it has run. But an `Activity` can wait until someone uses it. In the best case, loading 1,000 cards takes 37 ms instead of 149. It stays an experiment, because effects run later                                                                                                   |
| Can a store outside of React update in a transition? Each render needs its own version of it, while the page still shows an older one.    | `sebmck/wip-concurrent-stores`   | **Yes.** Each root keeps the updates that wait, and works out what each render sees. Stores like Zustand work as they are, and stores like Redux need about 30 lines. It stays an experiment, because it needs a new hook. It would fit next to what the React team is doing in [react/react#38728](https://github.com/react/react/pull/38728), which isn't meant for these stores |
| Can a component move to another parent and keep its state? There's only one fiber to move now.                                            | `sebmck/wip-reparenting`         | **Yes, but it's parked.** State, effects, refs, focus and a playing video survive, in three browsers. It adds 2.4 KB and replaces nothing, and many apps only need to move the DOM, which would be smaller                                                                                                                                                                         |
| Can React start requests earlier, so that they don't wait for each other? What a child loads can depend on its parent.                    | `sebmck/wip-data-waterfalls`     | **Only for something that's already on the page.** If a parent and its child load new data, React still has the child from before. So it can start both requests at once: 103 instead of 205 ms. On the first load there's no child yet, and only a framework can know what comes next. Not merged, because it makes some requests that nobody needs                               |
| Can several Actions run at once without waiting for the slowest? What should the page show if they finish in another order, or one fails? | `sebmck/wip-overlapping-actions` | **Yes, without a new API.** An action that starts in an event is independent, and errors show at once. It also fixes four bugs in React today. It comes to this branch once all tests have passed                                                                                                                                                                                  |

These have nothing to do with async rendering:

| Question                                                                                                          | Branch                                 | Answer |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------ |
| Can plain elements have no fiber at all?                                                                          | `sebmck/wip-elements-without-fibers-2` | Open   |
| Can an app ship only the parts of React that it uses? Someone who never uses view transitions downloads them too. | `sebmck/wip-pay-for-use`               | Open   |
| Can React skip renders that return the same, without `memo` everywhere and without a compiler?                    | `sebmck/wip-fewer-renders`             | Open   |
| Can forms and inputs work with less code and fewer bugs, such as a cursor that jumps?                             | `sebmck/wip-better-forms`              | Open   |
| Why is React so much slower in development, and does it have to be?                                               | `sebmck/wip-faster-development`        | Open   |
| Can server rendering take less time and send less HTML?                                                           | `sebmck/wip-faster-server`             | Open   |

## Fuzzing

This found most of the bugs. There are two kinds.

**Comparing with another build.** Both builds run the same random apps, are interrupted at the same points, and need to have the same DOM, effects and errors after every step. [fixtures/update-bench](fixtures/update-bench/README.md) says how to make the builds. Then, in that folder:

```sh
yarn compare-apps /tmp/before /tmp/after 1 200
yarn compare-apps /tmp/before /tmp/after 1 200 portal,suspense,store,activity
VERBOSE=1 yarn compare-apps /tmp/before /tmp/after 42 42 all
```

The numbers are the first and last seed, and a seed is always the same app. To look into a difference, run only its seed with the same features, because those change the app too. Don't assume that a difference is only timing. Two on this branch looked like it, and were bugs.

**Random tests in the repository.** These check rules that always have to be true, so they don't need another build:

```sh
RESUMING_FUZZ_SEEDS=2000 yarn test ReactResumingFuzz
SUSPENSE_LIST_SEEDS=2000 yarn test ReactResumingSuspenseListFuzz
KEYED_LIST_SEEDS=2000 yarn test ReactDOMKeyedListFuzz
```

`ReactResumingFuzz` reduces a failure to a small case and prints it. Run that one with `RESUMING_FUZZ_CASE='{...}'`, and add `RESUMING_FUZZ_DEBUG=1` to see each step.

After a change, run new seeds, not only those that passed before. To trust a random test, break something on purpose and check that it fails.

## Benchmarking

Also in `fixtures/update-bench`:

```sh
yarn rows /tmp/before /tmp/after
ROUNDS=9 yarn rows /tmp/before /tmp/after --only plain portal
yarn lists /tmp/before /tmp/after
yarn memory /tmp/before /tmp/after
yarn interruptions /tmp/before /tmp/after
yarn hydration /tmp/before /tmp/after
yarn size /tmp/before /tmp/after
```

- Compare with a build of React without these changes, and with the previous commit.
- Close everything else. With other work on the machine, plain rows were 1.12x faster in one run and the same in the next.
- Compare a build with a copy of itself first. A smaller difference than that means nothing.
- Check that a new benchmark measures what it says. "Every row reads a store" and "every row has a component that reads a store" gave opposite results.

The numbers in this file are from this machine. Times from another one can't be compared with them, so measure both builds again there.

|           |                                                                 |
| --------- | --------------------------------------------------------------- |
| Processor | Apple M5 Pro, 15 cores (5 super, 10 performance)                |
| Memory    | 48 GB                                                           |
| System    | macOS 26.7.3, on AC power, without low power mode               |
| Node      | 26.15.1                                                         |
| Browser   | Chromium 161.0.8219.4, from Playwright 1.66.1, without a window |

## Profiling

```sh
PROFILE=1 yarn rows /tmp/before /tmp/after --only plain
```

This prints the slowest functions per update, and saves a profile of each build in `fixtures/update-bench/profiles`. Open those in the Performance panel of Chrome DevTools. Function names are readable, because these builds aren't minified.

Compare the totals of whole phases first, then functions. Work often only moves: here, `commitDirectUpdates` does what `commitMutationEffectsOnFiber` and others do in React today.

## Tests

```sh
yarn test
yarn test --prod
yarn test -r=stable
yarn test -r=www-modern --variant=true
yarn test -r=xplat --variant=true
```

Also run `yarn test --persistent` after a change to the commit, because React Native uses that mode.

These failed locally with Node 26, and aren't caused by this branch as far as we know. `.nvmrc` has Node 24, so use that if you can:

- `ReactClassEquivalence`
- `ReactDOMFizzServer`: very deep trees
- `ReactDOMFizzShellHydration`: large component stack
- `ReactDOMFrameScheduling`: `findDOMNode`
- `ReactDOMServerPartialHydration`: the gated `LegacyHidden` test
- `ReactFlightDOMNode`: `Buffer` pool
- `ReactFlightAsyncDebugInfo`: file reads

## Working in parallel

Several people or agents can work on this at once:

- **Give everyone their own worktree and branch.** Start from this branch, and copy `node_modules` with `cp -cR` on a Mac. Never symlink it.
- **Share the machine.** Other work makes timings useless. Run everything heavy through the queue in `fixtures/update-bench`:

  ```sh
  python3 fixtures/update-bench/run.py heavy yarn test ReactResuming
  python3 fixtures/update-bench/run.py timing node fixtures/update-bench/rows.js /tmp/before /tmp/after
  ```

  Keep each command under 5 minutes, because a timing run waits for all of them, and everyone waits for a timing run. Those are stopped after 4 minutes. Use `low` instead of `heavy` for experiments, so that bugs, size and speed go first. `URGENT=1` in front goes before everyone who waits, for example for a bug in a release.

- **Review before merging.** Check the main claim of a report yourself, then the change against the [priorities](#priorities). The measurement can be right and the explanation wrong.
- **Change this file with the work.** A finished task updates [Status](#status), and [Milestones](#milestones) if it's a big step. An idea that failed goes in [Ideas](#ideas).

## How to help

You don't need to know React's source to start. [How it works](#how-it-works) has the idea and the files to read first.

```sh
git clone --branch sebmck/one-update-path https://github.com/sebmck/react.git
cd react
yarn
yarn test ReactResuming
```

- **Find something that breaks.** This helps the most. Run random apps with seeds that nobody has tried, or use a build in your own app. A good report has the seed or a small component, and what React does today. [Open an issue](https://github.com/sebmck/react/issues) on this fork, not on React's own repository.
- **Try React DevTools and React Native.** We don't know how well they work, see [Known gaps](#known-gaps). For DevTools, build the extension from this branch, because the one you have installed doesn't work with it. Then look at the component tree, the Profiler and highlighted updates. For React Native, run a real app. It helps to know what works, too.
- **Try Safari and Firefox.** Everything here was only tested and measured in Chromium. Run the [benchmarks](#benchmarking) or your own app in another browser, also on a phone. A speedup may only be there in Chromium's JavaScript engine, and focus, forms and view transitions work differently in each browser.
- **Find something slow.** Look for cases that aren't in the benchmarks, and for work that grows faster than the tree.
- **Take something from [Known gaps](#known-gaps), [Ideas](#ideas) or [React's open issues](#reacts-open-issues).** Open a pull request against [`sebmck/one-update-path`](https://github.com/sebmck/react/tree/sebmck/one-update-path) on [sebmck/react](https://github.com/sebmck/react), not on React's own repository. For anything large, open a draft first, so that nobody does the same work twice.

**Please don't edit `BRANCH.md` in a pull request.** It changes all the time, so it would only conflict. Write what should be in there into the description instead. `README.md` is a link to the same file.

If you found a bug but no fix, a pull request with only the failing test is just as welcome. Every other one needs a test that fails without the change. If it's about speed, it also needs numbers for both builds. Agents are welcome, but check what they claim.

## People

Thanks to everyone who made this better. Being listed doesn't mean that someone supports this branch, or speaks for the React team.

- [Aiden Bai](https://github.com/aidenybai) fixed bugs in the first version of the single tree, and made lists and `memo` faster.
- [imanbinamran](https://github.com/imanbinamran) reviewed the pull request and found four bugs in it.
- [MaxwellCohen](https://github.com/MaxwellCohen) found that added functions showed up as text, and that a component could wait for the wrong promise. They also found three slow cases: filling a list took quadratic time, added elements could be created twice, and adding many of them didn't pause.
- [Jacob Groß](https://github.com/kurtextrem) showed that moving fewer rows can clear the focus or a selection, so lists move the same rows as in React again. They also noticed that a store that changed threw away finished work.
- [Dan Abramov](https://github.com/gaearon) asked if extracting a component makes updates slower. It did, and that led to rendering components while their parent is compared.
- [Theo](https://github.com/t3dotgg) tried this branch in [T3 Code](https://github.com/pingdotgg/t3code), and reported that lists froze in development, that an input lost its text, and two slowdowns.
- [Suvesh Moza](https://github.com/suveshmoza) sent the first pull request. It makes showing many empty components at once fast, and has tests and benchmarks for three more problems.

## Bugs fixed on this branch

Almost all have a regression test. The ones marked with \* were found by comparing random apps.

Wrong or lost updates:

- An update of another transition was missed when a paused render continued, and the first transition was lost. \*
- Updates inside of components that rendered early, or of a boundary that suspended again, were committed later than the rest of their transition. \*
- A memoized component that got `ref={null}` kept its previous output.
- An element that became the only child was created again, so an input lost its text. Also found by the authors of T3 Code.
- A `memo` component with its own comparison could keep a prop from before an urgent update.
- If an update added a function or symbol as a child, the page showed its source, or the whole root unmounted.
- A component could wait for the wrong promise, or get its value, after something before it couldn't be added directly.

Crashes and endless work:

- A paused render updated something that was removed in the meantime, and threw. \*
- A portal, Profiler or view transition that began again after a pause threw an error. \*
- An update to something that never mounted made React render forever.
- Updating a tree with 1,800 nested components overflowed the stack.

Effects and refs:

- A ref wasn't detached or attached if its element needed a fiber after a pause. \*
- A cleanup didn't run if its component got an update while it was removed.
- In development, reordering a list could freeze the app, because React measured a negative time. Found by the authors of [T3 Code](https://github.com/pingdotgg/t3code).
- The first effect inside of a Suspense or Activity boundary could mount twice, or never get cleaned up. \*
- StrictMode attached the refs of added elements only once. \*

View transitions:

- Some boundaries were animated without a reason, and others jumped instead of being animated. \*
- Elements kept the names they had during a transition. React does that today too. \*
- A boundary was animated if only a ref changed. React does that today, so this is different on purpose.

Speed and memory:

- Adding invalid elements to two parents at once blocked for seconds.
- `setState` got slower with the number of hooks, and `getSnapshotBeforeUpdate` with the number of children. Also found by the authors of T3 Code.
- Filling a nested list and removing many children were quadratic.
- Added elements were created twice if something next to them needed a fiber.
- A transition that added many elements didn't pause.
- Each update that replaced an interrupted one took more memory, until one of them committed.
- `SuspenseList` rendered its rows twice in every update where one suspended.
- A `Profiler` counted attempts that weren't used.

## React issues that this fixes

These come from having one fiber per node, or from keeping unfinished work. Each has a test on this branch, or a benchmark if it's about speed. Some of them are closed.

| Issue                                                                                                                                                                                                                                                                                                                                    | Problem                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [#16087](https://github.com/react/react/issues/16087), [#14380](https://github.com/react/react/issues/14380), [#31705](https://github.com/react/react/issues/31705), [#30727](https://github.com/react/react/issues/30727), [#13702](https://github.com/react/react/issues/13702), [#14057](https://github.com/react/react/issues/14057) | The second fiber keeps old props, state and removed components in memory                                          |
| [#18098](https://github.com/react/react/issues/18098), [#26936](https://github.com/react/react/issues/26936)                                                                                                                                                                                                                             | Setting the same state renders once more                                                                          |
| [#21706](https://github.com/react/react/issues/21706), [#28981](https://github.com/react/react/issues/28981)                                                                                                                                                                                                                             | Memory grows if the state is set to the same value again and again                                                |
| [#25814](https://github.com/react/react/issues/25814), [#17185](https://github.com/react/react/issues/17185)                                                                                                                                                                                                                             | A newer transition or deferred value waits until the outdated one is done                                         |
| [#33939](https://github.com/react/react/issues/33939)                                                                                                                                                                                                                                                                                    | If a fallback keeps updating, slow content behind it never shows                                                  |
| [#37762](https://github.com/react/react/issues/37762)                                                                                                                                                                                                                                                                                    | "Cannot commit the same tree as before" when Suspense shows its content                                           |
| [#37610](https://github.com/react/react/issues/37610), [#38252](https://github.com/react/react/issues/38252)                                                                                                                                                                                                                             | A Fragment's ref gives another answer after every other render, or finds what a suspended transition had rendered |
| [#38232](https://github.com/react/react/issues/38232)                                                                                                                                                                                                                                                                                    | Filling a list takes time quadratic to its length                                                                 |

[One commit on `sebmck/issues-b`](https://github.com/sebmck/react/commit/b81158b4c2) has fixes for five more bugs that don't need this branch: [#38389](https://github.com/react/react/issues/38389), [#38253](https://github.com/react/react/issues/38253), [#38478](https://github.com/react/react/issues/38478), [#38481](https://github.com/react/react/issues/38481) and [#37866](https://github.com/react/react/issues/37866).

## React's open issues

[ISSUES.md](ISSUES.md) sorts 496 open issues about React itself, with the cause where we found it. Most of it is from reading the code, so each still needs a test. The ones under "Should be fixed" with a high impact come first.

|                                                           | Issues |
| --------------------------------------------------------- | ------ |
| Should be fixed                                           | 110    |
| Probably fixed already                                    | 25     |
| Needs a test to know                                      | 32     |
| Needs a decision, because behavior or an API would change | 147    |
| Somewhere else                                            | 38     |
| Nothing to fix                                            | 144    |

## Lessons and dead ends

- **Components without fibers, only in production.** Faster, but development took another path, so it tested something else than what people use. Rendering early replaced it, and works the same in both.
- **Added and removed nodes in their own list.** It didn't say where between their siblings their effects belong, so anything with effects around them went back to fibers. As entries in the one list, the order is right by itself.
- **Special cases.** If a change needs many of them, the idea behind it is probably wrong. Most of the slow kinds of rows had the same reason, and one change fixed them.
- **Never symlink `node_modules` into another worktree.** The links inside of it lead back to the first one, so tests run the wrong source and pass. Copy it instead.
- **The build script empties `build`.** Move a build somewhere else before you make the next.

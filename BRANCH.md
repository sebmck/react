# About this branch

<!-- status -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/status-dark.png">
  <img alt="Current status. December 23, 2026, 9:34 PM CST. React issues fixed: 145, +44 unreported, bugs that we found. Bundle size: 1.14× larger (React today 67.1 KB, This branch 76.8 KB). With hydration: 1.2× larger (React today 67.2 KB, This branch 82.8 KB). Memory, 10,000 rows: 1.7× less (React today 21.1 MB, This branch 12.3 MB). Memory, usual page: 1.04× more (React today 2.55 MB, This branch 2.66 MB). Bugs fixed by area: Forms and inputs, 24; Events and elements, 20; Server Components, 17; Components and hooks, 15; Hydration, 13; Development and tests, 12; Rendering on the server, 12; Suspense, lazy and actions, 12; Media and resources, 7; View transitions, 7; Memory, 6. Faster, 65 of 122: Update 1 row of 10,000, 440× faster; Fill an empty list, 46× faster; Change a context for 1 reader, 15× faster; Reverse a list, 11× faster; Create 10,000 rows, 10× faster; Open a big page while typing, 6.6× faster; Open a page while someone types, 6.1× faster; Update 100 of 4,000 rows, 4.7× faster; Change an unread context, 4.3× faster; An error in a transition, 3.7× faster; Remove 10,000 rows, 3.6× faster; Move the mouse in a page with 200 rows, 2.9× faster; Move the mouse in a page with 20 rows, 2.8× faster; Change a title in a whole document, later, 2.4× faster; Change the selection in a page with 100 rows, 2.3× faster; Render the parent of 10,000 rows, 2.3× faster; Update 100 places in a page, 2.3× faster; Reverse 1,000 rows, 2× faster; Change a title, later, 1.9× faster; Swap two of 1,000 rows, 1.9× faster; Add 1,000 rows, 1.9× faster; Change a text, later, 1.8× faster; Render a parent again, later, 1.8× faster; Update 1 row with own comparison, 1.8× faster. Slower, 9 of 122: Update a row while others wait, first times, 1.4× slower; Move the last of 3 rows, first times, 1.2× slower; Show other elements, first times, 1.16× slower; Update nested components, 1.13× slower; Suspense waits for new data, 1.11× slower; Hide and show an Activity, 1.1× slower; Click before React is ready, 1.09× slower; Swap two of 3 rows, first times, 1.09× slower; Click before React is ready, fast processor, 1.09× slower. Working on: Small updates as cheap as today, being tested; Be as fast as today the first time something happens, being tested; Element templates, being tested; Need less memory on ordinary pages too, being built; Be as fast as today in Firefox and Safari too, being built; Make the bundle smaller, being built; More realistic benchmarks, being built." src="branch-graphs/status-light.png">
</picture>

<!-- /status -->

**I want React to be as small and as fast as possible, without changing how it behaves.** This branch is where I'm trying that.

### How it started

It started as [react/react#38863](https://github.com/react/react/pull/38863). Unfinished renders continue instead of starting over, and every node has one fiber instead of two. Those two changes made a lot of other things possible, so this branch keeps pulling on them: less code, less memory, and maybe answers to a few problems that people have had with React for years. Some of that will turn out to be a bad idea, and then it says so here.

### Who made it

**All of the work on this branch was done by Claude Opus 5.6**, directed by [@sebmck](https://github.com/sebmck). The exceptions are [a commit by Aiden Bai](https://github.com/sebmck/react/commit/8461c88e6a) and the pull requests by [Suvesh Moza](https://github.com/sebmck/react/pull/1) and Ken Wheeler ([one](https://github.com/sebmck/react/pull/2), [two](https://github.com/sebmck/react/pull/3), [three](https://github.com/sebmck/react/pull/4)). [Others](#-people) found bugs and changed the design with their questions.

I'm not on the React team, and I don't know if any of this will end up in React. The code, tests, fixtures and notes are all here for anyone who finds them useful.

### ✅ What works

<!-- post -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/post-dark.png">
  <img alt="Speed compared to React today" src="branch-graphs/post-light.png">
</picture>

<!-- /post -->

Compared to React today:

- **An interrupted render can continue.** If someone types while a page opens, it takes 0.97 s to open instead of 5.9 s, because typing doesn't make React start over. That works with a router too, although [not in every app yet](#known-gaps).
- **Long lists need less memory.** 10,000 rows take about 40% less after an update, and about as much after they mount. An ordinary page [needs a bit more](#known-gaps).
- **Long lists are fast to fill.** In React today, twice as many rows take four times as long.
- **It behaves the same.** We generate random apps, run them with React today and with this branch, and compare every step. React today gets [our 16 differences on purpose](fixtures/update-bench/decisions) for that, so that only the others show up. Of the last 4,000 apps and pages, one differs because of a bug that's fixed for the next release, and one in a way that we can't explain yet. Some others differ, but only [on purpose](#-differences-from-react-today).

### ⚠️ What doesn't yet

- **Some small updates take longer,** above all the first 500 times. For example, showing other elements, like in a menu, takes 8.4 µs then instead of 7.2. In Firefox, [some do](#known-gaps) after a warm-up too. In [four real apps](BRANCH_PERFORMANCE.md#real-apps) nobody would notice it so far, but it's what most apps do all the time, so it's what we work on most. [All of them](BRANCH_PERFORMANCE.md#whats-slower) are in Status.
- **The first time something happens is slower.** In [an ordinary app](BRANCH_PERFORMANCE.md#the-ordinary-app-in-each-browser), opening a page takes [about 7% longer](BRANCH_PERFORMANCE.md#the-first-time-is-slower) until React is done in Chrome, and 3 to 4% in Firefox and Safari's engine. That's 1 to 2 ms on a fast Mac. The first click while a page opens takes 8 to 12% longer, and an app opens 6 to 80 ms later the first time, [depending on the connection](BRANCH_PERFORMANCE.md#does-the-larger-bundle-matter). Both are because there's more code.
- **Without `memo`, an interrupted page can still start over,** like in React today. That happens if the text that someone types is in the same component as the page. [Rows with `memo`](#known-gaps) keep what they have.
- **It's larger.** `react-dom/client` is 76.8 KB in an app that only uses `createRoot`, and 82.8 KB if it uses `hydrateRoot`. That's 0.3 to 0.4 KB more than in the release before. React today is 67.1 and 67.2 KB, minified with Vite 8's bundler and gzipped. In [three real apps](BRANCH_PERFORMANCE.md#real-apps), it's 9 to 10 KB more, too. That's 2 to 3% of the app. On a slow connection, that also takes time: with 4 Mbit/s, a small page shows after 312 ms, and after 299 with React today. Everyone pays for that, so getting it down is [really important](#-priorities).
- **The DevTools you have installed don't work with it.** Each release has [its own extension](#-use-it-in-your-app).

[Status](#-status) has the rest.

### 🚧 What we're working on

1. **What people can notice.** Opening a page, the first click, a dialog, typing and long lists have to be at least as fast as today, the first time too. One small update that takes a few microseconds longer isn't noticeable, but a hundred of them can be. So we count how often something happens in real apps, in all three browsers, and what we get in return.
2. **A simpler core.** We're measuring what happens [without the second way to update](BRANCH_PERFORMANCE.md#what-the-extra-size-buys), which makes many updates faster but takes most of the extra size.
3. **Real apps.** Everyday things in them have to be at least as fast as today, and the bundle as small.
4. **Size.** Simplify the rest of React's source, and get real apps [as small as today](#-es-modules), not only small ones.
5. **A compiler.** [A port of React Compiler](https://github.com/sebmck/react-compiler) splits JSX into what never changes and its values, so React only compares the values. React stays fast without it.
6. **React's own bugs.** 145 of its [open issues](ISSUES.md) are fixed here so far. None is left that affects many people or badly, and that can be fixed without changing how React behaves.
7. **Faster repo tooling.** Tests, builds and checks that take seconds, so that all of this goes faster.

[Experiments](#-experiments) has the questions we've looked into, with the answers we have.

<!-- contents -->

- [📦 Use it in your app](#-use-it-in-your-app)
- [🔒 This has to stay React](#-this-has-to-stay-react)
- [🎯 Goal](#-goal)
- [🏁 Milestones](#-milestones)
- [📊 Status](#-status)
- [🚫 Not in scope](#-not-in-scope)
- [🥇 Priorities](#-priorities)
- [🧠 How it works](#-how-it-works)
- [🆚 Differences from React today](#-differences-from-react-today)
- [📌 Decisions](#-decisions)
- [💡 Ideas](#-ideas)
- [🌳 ES modules](#-es-modules)
- [🔬 Experiments](#-experiments)
- [🎲 Fuzzing](#-fuzzing)
- [🧪 Tests](#-tests)
- [🔧 Tooling](#-tooling)
- [🔀 Working in parallel](#-working-in-parallel)
- [🙌 How to help](#-how-to-help)
- [👥 People](#-people)
- [🐛 Bugs in React today that are fixed here](#-bugs-in-react-today-that-are-fixed-here)
- [🩹 React issues that this fixes](#-react-issues-that-this-fixes)
- [📬 React's open issues](#-reacts-open-issues)
- [🎓 Lessons and dead ends](#-lessons-and-dead-ends)

<!-- /contents -->

## 📦 Use it in your app

Put these two links in your `package.json` and install. It's the same for aube, pnpm, yarn, npm and bun:

```json
{
  "dependencies": {
    "react": "https://github.com/sebmck/react/releases/download/one-update-path-3e18c04463/react-3e18c04463.tgz",
    "react-dom": "https://github.com/sebmck/react/releases/download/one-update-path-3e18c04463/react-dom-3e18c04463.tgz"
  }
}
```

They're the stable channel of React 19.3.0. Always use both from the same [release](https://github.com/sebmck/react/releases). `React.version` shows which one you have.

**When we make a release:** React's tests have to pass in every channel. Random apps have to behave the same as with React today, or we say how many don't. A bug that we know of is either fixed, or named in the release. If someone finds one later, the fix is in the next release. [Known gaps](#known-gaps) has what's slower or not tested yet.

**DevTools are different on this branch.** The React DevTools from the store don't work with it, and say that this React isn't supported. Each [release](https://github.com/sebmck/react/releases) has its own extension, called "React Developer Tools (one-update-path)". Use the one from the same release as your packages, and turn off the one from the store first.

- **Chrome:** Unzip `react-devtools-chrome-3e18c04463.zip` into a folder that you keep. Open `chrome://extensions`, turn on "Developer mode", click "Load unpacked" and choose that folder.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, click "Load Temporary Add-on" and choose `react-devtools-firefox-3e18c04463.zip`. Firefox removes it when it closes, because it isn't signed.

It doesn't update itself, so get the new one with each release. It also worked with React 19.3.1 when we tried it, so you can probably leave it on for your other apps.

**What doesn't work:** In production builds, you can't change state or props, or use the Profiler. That's the same with React today. While DevTools are open, mounting takes 8% more instructions in production than before we changed how they read React. We haven't tried Edge, React Native, the Suspense tab or "Reload and profile", and in Firefox only that the panels open and show the components. To build the extension yourself, see [its README](packages/react-devtools-extensions/README.md#local-development).

### Features that are stable here

React has these too, but some of them only in its experimental channel. They're all in the current release:

- **Input from before hydration isn't lost.** Someone types into a field of a page that was rendered on the server, before React has started. In React today, `onChange` never runs for that, and the next render can throw the text away. Here, `onChange` runs once React has started. It also works for checkboxes, radio buttons, selects and textareas, and there's nothing to turn on. `onChange` can also run while the page loads if the browser filled in a form. The React team [built this](https://github.com/react/react/pull/33129).
- **`SuspenseList`** decides in which order the `Suspense` boundaries in it appear, so that content doesn't jump around while it loads.
- **`Activity` and `ViewTransition`** are stable in React as well.
- **`optimisticKey`** is a key for a list item that has no id yet, for example until a server has saved it. The item keeps its state when it gets the real one.
- **Files and streams as `src`.** You can pass a `Blob` or `File` as the `src` of an `<img>`, `<video>` or `<audio>`, and React creates the URL and cleans it up. `<video>` and `<audio>` also take a stream, such as a camera, as in `<video src={stream} />`.
- **`onScrollEnd`** also works in browsers that don't have that event. There, it runs 200 ms after scrolling stopped, once the mouse or finger is up.

The old names `unstable_SuspenseList`, `unstable_Activity` and `unstable_ViewTransition` still work.

### TypeScript

The release has our own `@types/react`. It's the published one, plus what's stable here. Put its link in the place of the version you have, and keep `@types/react-dom`, 19.3 or later:

```json
{
  "devDependencies": {
    "@types/react": "https://github.com/sebmck/react/releases/download/one-update-path-3e18c04463/types-react-3e18c04463.tgz",
    "@types/react-dom": "^19.3.0"
  }
}
```

Some libraries bring their own copy of `@types/react`. So tell your package manager to use this one everywhere:

| Package manager | Where | What |
| --- | --- | --- |
| aube, pnpm | `pnpm-workspace.yaml` | `overrides:` with `'@types/react': <the same link>` |
| yarn | `package.json` | `"resolutions": {"@types/react": "<the same link>"}` |
| npm | `package.json` | `"overrides": {"@types/react": "$@types/react"}` |
| bun | `package.json` | `"overrides": {"@types/react": "<the same link>"}` |

We try every release with aube, pnpm, yarn, npm and bun. It works with TypeScript 5.0 to 7.1. To go back, put the version back and remove the override.

### Linting

We recommend [oxlint](https://github.com/oxc-project/oxc). It has the rules for hooks built in, so there's no plugin to install, and also the ones from React Compiler, whether or not you compile your app. This `.oxlintrc.json` turns on both rules for hooks and two of those:

```json
{
  "plugins": ["react"],
  "rules": {
    "react/rules-of-hooks": "error",
    "react/exhaustive-deps": "warn",
    "react/purity": "error",
    "react/refs": "error"
  }
}
```

oxlint's docs [list the others](https://oxc.rs/docs/guide/usage/linter/rules.html). `eslint-plugin-react-hooks` from npm works with this branch too. It isn't developed here.

Please don't use this in production. If something in your app breaks, that's what we need to know, so [open an issue](https://github.com/sebmck/react/issues).

## 🔒 This has to stay React

**An app must not notice that it runs on this branch, except that it's faster.** This comes before everything else here, also before speed.

- **React's semantics don't change.** The same updates give the same page, with the same effects, refs, lifecycles, events and errors, in the same order. Something may only differ if it's clearly better, and then it's listed under [Decisions](#-decisions). [The list of differences](#-differences-from-react-today) has all of them.
- **React's tests decide.** Don't change what a test expects to make it pass. The only exception is a component that renders fewer times than before, because its work was kept.
- **It works in the browsers that people use today.** Nothing may rely on something that isn't in all of them, such as `AsyncContext`.
- **It doesn't need a compiler.** Everything has to work, and be fast, with plain JSX. A compiler can make it faster, but nothing here may depend on one.
- **Whoever knows how to work on React knows how to work on this.** The code, the commands and the release channels stay the same. Tools can change if they're faster, see [Tooling](#-tooling).
- **No new APIs, options or flags** outside of [Experiments](#-experiments). The exceptions are [a few](#features-that-are-stable-here) that React already has in its experimental channel.

## 🎯 Goal

**Make React as small and as fast as possible, without changing how it behaves.**

These are the ways to get there. The first started this branch, and the others became possible because of it:

- **One way to update.** An update is a list of changes, and there's one way to compare, render and commit, not a fast one and a slow one.
- **Remove what two trees needed.** Hooks, update queues and effects still have parts that are only there because React used to keep two fibers for each node.
- **Keep less in memory.** Most fibers are for plain elements like `<b>`, which have nothing to remember. Leaving them out [wasn't worth its size](#-lessons-and-dead-ends), so each fiber has to need less.
- **Simplify the rest of what ships.** That's events, properties, forms, hydration, scheduling and everything else in `react-dom/client`, also if it's older than this branch.
- **Let a compiler help, but never need it.** Everything has to be fast with plain JSX. What a compiler knows can make it faster still.
- **Solve what wasn't possible before.** Several problems that people have with React may have an answer now, see [Experiments](#-experiments).

## 🏁 Milestones

The newest ten, in Central Time. [BRANCH_MILESTONES.md](BRANCH_MILESTONES.md) has all of them, back to the first day.

<!-- milestones -->

- **Dec 23, 19:31:** Twenty-seventh release: [3e18c04](https://github.com/sebmck/react/releases/tag/one-update-path-3e18c04463). Several components that update in the same event take less time, and large updates of components inside of each other are as fast as with React today again in Firefox. `onMouseEnter` doesn't run twice anymore, and a context's value can't stay behind if the browser's stack is full. Of 158,122 random apps, none is on a different page at the end than with release 26.
- **Dec 23, 16:46:** Twenty-sixth release: [978b3e0](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff). Please update if you use `Activity` or a page from a server: a hidden page could stay hidden, and a field could lose what someone typed. Lists deep in a page are fast again in development, and old data doesn't stay in memory there anymore. All 34,898 random apps ran against React today, and in one of them, this branch is worse.
- **Dec 23, 12:54:** Twenty-fifth release: [12fbc1d](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67). Please update, because in every release since at least [91a3473](https://github.com/sebmck/react/releases/tag/one-update-path-91a3473402), a loading state could stay on the page although its content was ready, and `useDeferredValue` could keep an old value. Eight bugs are fixed. In Safari's engine, a page from a server opens in 76 ms instead of 88, and 75 with React today. An earlier version of this release never came out: random pages that hydrate found a crash in it.
- **Dec 23, 10:38:** Twenty-fourth release: [d14eb92](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e). Going to another page is faster than in the release before, and takes as long as with React today or up to about 10% longer. The first dialog opens 14% faster than in the release before, and one letter in a form with 30 inputs takes 17% less time than with React today. Four more of React's open issues are fixed, and two ways in which a component could keep an old context value.
- **Dec 23, 08:56:** Twenty-third release: [63677c3](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f). Please update, because in every release since [33e5241](https://github.com/sebmck/react/releases/tag/one-update-path-33e52411fe), a part of the page could keep an old theme or language after some transitions, and its effects weren't cleaned up. It's also 2.5 KB smaller, because we took out one of our own features again: elements that had no objects of their own. Pages open a bit faster without it, but very long lists need more memory than before.
- **Dec 23, 06:25:** Twenty-second release: [6715595](https://github.com/sebmck/react/releases/tag/one-update-path-67155952b4). We know of no way to lose an update anymore: in 1,500 random apps that call `setState` before a component is on the page, 302 of 14,999 places were wrong, and none are now. Pages that a browser translated have far fewer wrong texts, rows in a dialog update in 43% less time, and apps with react-redux 7 aren't slower than with React today anymore.
- **Dec 23, 04:40:** Twenty-first release: [2379473](https://github.com/sebmck/react/releases/tag/one-update-path-2379473430). Updates don't get lost anymore if a component failed while other parts of the page still waited. That took [three](https://github.com/sebmck/react/commit/381f775e98) [separate](https://github.com/sebmck/react/commit/2425394b83) [fixes](https://github.com/sebmck/react/commit/832948d802). In 7,500 random pages made for it, 18 lost an update before and none do now. [Vitest 3 and Parcel](https://github.com/sebmck/react/commit/64dd30ffa6) get one copy of React.
- **Dec 23, 03:44:** Twentieth release: [e3aeae8](https://github.com/sebmck/react/releases/tag/one-update-path-e3aeae89e4). Please update, because in all older ones, a page could stay as it was or go blank if an app [changed an array of elements in place](https://github.com/sebmck/react/commit/7dc264eacc). Of 17,500 random apps that do it, none differs from React today anymore. It also has five other fixes for wrong pages, and nested components update 8% faster.
- **Dec 23, 02:52:** A fallback from the server [stays until the content is ready](https://github.com/sebmck/react/commit/17223a731d), so its animations don't start again. A page [doesn't render without end anymore](https://github.com/sebmck/react/commit/fe63579607) while a boundary and its fallback wait. And apps with a plugin for Node's `process` [build again](https://github.com/sebmck/react/commit/5242c7c61f).
- **Dec 23, 01:39:** Components in each other [update about as fast as with React today](https://github.com/sebmck/react/commit/d83f6d0fae). 40 of them took 10% longer, and now it's 2%. Rows of a portal [stay in the right order](https://github.com/sebmck/react/commit/5ccb317023), and components that never got on the page [don't run their effects anymore](https://github.com/sebmck/react/commit/6e57b93e1c).

<!-- /milestones -->

## 📊 Status

Last updated December 23, 2026. Update this in the same commit as the work that changes it.

**[All performance numbers are on a page of their own](BRANCH_PERFORMANCE.md):** what we compare, in which apps, browsers and machines, every result, and how to repeat it. [How much our tests reach](BRANCH_TESTING.md) has a page too.

<!-- overview -->

Of the 122 things that we time in Chrome, 65 are faster than with React today and 9 are slower. The others are about the same, or the runs are too far apart to say.

### What’s slower

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/slower-dark.png">
  <img alt="Everything we time that’s slower than React today" src="branch-graphs/slower-light.png">
</picture>

<!-- /overview -->

### What the extra size buys

Each part that makes React larger, and what breaks without it, is in [the performance page](BRANCH_PERFORMANCE.md#what-the-extra-size-buys).

### How well it behaves

- **Randomly generated apps:** we run each one with React today and with this branch, and compare the page, effects and errors after every step. For the current release, all of the last 92 were the same, and so were 200 that start with HTML from a server.
- **React's own tests:** all of them pass, in the experimental and stable channels, in production and in persistent mode.

### Slower than today, and what we do about it

Nothing should be slower than in React today, so this comes before everything else. A change that makes one of [these](BRANCH_PERFORMANCE.md#whats-slower) even slower isn't merged. Of the 122 things that we time in Chrome, 9 are slower and 62 are faster. In Firefox, [the largest losses are bigger](#known-gaps). For most of the slower ones, we know the cause, and a fix is written or being tried:

| What's slower | State |
| --- | --- |
| The first 500 small updates | 🧪 [Most are faster than today now](https://github.com/sebmck/react/commit/3e6c119b69), because the build joins functions that only call each other. Two are still slower: an element that comes and goes takes 8.4 µs instead of 7.2, and a parent that renders again 6.0 instead of 5.6. Part of the difference is chance: the browser may collect garbage within the first 500 with one version and after them with the other. We're changing the benchmark so that this evens out |
| The very first update after a page opens | 🧪 It takes 33 to 47% more instructions than with React today, for six kinds of small updates, because the browser compiles 40 to 75 functions then instead of 19 to 31. [Compile hints](https://github.com/sebmck/react/issues/16) don't fix that, so we're trying to need fewer functions |
| `Suspense` | 🔨 New data that arrives a moment after the fallback takes 112 µs, and 95 with React today. Data that arrives right away takes 50.5 µs, and 41.6 with React today. We tried to [leave out the second render behind a fallback](https://github.com/sebmck/react/issues/15), but then a fallback could stay for good, so that's out. For each fallback, we create 58 objects, and React today 23. Some of them are only needed if a render pauses, so we're creating those later. Hiding and showing an `Activity` is as fast as today in Chrome |
| Swap or move one of a few rows | 🧪 Close to today the first 500 times: swapping two of 3 rows takes 6.8 µs, and 6.4 with React today. Moving the last of 3 takes 6.4 instead of 5.6. After a warm-up, moving is 1.2x faster than today. What's left is code that compiles for the first time |
| `useTransition` and `startTransition` | 🧪 [Merged](https://github.com/sebmck/react/commit/03bc7e7d08), and no longer slower. The first 500 updates with `startTransition` take 10.2 µs, and 10.4 with React today. After a warm-up, `startTransition` is 1.2x faster, and `useTransition` 1.3x |
| Update a row while something next to it still waits for data | 🔨 34.0 µs instead of 25.2 the first 500 times. After a warm-up it's as fast as today or a bit faster. We don't render more often than React today, but we make 1,398 calls for one update, and it makes 947. We found three groups of them that may not be needed, and are timing which ones matter. If 40 nested components are in that row, another fix is ready: 16.7 µs instead of 24.1, and 17.0 with React today |
| Open a page, or click while it opens | 🔨 With [Vite 8's bundler](BRANCH_PERFORMANCE.md#an-ordinary-app), the first click while a page opens takes about 12% longer than with React today, and opening a page from a server about 6%. What's left is mostly the amount of code: the browser compiles 534 of our functions until the first click, and 366 of React's today. So we work on less code, and on updates that need only one of our two ways |
| Open a dialog, filter a list or go to another page for the first time | 🔨 We know the cause: React tries to update the page directly, gives up for a single reason, and then does it the other way too, so the browser compiles both. That's 157 functions for a first dialog, and 80 with React today, 190 instead of 97 for a filter, and 133 instead of 70 for another page. We're removing those reasons one at a time. After the first time, none of it matters |
| Go back to a page | 🔨 It takes about 6% longer until React is done, because creating elements and setting their props costs more, but the page is painted about as soon as today. With a new way to set props, which comes with the next batch, creating rows with several props takes 7 to 21% less time |
| Check a box in react-admin's table, in Firefox | 🔨 Right after closing a form, the first two clicks take 17 ms longer than with React today, so people see the result about a frame later. Later clicks take 5 ms longer. A pause that React today has while the form closes comes in the click instead. The form gets faster by more than that, and all 50 actions of a visit take 5.8% less time. That's from 50 visits in two separate measurements. We don't know yet what the pause is |
| Memory that's thrown away while someone types | 🔨 In a large form of antd, about 2,200 components and elements render for each letter. We make 2.5% more short-lived objects than React today in Chrome, and 9% more in Safari's engine, or 6% after 200 letters. They're the notes about what changed, which let us update without copying the tree. Safari's engine then stops for 5 to 18 ms about once more in every 90 to 130 letters, but typing 34 letters takes as long as today: 1,261 ms, and 1,266 to 1,273 with React today |
| Many updates in Firefox, above all nested components and rows with their own comparison | 🔨 [Up to 20% slower than with React today](#known-gaps), after a warm-up. It was 50% in release a225940c1c. For each nested component that updates, we create 4 new objects with 36 fields, and React today 2 with 5. A new version renders simple components without them, and 40 nested ones take 15.0 µs in Firefox instead of 20.6, and 17.5 with React today. They're faster in Chrome and Safari's engine too. It works, but it isn't finished or tested yet, and it has to get smaller. Other long lists were between 6% faster and 6% slower |

### In progress

| Work | State |
| --- | --- |
| Small updates as cheap as today: one element, a menu that opens, a click | 🧪 Most [are there](#known-gaps), also the first 500 times and in apps that render the whole document. One letter in a form with 30 inputs takes 17% less time than with React today in Chrome, 35% less in Firefox and half as long in Safari's engine. What's left is mostly content that waits for data |
| Need less memory on ordinary pages too, not only in long lists | 🔨 0.06 MB less since the last batch. What's left is mostly compiled code, so it gets better with less code |
| Be as fast as today the first time something happens, not only after a warm-up | 🧪 The first keys in a page [are there](https://github.com/sebmck/react/commit/af38566ae4), and so are [the first 500 of most small updates](https://github.com/sebmck/react/commit/3e6c119b69). Going to another page nearly is, except in a transition. The first dialog, the first click while a page opens and the first loading state are still slower. We have a version that shows the first loading state after 2.5 ms instead of 4.2, and React today takes 2.7 |
| Be as fast as today in Firefox and Safari too | 🔨 Opening a page takes 3 to 4% longer there, and 5 to 7% from a server. The first click while it opens is our largest loss, 8% in Firefox and 10% in Safari's engine. Rows with their own comparison and forms aren't slower anymore, and showing a hidden page with `Activity` is getting faster than with React today. When six parts of a page get their data at once, React needs 8 and 13% longer, instead of 27% before. |
| Make the bundle smaller, above all in real apps | 🔨 Release 63677c336f took away 2.5 KB, and the newest one added 0.4 KB for bug fixes and faster first times. Almost nothing in it is unused: 2.4% of the code never runs, not even in tests. So it gets smaller where we do the same thing in two ways. One way to create new elements would take away 0.7 KB, and is being tested |
| Element templates: with a compiler, React only compares values | 🧪 Finished and reviewed, also with components and lists inside. Compared to the same compiler without templates, rows take 16 to 28% fewer instructions to mount, and 34 to 44% fewer to update, but only 11% if there's a component inside. Hydrating those takes 5.6% more. It costs every app 0.5 to 0.6 KB, also those without a compiler, so we may wait with it until one can be used |
| More realistic benchmarks | 🔨 Real apps are being timed again with the newest release, and their own tests in a browser run next. Speedometer and js-framework-benchmark are running with it too |

### Known gaps

- **A context that's read in a generator may not update later,** if one component creates the generator and passes it to another as children, or if it's only there after an update and comes after another component. That's 192 of 3,888 small cases, and 816 with React today. Iterables that aren't generators are right.
- **A choice in a `<select>` from before the page hydrated may not call `onChange`,** if the first option is chosen, another one has `selected`, and the `<select>` has no `value` or `defaultValue`. The choice stays. React today never calls `onChange` for something from before it hydrated.
- **A `<textarea>` whose children start with `\r\n` reports a mismatch when it hydrates,** and is created again. HTML leaves out that line break. React today adds it back without saying so. With `defaultValue` or `value`, there's no difference.
- **With Vite 5, a production page stops if a library replaces one of React's functions,** because we also ship ES modules and React today doesn't. Nobody can change what's in an ES module. Vite 6 to 8 aren't affected.
- **A hidden page whose content is new each time takes longer to update than with React today.** That's so if the component around it writes `<Activity><Page /></Activity>` itself: 26 µs instead of 22 in Chrome's engine, 104 instead of 91 in Firefox, and 40 instead of 35 in WebKit, with the render in the background after it. If the content is the same element, like `children`, it takes about half as long as with React today.
- **Replacing all rows of a short list is slower than with React today in Safari's engine.** With [release 26](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff), 10 or 100 rows take 15 to 23% longer the first times, and 5 to 8% longer after a warm-up. With 100 rows, most of that is new in release 26. In Chrome's engine, 100 rows are faster than with React today. 10 rows may stay slower the first times.
- **Moving the mouse costs a bit more than with release 26,** because `onMouseEnter` doesn't run a second time anymore. That's a few microseconds for each element under the mouse. With a real mouse, it's still up to 1.4 times as fast as with React today. If a script sends the events and every element has `onMouseEnter`, it's slower than with React today, by about a third in Firefox and a fifth in Safari's engine.
- **A hidden page can still stay hidden,** in a very rare case. A transition shows a page that's inside of another hidden one and waits for data, and a later update makes that data unnecessary. Then the page only shows once the data is there after all. A search made for this found it in 1 of 4,000 random apps, and the same in release 25. React today isn't always right there either: it's wrong in 3 others of the 4,000. The fix is written and being checked.
- **In development, a very large text editor is slower than with release 25.** With 800 paragraphs, adding one takes about 25% longer, because React compares the whole list twice. Up to 400 paragraphs, and in production, we saw no difference.
- **If something removes the comments of a page from a server while it's still loading, that page can stop updating.** Firefox's translator does that, for example. If an update then needs the fallback of a part that still waits for data, React throws an error, and nothing in that root updates anymore. With React today, it's the same, but it throws once. This branch tries again without end: people can still scroll, but it keeps the processor busy, with more than 1,000 errors a second in the console. We're fixing both.
- **A row that updates next to a boundary that waits takes about 30% more instructions than with release 26, if it's inside of another boundary that waits too.** That's also more than with React today, but only a few microseconds. The inner boundary starts over whenever the outer one tries again, like in React today, because something that it reads could have changed.
- **With more than 200 components inside of each other, large updates are slower than with React today in Firefox.** 30,000 components in chains of 205 or 300 take 18 to 20 ms instead of 12. Up to 200 levels, both take about as long. In every browser, the first update that goes through more than 200 levels does more than it needs to: React compares 200 of them, gives up, and starts again in another way. With 240 levels, that's 13,060 function calls instead of 7,300. Components and elements both count as levels. Of the seven real apps that we test, react-admin has the most, 153, so none of them gets there by itself, but an app that's built on top of it could.
- **Fewer components fit inside of each other in Firefox and Safari's engine** before the browser's stack is full, if an update adds them: 12,600 levels instead of 17,200 with React today in Firefox, and 24,400 instead of 35,300 in WebKit. In Chrome's engine, it's more than with React today, 10,600 instead of 7,500. That's with components that render nothing else and have no effects. With effects, opening a page in Chrome fits about 12% fewer, 4,300 instead of 4,900.
- **If the browser's stack is full while an update adds something, no root on the page may be able to add anything until it's loaded again.** With React today, only the one root is stuck. It takes two failures in a row, and we've only seen it in a test that lets calls fail on purpose. The fix is written.
- **Data can be requested one after the other instead of at the same time,** in a rare case. An urgent and an earlier update both wait for data without a `Suspense` boundary, and something uses `useDeferredValue`. React today requests the data of both at once. Ours can request the second only once the first has arrived, and shows a fallback over content that was visible. That was 1 of 12,937 random apps. The same goes for what's shown: if a transition and a normal update both wait for data, on a page that opens with an initial deferred value whose data is missing too, it shows nothing new until the data of the normal update is there. React today shows what has arrived right away. We had a fix that broke something else, and now have a simpler rule, which is being checked.
- **While data loads, unrelated updates can render more in the background,** for example typing in a field. That's if at least two updates wait for data and have deferred values (`useDeferredValue`). With 20 parts that wait, 10 such updates render 610 components, and 410 with React today. These renders can be interrupted, so typing itself may not get slower, but we haven't timed it. It comes from a fix that lets the older update show as soon as its data is there. If the data arrives piece by piece, we render less than React today: 2,209 components instead of 2,569. A fix is planned.
- **A page can have a description, title or icon twice,** if a part of it fails or is aborted on the server after it sent such a tag. The browser renders the part again and adds its own tag, and the server's one stays for good, also after someone goes to another page. The next page's title still shows, unless it has none. React today does the same. An app can put these tags outside of the `Suspense` boundary that may fail.
- **`useDeferredValue` can keep showing its old value,** if another deferred value changed shortly before or after it and still waits for data. React today does the same. Two components can show the same value, and React can't tell which ones do, so it changes them together where it can. In rare cases, one commit still shows the old value in one and the new one in the other, as with React today. If the data for a deferred value's first version arrives late, the loading state stays until the final data is there or something else updates, as with React today. It depends on the timing, so this branch can get there where React today doesn't, and the other way around. A loading state can also stay although a component's final version is ready, if another component's final version still waits for data, because React shows both together. That's the same with React today too. In random pages, this branch showed less than React today in 4 of 2,400, and React today showed less in 8. All of them fit these two bugs, which happen at different moments in the two.
- **On a page from a server, content can be replaced by its loading state shortly after it hydrates,** although nobody did anything. It comes back once its data is there. That happens if the content uses `useDeferredValue` with an initial value and still waits for the final one, and something hidden uses `useDeferredValue` too, such as an `<Activity mode="hidden">`. It also happens without anything hidden, if the HTML of the same `Suspense` boundary doesn't match before that content. React today does the same. We're working on a fix.
- **On a page from a server, one deferred value that waits can hold back others.** That's if a `useDeferredValue` with an initial value waits for data, and a context around it gets its value from `useDeferredValue` too. Then other parts of the page keep their initial values until that data is there, although they're ready. React today shows them right away, but if the part that waits reads that context, it creates it again later, and what someone typed there is gone. This branch keeps it. In pages that only render in the browser, React today holds the others back too. In random pages full of deferred values, this branch showed something older than React today in 7 of 2,400, and React today in 42.
- **Rarely, a page can keep rendering until its data arrives,** if a component uses `useDeferredValue` with an initial value in a `SuspenseList`, or while it hydrates. That's 2 of 5,350 random apps, and 1,285 with React today. The page still responds, but it uses a lot of processor time and battery.
- **Some data behind a fallback can still be requested later than with React today.** That happened in 15 of 12,000 random apps, and 1,649 requested something earlier. The ones that we opened had a `SuspenseList`, a hidden `Activity` or a deferred value.
- **Some small updates still take longer than with React today the first 500 times,** for example rows that move, or an element that comes and goes. [The list](BRANCH_PERFORMANCE.md#whats-slower) has all of them. The browser hasn't optimized our code yet by then, so every function that runs counts, and people see most updates only a few times. That's why it comes before everything else. React asks once at the start whether anything special is going on, like a paused render, and if not, it leaves out everything it doesn't need then. These are the times of the most common ones on the main branch, compared to React today:

  | | A title, with `flushSync` | A parent renders again | `setState` |
  | --- | --- | --- | --- |
  | The first 500 times | 🟢 4.2 µs instead of 5.2 | 🔴 6.0 µs instead of 5.6 | 🟢 8.75 µs instead of 9.2 |
  | After a warm-up | 🟢 0.35 µs instead of 0.75 | 🟢 0.45 µs instead of 0.75 | 🟢 2.05 µs instead of 2.45 |

- **In Firefox, some updates take longer than with React today, up to 1.4x as long.** Of [53 small cases](BRANCH_PERFORMANCE.md#small-updates-in-each-browser), 7 are slower for sure, 34 are faster, and for the other 12 the runs overlap or the difference is small. These were timed on a Mac with [release 63677c336f](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f). For nested components, the reason is that we create more objects for each component, which costs more in Firefox than in Chrome. The more there are, the more it shows: 30,000 of them took 28 ms instead of 20 on a server. We have a change that renders simple components without these objects, which takes 17 ms, and it's planned for the release after the next one. `Suspense` creates many objects as well, and the first times that a row updates next to content that waits, code for pausing runs although nothing pauses.

  | In Firefox | React today | This branch | |
  | --- | --- | --- | --- |
  | Hide and show an `Activity` | 3.45 µs | 4.72 µs | 🔴 37% slower |
  | `Suspense` waits for new data, then shows it | 49.9 µs | 64.0 µs | 🔴 28% slower |
  | Update a row while others wait, the first 500 times | 118 µs | 150 µs | 🔴 27% slower |
  | Update 40 nested components | 8.21 µs | 9.81 µs | 🔴 19% slower |
  | The same with `createElement` | 9.55 µs | 10.9 µs | 🔴 14% slower |
  | Hide and show an `Activity`, and render hidden | 18.7 µs | 20.8 µs | 🔴 11% slower |
  | 4,000 rows with their own comparison, all change | 3.19 ms | 3.47 ms | 🔴 9% slower |

  What's not in this table: when six parts of a page get their data in one update, React needs 6.9 ms instead of 6.4 in Firefox and 7.0 instead of 6.2 in WebKit, with [release 12fbc1dd67](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67).

- **A page that a transition shows inside of an element can lose its first few milliseconds of work,** for example with a router that puts pages into a `<main>`. That only happens if something interrupts it before it paused for the first time. From then on, it keeps what's finished. React today always starts over. With 60 rows and someone typing every 4 ms, we lost 7 rows in 1 of 27 runs. [We tried to keep those too](#-lessons-and-dead-ends), but then typing waits longer.
- **Without `memo`, an interrupted page starts over if the component above it renders again,** for example because it has the text that someone types. Every finished row then renders again with each key, as in React today. [What we tried against that](#-lessons-and-dead-ends) had worse problems.
- **Apps with Next.js's App Router don't get this branch.** In the browser, they load a copy of React that Next.js brings along, and not the `react-dom` in your `package.json`. We checked that with real builds of Next.js 15.5.29, with webpack and with Turbopack. Pages in the Pages Router do use it.
- **On a slow connection, an app opens later the first time,** because React is larger. With 1.6 Mbit/s, a page can be used 50 to 80 ms later than with React today, and on a fast connection 6 to 25 ms. In small apps, faster updates [never make up for it](BRANCH_PERFORMANCE.md#does-the-larger-bundle-matter).
- **The first loading state on a page comes a few milliseconds later.** When a `Suspense` boundary shows its fallback for the first time, the browser compiles 133 of React's functions instead of 60. On a busy server, in Node, that took 14 ms instead of 6, so only the direction counts. It also makes two of Apollo's tests fail that expect a click to be done within 10 ms.
- **In a social network, typing a comment and loading more comments take about 6% longer than with React today.** That's 3 to 4 ms each in [Speedometer](BRANCH_PERFORMANCE.md#speedometer) with release 23. The app as a whole takes as long as with React today. It's nearly the same amount of work. The difference is mostly the browser optimizing more of our functions at that moment. We tried to compare props only once while typing, but typing didn't get measurably faster. Three other steps did, by 4 to 5%, but the whole app by only about 2%, which could still be chance. It would also change what other renderers can rely on, so we left it out, and there's no fix yet.
- **Opening the same small app again takes 3 to 8% longer than with React today, if the browser may not cache its script.** In Speedometer's to-do apps, that's 1 to 3 ms. The browser reads the whole file again each time, and there's more code of React in ours: 211 KB in the first one, and 172 KB with React today, before gzip. If the script may be cached, like on most sites, we couldn't measure a difference from the third time on. The first opening is about as fast as with React today, or faster.
- **With Vite 8, the first click while a page opens takes about 12% longer than with React today.** With release 23 on a Mac in Chrome, that's 91 ms instead of 81 with a page that's slowed down 6 times, and 21.0 instead of 18.8 without. **In Firefox, that click takes about 8% longer, and in Safari's engine about 10%.** Opening a page takes about 7% longer in Chrome and 3 to 4% in the other two, and from a server 5 to 7% in all three. That's from [longer runs on our server](BRANCH_PERFORMANCE.md#the-first-time-is-slower), with release 24. [An ordinary app](BRANCH_PERFORMANCE.md#an-ordinary-app) has the other actions. The browser compiles 534 functions until then and not 366, most of them to hydrate. It's about as much code as in React today, but in more and smaller functions. Only a fifth of the difference is because a click runs both of our ways to update. Until the first click is done, ours needs about 32 million instructions more. The next ten clicks win back about half of that, and after that, both take about the same for each click. That's one app and one kind of click, so other updates may be different. About half of the difference is for compiling what's called, a quarter for running it, and the rest for waiting until the browser has read our code. So only less code fixes it, and that's what we work on first. **With the download, it's 313 ms instead of 292 on 4G, and 680 instead of 590 on slow 4G,** because the app is 93 KB instead of 78. If someone clicks before React is there, it takes 63 ms until something happens instead of 48. Those are from our server. With [release 26](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff) in Chromium on our server, opening a page takes 5% longer (2 to 7), and the first click 9% (6 to 12). Compared with release 24, that isn't clearly better.
- **Going to another page takes as long as with React today or up to about 10% longer the first time,** depending on the computer. With release 24, it's 1% longer on one of our servers (-6 to 7), 6% shorter on another (1 to 10), and 8% longer on a Mac (6 to 16). After someone has typed and changed the theme, it's 13% longer on the second server. In a transition, like with a router, it's 7 and 10% longer. Going back is as fast or faster. We said before that it isn't slower anymore, because our script waited 300 ms after the page opened, and React today is faster right after opening.
- **An ordinary page needs 3% more memory than with React today,** 2.66 MB instead of 2.58 after 200 updates with release 23. Its objects take less, but the browser compiles more of our functions, and that's about 0.3 MB more. It stays, also if the page is idle for minutes. Large apps have enough objects to make up for it, [as in the four real ones](BRANCH_PERFORMANCE.md#real-apps). Every function that an update no longer runs helps, and the faster small updates leave out many.
- Two loops compare children in nearly the same way, and the list has its own code for the commit. [One loop for both](#-ideas) made deep trees slower.
- **React DevTools** that are already released don't work with this branch, and don't attach to it. They read fibers directly and don't know about updates without one. They also change fibers, for example when they highlight a component, and that broke the page. Only the [extension of the same release](#-use-it-in-your-app) works.
- **Updates of thousands of components at once can still be slightly slower than in React today.** 10,000 components that each set their own state take 2.8 to 2.9 ms, and React today takes 2.7 to 2.8. Removing and adding every other row of a long list, again and again, takes 14% more instructions.
- **An app that's bundled with Rollup's `preserveModules` may not start** if React is part of the bundle, and something reads a name from `import * as React` that's only known when it runs. That's a bug in Rollup, and it works with React today because that isn't an ES module. We can avoid it, but then all other apps would be 0.2 to 1.4 KB larger. Without `preserveModules`, or with React as an external package, it works.
- **The first transitions over a long list take up to about 30% more instructions than with React today,** and about the same after 100. If comparing the rows pauses, all rows after that get a fiber. Transitions that go to a component directly, which are being tested, remove most of that.
- **React Native** was only tested with its test suites, not in an app.
- **Safari and Firefox:** 300 random apps, and pages used like a person would, behave the same as with React today in Firefox and WebKit, except for bugs that are fixed here. Updates are [slower in Firefox](#known-gaps). Safari itself, phones and real keyboards for languages like Japanese haven't been tested.

## 🚫 Not in scope

- **Converting React to TypeScript.** It stays in Flow.

## 🥇 Priorities

Check every change for these:

1. **React's semantics stay the same, and its test suite passes.** See above. Development and production also take the same path, so that what people test is what they ship.
2. **Algorithmic complexity.** The work for an update grows with what changed, and never faster than the number of nodes. Two bugs here were quadratic, and small benchmarks didn't show either. So measure with twice and four times as many nodes, not only one size, and look for a search or an array insert inside of a loop. Recursion counts too, because trees can be deeper than the stack.
3. **Simplification.** Fewer concepts, special cases and lines, as long as it doesn't make React slower. A faster path next to the normal one is fine if the speed is worth its size.
4. **Bundle size.** This is the biggest problem of this branch. Fixing a bug always comes first, also if that makes it larger. Everyone who opens a page downloads React, also if they never notice that updates are faster. The bundle is 15% larger than React's today, or 23% if an app hydrates, and the goal is to make it smaller than React's. That [decides how soon an app can be used](BRANCH_PERFORMANCE.md#does-the-larger-bundle-matter) the first time. Measure it with `yarn size` for every change to React's code, and write the difference in the commit. Getting slightly larger is fine for a speedup that's worth it. A small one for a rare case isn't.

Nothing gets slower either. A measured slowdown is the next thing to fix.

**Fix things instead of writing them down.** If a test fails, find out why and fix it, also if it isn't because of this branch. [Known gaps](#known-gaps) are for what someone is working on.

What we work on, in this order:

1. Bugs, and anything that behaves differently than React today without a reason
2. Bundle size, by removing code that isn't needed anymore
3. Slowdowns, and work that grows faster than the tree
4. One way to compare children, and one way to commit
5. Experiments that this design makes possible

## 🧠 How it works

1. **One permanent fiber per node.** It's what's on the page. React keeps two today, and takes turns between them.
2. **Temporary fibers.** A render only creates them where it needs to remember something. After the commit and its effects, their content moves into the permanent ones.
3. **A list of changes.** If only props, text or simple children changed, there are no fibers for that. The changes go in a list on the nearest fiber that the render does have, in the order in which React visits the tree. The commit goes through the list.
4. **Components that render early.** While React compares the children of a parent, it also renders the components in there. If one only returned changed elements, its state goes in the list too. If it needs more, for example because it suspended, it continues with a fiber, and isn't called again.
5. **Straight to the update.** If nothing changes between a component and the nearest fiber above it, React goes through without creating fibers, and renders only that component.
6. **Paused renders.** An interrupted render is kept. When it continues, only what changed in the meantime begins again.

These are all in `packages/react-reconciler/src`. Start with the first two:

| File | What's in it |
| --- | --- |
| `ReactFiberPermanentTree.js` | Moving finished work into the permanent fibers |
| `ReactFiberDirectUpdates.js` | The list, and comparing children for it |
| `ReactFiberDirectChildren.js` | Adding and removing nodes through the list |
| `ReactFiberEarlyRender.js` | Rendering components while their parent is compared |
| `ReactFiberPausedRender.js` | Keeping and continuing a render |

### What always has to be true

If you change one of these on purpose, change it here too. They were checked with React's tests in development.

1. Every child of a work fiber has the right `return` before anything walks through it, also if the permanent fiber shares its children.
2. The list of changes is in the order of the tree. For each parent, removed nodes come first, then new indexes, then everything inside. Children come before their parent.
3. During a commit, `alternate` of a permanent fiber is the finished work. After its content has moved, it's `null`, unless a paused render still has work for that node.
4. If a parent remembers which of its children have work, no other child has work.
5. Before a parent is skipped, its `childLanes` have the lanes of all its children.
6. At the end of a render, nothing counts as revealed or changed anymore, such as providers with a new value.
7. A hint can only make something faster. If all hints are ignored, the result is the same.
8. If adding something fails, its parent is tried again once, with a fiber.
9. When a component in the list commits, its parents lose its lanes. Updates that arrive during a render are only added to the parents after that.
10. A fiber of an element that has no children can still have elements in it. Outside of a render, use `getCurrentFirstChild`. In a render, call `comparePlainChildren` before reading `child`.
11. The `updateQueue` of a fiber of an element is its list of DOM nodes, unless it has the `DirectUpdate` flag.
12. To get from a DOM node to its fiber, use `getInstanceFromNode` or `getClosestInstanceFromNode`. The `__reactFiber$` property can be the fiber of an element around it.
13. A list that's cleared leaves none of its flags behind, except `Passive` on its parent. That only makes the commit look for effects.
14. After a commit, `child`, `sibling` and `return` only lead to permanent fibers. `alternate` can still point to work that was given up, until the node renders again.

## 🆚 Differences from React today

Everything that an app could notice when it changes from React today to this branch. Bugs that are fixed aren't here, they [have their own list](#-react-issues-that-this-fixes). Whoever changes how something behaves adds it here, in the same commit.

**Events and forms**

| Here | React today | What to do |
| --- | --- | --- |
| If an app adds its own listener for a CSS transition or animation to the container of a root, before any element has a prop for that event, it's called [before the handlers in React](https://github.com/sebmck/react/commit/e5d05736fc) | React's handlers are called first | Nothing, unless the order matters |
| If a click on a checkbox or radio button is prevented, `onChange` isn't called. The browser undoes the change, so the app would have the wrong state | It's called | Nothing, or use `onClick` |
| `onChange` runs for what someone typed before the page hydrated | The app doesn't know about it, and can overwrite it | Nothing |
| If a form or dialog is removed while a field in it has the focus, it's freed | It stays in memory until another text field gets the focus | Nothing |
| `onChange` runs for a field that the browser filled in again, for example after going back | The app doesn't know what's in the field | Nothing |
| While someone composes text, React doesn't write to the field, unless the app empties it. Otherwise letters appear twice | It writes | If an app formats a field while someone types, that shows once the composition ends |
| An `<output>` with more than a text in it keeps its content when its form is reset. For that, it has an empty `form` attribute for a moment | Firefox and Safari replace the content with its text, and React can throw later | Nothing |
| If someone types the same text again after a form was reset, `onChange` runs | It's lost | Nothing |
| The `action` of a form in a portal, for example in a dialog, runs even if a form around the portal calls `preventDefault()` in its `onSubmit`. That one is still called | The action never runs, and what someone submitted [is lost](https://github.com/sebmck/react/issues/9) | If an outer form should stop the action, call `preventDefault()` in the inner form |
| If an app changes an object in place while a transition is interrupted, components that already rendered with it keep the old value until they render again | It starts over, and shows the new value | Make a new object instead, or use `useSyncExternalStore` |
| If an app keeps an element, and changes an array inside of it while a transition that shows it is paused, the change may not show | It shows | Make a new element |
| `onSelect` also runs if a script selects text in a field, for example with `setSelectionRange()` | It doesn't | Nothing. If your handler selects text itself, make sure that it stops |
| If a script empties an element with a text from React, the next update of the text shows it again | It stays empty | Let React render it empty |
| HTML from the server that arrives while the part around it is hidden [starts right away](https://github.com/sebmck/react/commit/435823e1f1), and stays hidden with it | It stays as the server sent it: its effects don't run, and it can be visible in a hidden part, until something renders it again | Nothing |
| If someone changes two fields before the page has started, React [renders between](https://github.com/sebmck/react/commit/7a85a0c3c7) their `onChange` calls, also if a click starts it | In the experimental channel, the second `onChange` can still see the old state, so with `setCount(count + 1)`, one is lost | Nothing |
| After a transition that adds something in a portal, a root that's rendered inside of another one can commit after the next update of the outer root | It commits before it | Don't rely on the order of two roots |
| If the element under the mouse is removed while the page hydrates, `onMouseEnter` [runs once](https://github.com/sebmck/react/commit/600c86d31f) for its parent | In a rare case, it runs twice | Nothing |
| If two roots wait for the same action, or for transitions that started together, which of them renders first can differ | The one that was updated last can go first | Don't rely on the order of two roots |
| If a root is inside of an element of another root, and the outer one updates again in `componentDidUpdate` after a transition, the outer one goes first | The inner one goes first | Nothing, unless the outer one reads the inner one's DOM there |
| If an app calls `normalize()` on an element from React, the next update shows the new text | The browser joined the text nodes, and React goes on showing the old text | Nothing |
| If an extension, a translator or a script removed or moved React's nodes, the page keeps working. React reports the error to `onRecoverableError`, or globally if there's none | The app, or what's in the closest error boundary, is gone | If your error reporting only uses `onUncaughtError` and `onCaughtError`, add `onRecoverableError` |
| If an update fails halfway, for example because `focus()` of a custom element throws while React puts the focus back, the page still reacts to events, and other updates still work. The error is thrown like before | React ignores all events after that, in every root on the page. After an urgent update, it doesn't render anything anymore either | Nothing |
| A field with `autoFocus` in a `<dialog>` or popover, or a dialog that has it itself, gets the `autofocus` attribute. So it's focused each time the dialog opens | React focuses it once, when it mounts. If the dialog is closed then, nothing happens | Nothing. If a field shouldn't be focused each time, leave out `autoFocus` and call `focus()` yourself |
| A `<link>` in the `<head>` hydrates without a `rel`, and with `href={false}` | It's a mismatch, and React creates the page again | Nothing |
| If an element with the focus in a shadow root moves, it keeps the focus. In Chromium and Firefox, an editor (`contentEditable`) also keeps what's selected in it | It loses the focus | Nothing. An app can stop focusing it again after such an update |
| `onMouseEnter` doesn't run again for an element that the mouse never left, and `onMouseLeave` isn't missing, if the mouse gets to a part of the page that hasn't hydrated yet, or if Chromium leaves out a `mouseout`. The same for `onPointerEnter` and `onPointerLeave` | It can run twice, and `onMouseLeave` can be missing | Nothing |
| If the element under the mouse is removed, `onMouseLeave` still runs | It doesn't in Safari | Nothing |
| A `<button>` with `onClick` has no `onclick` of its own in the DOM | It has an empty function there, for a bug of Safari on iOS that buttons don't have. That also replaces an `onclick` that a script or the server's HTML gave the button before the page hydrated | If a script in the HTML sets `onclick` to catch early clicks, take it away once the page has started. It runs next to `onClick` now |
| `onLoad` of an empty `<iframe>` runs, right after the commit | It's missed | Nothing |
| If no option of a `<select>` with a `size` above 1 has its `value`, none is selected, because that's a list ([#24469](https://github.com/react/react/issues/24469)) | The first option that isn't disabled is selected, although the app has another value | Nothing |
| A submit or reset button that's created with `defaultValue` shows that as its text ([#14785](https://github.com/react/react/issues/14785)), also if it's empty | It shows the browser's text, but the `defaultValue` in a page from a server | Leave out an empty `defaultValue` |
| A `Blob`, `File` or `MediaStream` can be the `src` of an image, video or audio | It's turned into a text, such as `[object Blob]` | Nothing |
| A `<script>` with data in it, such as JSON, keeps its `type` if the app changes it to one that runs | The type changes | Use another `key`, so that React creates a new one |
| React listens to `mouseover` and `pointerover` on the document in every app, for `onMouseLeave` of an element that's removed under the mouse | It only listens to `selectionchange` there | Nothing. A test that checks which listeners the document gets needs these two |

**Rendering**

| Here | React today | What to do |
| --- | --- | --- |
| Actions that start in different events don't wait for each other. One slow action held back all others and every navigation. A form is also reset once its own action is done. If they start outside of an event, for example after an `await`, they still do, unless they use the function from the same `useTransition` | They finish together | If one needs the result of another, await it. After an `await`, use the function from the same `useTransition`: the browser doesn't tell React which code continued, so anything else could be the next step of any action that runs |
| Updates from scrolling and resizing render before the browser paints, so that a list doesn't show an empty frame | They can render later | If that takes long, use `startTransition` or `useDeferredValue` |
| `useDeferredValue(value, initialValue)` shows its value [as soon as that data is there](https://github.com/sebmck/react/commit/7b2544a7ed), although another part of the page still waits. If a transition changes the value again after that, it waits for the new data | It can keep showing the initial value until the other part is ready. Then a transition can go on without the new data | Nothing |
| If a page from a server is updated before all of it hydrated, a boundary can show its fallback until new data is there, although the promise it uses first is done already. That's because we keep the server's content, so React sees that promise for the first time | It throws the server's content away and renders it again, and can show the content with the first value of `useDeferredValue` | Use a library or a framework that marks promises as done, as most of them do. Then both do the same |
| If several updates wait for data, an older one's data can be requested although it's never shown. In random apps, that was about 1 in 1,000 requests. In pages where nearly everything waits for data, it was 8 in 1,000, in 150 of 2,984 apps. Since release 27, this also happens if a context changes while something in nested `Suspense` boundaries waits for data: React asks for the new value's data right away, and if another update replaces that value first, that request was for nothing | It renders them together there and only asks for the newest. In other cases, it makes requests that we don't make | Cache data by what it's for, so that a request isn't wasted |
| If an urgent and an earlier update both wait for data, the urgent one can show first in a few more cases. React [finishes what it prerenders](https://github.com/sebmck/react/commit/b86408eb6a) before it starts something else | It shows the urgent one first in simple cases too, but in some it starts both again together. That can also make it render a page again and again as long as data is missing | Put updates that belong together into one event |
| A transition can be done sooner, so an update that comes while it renders may find its state on the page already. If one transition changes a `key` and another one shortly after changes it back, the component can start over in between | It's still being rendered then, and a `key` that's changed back in time keeps the state | Nothing, but don't rely on how long a transition takes |
| If a component throws while other data around it is still missing, its error shows at once | The fallback stays, and the same error comes with the data or the next update | Nothing |
| If an urgent update fails while a transition waits, the content stays, unless the transition fixes the error | Fallbacks replace what was on the page | Nothing |
| If something suspends while it mounts or in a transition, what finished next to it doesn't render again, and keeps its state and memos. If an urgent update puts new content into a boundary that's already there, it still renders again | It renders again, and starts with a new state | Tests that count renders may need other numbers. A promise that's created while rendering can seem to work here, but gets stuck later, so keep caching it |
| If someone goes back in the browser and something has to wait for data, it's [like after a click](https://github.com/sebmck/react/commit/f9f087e538): urgent updates show at once, and transitions wait. If something urgent waits for data without a `Suspense` boundary around it, the old page stays until the data is there. If an urgent update only works together with a transition that waits like that, the error it throws stays on the page | It tries to show everything at once, with fallbacks. In those two cases, it shows the new page or its content | Put a `Suspense` boundary around what waits for data |
| If the content of a `Suspense` boundary fails on the server, or uses `browser()`, and then has to wait on the client, [the fallback in the HTML stays](https://github.com/sebmck/react/issues/10). Its animations go on, and an iframe in it doesn't load again. Like everywhere else in hydration, it also keeps its attributes: with `<p className={isDark ? 'dark' : 'light'}>`, it stays `light` if the server didn't know better, and React warns in development. If its elements or text differ, it's replaced as before, without a warning | The fallback is created again, so its animations start over, and it has the attributes of the client | Pass the same props on the server and the client. If they have to differ, `suppressHydrationWarning` turns the warning off, and the new value shows once the prop changes |
| If someone goes back and the data isn't there yet, the page stays until it is | The fallback shows | Nothing |
| An update inside a hidden `Activity` can wait for up to 300 ms if something outside of it shows its fallback. Once the `Activity` is shown, the update is there from the start | It's applied to the hidden content sooner | Nothing. If a test reads hidden content, let that time pass first |
| An initializer of `useState` that reads something outside of React, like `localStorage`, can run earlier if the page gets interrupted, and doesn't run again | With an urgent update in between, it runs again | Use `useSyncExternalStore` for values that can change |
| In a transition, React calls `getSnapshot` of a store once more for each component that read the same value, so that two components never show different ones | Only for components that read another value | Nothing. It has to be fast and without side effects anyway |
| If the comparison of a `memo` component reads a context, a component next to it can render less often when that context changes. React puts such a read down to the component that rendered last, here only as long as that one isn't finished | It renders each time | Nothing, but a comparison shouldn't read a context. What's on the page is the same in everything that we tried |
| The comparison of a `memo` component can run before the components next to it render | It runs after them | Don't rely on side effects in it |
| If several transitions wait, the oldest one finishes first | After every 10th transition, a newer one can be first | Nothing |
| Effects that come from two updates, or from two parts that waited for data, can be in one commit instead of two, or in two instead of one. Their order is the same. That was so in 31 of about 214,000 steps of random apps. An interrupted render goes on, so it can be done before the next update | It starts over, so it's often only done together with the next update. It can also need two commits for what waited | Don't rely on two updates being in the same commit. Put what belongs together into one update |
| In rare cases, components in a list render in another order than their siblings: in 16 of about 5,850 random renders. Their effects keep the order | From top to bottom | Don't rely on the order in which components render |
| If a transition waits, and an urgent update that has no effects removes something, a task that the app plans with the `scheduler` package in that update can run before the passive effects of the transition | The effects run first | Don't rely on the order of your own `scheduler` tasks and passive effects |
| If the last component of a transition takes longer than 5 ms, its result is on the page right away. A message or timer that was planned before then runs after it | The browser gets a turn first, so they can run before it | Don't rely on the order of messages or timers and a transition |
| A `ref` that changed doesn't count as a change to the page in a view transition. An inline `ref` is new in every render | It's animated | Nothing |
| After a view transition, an inline element [gets back its own `display` and margins](https://github.com/sebmck/react/commit/bdee475cca) | It can keep `display: block` and a margin of 0 | Nothing |
| If a context changes above a boundary that shows its fallback, what's hidden in it doesn't render again until its data is there | It renders again right away, without anyone seeing it | Nothing |
| If something waits for data behind a fallback, and an update comes before React has requested the rest of the data in there, that is still requested right away. Content in a hidden `Activity` renders after that, so it can come up to 300 ms later | The rest is only requested once something else has arrived | Nothing |
| If data arrives, but nothing on the page changes yet, for example because other data is still missing, no view transition starts. So if only an effect moves something then, that isn't animated | A view transition runs with nothing to animate, or with what the effect moved. The page can't be clicked during that | Nothing, unless an effect moves something: do that with state in a transition instead |
| An element that React removed still has the properties `__reactFiber$…` and `__reactProps$…`, but with `undefined` in them | They're deleted | Nothing. If a tool looks for them by name, it should check that there's something in them |
| A `Profiler` only calls `onPostCommit` if something in it rendered, and the `startTime` of a render that continued is when it first began | It also calls it with a duration of 0 | Nothing |
| If an update adds something that can't be created, like an element with an invalid name, inside of a new portal or `Suspense`, a few more components can render before the error shows | Fewer render before it | Nothing |
| In a browser without `Reflect`, such as Safari 9, the stack of a class component has [its name, but not its file](https://github.com/sebmck/react/commit/13f4ff41c5) | It has the file too | Nothing |

**Servers and custom elements**

| Here | React today | What to do |
| --- | --- | --- |
| If a server waits for the whole page, with `onAllReady` or `allReady`, its HTML is complete and in order. Prerendered pages stay as they are, because they can be continued | Large parts are hidden until a script moves them | Nothing |
| Custom elements get their properties when a page hydrates, and when they're defined after React rendered them | They only get them once something changes | Nothing |
| Hidden inputs that aren't from React, for example from a password manager, are skipped everywhere when a page hydrates | At the end of an element, except in a form or button, the content up to the closest `Suspense` boundary [renders again](https://react.dev/errors/418), or all of the root. Directly in the root, React can take one for the visible input after it | Nothing. If the browser doesn't render a hidden input of your app that's in the HTML, it stays without an error, as it does in the middle of an element today |
| A `<link>`, `<title>` or `<meta>` that belongs into the head moves there when the page hydrates | It stays where it is | Nothing |
| If someone clicks a boundary that still waits for data, and a transition changes it after that, it hydrates in one go when the data arrives, before the updates that wait. That way, it keeps what's on the page, also what someone typed | It can pause | Nothing |
| A `<title>` with several parts shows them joined | It warns, and the title is empty | Nothing |
| If a form is reset, a `<select>` goes to its newest `defaultValue`, like text fields | It goes back to the first one | Keep passing the first value if you want that one back |
| A Server Component can send an object under a name with `:` or `%` only once, and it's written differently for that | It's sent twice | Use the same version on the server and in the browser |
| `{a: undefined}` arrives from a Server Component with its property | The property is missing | Nothing |
| If an object without a prototype is passed to a Server Function, it throws. Editors like Tiptap make such objects | With temporary references, which Next.js always uses, the server gets something that it can't read, and saving it loses the data without an error | Copy it first, for example with `{...object}` |
| If an update adds custom elements and components, all of the components render first, and the elements are created after that | Each element is created before the component after it renders | Don't change something in the constructor of a custom element that components read while they render |
| If a property of a custom element has no setter, such as `form` in many of them, React sets the attribute | It throws, and the page is gone if there's no error boundary | Nothing |
| If an image failed before React was there, and it has `onError`, React loads it once more, so that `onError` runs | `onError` never runs, and the broken image stays | Nothing. If the server doesn't have it, it gets one more request |
| If the server sent HTML and the app renders nothing in the browser, the HTML is removed, and `onRecoverableError` gets the mismatch. Not if the root is the document or its `<body>` | The HTML stays for good, but nothing in it works, and there's no error. What the app shows later comes after it, so the page is there twice | If the app shows nothing at first, for example while it checks who's signed in, render the same on the server |
| If the content of a `Suspense` boundary is done on the server, an error in its fallback isn't reported to `onError` and doesn't make the page fail, because nobody sees that fallback | It can be reported, and the whole page can fail because of it | Nothing |

**Builds**

| Here | React today | What to do |
| --- | --- | --- |
| `import React from 'react'` is read-only in production, so that bundlers can leave out what an app doesn't use | It can be changed | [Use `require('react')`, or turn the ES modules off](#-es-modules) |
| A bundler in production mode always gets React for production, also if `NODE_ENV` is `development`, for example with webpack's `mode: 'production'` | It gets development | Use the bundler's development mode |
| Names that no stable version of React ever had, like `useMutableSource`, stop the build | They're `undefined` | Remove the import, or tell us |
| Production builds of `react-dom/client` have short names for about 150 fields that only React uses, such as `memoizedProps` of a fiber. That's 1.4 KB less for every app. Nothing in React's documentation mentions them, but tools like react-scan, bippy and Playwright's `_react` selectors read some | They have their long names | Use those tools with a development build. The 8 fields that react-three-fiber and react-konva need keep their names. If something you need stopped working, tell us which field |
| The React DevTools extension from the store doesn't work, and very old browsers aren't supported | Both work | [Install the extension of the release](#-use-it-in-your-app) |

## 📌 Decisions

Don't change these without asking. If one changes, update it here.

**Open decisions are [issues with the label `decision`](https://github.com/sebmck/react/issues?q=is%3Aissue%20label%3Adecision).** Each one says what happens today, what could change and what it costs. If you have a case that we don't know about, please add it there. Once something is decided, it goes into this table or the [list of differences](#-differences-from-react-today).

| Decision | Why |
| --- | --- |
| Very old browsers aren't supported, such as Internet Explorer | Everyone downloads the code for them, and almost nobody uses them. From reading the code, it needs at least Chrome 53, Edge 16, Firefox 49 or Safari 10.1, but we haven't tried those. React dropped Internet Explorer with version 18, but still has the code |
| Everything that's only for Meta goes | This branch isn't built for their site and apps. The builds on npm don't change, and what everyone uses for React Native stays |
| The old React Compiler and `eslint-plugin-react-hooks` aren't part of this repository | The new compiler [has its own](https://github.com/react/compiler). The plugin needs its source, and oxlint has the same rules built in |
| `autoFocus` [only works on buttons and form fields](https://github.com/sebmck/react/issues/8), like in React today | On every element, it broke React Aria's Picker, and other libraries may pass it on too |
| `onBlur` [doesn't run](https://github.com/react/react/issues/12363) if the element with the focus is removed, like in React today | Without React, only Chrome does that, and Firefox and Safari don't. An app that saves on blur has to save where it closes the field too |
| A transition that takes more than 5 seconds [is finished in one go](https://github.com/sebmck/react/issues/11), like in React today | It's rare, and the fix costs every app 0.24 KB |
| The build [doesn't add compile hints for Chrome](https://github.com/sebmck/react/issues/16) | We had decided to add them, on times from a page that was slowed down. That slowdown doesn't reach the thread that compiles, so it made them look good. With all threads slowed down, nothing gets clearly faster, and React always loads 4 to 14 ms slower. They'd also cost 0.4 KB |
| Production builds [get short names](https://github.com/sebmck/react/issues/14) for internal fields, except 8 | Every app gets 1.4 KB smaller. Tools that read fibers in production break, but not react-three-fiber |
| The action of a form in a portal [runs even if an outer form prevents its own](https://github.com/sebmck/react/issues/9) | What someone submitted is lost otherwise, without an error |
| The fallback from the server [stays until the content is ready](https://github.com/sebmck/react/issues/10) | Spinners and skeletons start over otherwise |
| `findDOMNode` stays in React DOM's internals | It isn't a public API, but libraries may still use it |
| There are no flags for one tree or for resuming | Two versions of everything made each change harder to get right. The pull request still has the flags |
| Fixes made here don't go into the pull request | It stays as it is, and this branch moves on without it |
| Lists move the same rows as in React today | Moving fewer is faster, but then other rows move, and that can reset an iframe, a video or the focus |
| If the HTML of a page is still arriving, hydration waits for what's missing, for at most 3 to 10 seconds | Otherwise React hydrates faster than the browser reads the HTML, and throws away a page that's right. A real mismatch directly in `<body>` is repaired later because of that |
| After 200 levels of elements with new props, comparing continues from a fiber | It's recursive there, and a deep tree would overflow the stack. Levels that don't change have no limit, because going through them isn't recursive |
| A render that can pause adds at most 200 elements at once | They're all created in one go, and that would block the page |

## 💡 Ideas

Check this before you try something, and add what you found, also if it didn't work. Most of these were measured on the pull request, so the numbers only compare the two sides of one row.

From [React's docs](https://react.dev/reference/react), limits that this design may be able to remove. Nobody has started on these:

| Idea | What the docs say today |
| --- | --- |
| Keep the hooks of a component that suspends while it mounts, so that `use(useMemo(() => fetchData(url), [url]))` works without a cache | React throws the memo away, so it loads again and again |
| Warn in development if a component creates a promise while it renders | It has to be cached, and it's hard to find if it isn't |
| Continue hydrating inside of a boundary, instead of starting it over | Without boundaries, a page hydrates all at once |
| Move a portal to another container and keep its state | Its content is created again |
| Hydrate first if `root.render` is called before hydration is done | React clears the HTML from the server |
| Let an update after an `await` belong to its action, also without a compiler | It has to be wrapped in another `startTransition` |

Parked:

| Idea | Why |
| --- | --- |
| Modern JavaScript in the ES modules, while the CommonJS files stay ES5 | In a short test it wasn't faster, and the benchmarks would also compare two kinds of syntax, not only two versions of React. For size it makes nearly no difference: the client stays the same, and server files get about 1% smaller |

With a compiler. These are being tried together with [a port of React Compiler](https://github.com/sebmck/react-compiler). React never needs it: everything here has to be fast with plain JSX too.

| Idea | What we know |
| --- | --- |
| A compiler that splits JSX into a template and its values ([`sebmck/element-templates`](https://github.com/sebmck/react/tree/sebmck/element-templates)) | It was faster in all the cases we tried. Updating every row, for example, took 5.8 ms instead of 10.6. It's only a prototype so far. The compiler can do this now, also with components and lists inside. React's side is next |
| Run only the part of a component that reads what changed | Unsure. It may break what people expect from a render |

Didn't work out:

| Idea | Why not |
| --- | --- |
| A smaller core, where comparing without fibers never gives up, so that children are only compared in one way ([22423dc](https://github.com/sebmck/react/commit/22423dcf3b)) | It started 1.1 KB smaller, but every fix to make it as fast as before cost some of that, and in the end it was 0.04 KB. On the Mac, everything takes as long as without it. The faster small updates also start and commit in a way of their own, so there would be two ways again. What came out of it stayed: moving rows directly, and what makes nested components slow |
| Run the same work through fewer places in the code, because V8 has to find each field once per place | In the first update of ten rows, it learns 283 places in ours, and 184 in React today. But without React, each place only costs 0.17 µs, so that explains less than 0.1 of the 2 ms we looked for |
| A smaller file for renders that are paused | Joining code that looks alike saved 20 lines, but not a byte: gzip had found it already. What did make it smaller, at most 0.13 KB, made some steps up to twice as slow |
| Skip updates without fibers for a component where that failed twice in a row, for 1 update, then 3, 7 and 15 | Hiding and showing a row with `Activity` takes 4.10 µs instead of 4.45 in Chromium, and 9.5 instead of 10.1 in Firefox. That's still more than with React today, 3.95 and 7.9. It costs 224 tokens. On the way down with fibers, each parent still tries its child, and that isn't skipped. Without any of these tries, it's 3.55 and 8.5. Nobody can notice a microsecond or two, so we leave it as it is |
| Keep what a new page inside of an element rendered before its first pause | Work got lost there in 1 of 27 runs with fast typing, 7 rows. To keep it, every first pause comes about 2 ms later, so everyone who types while a page opens would wait longer |
| Know earlier that an update can't work without fibers, or keep what it compared until then | In batch 87, that happened in 3 to 5% of all updates in seven real apps. In four of them it was 11 to 17%, and 14 to 24% in batch 88, where about twice as many start that way. But only 7 to 12% of what's compared is compared in vain, in both. How much depends on how busy the processor is, because many tries end when a render pauses. The reasons have little in common |
| Set the props of new elements in a simpler way, so that going back to a page is faster | 7% fewer instructions before the browser optimizes, but no difference in time in 17 runs on a slow processor. It costs 0.14 KB |
| Do less in a form action, and in forms without one | A form action takes 9.55 µs instead of 10.3, but of 43 other updates, 18 got more than 2% slower and 2 faster. It costs 0.5 KB, and React today takes 11.25 µs anyway |
| Joining functions in the build so that a page opens faster from the browser's cache | It hardly matters. Opening the realistic app takes 0.4% more instructions than with React today with what's joined now, and 0.7% with nothing joined. For a page from a server, it's 3.9 and 4.6%. A small page takes 6 and 5% fewer. Joining everything costs 6 KB |
| Joining the functions that hydration and the first click need, so that the browser compiles fewer | 73 functions fewer saved about 1 ms of a gap of 12, for 1.8 KB. With everything joined, it got slower: a function costs little by itself, and its code has to be compiled wherever it is |
| Join the short functions that run for each element while a page opens | 22% fewer calls, fewer than with React today, and 1.8% fewer instructions for the same size. But opening only gets about 1% faster in Chromium and 2% in Firefox, which is hardly more than the noise, and nothing in WebKit |
| Ask before calling a function that would find nothing to do, at 37 places | A page compiles 17 to 32 functions fewer, but opens, hydrates and handles the first click in the same time (-0.2% over all, -1.1 to +0.7% in Chromium). It adds 0.2 KB |
| Listen to pointer, touch and wheel events only once an element has a prop for them, because Safari's engine paints the whole page again when it gets a listener for one | Without any of them, a page from a server would open in 62 ms instead of 76, and 75 with React today. But one kind takes as long as all 13 (23 ms), and it paints again for each one that comes later. So an app with a single `onPointerDown` gains nothing, and 8 of 32 libraries that we looked at set one from the start, such as MUI and Radix. React's listeners could also run after the app's own on the same node, and a touch wouldn't start hydrating a part that waits. All measured in WebKit as Playwright brings it |
| Allocate less for each click on a checkbox | We allocate 21 to 27% more than React today: 13.6 KB instead of 10.7 in a card, and 71.5 instead of 59.0 for all of them. Nearly all of it is entries in the lists of direct updates, and a short-lived fiber for each component that renders. But collecting that takes 4.2 µs of a click that takes 298, and 3.2 of 352 with React today. Without it, each component would need a second fiber, which costs the memory that we save, or a pool, which is more code for each update. Measured in Chromium once the page is warm |
| Listen to the mouse on the document only while it's needed | Listening there fixes `onMouseLeave`, and costs 11% of a mouse move. But WebKit paints the whole page again when it gets a `pointerover` listener, which takes 10 to 15 ms. Only using `pointerover` would save about half of the cost at best, which is an estimate, and needs more code. We're still 20 to 22% faster than React today there |
| Give up the direct way for elements that are added or removed, and let those updates use fibers | It would save 1.3 KB. But a row that comes and goes needs 56% more work then, a menu in a page with 300 elements 55%, and the first dialog there 19%. In most of these, we'd fall behind React today. Even the first click compiles five functions more. Only 1,000 new rows at once need 18% less |
| Put functions that are called from only one place into their caller | 56 functions and 583 tokens fewer, but 0.1 KB more with gzip. In Chrome's engine and Firefox, we saw no clear difference, and in Safari's engine, opening a page took 1.1 ms longer (0.2 to 1.8) |
| Join functions that run often into those that call them, for the first letter above 1,000 products | With 45 joined, that letter came 28 ms sooner (8 to 54) on a processor that's slowed down 4 times, because V8 has less to optimize. With 66 joined, or at full speed, nothing was certain. But our app got 1.3 to 7.8 KB larger |
| Join functions that never run while a page opens, up to 64 into one | With 465 functions fewer, a page opened 0.8 ms sooner in Chrome's engine (0.3 to 1.2), and we saw no clear difference in Firefox. But each call has to say which part it means, and that adds 1.3 KB. Over a network, that takes longer than it saves |
| Mark functions for Chrome, so that it compiles them on another thread while the page loads | Nothing got clearly faster once all threads were slow, and React loaded 4 to 14 ms slower. [More about it](https://github.com/sebmck/react/issues/16) |
| Start without the code for pausing, and load it later | Not built. At most, a page would open 4 ms sooner of 64, a click before React is there would be handled 7 ms sooner, and the first click 2 ms. A library that loads a second file by itself is also a lot to ask of an app |
| Fewer checks for each element while a page hydrates | About 1% fewer instructions, for hydrating and until the first click is done, and no difference in time in 31 runs. They're in anyway, because it's less code to run. What costs is that functions are compiled at all, and the page needs them at least once |
| Making the core smaller without giving something up | Four ideas would save 0.2 KB together at most: containers that know their own portals, letting React's texts always win on a translated page, one way to remember what needs a fiber, and comparing props of `memo` with `shallowEqual`. [Where the size is](BRANCH_PERFORMANCE.md#what-the-extra-size-buys) |
| Finding only the element under the mouse for the first event in a list, and remembering nothing | Moving over rows afterwards took 10 to 38% more instructions. The first `mouseover` takes as long as in React today anyway |
| Telling people to render the first time with `flushSync`, so that a page opens faster | A small app opened about 15% faster than with React today in two of three visits. In a realistic one it made no clear difference: 2 to 7% less time, and two copies of the same React were 4 to 5% apart |
| Setting the props of new elements without going through all rules, [bb355c3](https://github.com/sebmck/react/commit/bb355c3e89) | 9% fewer instructions before the browser optimizes, but only 0 to 2% after, for 0.12 KB. What's left is the browser's own work for each attribute. Opening a page takes 1 to 2.5% fewer, so we may still use it for that |
| Arrow functions in the bundle | 0.37 KB less with gzip, but Chrome's engine takes 21% longer to parse React, and Safari's 12% |
| Keep the working fibers of an update and use them again for the next one, like React today does | For 10,000 components that set their own state, 6% fewer instructions in Firefox, but 9% more in Chromium |
| A build without concurrent rendering | [9 KB smaller, but a large page freezes while it renders](#a-build-that-never-stops-in-the-middle-of-a-render) |
| Put code that looks alike into one function: three walks for view transitions, 24 places that catch errors, lists of attributes and events | 0 to 0.05 KB, because compression already makes repeated code nearly free. Only removing logic helps |
| Cheaper fibers for small changes, by leaving out fields and steps | Fewer instructions, but swapping rows, `Activity` and `Suspense` took as long as before |
| Copy props with `Object.assign` in `createElement` | No measurable difference in react-admin and antd, and slower in Safari's engine by itself |
| One object for what a component rendered and its entry in the list, instead of two | 4% less garbage for 4,000 rows, but Chromium takes 2 to 3% more instructions, and Firefox gains nothing |
| One entry in the list for each row, instead of one each for `memo`, the component and its element | An update of 4,000 rows creates 590 KB instead of 920, and Firefox needs 13% fewer instructions. But on a Mac it took as long as before, for 0.33 KB |
| Render all function components with one shared fiber, and only keep what the commit needs, because Firefox needs long for new objects | 4 to 5% fewer instructions in Firefox, but 3 to 4% more in Chromium. Reusing the entries of the list as well made it 32 to 40% more there |
| The same again, but only for components without state, effects or context | 4,000 rows took 5% less time in Chrome and 9% less in Firefox. But in Chrome, 40 components in each other took 7 to 16% longer, and the first click and opening a page about 10%. It cost 0.57 KB |
| Have a compiler say which components don't need to run when a page hydrates | In a large app, that's true for 1 to 5% of its 2,138 components. Most use a hook, a handler or something that isn't known |
| Order functions in the bundle so that similar ones are next to each other | 1.4% smaller with gzip, but only 0.3% with Brotli, and React today gains the same |
| Render again what finished next to something that waits, like React today does | It would save 0.8 KB with gzip and 1,469 tokens. But a page with 240 components and data in 6 parts rendered 1,200 instead of 240 after a click, which took 458 instead of 360 ms of script, and a component that creates its `lazy()` in `useMemo` stayed on its fallback for good ([#32313](https://github.com/react/react/issues/32313)) |
| Skip the bookkeeping of server rendering if nothing suspends | No difference that could be measured |
| Shorter markers in server HTML, such as `<!$>` | Saves 0.4% once it's compressed, and changes what tests expect |
| Many components in a row, each inside the last one, without any fibers | Not faster (3.5 instead of 3.3 ms), although each level needs a fiber that's copied back after the commit |
| Leave out view transitions in apps that never use them | 3.6 KB less in a small app, but 0.5 to 0.8 KB more in react-admin, antd and tldraw. Their libraries look for newer hooks in ways that bundlers can't follow, such as `{...React}`, so everything in `react` stays |
| Replace the text of an element with other elements without a fiber | The first letter in a list that highlights matches took 17% more instructions. A transition can only add 200 elements that way, so most rows are probably compared twice |
| Use fibers for the first update after a page opens, and update without them from then on | The first click gets 10% cheaper, and the click that switches costs twice as much as that saved, because the browser compiles the other functions then |
| Update with fibers only while a page from a server still hydrates, so that an early click compiles less | It made opening 4.4% faster while elements could still go without fibers, but only 1.4% once each had one again, which is less than we can prove. A click while the page opens takes 50.1 ms instead of 51.6, but the next one 3.0 instead of 1.1, because the browser compiles the other functions then. The first three clicks take 0.5 ms longer together |
| Update with fibers the first 5, 10, 20 or 50 times, because opening the page has compiled that code already | The very first update took 23% less than with batch 88, and 13% less than with React today. But update N+1 then compiles the other way and takes 5 to 8 million instructions in most small cases, as much as React today's very first one. On average over 62 small cases, the first 100 updates took 9% less than with React today with N = 10, and 23% less without any of it. It's the same as with "Update with fibers only while a page from a server still hydrates": the cost only moves, and lands on one single update |
| Leave out the check that an update in a hidden `Activity` can wait, because finding that out in the normal way does the same (260 tokens) | A clock in a hidden page then takes 2.3 million instructions for each update after 300 updates, and 1.0 million after 6,000. With the check it's 0.9 and 0.7, and with React today 1.0 and 0.8 |
| Reuse temporary fibers from a pool | 6.5 instead of 6.6 ms, and it keeps 0.4 MB |
| Keep only the fibers of unchanged parents, up to 200 of them, for the next update | The third try, because nearly everything in those is old already. An update 30 levels down took as many instructions as before if most of it goes without fibers, and 4 to 6% more if nothing does. There was less garbage, but clearing and filling an old fiber costs as much as making a new one |
| Copy only the lanes of an unchanged parent back after a commit, and not everything in it | No difference with 30 and 100 levels around an update. To see that a parent didn't change, nearly all of it has to be read anyway |
| Smaller permanent fibers | Each field saves 2% of the memory, but updates deep in the tree got 37% slower, because the two kinds had different shapes |
| Start a render at the component that changed | The way down only takes about 10 µs in a normal app, and it would need another way to commit. But a small update takes less than that in total, so we're looking at it again |
| Remember what components returned, and render from that | It creates all DOM nodes again, so it isn't faster |
| Clear a list in one step | No difference if every row is still cleaned up |
| One function to compare children, for updates with and without fibers | 0.3 KB smaller, but components deep inside each other took 5 to 16% more instructions, because V8 no longer made one loop of it |
| One loop to compare children, instead of one for a node with a fiber and one for what's in it | Only 19 bytes smaller, for more branches in the hottest loop |
| Compare all props of a child with `shallowEqual` | 63 bytes smaller, but 4.2% more instructions when 10,000 components update their own state |
| Decide once per render whether moves are animated | 57 bytes smaller, but a transition over 2,000 rows took 3.2 instead of 2.9 ms if there was a ViewTransition anywhere else |
| Unlink abandoned work when a boundary commits its fallback, to drop the checks for it | Not tried. If a render goes straight to the children with work, nothing unlinks the others either, so the checks are needed for that too |
| Clean up removed rows when the browser is idle | Saves at most 2.5 of 16 ms, and keeps them in memory for longer |
| One fiber for a component and the element it returns | Would save at most 2 of 6 MB, and hooks, refs and errors would all need to know which of the two they mean |
| Let the browser's `<title>`, `<meta>` or icon replace the same one from the server, if a part of the page failed there | It only helped if nothing else on the page still had to hydrate. If the part that failed came last, it also worked in Chromium and Firefox, but not in WebKit. Otherwise nobody knows yet who needs a tag. For that, it could take away a tag from a script that's exactly the same, which React today keeps after hydration, and it cost 0.13 KB. A real fix has to know which boundary a tag belongs to. The server knows that, so it could say it in the HTML when a boundary fails, and the tags could go right then. That isn't tried yet |

## 🌳 ES modules

React only ships CommonJS files today. Most bundlers can't tell which parts of those an app uses, so everyone gets all of it. With ES modules they can leave out the rest. For example, an app that only calls `createRoot` doesn't need the code for hydration.

This is all the JavaScript of a small app, gzipped, in the stable channel. It was measured shortly before the merge:

| App | Bundler | This branch, CommonJS | This branch, ES modules |
| --- | --- | --- | --- |
| Only `createRoot` | esbuild | 83.0 KB | 🟢 75.5 KB |
| Only `createRoot` | Vite 7 | 83.1 KB | 🟢 74.4 KB |
| Only `createRoot` | Vite 8 | 76.0 KB | 🟢 73.8 KB |
| `createRoot`, and a library that uses `require('react')` | esbuild | 83.0 KB | 🟢 78.9 KB |
| `createRoot`, and a library that uses `require('react')` | Vite 8 | 76.0 KB | 🔴 77.4 KB |
| `hydrateRoot` | esbuild | 83.0 KB | 🟢 80.5 KB |
| `hydrateRoot` | Vite 8 | 80.9 KB | 🟢 78.7 KB |
| Most of React's features | esbuild | 83.1 KB | ⚪ 83.1 KB |

So it helps small apps the most, and does nearly nothing for one that uses all of React. It gets worse in one case: Vite 8 with a library that uses `require`.

- **The CommonJS files stay.** Node, Jest, Vitest and development builds keep using them. Only production builds of bundlers get the ES modules.
- **They're in the same packages.** With a second package, an app could end up with two copies of React as soon as a library uses the other one, and then hooks and context stop working. A library that uses `require` gets the same copy as everyone else.
- **We checked that there's only one copy** with esbuild, Rollup, Rolldown, webpack, Vite and Node. Turbopack, Parcel, Metro and Bun haven't been tested.
- **Old libraries still build.** Some import a name that React removed, like `createFactory`. That stays `undefined`, as it is today, instead of stopping the build. That's for every name of a stable version since React 15, and for those of canary and experimental versions that we found in someone's code. If your build stops because of another one, please tell us.
- **What it costs:** the packages are larger on disk, `react` by 64 KB and `react-dom` by 644 KB. And in production, a tool that replaces one of React's functions with `require('react')` isn't noticed by code that imports React.
- **`import React from 'react'` can't be changed in production.** `React.createElement = …` throws an error, and Vite 8 already stops the build. Because of that, bundlers know what an app uses of `React`, and leave out the rest. That saves 2.2 to 2.4 KB with Vite 7 and 8. webpack already did that, but gets 0.8 KB larger if a library uses `require('react')`. esbuild doesn't remove anything there, and Rolldown without Vite only if you add `production` to its `resolve.conditionNames`. Without that, both get 0.6 KB larger.
  - Development and `require('react')` stay as they are, so why-did-you-render and `@axe-core/react` still work.
  - Vite 5 is an exception: if an app imports React, `require('react')` gets the same module there, so it can't be changed in production either. Vite 6 and later are fine. We found no package that does this among those that the 32 libraries we test have installed.
  - If a tool assigns to `React` in production, update it, let it use `require('react')`, or turn the ES modules off, see below. `React.hasOwnProperty(…)` doesn't work either, because a module isn't an ordinary object. `Object.hasOwn(React, …)` does.
  - `@preact/signals-react` 2 doesn't build with Vite 8.3 or newer anymore. Version 3 does. Its automatic mode doesn't support React 19 either way.

- **How to check that you get them:** search your production bundle for `$$reactFormReplay`. If your app never calls `hydrateRoot`, it shouldn't be there. Vite 8 and Rolldown already remove it without ES modules.
- **How to turn them off:** in Vite, set `resolve.conditions` to `['browser', 'development|production']`. In esbuild, set `conditions: []`.
- **In esbuild, import `createRoot` by name.** With `import ReactDOM from 'react-dom/client'`, it can't remove anything.
- **If only a lazy chunk hydrates,** the code for that is still in the first one.
- **How to build them:** `yarn build react/index,react/jsx-runtime,react/compiler-runtime,react-dom/index,react-dom/client --type=ESM`, together with the development and production files. `yarn check-es-modules <build>` in `fixtures/update-bench` checks that there's one copy of React.

**Real apps gain less.** This is all the JavaScript of an app, gzipped, with Vite 8:

| App | React today | This branch |
| --- | --- | --- |
| react-admin | 330.8 KB | 🔴 337.5 KB |
| antd | 306.2 KB | 🔴 313.3 KB |
| tldraw | 529.1 KB | 🔴 536.1 KB |

Their libraries support older versions of React too, and look for newer hooks in ways that bundlers can't follow, such as `{...React}`. One of these is enough to keep all of `react`. With esbuild it's only up to 2.3 KB more, because it can't leave out anything of React today.

## 🔬 Experiments

Larger problems that this design may make possible. Each has its own branch, and nothing from there comes here before its question is answered. "Not worth it" is an answer too. Write it down here with the reason.

| Question | Branch | Answer |
| --- | --- | --- |
| How small can React get with drastic ideas? Short names for internal fields and other code golf by the build, whole portions written again with another idea behind them, and a tiny React from nothing that shows the lower bound. | Not public yet | **A tiny one is 19.7 KB,** or 20.5 with `hydrateRoot`, and passes 1,516 of the 2,092 tests of React that need a renderer. It has components, hooks, classes, contexts, events, `Suspense`, transitions that can pause, form actions and hydration. View transitions, `SuspenseList`, resources and refs to fragments are missing, among others. One element that changes takes 19 to 51% fewer instructions than in React today, but long lists take 20 to 113% more, so it won't replace ours. It shows that features cost nothing while they aren't used, except for the general code that lets renders pause, so that's what we take out of small updates. Our other ideas save 0.9 KB by [removing logic](#in-progress), and [1.4 KB with short names](https://github.com/sebmck/react/issues/14) |
| Does everything work if someone uses a page while it still loads? A real mouse and keyboard clicked and typed in 250 random pages per browser, while the HTML arrived in pieces and hydrated. With release 26, nothing was skipped in any browser, and [the pages come in three ways](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff): in pieces, with React starting in the middle of the HTML, and at random times. | Not public yet | **Yes, and better than today.** Nothing that someone typed or checked was lost in 2,250 runs in Chromium, Firefox and Safari's engine. With React today, a checkbox was lost in 4 or 5 of 250 pages, and at random times, text fields in 4 and textareas in 2. If it starts before the HTML is complete, it threw away the server's elements in 121 to 124 of 250 pages. The other side: because we keep the elements and wait for the rest, 81% of mouse moves onto an element reached their handler right away in the first 100 pages in Chromium, and 87% with React today |
| Can we find what's slower than today without knowing where to look? Until now, we only found it where someone thought of measuring. Mouse moves were slower in nine releases, because no benchmark of ours has events. | Not public yet | **Yes, and it found a lot.** 300 random apps do the same steps with both versions, and we compare the work of each step. That takes less than 30 seconds. [Small updates](#known-gaps) take about 40% more instructions than today, and nothing we measured before showed that. It'll run for every batch |
| Where does the time go in react-admin, antd, tldraw and our own app, with all of the browser's work? | Not public yet | **React is only 9 to 38% of it, and the browser and the libraries are most of the rest.** We take as many instructions as React today or fewer in most actions, once they've happened a few times. Two things can get faster than today. React listens to every CSS transition of a page although nearly no app asks for them, and that's 16 to 28% of a theme change in antd. And `createElement`, which MUI and antd use, copies props slowly, which is 5 to 7% in react-admin. We're building both |
| Can React's own code start faster? Browsers compile each function when it's first called, and that blocks the page. | Not public yet | **Yes, in Chrome.** With parentheses around the 450 functions that run at the start, Chrome compiles them on another thread and keeps them for the next visit. Opening a small page takes 50% fewer instructions on the main thread, and a realistic one 10%. It costs 0.45 KB and up to 0.08 MB of memory. Firefox and Safari gain nothing, and Terser removes the parentheses. We're still finding out if pages really open faster, also on slow phones and connections, and if that's worth the size |
| Can a commit pause? The page can't be half updated, and layout effects expect to see all of it. So which parts are independent? | Tests only | **Not worth it.** React's part of a commit takes about 1 to 10 ms for 10,000 components. Most of the rest is the browser's layout, which React can't split. Only passive effects could pause, but that broke ordinary code, and updates didn't show any sooner |
| Can React hydrate a page without running every component? Event handlers, state and effects only exist after a component has run. | [`sebmck/wip-lazy-hydration`](https://github.com/sebmck/react/tree/sebmck/wip-lazy-hydration) | **Not completely.** Without a compiler, nobody knows a component's handlers and effects before it has run. But an `Activity` can wait until someone uses it. In the best case, loading 1,000 cards takes 37 ms instead of 149. It stays an experiment, because effects run later |
| Can a store outside of React update in a transition? Each render needs its own version of it, while the page still shows an older one. | [`sebmck/wip-concurrent-stores`](https://github.com/sebmck/react/tree/sebmck/wip-concurrent-stores) | **Yes.** Each root keeps the updates that wait, and works out what each render sees. Stores like Zustand work as they are, and stores like Redux need about 30 lines. It stays an experiment, because it needs a new hook. It would fit next to what the React team is doing in [react/react#38728](https://github.com/react/react/pull/38728), which isn't meant for these stores |
| Can a component move to another parent and keep its state? There's only one fiber to move now. | [`sebmck/wip-reparenting`](https://github.com/sebmck/react/tree/sebmck/wip-reparenting) | **Yes, but it's parked.** State, effects, refs, focus and a playing video survive, in three browsers. It adds 2.4 KB and replaces nothing, and many apps only need to move the DOM, which would be smaller |
| Can React start requests earlier, so that they don't wait for each other? What a child loads can depend on its parent. | [`sebmck/wip-data-waterfalls`](https://github.com/sebmck/react/tree/sebmck/wip-data-waterfalls) | **Only for something that's already on the page.** If a parent and its child load new data, React still has the child from before. So it can start both requests at once: 103 instead of 205 ms. On the first load there's no child yet, and only a framework can know what comes next. Not merged, because it makes some requests that nobody needs |
| Can several Actions run at once without waiting for the slowest? What should the page show if they finish in another order, or one fails? | [`sebmck/wip-overlapping-actions`](https://github.com/sebmck/react/tree/sebmck/wip-overlapping-actions) | **Yes, without a new API.** An action that starts in an event is independent, and errors show at once. It also fixes four bugs in React today. It's merged |
| Does React render at the right moment? Virtual lists go blank when someone scrolls fast, because the update comes after the browser has painted. | Not public yet | **Not for scrolling.** Browsers send scroll events right before they paint, so React's update always came one frame late. If it renders in the animation frame instead, fast lists aren't blank anymore in three browsers, for 78 bytes. The browser's own scheduler doesn't help: it also runs after the paint, and Safari doesn't have it. It's being reviewed |
| While React is busy, how long does someone wait until the page reacts to a click or a key? All of our benchmarks measure how long React works, and none measured that wait. | Not public yet | **It's nearly always as short as it can be.** Nearly all of the longest waits are for one slow component, or for work that the click needs too. The exception is a transition that takes over 5 seconds, because React then renders the rest in one go. In a simulation, a page with 7 seconds of work freezes for up to 2.5 of them, and for 7 in React today. We can get that down to 24 ms, but it costs 0.24 KB, and the page opens after 12.9 s instead of 10 if something else keeps the browser busy. So we'd rather not, but [it isn't decided](https://github.com/sebmck/react/issues/11). `scheduler.yield()` made it worse, and `isInputPending` barely helped |

These have nothing to do with async rendering:

| Question | Branch | Answer |
| --- | --- | --- |
| Can plain elements have no fiber at all? | [Merged](https://github.com/sebmck/react/commit/926e3d09d3) | Yes, but it's [gone again](#-lessons-and-dead-ends). 10,000 rows took 24% less memory, and most apps got nothing for its 3 KB |
| Can an app ship only the parts of React that it uses? Someone who never uses view transitions downloads them too. | [`sebmck/wip-pay-for-use`](https://github.com/sebmck/react/tree/sebmck/wip-pay-for-use) | Partly: apps that never hydrate [don't ship hydration](https://github.com/sebmck/react/commit/9e98260642). Leaving out view transitions [didn't help real apps](#-ideas) |
| Can React's own code start faster? Browsers compile each function when it's called for the first time, and everyone waits for that once per visit. | Not public yet | Just started |
| Where does the time of a whole app go, also in the browser's engine and in the processor? Until now, we only looked at the parts we were changing. | Not public yet | Just started |
| Can React skip renders that return the same, without `memo` everywhere and without a compiler? | Not public yet | **Not safely.** In four apps, 69 to 90% of the renders in updates return the same. But React can't know that before it calls them, and what's inside may read something that changed. Reusing only equal elements without components is nearly safe, and saved no renders. Skipping everything with equal props saves up to 28% of the work, often nothing, and breaks 345 of React's tests |
| Can forms and inputs work with less code and fewer bugs, such as a cursor that jumps? | [`sebmck/wip-better-forms`](https://github.com/sebmck/react/tree/sebmck/wip-better-forms) | **Fewer bugs, yes, but not less code.** 18 of React's open issues with forms are fixed, most of them by one rule: React leaves a field alone while the browser changes it, and restores it afterwards. The fixes add slightly more code than what could go, and they're merged |
| Why is React so much slower in development, and does it have to be? | [`sebmck/wip-faster-development`](https://github.com/sebmck/react/tree/sebmck/wip-faster-development) | **More than half of the time goes into one thing:** an `Error` for every element, so that a warning can say which component created it. Mounting is 15% faster now and hydrating 12%, with the same warnings, and that's merged. More would cost some of those stacks. With DevTools open, updates are slower here than in React today, 57 instead of 35 ms for 200 rows, which has to be fixed |
| Can server rendering take less time and send less HTML? | [`sebmck/wip-faster-server`](https://github.com/sebmck/react/tree/sebmck/wip-faster-server) | Less time, yes, and it's merged. Half of a streamed render was measuring, encoding and copying thousands of small pieces of HTML. Now a whole segment is encoded at once, so streams are about 1.2 to 1.6x faster, and the server files are 3% smaller. Those timings were noisy. Less HTML isn't worth it: what's only there for React is small once it's compressed |
| Can React keep working if a translator or an extension changed the page? Today, that's one of the most common crashes. | [`c2628c7`](https://github.com/sebmck/react/commit/c2628c7641) | **Yes.** If a node isn't where React left it, its parent gets the right children back after the commit. When we imitated what Chrome, Edge, Firefox and Safari do, 415 of 500 random apps failed with React today, and none with this. The new text isn't translated until the translator runs again. It costs 0.2 KB, down from 1.1. A page that a browser really translated works too. With portals and hidden texts, 146 of 4,200 random pages were still wrong. Now it's 22, for another 0.4 KB, and those only have the texts of several portals in one container in another order. If the page itself changed a text of an element that was also translated, React's text comes back there, because the two can't always be told apart, and translated texts in the wrong places would be worse |
| Can hooks take less memory and time? Their shape comes from when React copied them on every render. | Not public yet | **Not worth it for most apps.** One flat array instead of a list takes 21% less memory for a component with 5 hooks. But hooks are only about 1% of the memory of an ordinary page, and in eight public apps, the typical component has none or one. It costs 0.34 KB, and setting a single state gets 3.5% slower |
| How much of React's event system can the browser do today? | Not public yet | **Little, without apps noticing.** Sharing the listeners between roots saves 19% of the work for a new root, and 90 bytes. Everything larger changes behavior. For example, the browser's own `beforeinput` would break fields that only let some letters through, and listening only to the events that are used lost events in portals before React 17 |
| If a server waits for the whole page, can the HTML just be the page? Today, large parts of it are hidden until a script moves them. | Not public yet | **Yes, without an option,** because React can see that someone waited for all of it. An article of 40 KB starts to show after 1.4 KB instead of 12.4, doesn't jump, and is complete without JavaScript. The other side: what comes after a very large part shows later. We'll do it for `onAllReady` and `allReady`, where an app asks for the final HTML, but not for `prerender` |

## 🎲 Fuzzing

This found most of the bugs. There are two kinds.

**Comparing with another build.** Both builds run the same random apps, are interrupted at the same points, and need to have the same DOM, effects and errors after every step. [fixtures/update-bench](fixtures/update-bench/README.md) says how to make the builds. Then, in that folder:

```sh
yarn compare-apps /tmp/before /tmp/after 1 200
yarn compare-apps /tmp/before /tmp/after 1 200 portal,suspense,store,activity
VERBOSE=1 yarn compare-apps /tmp/before /tmp/after 42 42 all
```

The numbers are the first and last seed, and a seed is always the same app. To look into a difference, run only its seed with the same features, because those change the app too. Don't assume that a difference is only timing. Two on this branch looked like it, and were bugs.

Run `DEV=1 yarn compare-apps /tmp/before /tmp/after 1 20 single,memorows` with development builds after a change to lists. It finds times that are measured wrong. That stopped a real app, and production builds don't have it.

**All of our searches at once.** Each of these looks for one kind of bug that we've had: moved rows, hidden content, contexts, paused renders, view transitions, late requests and updates from anywhere.

```sh
yarn search /tmp/before /tmp/after
yarn search --mistakes
```

The first compares two builds in 5,250 apps, and takes about a minute. Use the last version of this branch as the first build, not React today, because hundreds of these apps differ from React today on purpose. The second puts known bugs into the source and fails if a search doesn't find its own, so run it when you change a search. It doesn't cover wrong contexts in content that a fallback replaced, and updates that arrive while others finish.

**Hydration has its own.** It renders random apps to HTML, and hydrates that with both builds while more of it arrives, people click, and things update:

```sh
SERVER=1 yarn build-react /tmp/before main
yarn compare-hydration /tmp/before /tmp/after 1 300
```

**Random tests in the repository.** These check rules that always have to be true, so they don't need another build:

```sh
RESUMING_FUZZ_SEEDS=2000 yarn test ReactResumingFuzz
SUSPENSE_LIST_SEEDS=2000 yarn test ReactResumingSuspenseListFuzz
CONTEXT_FUZZ_SEEDS=2000 yarn test ReactResumingContextFuzz
KEYED_LIST_SEEDS=2000 yarn test ReactDOMKeyedListFuzz
```

`ReactResumingFuzz` reduces a failure to a small case and prints it. Run that one with `RESUMING_FUZZ_CASE='{...}'`, and add `RESUMING_FUZZ_DEBUG=1` to see each step.

`ReactResumingContextFuzz` does that too. Run its small case again with `CONTEXT_FUZZ_CASE='{...}'`, add `CONTEXT_FUZZ_DEBUG=1` to see each action and the page after it, and `CONTEXT_FUZZ_DOM=1` to use React DOM. If it only fails without React DOM, look at the test renderer first.

**What nothing runs.** Random apps only find what they can do. So we also counted which branches of the reconciler no test, search or real app gets to. There were 360, and scenarios written for those found two bugs that everything else had missed: updates of arrays that an app changes in place, and errors in props that no error boundary caught. 93 of them are reached now, and compared with React today. Six could never run and are gone. 124 aren't sorted yet.

After a change, run new seeds, not only those that passed before. To trust a random test, break something on purpose and check that it fails.

## 🧪 Tests

```sh
yarn test
yarn test --prod
yarn test -r=stable
```

Also run `yarn test --persistent` after a change to the commit, because React Native uses that mode.

All of them pass. If one fails, something is wrong.

**Libraries.** For each release, we run the tests of 33 libraries with React today and with ours, among them react-router, React Query, MUI, Base UI, Radix, React Aria, react-hook-form, motion, react-three-fiber, Lexical, Slate and Apollo. That's about 71,400 tests, most of them in development. With [the current release](https://github.com/sebmck/react/releases/tag/one-update-path-2379473430), nothing fails that isn't on purpose. They found four bugs of ours before that, which are fixed: a page with React Aria crashed when it hid a list, a field kept the value of the HTML when the page hydrated with another one, errors of a form action didn't show in React Aria, and a slider of Base UI could throw. What still differs are tests that expect actions to wait for each other, that count how often something renders or how many listeners there are, or that check something [we changed on purpose](#-differences-from-react-today). Tools that read fibers from DOM nodes can get the one of an element around it.

**Whole apps.** We also ran the tests of seven open-source apps with React today and with [release e3aeae89e4](https://github.com/sebmck/react/releases/tag/one-update-path-e3aeae89e4). Two of about 71,700 tests fail only with ours, and both because of something we changed on purpose:

| App | Tests | Fail only with ours |
| --- | --- | --- |
| Gutenberg, the editor of WordPress | 33,953 | 2 |
| wp-calypso, the admin of WordPress.com | 25,487 | 0 |
| Docusaurus | 3,396 | 0 |
| Excalidraw | 3,368 | 0 |
| Firefox Profiler | 3,093 | 0 |
| Actual | 2,320 | 0 |
| Maputnik | 66 | 0 |

One of the two counts renders after a fallback, and ours renders once less. The other one expects no listener on `window`, and ours adds one for `pageshow`, to notice fields that the browser filled in again. These are unit and integration tests. We didn't run the apps' tests in a browser, and 711 tests of Gutenberg already fail with React today in our setup, so they say nothing.

## 🔧 Tooling

Waiting for tests and builds is most of the work here, so faster tools are worth it. A new one has to work with the code and tests as they are, so that going back only means changing scripts and config.

- **Jest** runs React DOM's tests in 47 seconds instead of 96. Most tests reset all modules first, and Jest then found, opened and read all of React again. [Now it remembers the files](https://github.com/sebmck/react/commit/d68e7a7e92), but never the modules, so each test still starts fresh. To go back, remove the `runtime` line in [scripts/jest/config.base.js](scripts/jest/config.base.js). All checkouts on a machine also share the files that Babel transformed, so the first tests in a new one take 11 seconds instead of 26. That's the `id` line. [It also remembers](https://github.com/sebmck/react/commit/916a59454a) which file each `require` means now, which saves another third of the processor time: 101 seconds for all tests of the experimental channel instead of 152.
- **Node 26** runs React's tests with about a third less processor time than Node 24, which React uses. All tests that passed with 24 also pass with 26.
- **Random apps** take about 15 seconds for 100 apps instead of 75.
- **`yarn instructions`** counts what the processor does instead of measuring time, so it doesn't need an idle machine. It finds a difference of 5%, and only works on a Mac. Use it to look for slowdowns, and `yarn rows` for how large they are.
- **Prettier and ESLint** only look at files that changed. `yarn prettier-check` takes 2 seconds instead of 15, and `yarn lint` 2 instead of 13.
- **Builds for benchmarks** take about a quarter less time, because several bundles are built at once.
- **Vitest** isn't worth it for us. It runs all of React's tests unchanged with a small adapter, and all but 2 of 8,230 have the same result. On a quiet machine, both take about 16 seconds for all tests with 4 workers, and about the same processor time. Jest's packages would have to stay, and the adapter depends on Jest's internals.
- **Rolldown** will replace Rollup, also to build ES modules.
- **The oxc minifier** is parked together with [modern JavaScript](#-ideas). We're working on [a pull request for oxc](https://github.com/oxc-project/oxc/pull/31701), and with it, `react-dom/client` is minified in 0.05 seconds instead of 3.4 with Closure Compiler, and gets as small. But that's modern JavaScript. React ships ES5, which oxc can't write. With Babel after it, the server files get 3% smaller, but the client gets about 1% larger.
- **Flow, ESLint and Prettier stay.** React is written in Flow, and oxlint and oxfmt can't read it. Flow skips hidden folders, so it checks almost nothing in a worktree inside of `.claude`. Use the result from CI.

### Installing

The easiest way to get the right versions of Node, yarn, aube and pnpm is [mise](https://mise.jdx.dev). They're in [mise.toml](mise.toml), and `node`, `yarn` and the others are then always the right ones in this folder:

```sh
mise install
```

Without mise, use the Node version in `.nvmrc`.

Then install the dependencies with the package manager you prefer. They all install the same versions:

```sh
yarn
aube install --frozen-lockfile
pnpm install --frozen-lockfile   # 11 or later, not tested yet
```

aube is the fastest if you have many worktrees: each one takes seconds and 3 MB, because they share the packages. npm doesn't work, because it can't read `link:` in `package.json`.

Delete `node_modules` before you switch to another one, also those in `packages/*`.

After a change to a `package.json`, update all lockfiles. This needs yarn and aube:

```sh
node scripts/tasks/sync-lockfiles.js
node scripts/tasks/sync-lockfiles.js --check   # only says if they disagree
```

## 🔀 Working in parallel

Several people or agents can work on this at once:

- **Give everyone their own worktree and branch.** Start from this branch, and [install with aube](#installing), which takes seconds. Never symlink the whole `node_modules`.
- **Share the machine.** Other work makes timings useless. Run everything heavy through the queue in `fixtures/update-bench`:

  ```sh
  python3 fixtures/update-bench/run.py heavy yarn test ReactResuming
  python3 fixtures/update-bench/run.py timing node fixtures/update-bench/rows.js /tmp/before /tmp/after
  ```

  Keep each command under 5 minutes, because a timing run waits for all of them, and everyone waits for a timing run. Those are stopped after 4 minutes. Use `low` instead of `heavy` for experiments, so that bugs, size and speed go first. `URGENT=1` in front goes before everyone who waits, for example for a bug in a release.

- **Review before merging.** Check the main claim of a report yourself, then the change against the [priorities](#-priorities). The measurement can be right and the explanation wrong. Try it in development with StrictMode too, not only in production: it mounts effects and refs twice, so it finds other mistakes.
- **Change this file with the work.** A finished task updates [Status](#-status), and [BRANCH_MILESTONES.md](BRANCH_MILESTONES.md) if it's a big step. This file only has the newest ten of those. An idea that failed goes in [Ideas](#-ideas).

### Taking changes from React

What's gone here still changes in React's repository. So when you merge from there:

- **Keep deleted files deleted:** `compiler/`, `packages/eslint-plugin-react-hooks`, `*.www.js` and `*.native-fb.js`.
- **Conflicts around a flag that's gone:** keep our side, and then make the same change to the branch that's left. A new use of such a flag doesn't conflict and is silently undefined, but Flow finds it.
- **New flags** only go into `ReactFeatureFlags.js` and the forks `experimental`, `native-oss` and `test-renderer`. If a flag is only on at Meta, leave its code out.
- **Tests:** drop `@gate www`, `@gate fb`, `@gate variant` and `__VARIANT__`. A gate with a flag that doesn't exist makes the test fail.

## 🙌 How to help

**An agent reviews all issues and pull requests, so slop them up as much as you want.** We'll handle validating and merging them.

You don't need to know React's source to start. [How it works](#-how-it-works) has the idea and the files to read first.

```sh
git clone --branch sebmck/one-update-path https://github.com/sebmck/react.git
cd react
yarn   # or aube or pnpm, see Installing
yarn test ReactResuming
```

- **Find something that breaks.** This helps the most. Run random apps with seeds that nobody has tried, or use a build in your own app. A good report has the seed or a small component, and what React does today. [Open an issue](https://github.com/sebmck/react/issues) on this fork, not on React's own repository.
- **Try React DevTools and React Native.** We don't know how well they work, see [Known gaps](#known-gaps). For DevTools, install the [extension of the release](#-use-it-in-your-app). Then look at the component tree, the Profiler and highlighted updates. For React Native, run a real app. It helps to know what works, too.
- **Try Safari, and phones.** We only tested WebKit and Firefox as Playwright brings them, and everything was measured in Chromium. Run the [benchmarks](BRANCH_PERFORMANCE.md#how-to-measure-it-yourself) or your own app in Safari or on a phone. A speedup may only be there in Chromium's JavaScript engine, and focus, forms and view transitions work differently in each browser.
- **Find something slow.** Look for cases that aren't in the benchmarks, and for work that grows faster than the tree.
- **Take something from [Known gaps](#known-gaps), [Ideas](#-ideas) or [React's open issues](#-reacts-open-issues).** Open a pull request against [`sebmck/one-update-path`](https://github.com/sebmck/react/tree/sebmck/one-update-path) on [sebmck/react](https://github.com/sebmck/react), not on React's own repository. For anything large, open a draft first, so that nobody does the same work twice.

**Please don't edit `BRANCH.md` in a pull request.** It changes all the time, so it would only conflict. Write what should be in there into the description instead. `README.md` is a link to the same file.

If you found a bug but no fix, a pull request with only the failing test is just as welcome. Every other one needs a test that fails without the change. If it's about speed, it also needs numbers for both builds. Agents are welcome, but check what they claim.

## 👥 People

Thanks to everyone who made this better. Being listed doesn't mean that someone supports this branch, or speaks for the React team.

- [Aiden Bai](https://github.com/aidenybai) fixed bugs in the first version of the single tree, and made lists and `memo` faster.
- [imanbinamran](https://github.com/imanbinamran) reviewed the pull request and found four bugs in it.
- [MaxwellCohen](https://github.com/MaxwellCohen) found that added functions showed up as text, and that a component could wait for the wrong promise. They also found three slow cases: filling a list took quadratic time, added elements could be created twice, and adding many of them didn't pause.
- [Jacob Groß](https://github.com/kurtextrem) showed that moving fewer rows can clear the focus or a selection, so lists move the same rows as in React again. They also noticed that a store that changed threw away finished work.
- [Dan Abramov](https://github.com/gaearon) asked if extracting a component makes updates slower. It did, and that led to rendering components while their parent is compared.
- [Theo](https://github.com/t3dotgg) tried this branch in [T3 Code](https://github.com/pingdotgg/t3code), and reported that lists froze in development, that an input lost its text, and two slowdowns.
- [Suvesh Moza](https://github.com/suveshmoza) sent the first pull request. It makes showing many empty components at once fast, and has tests and benchmarks for three more problems.
- [Ken Wheeler](https://github.com/kenwheeler) made adding many rows fast in development too, where each key was compared with all of the ones before it. Three things in long lists are fast because of Ken too: rows that each show more than one element, updates of a few rows at once, and groups that move while they get new children.
- [Sam Saccone](https://github.com/samccone) made packing our packages more than 100 times faster, and our benchmarks faster by [using one browser for all of their pages](https://github.com/sebmck/react/commit/aca0b383e2). The [build that takes seconds](https://github.com/sebmck/react/commit/fcbff27307), for checking what React does, was their idea too. Our builds also start faster with [two of their ideas](https://github.com/sebmck/react/commit/45c88acc12).

## 🐛 Bugs in React today that are fixed here

We found these while working on this branch. Each one happens in React today, with a test or a measurement that shows it. The next section has the ones that people reported.

- An error in an action [only shows once all actions are done](https://github.com/sebmck/react/commit/7edf808765). If the action calls `start` after an `await`, its error [is lost](https://github.com/sebmck/react/commit/42a4cb1894).
- If an urgent update fails while a transition waits for data, [fallbacks replace what's on the page](https://github.com/sebmck/react/commit/286ae06c74).
- If two parts of a page start to wait for data shortly after each other, React [renders them over and over](https://github.com/sebmck/react/commit/66804d5937) until it arrives. The page looks done, but the processor stays busy. The same happens if a click waits for data and [also changes a deferred value](https://github.com/sebmck/react/commit/b86408eb6a).
- If a component uses `useDeferredValue` with an initial value behind a fallback, and something else there throws a promise, React [renders it again and again](https://github.com/sebmck/react/commit/36472c01a5) until the data arrives.
- If a class calls `setState` in `UNSAFE_componentWillMount` or `UNSAFE_componentWillReceiveProps`, and a boundary and its fallback both wait for data, React renders again and again until it arrives, thousands of times in a second.
- If a component throws an object whose `then` throws when it's read, no error boundary shows, and the root never renders again.
- If content waits for data while a form is sent, `useFormStatus` has `undefined` for `pending` in it once it appears, instead of `false`.
- If the `value` of a context throws when it's read, other components can read a wrong value of their contexts after that, even one of React's own objects.
- If a page is thousands of elements deep, most of it [can be missing](https://github.com/sebmck/react/commit/50bf62c94c) in the HTML from the server, without an error.
- If a Server Component's result is read so deep in a page that the stack overflows, the server [keeps that error](https://github.com/sebmck/react/commit/3249ecba17) instead of trying again.
- If a promise gives a `Map`, `Set` or `FormData` that's also somewhere else in the props of a Client Component, a Server Component sends it twice, and the client gets two of them.
- If a file with `"use client"` has `export * from './button'`, it also exports the default export of `button`. If the file has one itself, or a name that `button` has too, the server can't load it. This one and the next four are about the loader of Server Components for Node.
- If two files with `"use client"` have `export *` from each other, the server doesn't start: it reads them until Node runs out of memory.
- If a file with `"use client"` exports something under a name that a variable can't have, such as `export {a as 'b-c'}` or `export {a as delete}`, the server can't find it, or can't load the file.
- If a file with `"use server"` does the same, the function is registered without its name.
- If a file with `"use server"` has a function `save` and `export {save as other} from './other'`, its own `save` is registered as `other`.
- In Safari's engine, if the element under the mouse is removed, `onMouseEnter` [is called again](https://github.com/sebmck/react/commit/e1b0fd73fb) for elements that the mouse never left.
- If an element has a context as its child next to a component that reads one, as in `<p><Reads /><b>{Theme}</b></p>`, it [can keep the old value](https://github.com/sebmck/react/commit/bcc3003260). The same goes for several elements with a context as their child: only the first gets the new value.
- In a `SuspenseList` with `revealOrder="together"`, `useDeferredValue` can keep its old value until the value changes again. That happens if one row waits for data and an urgent update next to the list throws an error that a boundary catches.
- If a store changes while content appears again, the page [can show the old value](https://github.com/sebmck/react/commit/c2fa6c9676) for a moment.
- If a row of a `SuspenseList` waits for data in an update, [all of its rows render twice](https://github.com/sebmck/react/commit/afce09fe74).
- Elements [keep the names](https://github.com/sebmck/react/commit/4f62c0f0d2) they had during a view transition.
- A boundary is animated in a view transition [if only a `ref` changed](https://github.com/sebmck/react/commit/29a853d967).
- If many empty components in a list each show an element, [it gets slow much faster](https://github.com/sebmck/react/commit/df92b0a516) than the list gets longer: 4,000 take 44 ms, and here 2.3. With [two elements each](https://github.com/sebmck/react/commit/c1c16532a3), it's 113 ms, and here 3.5.
- If a layout effect updates another root that waits for a stylesheet, the effects of an urgent update run later instead of right after it. That can also change which root renders first.
- If someone stops a swipe that animates between pages while a transition waits, the transition doesn't show until something else updates.
- Content in a hidden `Activity` [can go missing for good](https://github.com/sebmck/react/commit/cd8ad5f778) if it needs a stylesheet.
- HTML that React has hidden itself [is thrown away as a mismatch](https://github.com/sebmck/react/commit/71469f8c4e) when it hydrates.
- A `<textarea>` that has its text as children [becomes empty](https://github.com/sebmck/react/commit/34d16bf4a8) when its component renders again.
- Typing in a form [gets slower with every input](https://github.com/sebmck/react/commit/d5260049bb) in it. With 1,000 inputs, a keystroke takes 0.12 ms, and here 0.01.
- Selecting another row [takes longer the longer the list is](https://github.com/sebmck/react/commit/184b4ade28), although only two rows change. Doing that 200 times in 16,000 rows takes 129 ms, and here 0.6.
- A page freezes if a transition shows `useDeferredValue(value, initialValue)` for the first time and [waits for data](https://github.com/sebmck/react/commit/be30d785a8) in a new Suspense boundary and in one that was already there. [react/react#37682](https://github.com/react/react/issues/37682) describes another way to get there.
- With `useDeferredValue`, the old value can stay until something else has loaded, for example old search results while a new page loads, although the new ones are there. That happens if the new page has a `useDeferredValue(value, initialValue)` too.
- If an animation updates React in each frame, other parts of the page [may never finish hydrating](https://github.com/sebmck/react/commit/e8861ae70d).
- If a form in a portal is inside of another form that calls `preventDefault()`, its `action` [never runs](https://github.com/sebmck/react/commit/fe740c9858), and what someone submitted is lost.
- If an urgent update puts new content into a boundary that showed something, and a part of it waits, everything next to that part [renders three times and loses its state](https://github.com/sebmck/react/commit/779ca1245a) each time.

These are in features that React only has in its experimental channel:

- If someone clicks a checkbox before the page is hydrated, [the click is undone](https://github.com/sebmck/react/commit/d3435a8ce6). Fields that nobody touched, such as a range or a color, [get a change event](https://github.com/sebmck/react/commit/d3435a8ce6).
- In browsers without the event, `onScrollEnd` [is also called on every parent](https://github.com/sebmck/react/commit/0fb8877f5a), and stops working after something was dragged.
- An item with an `optimisticKey` [loses its state](https://github.com/sebmck/react/commit/6e2096670e) if it renders again on its own while it gets its real key. If its list becomes a single child, that child can get the state of another item.
- On the server, a `SuspenseList` never finished [if a row failed right away](https://github.com/sebmck/react/commit/f5041991f3), or [if a large row was inside of an element](https://github.com/sebmck/react/commit/0409a169d8). A row also waited [for a boundary in a fallback that isn't used](https://github.com/sebmck/react/commit/5a4095b90f).
- A prerender that was aborted [returned an empty page, and nothing to continue it with](https://github.com/sebmck/react/commit/4d1483cc54). If a row failed when a page was resumed, [the ones after it never appeared](https://github.com/sebmck/react/commit/cb3730f7f2).
- A fallback that shows because of an error [was missing its stylesheet](https://github.com/sebmck/react/commit/1b36b43dea), and a boundary [didn't wait for a stylesheet that another one needed first](https://github.com/sebmck/react/commit/762b13ccb4).
- A page didn't hydrate [if a `<title>` was between two texts](https://github.com/sebmck/react/commit/8776d3c46f).
- In Server Components, a `Map`, `Set` or `FormData` that's used twice [was `null` the second time](https://github.com/sebmck/react/commit/46a821234f), and an element that's used twice [blocked the page around it](https://github.com/sebmck/react/commit/90baed177a).
- If a page has several roots, one [can cut off another's view transition](https://github.com/sebmck/react/commit/68f4d3abc3), and the app gets an `AbortError`.

## 🩹 React issues that this fixes

These come from having one fiber per node, or from keeping unfinished work. Each has a test on this branch, or a benchmark if it's about speed. Some of them are closed.

| Issue | Problem |
| --- | --- |
| [#16087](https://github.com/react/react/issues/16087), [#14380](https://github.com/react/react/issues/14380), [#31705](https://github.com/react/react/issues/31705), [#30727](https://github.com/react/react/issues/30727), [#13702](https://github.com/react/react/issues/13702), [#14057](https://github.com/react/react/issues/14057) | The second fiber keeps old props, state and removed components in memory |
| [#38696](https://github.com/react/react/issues/38696) | Each component that doesn't render again looks through everything above it for contexts that changed, so deep pages get slow |
| [#18098](https://github.com/react/react/issues/18098), [#26936](https://github.com/react/react/issues/26936) | Setting the same state renders once more |
| [#21706](https://github.com/react/react/issues/21706), [#28981](https://github.com/react/react/issues/28981) | Memory grows if the state is set to the same value again and again |
| [#25814](https://github.com/react/react/issues/25814), [#17185](https://github.com/react/react/issues/17185) | A newer transition or deferred value waits until the outdated one is done |
| [#33939](https://github.com/react/react/issues/33939) | If a fallback keeps updating, slow content behind it never shows |
| [#37762](https://github.com/react/react/issues/37762) | "Cannot commit the same tree as before" when Suspense shows its content |
| [#37610](https://github.com/react/react/issues/37610), [#38252](https://github.com/react/react/issues/38252) | A Fragment's ref gives another answer after every other render, or finds what a suspended transition had rendered |
| [#38232](https://github.com/react/react/issues/38232) | Filling a list takes time quadratic to its length |
| [#38322](https://github.com/react/react/issues/38322) | Error 390 while HTML streams over a slow connection |
| [#38394](https://github.com/react/react/issues/38394) | With the `importMap` option, hydration takes the import map that React added [for the app's first inline script](https://github.com/sebmck/react/commit/c19b785d50). The page renders again, or the wrong script stays or gets removed |
| [#35056](https://github.com/react/react/issues/35056) | The script that shows streamed content throws |
| [#22214](https://github.com/react/react/issues/22214), [#16416](https://github.com/react/react/issues/16416) | Hooks fail after a nested `renderToString` |
| [#37288](https://github.com/react/react/issues/37288) | Server Components keep finished renders in memory |
| [#37712](https://github.com/react/react/issues/37712), [#33545](https://github.com/react/react/issues/33545) | One action that is still running holds back all others |
| [#38389](https://github.com/react/react/issues/38389) | A portal or `Profiler` breaks if something in it suspends and renders again |
| [#38481](https://github.com/react/react/issues/38481) | A portal that shows the number 0 is empty |
| [#38478](https://github.com/react/react/issues/38478) | Clicks get lost after hydration, for example if the browser translated the page |
| [#38253](https://github.com/react/react/issues/38253) | A Fragment's ref doesn't know about elements that hydrated later |
| [#37866](https://github.com/react/react/issues/37866) | A warning about two view transitions with the same name, although one was renamed |
| [#38732](https://github.com/react/react/issues/38732) | Contexts are wrong for the rest of the page if handling an error throws |
| [#38031](https://github.com/react/react/issues/38031) | `act` keeps its queue after its callback threw, so later tests fail |
| [#19848](https://github.com/react/react/issues/19848) | The warning about dependencies that changed size throws if one is a symbol |
| [#35126](https://github.com/react/react/issues/35126) | In development, getters in props are called to log them |
| [#37804](https://github.com/react/react/issues/37804) | Fast Refresh keeps roots in memory that never rendered |
| [#37899](https://github.com/react/react/issues/37899), [#38441](https://github.com/react/react/issues/38441) | A component loses its state if its type changes to or from a lazy one |
| [#38431](https://github.com/react/react/issues/38431) | A page stays on its fallback if an action completes too early |
| [#34556](https://github.com/react/react/issues/34556) | An effect with new dependencies doesn't run |
| [#37652](https://github.com/react/react/issues/37652) | A view transition on streamed content restores the wrong class |
| [#37765](https://github.com/react/react/issues/37765) | A view transition throws if the root is a ShadowRoot |
| [#27524](https://github.com/react/react/issues/27524) | Long lists go blank while someone scrolls |
| [#9023](https://github.com/react/react/issues/9023), [#27128](https://github.com/react/react/issues/27128) | A checkbox shows the opposite of its state if the click was prevented |
| [#37321](https://github.com/react/react/issues/37321) | A page from a server is thrown away because React hydrates faster than its HTML arrives |
| [#33341](https://github.com/react/react/issues/33341) | A `<title>` with more than one part is empty |
| [#37323](https://github.com/react/react/issues/37323) (closed) | After an error that can't be read, nothing on the page updates anymore |
| [#25969](https://github.com/react/react/issues/25969) (closed) | Text with a quote in `<noscript>` causes a mismatch |
| [#29235](https://github.com/react/react/issues/29235), [#27573](https://github.com/react/react/issues/27573) (closed) | Nested lazy components render again and again |
| [#21801](https://github.com/react/react/issues/21801) | A checkbox or another field shows something other than its state after going back |
| [#20065](https://github.com/react/react/issues/20065) | Text appears twice if the app changes a field while someone composes in it |
| [#35446](https://github.com/react/react/issues/35446) | Events and properties of custom elements are lost when a page hydrates |
| [#37178](https://github.com/react/react/issues/37178) (closed) | A boundary never completes if the fallback of one inside of it still waits |
| [#37078](https://github.com/react/react/issues/37078) (closed) | Content lands in the wrong place after a prerender is resumed |
| [#37596](https://github.com/react/react/issues/37596) (closed) | Reading Server Components never ends if the stream is destroyed |
| [#37619](https://github.com/react/react/issues/37619) (closed) | A Map or Set that contains itself arrives with `null` in it |
| [#37453](https://github.com/react/react/issues/37453), [#37429](https://github.com/react/react/issues/37429) (closed) | The server does more work than it has to |
| [#28658](https://github.com/react/react/issues/28658), [#37425](https://github.com/react/react/issues/37425), [#37433](https://github.com/react/react/issues/37433) (closed) | Errors and a missing warning in rare cases |
| [#31754](https://github.com/react/react/issues/31754) (closed) | `renderToString` leaves out elements that are 1,000 levels deep |
| [#19870](https://github.com/react/react/issues/19870) (closed) | A component inside of others that load is created about 50 times. Here it's 2 times |
| [#35211](https://github.com/react/react/issues/35211) (closed) | The first of several lazy components renders again for each of the others |
| [#11538](https://github.com/react/react/issues/11538) (closed) | React crashes if Google Translate changed the page |
| [#22684](https://github.com/react/react/issues/22684), [#35133](https://github.com/react/react/issues/35133) (closed) | Safari loads both images of a `<picture>` |
| [#25050](https://github.com/react/react/issues/25050), [#35193](https://github.com/react/react/issues/35193) (closed) | An effect that returns `null` crashes the app |
| [#26980](https://github.com/react/react/issues/26980) (closed) | Removing an editor in an iframe throws in Firefox |
| [#30739](https://github.com/react/react/issues/30739), [#32806](https://github.com/react/react/issues/32806) (closed) | Pages with many `<style precedence>` get slow |
| [#33498](https://github.com/react/react/issues/33498) (closed) | A context change renders what's below another provider |
| [#35454](https://github.com/react/react/issues/35454), [#36895](https://github.com/react/react/issues/36895) (closed) | View transitions don't work from right to left |
| [#35480](https://github.com/react/react/issues/35480), [#37065](https://github.com/react/react/issues/37065) (closed) | An endless loop if a root renders the `<body>` around its container |
| [#37145](https://github.com/react/react/issues/37145) (closed) | `<html>` loses attributes from others if it mounts again |
| [#37427](https://github.com/react/react/issues/37427) (closed) | `React.Children` leaves an iterator open if the callback throws |
| [#37455](https://github.com/react/react/issues/37455), [#37598](https://github.com/react/react/issues/37598), [#37600](https://github.com/react/react/issues/37600), [#37606](https://github.com/react/react/issues/37606) (closed) | Listeners and events of Fragment refs |
| [#31358](https://github.com/react/react/issues/31358) (closed) | A click on a checkbox or a letter gets lost if a parent renders right away |
| [#21025](https://github.com/react/react/issues/21025) (closed) | A `<select>` shows the old choice after its form was saved |
| [#6807](https://github.com/react/react/issues/6807) (closed) | `onMouseLeave` doesn't run if the element was removed or replaced |
| [#26165](https://github.com/react/react/issues/26165) (closed) | `onSelect` stops if the mouse button is released over an iframe |
| [#29813](https://github.com/react/react/issues/29813), [#33542](https://github.com/react/react/issues/33542) (closed) | `onSelect` doesn't run in `contentEditable="plaintext-only"` |
| [#26998](https://github.com/react/react/issues/26998) (closed) | `onChange` doesn't run if a field with a changed `defaultValue` is cleared |
| [#29036](https://github.com/react/react/issues/29036) (closed) | `onChange` doesn't run if another listener changed the value first |
| [#27858](https://github.com/react/react/issues/27858) (closed) | A file input has no `onCancel` |
| [#33361](https://github.com/react/react/issues/33361) (closed) | `useFormStatus` ignores the `formMethod` of the button |
| [#31352](https://github.com/react/react/issues/31352) (closed) | Links from `preload()` are placed differently from others |

## 📬 React's open issues

[ISSUES.md](ISSUES.md) sorts 496 open issues about React itself, with the cause where we found it. Most of it is from reading the code, so each still needs a test. The ones under "Should be fixed" with a high impact come first.

| | Issues |
| --- | --- |
| Should be fixed | 110 |
| Probably fixed already | 24 |
| Needs a test to know | 32 |
| Needs a decision, because behavior or an API would change | 147 |
| Somewhere else | 38 |
| Nothing to fix | 145 |

## 🎓 Lessons and dead ends

- **Elements without fibers.** An element with only elements and text in it had a fiber, but what was in it didn't. That was for long lists, and it won there: 10,000 rows took 9.4 MB after an update instead of 12.3 (React today 21.1), and hydrating them 87 ms instead of 91 (88). But most elements in real apps have a component somewhere in them, so they needed fibers anyway. A table with 1,000 rows only took 3% less memory, a feed with 2,000 posts 4%, and an ordinary page needed 1 to 4% more, because the code takes memory too. It cost 3.0 KB, a quarter of what we have more than React today, and 1,600 lines, because events, hydration, DevTools and arrays that change in place all had to work in two ways. If someone tries it again: it's only worth it if it replaces fibers for elements, and doesn't come on top of them.
- **Components without fibers, only in production.** Faster, but development took another path, so it tested something else than what people use. Rendering early replaced it, and works the same in both.
- **Added and removed nodes in their own list.** It didn't say where between their siblings their effects belong, so anything with effects around them went back to fibers. As entries in the one list, the order is right by itself.
- **Keep a page that's opening also without `memo`, and render it once more after it's open.** If someone types in the same component, it opens in 1.1 s instead of 6. But for about a second, it can show something old, which React today never does, and effects without a list of dependencies run twice. Rows with `memo`, or the React Compiler, solve it without that, and make typing fast after the page is open too.
- **Exports of `react` that bring their own code.** Then only apps that import `useActionState`, `SuspenseList` or `ViewTransition` would load what's behind them. It works: with `useActionState`, an app that doesn't use it gets 0.28 KB smaller, and React never has to check at runtime whether it's there. View transitions would save about 3 KB. But the two parts have to call each other, and the code for that is in every app that has them. For view transitions, that's about 0.75 KB more. And many apps have all of `react`, because one library copies it (`{...React}`) or hides the name of a hook from bundlers (`React[' useId '.trim().toString()]`). That's so in react-admin, antd and tldraw, so all three would have grown.
- **Render only the boundary with fibers when something suspends.** The rest of the update stays without them, and effects, errors and pauses work. It takes 21% of what a page's first fallback costs more than in React today (19.0 million instructions became 17.0, React today needs 9.5), but opening a page needs 1% more, and it's 0.8 KB larger. It's worth another try if it gets smaller, opening costs nothing, and nothing renders twice when it has to give up. Then hiding an `Activity` in a page would also need only half the reads.
- **Rarely used parts in functions of their own.** V8 compiles a function as a whole when it's first called, so we expected the first menu or dialog to open faster if what rarely runs was somewhere else. The most that could win is too little: without every part that none of nine first interactions run, the first time that other elements show takes 7.21 million instructions instead of 7.43, and React today 4.78. The first click while a page opens took 32.5 ms instead of 33.2 (30.1), which is within the noise. Less of our code goes unused than of React's today: 79,000 of the 288,000 characters that the first click compiles, and 101,000 of 276,000. What's too much is code that runs, in 452 functions instead of 297. So only sharing or removing code helps.
- **No second render behind a fallback if the first one left nothing out.** After a fallback appears, React renders the content once more, so that what comes after the component that waits can request its data. If nothing comes after it, that looks useless, and without it, new data in a boundary took half the operations. We tried it twice, and took it out twice. The [first time](https://github.com/sebmck/react/issues/15), a fallback could stay for good with `useDeferredValue('full', 'preview')`. The second time, the rule was that the component is the only one in its boundary, and then a store broke it: if it changes between the two renders, nothing listens yet, so only the second render notices, and the data for its new value was never requested. The second render isn't only for what was left out, it also sees what changed since. Leaving out only the one that we schedule again after a deferred value fails for the same reason: then we miss the store like React today. A third try would only work if React knew that nothing the content reads can change in between, also outside of React.
- **One way to update instead of two.** An update without fibers compares, adds and commits in functions of its own, and they have the same jobs as those with fibers. It looks as if one of each pair could go, but of their 9,076 tokens, only 1,577 are really done twice. The commit is the clearest case: both ways already call the same functions to change the page and run effects, and the rest writes the change into the fiber, because there's no second tree to switch to. Sharing also has a price: the first render then compiles what only updates need, and each new function costs about 11 bytes when a page opens, even if it never runs. When starting a render and setting the priority of a commit became shared, opening compiled 79 bytes more, until enough callers used it. So count what's the same line by line before you try it again.
- **Show an initial deferred value once its data is there.** If a component waits for the data of both values of `useDeferredValue`, and that of the initial value comes first, the fallback stays until the rest is there too, like in React today. We made the boundary try the initial value again in that case. But then boundaries inside of it can't show their final values anymore until the outer one can. Every boundary trying its final values first isn't the way out either. What had finished next to something that waits was rendered with the initial values, so it can't be used for the final ones. Then every page with a fallback starts over, also without `useDeferredValue`, and 38 tests fail. The bug is still there.
- **Marks instead of times for interrupted renders.** Every finished component remembers when it rendered, and each question about it compares that time with the last change. It looked simpler to mark everything that changed once, right before a render goes on, and then to look only at the marks. But an update can also come while the render is running. Then some components rendered before it and others after, and one mark for all can't tell them apart, so 13 tests failed. It wasn't shorter either: going through the tree to set the marks took as much code as the times did, 18 tokens less of 4,712.
- **Replace the server's tags with the browser's.** If a part of a page fails on the server after it sent a title, description or icon, the page has that tag twice. [This branch](https://github.com/sebmck/react/tree/sebmck/wip-tags-twice) lets the browser's tag take the place of one from the server that's exactly the same. It works, but the tab mostly shows the right title anyway, it can't help while another part of the page still has to hydrate, and it removes tags of scripts that React today keeps.
- **Special cases.** If a change needs many of them, the idea behind it is probably wrong. Most of the slow kinds of rows had the same reason, and one change fixed them.
- **Never symlink `node_modules` into another worktree.** The links inside of it lead back to the first one, so tests run the wrong source and pass. Copy it instead.
- **The build script empties `build`.** Move a build somewhere else before you make the next.

### A build that never stops in the middle of a render

Could React without concurrent rendering be made from this branch? **Yes. With `createRoot` it's 9 KB smaller than ours, and a large page freezes while it renders.** It has the same API, so an app only has to load another file. Urgent updates still come first, transitions keep the old page while data loads, and Suspense, actions and hydration work. It's only an experiment, and we don't plan to release it.

| | React today | This branch | Never stops |
| --- | --- | --- | --- |
| `createRoot`, minified and gzipped | 68.8 KB | 75.3 KB | 66.3 KB |
| `hydrateRoot` | 68.8 KB | 80.7 KB | 71.7 KB |
| Update 4,000 rows | 2.50 ms | 2.20 ms | 2.15 ms |
| Mount 10,000 rows | 17.4 ms | 16.6 ms | 17.8 ms |
| A click or a letter while a page opens, the slowest 2% | 54 ms | 51 ms | 213 ms |
| The same for a page that takes 7 seconds | 7.0 s | 2.3 s | 7.1 s |

- **Speed:** most small updates take as long as in this branch. Showing new data in a small Suspense boundary takes about half as long once it's warm, but that isn't because of concurrent rendering: it doesn't render again behind the fallback.
- **Checked:** 1,500 random apps did the same, except for the order of effects in two. Of React's tests and ours, 7,903 pass and 683 fail, about half of them because they stop a render on purpose.
- **Limits:** actions wait for each other like in React today. An error isn't tried again before it counts. A promise that's made while rendering only works if it's resolved right away.
- **A simpler source?** Not much. Comparing children, creating nodes and committing each exist more than once, but for speed, not for pausing. Updates without fibers are 4.6 KB, and without them, updating every row takes 32% more instructions.

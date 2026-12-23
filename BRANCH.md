# About this branch

<!-- status -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/status-dark.png">
  <img alt="Current status. December 22, 2026, 11:34 PM CST. React issues fixed: 135, +30 unreported, bugs that we found. Bundle size: 1.13× larger (React today 68.8 KB, This branch 77.8 KB). With hydration: 1.2× larger (React today 68.8 KB, This branch 83.2 KB). Memory, 10,000 rows: 2.2× less (React today 21.2 MB, This branch 9.4 MB). Memory, usual page: 1.1× more (React today 2.58 MB, This branch 2.84 MB). Bugs fixed by area: Forms and inputs, 22; Events and elements, 18; Server Components, 15; Components and hooks, 14; Development and tests, 12; Hydration, 12; Rendering on the server, 11; Suspense, lazy and actions, 11; Media and resources, 7; View transitions, 7; Memory, 6. Faster, 53 of 121: Update 1 row of 10,000, 210× faster; Fill an empty list, 46× faster; Change a context for 1 reader, 21× faster; Create 10,000 rows, 10× faster; Reverse a list, 10× faster; Open a page while someone types, 6.1× faster; Change an unread context, 4.3× faster; An error in a transition, 3.7× faster; Update 100 of 4,000 rows, 3.5× faster; Move the mouse in a page with 200 rows, 2.5× faster; Move the mouse in a page with 20 rows, 2.4× faster; Render the parent of 10,000 rows, 2.3× faster; Remove 10,000 rows, 2.2× faster; Change a title, later, 2.1× faster; Change a title in a whole document, later, 2.1× faster; Update 100 places in a page, 2× faster; Reverse 1,000 rows, 2× faster; Change the selection in a page with 100 rows, 2× faster; Add or remove a row in a portal, 1.9× faster; Swap two of 1,000 rows, 1.9× faster; Add 1,000 rows, 1.9× faster; Add or remove a row, 1.7× faster; Update 1 row with own comparison, 1.7× faster; Switch pages, 1.7× faster. Slower, 11 of 121: Update a row while others wait, first times, 1.3× slower; Type into 1 of 1,000 fields, 1.3× slower; Show other elements, first times, 1.17× slower; Click before React is ready, fast processor, 1.16× slower; Move the last of 3 rows, first times, 1.14× slower; Suspense waits for new data, 1.13× slower; Click before React is ready, 1.12× slower; Update 40 nested components, 1.08× slower; Render a parent again, first times, 1.07× slower; Type while a big page opens, fast processor, 1.07× slower; Swap two of 3 rows, first times, 1.06× slower. Working on: Small updates as cheap as today, being tested; Be as fast as today the first time something happens, being tested; Element templates, being tested; Need less memory on ordinary pages too, being built; Be as fast as today in Firefox and Safari too, being built; Keep the fallback from the server until the content is ready, being built; Make the bundle smaller, being built; More realistic benchmarks, being built." src="branch-graphs/status-light.png">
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
- **Long lists need less memory.** 10,000 rows take less than half after an update, and 23% less after they mount. An ordinary page [needs a bit more](#known-gaps).
- **Long lists are fast to fill.** In React today, twice as many rows take four times as long.
- **It behaves the same.** We generate random apps, run them with React today and with this branch, and compare every step. All of the last 60 were the same, and so were 200 pages that hydrate. Some others differ, but only [on purpose](#-differences-from-react-today).

### ⚠️ What doesn't yet

- **Some small updates take longer,** above all the first 500 times. For example, showing other elements, like in a menu, takes 8.4 µs then instead of 7.2. In Firefox, [more of them do](#known-gaps), also after a warm-up. In [four real apps](PERFORMANCE.md#real-apps) nobody would notice it so far, but it's what most apps do all the time, so it's what we work on most. [All of them](PERFORMANCE.md#whats-slower) are in Status.
- **Without `memo`, an interrupted page can still start over,** like in React today. That happens if the text that someone types is in the same component as the page. [Rows with `memo`](#known-gaps) keep what they have.
- **It's larger.** `react-dom/client` is 77.8 KB in an app that only uses `createRoot`, and 83.2 KB if it uses `hydrateRoot`. React today is 68.8 KB in both, minified and gzipped. In [three real apps](PERFORMANCE.md#real-apps) with Vite 8's bundler, it's 9 to 10 KB more, because libraries make the bundler keep all of `react`, and an app that only calls `createRoot` leaves most of it out. That's 2 to 3% of the app. On a slow connection, that also takes time: with 4 Mbit/s, a small page shows after 312 ms, and after 299 with React today. Everyone pays for that, so getting it down is [really important](#-priorities).
- **The DevTools you have installed don't work with it.** Each release has [its own extension](#-use-it-in-your-app).

[Status](#-status) has the rest.

### 🚧 What we're working on

1. **Small updates.** One title that changes, a click or a menu that opens has to be at least as fast as today.
2. **Real apps.** Everyday things like opening a page have to be at least as fast as today, and the bundle as small.
3. **The first time.** Opening a page and going to another one have to be at least as fast as today, not only after a warm-up.
4. **Size.** Simplify the rest of React's source, and get real apps [as small as today](#-es-modules), not only small ones.
5. **A compiler.** [A port of React Compiler](https://github.com/sebmck/react-compiler) splits JSX into what never changes and its values, so React only compares the values. React stays fast without it.
6. **React's own bugs.** 135 of its [open issues](ISSUES.md) are fixed here so far.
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
    "react": "https://github.com/sebmck/react/releases/download/one-update-path-3e6c119b69/react-3e6c119b69.tgz",
    "react-dom": "https://github.com/sebmck/react/releases/download/one-update-path-3e6c119b69/react-dom-3e6c119b69.tgz"
  }
}
```

They're the stable channel of React 19.3.0. Always use both from the same [release](https://github.com/sebmck/react/releases). `React.version` shows which one you have.

**When we make a release:** React's tests have to pass in every channel. Random apps have to behave the same as with React today, and we can't know of any bug that would affect an app. If someone finds one later, the fix is in the next release. [Known gaps](#known-gaps) has what's slower or not tested yet.

**DevTools are different on this branch.** The React DevTools from the store don't work with it, and say that this React isn't supported. Each [release](https://github.com/sebmck/react/releases) has its own extension, called "React Developer Tools (one-update-path)". Use the one from the same release as your packages, and turn off the one from the store first.

- **Chrome:** Unzip `react-devtools-chrome-3e6c119b69.zip` into a folder that you keep. Open `chrome://extensions`, turn on "Developer mode", click "Load unpacked" and choose that folder.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, click "Load Temporary Add-on" and choose `react-devtools-firefox-3e6c119b69.zip`. Firefox removes it when it closes, because it isn't signed.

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
    "@types/react": "https://github.com/sebmck/react/releases/download/one-update-path-3e6c119b69/types-react-3e6c119b69.tgz",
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
- **Keep less in memory.** Most fibers are for plain elements like `<b>`, which have nothing to remember. They may not need one at all.
- **Simplify the rest of what ships.** That's events, properties, forms, hydration, scheduling and everything else in `react-dom/client`, also if it's older than this branch.
- **Let a compiler help, but never need it.** Everything has to be fast with plain JSX. What a compiler knows can make it faster still.
- **Solve what wasn't possible before.** Several problems that people have with React may have an answer now, see [Experiments](#-experiments).

## 🏁 Milestones

When the branch got somewhere, latest first, in Central Time. [Status](#-status) has the current numbers.

- **Dec 22, 23:57:** Eighteenth release: [3e6c119](https://github.com/sebmck/react/releases/tag/one-update-path-3e6c119b69). Most small updates take 5 to 19% less time the first 500 times, and pages come to rest while a deferred value waits.
- **Dec 22, 23:31:** The first 500 times of most small updates [take 5 to 19% less time](https://github.com/sebmck/react/commit/3e6c119b69), so changing one element is faster than with React today from the start: 4.2 µs instead of 5.2. The build joins functions that only call each other. Fields whose own click or input event hydrates them [call their handlers once](https://github.com/sebmck/react/commit/3e6c119b69), and pages come to rest while a deferred value waits.
- **Dec 22, 22:40:** Seventeenth release: [0db9d4b](https://github.com/sebmck/react/releases/tag/one-update-path-0db9d4bd59). Small updates are as fast in apps that render the whole document, like with Next.js, as in others. Moving the last of 3 rows takes 1.2x as long as with React today the first 500 times instead of 1.7x, and `startTransition` takes about as long as today.
- **Dec 22, 22:23:** Updates with `startTransition` [go straight to their component](https://github.com/sebmck/react/commit/03bc7e7d08) too, an update in a hidden `Activity` renders once, and a page that opens leaves out work that a first mount doesn't need.
- **Dec 22, 22:12:** Sixteenth release: [4cd071a](https://github.com/sebmck/react/releases/tag/one-update-path-4cd071a6c7). It has the faster small updates, but not yet for apps that render the whole document. Pages also [come to rest](https://github.com/sebmck/react/commit/8709d9a6d0) while they wait for data, which they didn't always do in the last two.
- **Dec 22, 22:07:** Small updates [don't go through the root anymore](https://github.com/sebmck/react/commit/907bdecc2e). The first 500 times that one element changes take 5.0 µs each instead of 8.2, and React today takes 5.2. A component whose effect sets state takes 11.4 µs instead of 16.6, as long as today. After a warm-up, most small updates take 20 to 40% less time than with React today.
- **Dec 22, 22:07:** Apps that render the whole document, like with Next.js, [get that too](https://github.com/sebmck/react/commit/b838972de8): 5.0 µs instead of 9.0. And one of a few rows [moves without the root](https://github.com/sebmck/react/commit/402f551f3f), so swapping two of 3 takes a third less time.
- **Dec 22, 21:33:** Fifteenth release: [6213d7e](https://github.com/sebmck/react/releases/tag/one-update-path-6213d7e953). Please update, because in the last ones, [a tooltip or dialog could stay for good](https://github.com/sebmck/react/commit/8503bfd8b3) on a page that the browser translated.
- **Dec 22, 21:33:** Real apps are 1.7 to 1.8 KB smaller. React's internal fields [have short names](https://github.com/sebmck/react/issues/14) in production now, and children with fibers are compared [in one way](https://github.com/sebmck/react/commit/14f7a723c1) instead of several. Typing into one of 1,000 fields takes [0.60 ms instead of 0.70](https://github.com/sebmck/react/commit/8c1350c37c), as long as in React today.
- **Dec 22, 21:00:** Fourteenth release: [597df31](https://github.com/sebmck/react/releases/tag/one-update-path-597df3150f). Please update, because in older ones [a form could be reset a second time](https://github.com/sebmck/react/commit/47847bccc8), and what someone typed was lost. It also has everything from the two milestones below.
- **Dec 22, 20:49:** A store that 10,000 components read [updates faster than in React today](https://github.com/sebmck/react/commit/b0c625e76a) now, in 3.2 ms instead of 3.3. It took 3.8 before, which was the largest slowdown after a warm-up. Data behind a fallback is [requested as early as in React today](https://github.com/sebmck/react/commit/7a4f3706a2) again, and an error [no longer stays](https://github.com/sebmck/react/commit/42dc51b176) if a transition fixes it.
- **Dec 22, 20:49:** One command, `yarn search`, [runs all of our random searches](https://github.com/sebmck/react/commit/7eef7c1265) over 5,250 apps, in 37 seconds on an idle server. Each one was tested with bugs that we put in on purpose.
- **Dec 22, 20:14:** Thirteenth release: [8518030](https://github.com/sebmck/react/releases/tag/one-update-path-851803043a). It fixes [a rare freeze](https://github.com/sebmck/react/commit/bb5a842490) after someone went back in the browser, and `Suspense` boundaries in each other that [didn't hydrate](https://github.com/sebmck/react/commit/877101517a) in a `SuspenseList`. Our earlier releases have both.
- **Dec 22, 19:51:** The first ten keys that someone types into a page [are as fast as in React today](https://github.com/sebmck/react/commit/af38566ae4) now. The first clicks still take about 11% longer. In lists that change all the time, rows that the mouse was over [give their fibers back](https://github.com/sebmck/react/commit/05f28997c3).
- **Dec 22, 19:40:** Twelfth release: [33e5241](https://github.com/sebmck/react/releases/tag/one-update-path-33e52411fe). Please update if you use an older one, because there [the cleanup of an effect could never run](https://github.com/sebmck/react/commit/215603fba8) if a transition had removed it and paused. It has a [React DevTools extension](#-use-it-in-your-app) to install.
- **Dec 22, 19:40:** Pages next to an animation [hydrate now](https://github.com/sebmck/react/commit/e8861ae70d). Most of the kinds of pages we tried never finished if something updated React in each frame, and neither do they with React today. Now most take 0.2 to 1.7 seconds.
- **Dec 22, 19:40:** More that people see is fixed: every row of a `SuspenseList` [shows in the end](https://github.com/sebmck/react/commit/00c8b933c5), a form in a portal [runs its action](https://github.com/sebmck/react/commit/fe740c9858), and content next to something that waits [keeps its state](https://github.com/sebmck/react/commit/779ca1245a), also if the boundary showed something before.
- **Dec 22, 18:57:** Rows with their own comparison, `memo(Row, compare)`, are [faster than in React today](https://github.com/sebmck/react/commit/76fab58e4b) now. Updating all 4,000 takes 1.13 ms instead of 2.74, and one of them 155 µs instead of 430. A context that none of 100 rows read changes in 0.65 µs instead of 1.40. DevTools read React [through an API](https://github.com/sebmck/react/commit/fee75bb44d), so a release can come with an extension to install. 18 of the things we time are still slower than in React today.
- **Dec 22, 18:57:** Two more bugs are fixed that React today has too: content in a hidden `Activity` [could go missing for good](https://github.com/sebmck/react/commit/cd8ad5f778) if it needed a stylesheet, and HTML that React had hidden itself [was thrown away](https://github.com/sebmck/react/commit/71469f8c4e) as a mismatch.
- **Dec 22, 18:42:** Choosing another option of a `<select>` [takes 1.90 µs instead of 2.55](https://github.com/sebmck/react/commit/5e9786a0bf), as long as in React today. An error in an interrupted transition takes [a quarter of the time](https://github.com/sebmck/react/commit/bf4bb4caa4), 21 µs instead of 82. And [less code for the DOM](https://github.com/sebmck/react/commit/52eb160e51) makes React 0.3 to 0.4 KB smaller.
- **Dec 22, 18:20:** Eleventh release: [91a3473](https://github.com/sebmck/react/releases/tag/one-update-path-91a3473402). It fixes two bugs where a component could show a wrong context value, and small updates, clicks and mouse moves are faster.
- **Dec 22, 18:07:** With what was merged this evening, 19 of the things we time were slower than in React today. The graphs before had 32, although some of the small cases are measured differently since then. For example, opening a dialog over 1,000 rows takes 185 µs instead of 320, and moving the mouse takes less than half as long. [The graphs](#-status) show all of them.
- **Dec 22, 18:04:** Content that waits in `Suspense` [no longer keeps an old context value](https://github.com/sebmck/react/commit/88cd6d7d76), and [development builds release what a list removed](https://github.com/sebmck/react/commit/57a3b9d267). Both bugs were ours, and are in our last release.
- **Dec 22, 17:45:** [Builds and type checks are faster](https://github.com/sebmck/react/commit/5c59b91bbc). A complete type check after a change takes 28 s instead of 117, and a stable release about a third less CPU time once most files are cached. It started with [a pull request by Sam Saccone](https://github.com/sebmck/react/pull/7), and two of its ideas are in there.
- **Dec 22, 17:37:** [Small updates and events are faster](https://github.com/sebmck/react/commit/8b7fe2f48c). After 40,000 times, a title that changes with `flushSync` takes 0.76 µs, and React today takes 0.86. A click in a list of 200 rows takes 10 µs instead of 19, about as long as today. React also only listens to CSS transitions and animations [once an app uses them](https://github.com/sebmck/react/commit/39bb65e381). The first 500 updates are still slower than today.
- **Dec 22, 17:24:** Rows [no longer show another row's context](https://github.com/sebmck/react/commit/56e07473d1) after an interrupted transition. Our last three releases have that bug.
- **Dec 22, 17:06:** [React's full CI passes](https://github.com/sebmck/react/actions/runs/51192098190), all 168 jobs that ran. They check types for every renderer, and test the built packages in every channel.
- **Dec 22, 16:57:** The tests of 28 libraries [run with one script now](https://github.com/sebmck/react/commit/edd0730903), about 70,000 of them, and nothing fails that passes with React today. Random pages also found that [a `<textarea>` with children becomes empty](https://github.com/sebmck/react/commit/34d16bf4a8), which happens in React today too.
- **Dec 22, 16:36:** 9 more issues with forms and events are fixed that React had closed. For example, [`onMouseLeave` runs if the element was removed](https://github.com/sebmck/react/commit/939a2b5929), [`useFormStatus` knows the method of the button](https://github.com/sebmck/react/commit/b111eb6faa) that sent the form, and [`onSelect` works if selecting ends over an iframe](https://github.com/sebmck/react/commit/6a88dd62f4).
- **Dec 22, 16:28:** [What failed in React's full CI is fixed](https://github.com/sebmck/react/commit/def7cf49e2). It ran on this branch for the first time today, and 161 of 169 jobs passed. The failures were two types and one test.
- **Dec 22, 16:18:** `onClose` and `onCancel` of a dialog [bubble in React again](https://github.com/sebmck/react/commit/618324e987), as its docs promise. We had changed that, and an agent that compared all of our changes with the docs found it.
- **Dec 22, 16:11:** Pages with several React roots can animate, and [no root cuts off another's view transition](https://github.com/sebmck/react/commit/68f4d3abc3) or makes it hang. React today can do both. We check that in Chromium, Firefox and Safari's engine for every batch now.
- **Dec 22, 15:54:** Tenth release: [dff0c46](https://github.com/sebmck/react/releases/tag/one-update-path-dff0c46727). Fields show the right value after hydration, typing is about as fast as today, and it has the fixes that the tests of 19 libraries found.
- **Dec 22, 15:50:** About 20 more bugs of server rendering and Server Components are fixed that React today has too. For example, a prerender that was aborted [could return an empty page](https://github.com/sebmck/react/commit/4d1483cc54), and a page didn't hydrate if [a `<title>` was between two texts](https://github.com/sebmck/react/commit/8776d3c46f). In the last 6,020 random pages, React today never finished 575, and all of ours finished.
- **Dec 22, 15:50:** If a page hydrates with another value for a field than its HTML has, [the field shows it again](https://github.com/sebmck/react/commit/351bcf91f1). That was wrong in our last releases, and the tests of 19 libraries found it.
- **Dec 22, 15:50:** An ordinary page [needs about 0.06 MB less memory](https://github.com/sebmck/react/commit/d098dfffd6).
- **Dec 22, 15:13:** Typing into one of 1,000 fields that share their state takes [9% fewer instructions than in React today](https://github.com/sebmck/react/commit/abbcc128eb), and took 11% more before.
- **Dec 22, 15:13:** Updates create up to 5% less garbage, because [what each component needs is smaller](https://github.com/sebmck/react/commit/4f1dd8a37d). In Firefox, large garbage collections take half as long when 4,000 rows update again and again.
- **Dec 22, 15:13:** If a store changes without telling React, [two components no longer show different values](https://github.com/sebmck/react/commit/2d9a7e141d). That happened in 36 of 600 random apps, and in 6 with React today.
- **Dec 22, 15:08:** Typing is about as fast as with React today [in apps that use a store](https://github.com/sebmck/react/commit/960d480f03): the first 60 letters take 0.5% more instructions instead of 3.6%.
- **Dec 22, 15:08:** Real apps are 0.4 to 0.7 KB smaller, because [the ES modules don't keep what an app doesn't use](https://github.com/sebmck/react/commit/a9ef58f7ee) anymore.
- **Dec 22, 15:05:** Ninth release: [5eb01b1](https://github.com/sebmck/react/releases/tag/one-update-path-5eb01b1fde). Transitions no longer wait forever, pages survive translators, and pages from a server no longer hang.
- **Dec 22, 15:04:** [A transition finishes before newer ones](https://github.com/sebmck/react/commit/aa25ea2055). One could wait forever if others kept starting. In random tests, the longest wait is now a third of what it is in React today.
- **Dec 22, 14:48:** [React keeps working if something else changed the page](https://github.com/sebmck/react/commit/c2628c7641), like a translator or an extension. In React today, that's one of the most common crashes. When we imitated what the translators of Chrome, Edge, Firefox and Safari do, 415 of 500 random apps failed with React today, and none with this.
- **Dec 22, 14:48:** 17 older issues are fixed that React had closed without a fix. In Safari, [an image in a `<picture>` loads once](https://github.com/sebmck/react/commit/2e0d20a5c5) instead of twice, view transitions [work from right to left](https://github.com/sebmck/react/commit/8daefd65a4), and pages with thousands of stylesheets [don't get slow](https://github.com/sebmck/react/commit/9241484c41).
- **Dec 22, 14:23:** If a server waits for the whole page, [its HTML comes complete and in order](https://github.com/sebmck/react/commit/f632c26ad2). Until now, large parts of it were hidden until a script moved them, so a page without JavaScript was incomplete.
- **Dec 22, 14:23:** 9 bugs in server rendering are fixed that React had closed without a fix, and another one that's still open, 135 open ones in total. A boundary [could stay unfinished for good](https://github.com/sebmck/react/commit/ab8304050e), and content of a prerendered page [could end up in the wrong place](https://github.com/sebmck/react/commit/2f4c1fb893). 6 more cases where a `SuspenseList` [never finished](https://github.com/sebmck/react/commit/cb0494fc9c) on the server are fixed too.
- **Dec 22, 14:23:** Opening a dialog [takes less work than in React today](https://github.com/sebmck/react/commit/8abefc5e1b), and took more before. If something was added next to other children, they were all compared twice.
- **Dec 22, 14:17:** 3 more of React's open issues are fixed, all about forms and elements, 134 in total. While someone composes text, as in Japanese or with most keyboards on Android, React [leaves the field alone](https://github.com/sebmck/react/commit/db755c6db2). Fields that the browser fills in again after going back [show their state](https://github.com/sebmck/react/commit/83cfa3f62a), and custom elements that are defined late [get their properties](https://github.com/sebmck/react/commit/7d2abf7339).
- **Dec 22, 14:17:** Closing a dialog [doesn't call the handlers of the ones around it](https://github.com/sebmck/react/commit/3edb0c9afb) anymore, and [`autoFocus` works on links](https://github.com/sebmck/react/commit/21dce97239) and everything else that can have the focus. React had closed both issues without a fix. We [took back the second one](https://github.com/sebmck/react/issues/8) later, because it broke a library.
- **Dec 22, 14:02:** The [eighth release](https://github.com/sebmck/react/releases/tag/one-update-path-daa6e545b2) has everything since the last one, above all that new components can't get each other's state anymore. It also makes a small app 0.9 KB larger, so size is what we work on most now.
- **Dec 22, 13:58:** [Changing a few rows of a long list](https://github.com/sebmck/react/commit/a621f1ebf3) is faster than with React today. In a list of 2,000, adding or removing one takes 29% fewer instructions, and 9% fewer the first time. A review of it found that new components could [get each other's state](https://github.com/sebmck/react/commit/e29d1ea2f3), an older bug of ours. That's fixed too.
- **Dec 22, 13:54:** Typing next to a page that opens [doesn't start it over anymore](https://github.com/sebmck/react/commit/7d6b376a70) if the text is in the same component. A page with 240 rows with `memo` renders 240 of them instead of 1,414.
- **Dec 22, 13:54:** 2 more of React's open issues are fixed, 131 in total. A page from a server [isn't thrown away](https://github.com/sebmck/react/commit/ad8d992ec4) anymore because React hydrates faster than the HTML arrives, and a `<title>` with several parts [shows all of them](https://github.com/sebmck/react/commit/57bcdce389). Also 4 that React had closed without a fix, for example an error that [stopped the whole page for good](https://github.com/sebmck/react/commit/b69e96e66f).
- **Dec 22, 13:54:** Packing the packages for npm [takes 0.06 s instead of 8.6](https://github.com/sebmck/react/commit/10ae391b78). [Sam Saccone](https://github.com/samccone) found that, together with other ways to make our tools faster.
- **Dec 22, 13:42:** The [seventh release](https://github.com/sebmck/react/releases/tag/one-update-path-4c6f6c52d2) has the faster small updates, and fixes an error of our own: if the mouse moved while a page from the server hydrated, [none of the handlers for it ran](https://github.com/sebmck/react/commit/787e6626ff).
- **Dec 22, 13:42:** Random apps found [a page that freezes](https://github.com/sebmck/react/commit/be30d785a8) with `useDeferredValue(value, initialValue)`, in React today too, and 5 mistakes of ours in renders that are interrupted or hidden. All are fixed. The apps use every hook with values from every place now, which is what had been missing.
- **Dec 22, 13:21:** [Small updates deep in a page](https://github.com/sebmck/react/commit/71c01e1e25) are faster than in React today, and were up to 1.4x slower before. If nothing changes between a component and the nearest fiber above it, React goes straight to it. Updating 100 places takes 0.078 ms instead of 0.145, and changing a context for 1 reader in 2,000 rows 0.020 instead of 0.105.
- **Dec 22, 13:11:** Real apps are part of [our measurements](https://github.com/sebmck/react/commit/34b1843d61): react-admin, antd and tldraw. They showed that [`forwardRef` components](https://github.com/sebmck/react/commit/4b22bf8692) had become slower, which is fixed.
- **Dec 22, 13:11:** [CI runs for this branch](https://github.com/sebmck/react/commit/bca3fff7a2). It never had on this fork, and Flow found [mistakes of our own](https://github.com/sebmck/react/commit/00599c0987) in the types.
- **Dec 22, 12:52:** The [sixth release](https://github.com/sebmck/react/releases/tag/one-update-path-76d197368d) has everything that's here by now. Pages with a router keep opening while someone types.
- **Dec 22, 12:49:** The ES modules [compress better](https://github.com/sebmck/react/commit/27c659599f), which saves about 1.1 KB. Functions that look alike stand together now, and variables are declared once in each function. Fixes since the last release added nearly as much, so an app only gets 0.2 KB smaller.
- **Dec 22, 12:49:** 3 more of React's open issues are fixed, all about events, 129 in total. Long lists [don't go blank](https://github.com/sebmck/react/commit/4dffb80c67) anymore when someone scrolls fast, and a checkbox [shows its state](https://github.com/sebmck/react/commit/ec13b33b77) if a click on it was prevented.
- **Dec 22, 12:49:** Bundlers can [leave out unused parts of React](https://github.com/sebmck/react/commit/f7262bacb9) also with `import React from 'react'`. That saves 2.2 to 2.4 KB with Vite.
- **Dec 22, 12:40:** [Interrupted pages continue with a router too](https://github.com/sebmck/react/commit/f91d9b9218). Routers keep the current page in a context, and if one changed, typing made React start over. A page with a router now opens in 0.97 s instead of 5.92 while someone types, as fast as without one. In a realistic app, a page with 1,000 rows now renders each of them once, and about 11 times with React today.
- **Dec 22, 12:28:** The [fifth release](https://github.com/sebmck/react/releases/tag/one-update-path-4e230ff05f) fixes serious bugs that all earlier ones have. Above all, [`useDeferredValue`](https://github.com/sebmck/react/commit/8551af456f) never showed a new value that came from props.
- **Dec 22, 12:23:** Agents that hadn't written them reviewed today's fixes, and found 15 things that these had made worse than in React today. All are fixed: 8 in [React DOM](https://github.com/sebmck/react/commit/3a31b9be1a), for example fields that showed something other than their state, and 7 in the [reconciler and on the server](https://github.com/sebmck/react/commit/41bb36d510), such as `useDeferredValue` with a value from props.
- **Dec 22, 12:23:** [Random apps and pages](https://github.com/sebmck/react/commit/f9a310bea8) also run in Firefox and in WebKit, Safari's engine, and behave the same as with React today.
- **Dec 22, 12:13:** The [fourth release](https://github.com/sebmck/react/releases/tag/one-update-path-1b3e32af8b) fixes three bugs of our own that a review found. For example, a field could [show something other than its state](https://github.com/sebmck/react/commit/ba4400941b).
- **Dec 22, 11:45:** The [third release](https://github.com/sebmck/react/releases/tag/one-update-path-076d790010) only fixes two bugs of the last one. A component could keep [an old context value](https://github.com/sebmck/react/commit/df76c53bf6) for good, and if someone filled in several fields before React had started, [only the first one was kept](https://github.com/sebmck/react/commit/a1b7554d6d).
- **Dec 22, 11:20:** We measure sizes with the stable build now, because that's what an app installs: 73.9 KB instead of React's 68.8, so 7% more. The lines below have the experimental build, which is about 6 KB larger for both and made us look closer than we are.
- **Dec 22, 10:52:** [About 394,000 lines less](https://github.com/sebmck/react/commit/7e68a4b6cc). The old React Compiler and `eslint-plugin-react-hooks` are gone, because the compiler has [its own repository](https://github.com/react/compiler) and [oxlint](#linting) has the rules. The rest of what only Meta could use is gone too, such as legacy context and tracing. The packages on npm behave the same.
- **Dec 22, 10:52:** A very deep page [no longer loses most of its HTML](https://github.com/sebmck/react/commit/50bf62c94c) on the server without an error. React today can do that: of 3,000 elements inside of each other, 2,673 were missing.
- **Dec 22, 10:52:** 4 more of React's [open issues](ISSUES.md) are fixed. For example, view transitions with 300 items [no longer block Chromium](https://github.com/sebmck/react/commit/6cf97ed884) for 2.6 seconds, and [`onMouseEnter` was missing](https://github.com/sebmck/react/commit/e63eebdfb6) in Firefox if the element above was removed. 14 others are gone because of the new design, mostly memory that was never freed, so 125 in total.
- **Dec 22, 10:52:** A small app gets [80.3 KB of React](https://github.com/sebmck/react/commit/1ba7899836) instead of 80.6.
- **Dec 22, 10:41:** 20 more of React's [open issues](ISSUES.md) are fixed, about events, elements and forms, so 77 in total. For example, a click in a portal [called `onClick` twice](https://github.com/sebmck/react/commit/934df7ccd6), an empty `<iframe>` [never called `onLoad`](https://github.com/sebmck/react/commit/99eabbde2c), and buttons [reacted to the mouse](https://github.com/sebmck/react/commit/a70ac2260e) in a disabled `<fieldset>`.
- **Dec 22, 10:41:** 15 more are fixed in components, hooks, hydration and `Suspense`, so 92. For example, going back [showed a fallback](https://github.com/sebmck/react/commit/0e68bae92b) instead of the current page, unrelated updates failed with ["Maximum update depth exceeded"](https://github.com/sebmck/react/commit/b86aa6825f), and an `alert` in Firefox [could make React throw](https://github.com/sebmck/react/commit/b74f6d5a12).
- **Dec 22, 10:41:** 15 more are fixed in Server Components and rendering on the server, so 107. For example, a nested form [arrived empty](https://github.com/sebmck/react/commit/60e4474d4c) from its tenth part on, compiled code [crashed in Server Components](https://github.com/sebmck/react/commit/a53f4455be), and a timer [kept finished requests in memory](https://github.com/sebmck/react/commit/dde4f03a2f). Together, these 50 make a small app 0.8 KB larger.
- **Dec 22, 10:41:** Reversing a list while each of its groups gets a new child [takes 19 ms instead of 344](https://github.com/sebmck/react/pull/4) for 16,000 groups, thanks to Ken Wheeler.
- **Dec 22, 10:41:** React's tests need [a third less processor time](https://github.com/sebmck/react/commit/916a59454a) again, because they remember which file each `require` means.
- **Dec 22, 10:19:** The [second release](https://github.com/sebmck/react/releases/tag/one-update-path-bfb5e6022f) is out, with everything below. An app that only uses `createRoot` gets 79.8 KB of `react-dom/client` instead of the first one's 90.5.
- **Dec 22, 10:10:** 18 more of React's [open issues](ISSUES.md) are fixed, so 57 in total: 9 with rendering on the server, 5 with view transitions and React DOM, and 4 with components and hooks. For example, [content stayed behind its fallback](https://github.com/sebmck/react/commit/1aafb37d9f) in a tab that opened in the background, [an element kept the wrong styles](https://github.com/sebmck/react/commit/bdee475cca) after a view transition, and [`memo` didn't help](https://github.com/sebmck/react/commit/0f643492dc) below a `forwardRef` component with a ref.
- **Dec 22, 10:10:** Updates after an `await` [belong to their own action](https://github.com/sebmck/react/commit/1e1c1de82b) if the code is compiled. So a fast action shows its result right away, also while a slow one is running. Browsers can't tell React that yet, but a compiler can.
- **Dec 22, 10:10:** A small app gets 79.8 KB of React instead of 80.6, because the code for [Internet Explorer](https://github.com/sebmck/react/commit/5dc00387c9) and [other very old browsers](https://github.com/sebmck/react/commit/1739665d55) is gone. Rows that switch to another type of element [update as fast as in React today](https://github.com/sebmck/react/commit/614511e372), and no longer 16% slower.
- **Dec 22, 09:50:** 14 of React's open issues [about forms and inputs](ISSUES.md) are fixed, so 39 in total. For example, [typing did nothing](https://github.com/sebmck/react/commit/9fca75f776) if another script on the page reacted first, [a select jumped to its first option](https://github.com/sebmck/react/commit/75f5f499fb) after an action, and [a number field was cleared](https://github.com/sebmck/react/commit/0c63648e59) while typing.
- **Dec 22, 09:50:** The reconciler has [3,200 lines less](https://github.com/sebmck/react/commit/bba6a2352d), and a small app gets 80.6 KB of React instead of 82.0. Everything for building React for Meta is gone, and all of React's tests pass.
- **Dec 22, 09:18:** React DevTools [don't crash anymore](https://github.com/sebmck/react/commit/63989f2297) with this branch.
- **Dec 22, 08:45:** Apps only ship the parts of React that they use, because there are [ES modules](#-es-modules) now. One that only calls `createRoot` gets [82.0 KB instead of 89.9](https://github.com/sebmck/react/commit/373dcf1bab), and one that hydrates 87.3. React today is 77.0.
- **Dec 22, 08:27:** [Four features](https://github.com/sebmck/react/commit/5fc4ac659e) from React's experimental channel are [stable here](#features-that-are-stable-here): `optimisticKey`, files and streams as `src`, `onScrollEnd` in every browser, and `onChange` for what someone typed before React started. Bugs in all four are fixed, for example that React undid what someone had picked in a checkbox. They add 1.3 KB.
- **Dec 22, 07:57:** Plain elements [don't have fibers](https://github.com/sebmck/react/commit/926e3d09d3) anymore. 10,000 rows take 8.9 MB after they mount instead of 11.7, and 9.6 MB after an update instead of 12.7. They also mount 12% faster. React today takes 11.7 and 21.0 MB. The bundle is 1.6 KB larger for it, now 89.8 KB.
- **Dec 22, 07:53:** The bundle is [2.7 KB smaller](https://github.com/sebmck/react/commit/d933aabcb2), 88.2 KB instead of 90.9, because React DOM does many things in one place now instead of several. Updates that remove something on many levels at once [take half as long](https://github.com/sebmck/react/commit/214295eb30).
- **Dec 22, 07:19:** Showing the fallbacks of 2,000 `Suspense` boundaries [takes 4.9 ms instead of 9.8](https://github.com/sebmck/react/commit/b0f18ce441), and [typing in a form with 1,000 inputs](https://github.com/sebmck/react/commit/d5260049bb) 0.007 ms instead of 0.064. React today takes 3.9 and 0.134.
- **Dec 22, 06:56:** Pages that were rendered on the server become interactive [exactly like in React today](https://github.com/sebmck/react/commit/dd634f7c14). We checked that with 200 randomly generated apps. Before, a click could make a loading state flash.
- **Dec 22, 06:56:** Development builds [mount 15% faster](https://github.com/sebmck/react/commit/d9a1e05486), with the same warnings.
- **Dec 22, 06:27:** `Activity`, `ViewTransition` and `SuspenseList` are [stable on this branch](https://github.com/sebmck/react/commit/1484b9230f). They're exported in every channel and in [our types](#typescript), and their old names with `unstable_` in front still work.
- **Dec 22, 06:27:** Deep chains of components [aren't compared twice](https://github.com/sebmck/react/commit/fa21c4ba3a) anymore, so updating 100 chains of 300 takes 3.2 ms instead of 4.7. React today takes 2.9.
- **Dec 22, 06:13:** Updating 10,000 rows leaves [12.8 MB instead of 15.8](https://github.com/sebmck/react/commit/8c7973cb77) in memory, because elements don't keep their previous content. React today needs 21.0.
- **Dec 22, 06:13:** 11 of React's open issues with lazy components, `Suspense`, view transitions and development are fixed, so 23 in total. For example, [a page stayed on its fallback](https://github.com/sebmck/react/commit/bb16ee1342) if an action finished too early, [a component lost its state](https://github.com/sebmck/react/commit/047cabf1fd) when a lazy one had loaded, and [an effect didn't run](https://github.com/sebmck/react/commit/35d34344cb) for its new dependencies.
- **Dec 22, 05:33:** Actions [don't wait for each other](https://github.com/sebmck/react/commit/6dacda8c08) anymore, so one that's slow no longer holds back saves and navigations, for 0.7 KB more.
- **Dec 22, 05:33:** 7 of React's open issues with actions, portals and hydration are fixed, so 12 in total. For example, [one slow action held back all others](https://github.com/sebmck/react/commit/6dacda8c08), [clicks got lost](https://github.com/sebmck/react/commit/fc53396526) after the browser translated a page, and [a portal was empty](https://github.com/sebmck/react/commit/2cbee92c1b) if it should show the number 0.
- **Dec 22, 05:27:** [About 490 lines less](https://github.com/sebmck/react/commit/d19208329d) bring the bundle from 90.6 to 90.0 KB, and an app that never hydrates is 5 KB smaller with Vite 8 and Rolldown, because [only `hydrateRoot` refers to hydration](https://github.com/sebmck/react/commit/9e98260642).
- **Dec 22, 05:17:** [Streaming HTML from the server](https://github.com/sebmck/react/commit/5d56a26208) is about 1.2 to 1.6x faster, because it's encoded in large parts.
- **Dec 22, 05:17:** 5 of React's open issues with rendering on the server are fixed. For example, [a server kept the data of finished renders](https://github.com/sebmck/react/commit/fafb80ba49) in memory until it crashed, and [hooks failed](https://github.com/sebmck/react/commit/0df7b29069) after a component called `renderToString`.
- **Dec 22, 04:57:** In development, adding 16,000 rows takes [152 ms instead of 573](https://github.com/sebmck/react/commit/fa72ec9f8b), thanks to Ken Wheeler.
- **Dec 22, 04:49:** Released React DevTools [don't attach anymore](https://github.com/sebmck/react/commit/fa97c0c5f6), because they could break the page.
- **Dec 22, 03:52:** The [first pull request from someone else](https://github.com/sebmck/react/commit/dcb2d48ec2) is merged, by Suvesh Moza.
- **Dec 22, 03:40:** The [first packages](https://github.com/sebmck/react/releases/tag/one-update-path-e9f3e9fd74) that an app can install are out, with `react-dom/client` at 90.5 KB instead of today's 77.0.
- **Dec 22, 03:10:** What T3 Code found [is fixed](https://github.com/sebmck/react/commit/4864af3ae7), for example `setState` in a component with 1,200 hooks, which takes 58 ns instead of 2,382.
- **Dec 22, 02:49:** Reading all of the code again finds a page that [froze for several seconds](https://github.com/sebmck/react/commit/5979fbf1b0) if two elements couldn't be created, and it's fixed.
- **Dec 22, 02:20:** 16 more issues that people reported are [gone by themselves](#-react-issues-that-this-fixes), because every node has one fiber and unfinished work is kept. For example, removed components stayed in memory, and setting the same state rendered once more.
- **Dec 22, 01:51:** Interruptions [don't add up in memory](https://github.com/sebmck/react/commit/c1b94d35b5), so 10,000 rows need 22 MB after 10 of them instead of 73.
- **Dec 21, 22:39:** Randomly generated apps, compared with React today, find the worst bugs so far, such as [updates that got lost](https://github.com/sebmck/react/commit/ff5babace5) and [a render that never ended](https://github.com/sebmck/react/commit/a005ed946e), and these are fixed.
- **Dec 21, 21:52:** The [flags are gone](https://github.com/sebmck/react/commit/08d4df26e1), so there's only one way to update.
- **Dec 21, 03:58:** Components render [while their parent's children are compared](https://github.com/sebmck/react/commit/9140a8c73d), and 4,000 rows that are split into components update in 22 to 44% less time than in React today.
- **Dec 20, 14:33:** Content that waits for data [no longer renders over and over](https://github.com/sebmck/react/commit/66804d5937), which had kept the main thread 96% busy on a page that looked done.
- **Dec 20, 07:59:** Reordering a list [no longer clears the focus](https://github.com/sebmck/react/commit/2a7038401c) or a selection, which Jacob Groß noticed.
- **Dec 20, 05:05:** An update [goes straight to the only child with work](https://github.com/sebmck/react/commit/ccd916da07), so updating one of 10,000 rows takes 0.004 ms instead of 0.03.
- **Dec 19, 16:19:** Plain elements [update without a temporary fiber](https://github.com/sebmck/react/commit/adcb51928d), and updating all 10,000 rows is faster than in React today for the first time, by 9%.
- **Dec 19, 08:25:** Renders that continue and permanent fibers [work together](https://github.com/sebmck/react/commit/1792105749).
- **Dec 19, 05:22:** Every node has [one permanent fiber](https://github.com/sebmck/react/commit/a8e0fa0016), which makes updating one of 10,000 rows take 0.02 ms instead of 0.48 and needs 42% less memory after updating all of them, although that update got slower at first.
- **Dec 19, 03:53:** Clicks and updates [no longer get lost](https://github.com/sebmck/react/commit/fe554447d0) while a transition is paused.
- **Dec 19, 00:55:** An interrupted render [continues instead of starting over](https://github.com/sebmck/react/commit/31ed0e357c), as long as no context changes, so 2,000 rows that are interrupted 8 times take 2,000 component calls instead of 9,992.

## 📊 Status

Last updated December 23, 2026. Update this in the same commit as the work that changes it.

**[All performance numbers are on a page of their own](PERFORMANCE.md):** every case that we time, each browser, real apps, memory, size, and how to repeat it.

<!-- overview -->

Of the 121 things that we time in Chrome, 53 are faster than with React today and 11 are slower. The others are about the same, or the runs are too far apart to say.

### What’s slower

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/slower-dark.png">
  <img alt="Everything we time that’s slower than React today" src="branch-graphs/slower-light.png">
</picture>

<!-- /overview -->

### What the extra size buys

Each part that makes React larger, and what breaks without it, is in [the performance page](PERFORMANCE.md#what-the-extra-size-buys).

### How well it behaves

- **Randomly generated apps:** we run each one with React today and with this branch, and compare the page, effects and errors after every step. For the current release, all of the last 92 were the same, and so were 200 that start with HTML from a server.
- **React's own tests:** all of them pass, in the experimental and stable channels, in production and in persistent mode.

### Slower than today, and what we do about it

Nothing should be slower than in React today, so this comes before everything else. A change that makes one of [these](PERFORMANCE.md#whats-slower) even slower isn't merged. Of the 121 things that we time in Chrome, 11 are slower and 53 are faster. In Firefox, [more are slower](#known-gaps). For about half of the slower ones, a fix is written and being tested, and for the others we're looking for the cause:

| What's slower | State |
| --- | --- |
| The first 500 small updates | 🧪 [Most are faster than today now](https://github.com/sebmck/react/commit/3e6c119b69), because the build joins functions that only call each other. Two are still slower: an element that comes and goes takes 8.4 µs instead of 7.2, and a parent that renders again 6.0 instead of 5.6. Part of the difference is chance: the browser may collect garbage within the first 500 with one version and after them with the other. We're changing the benchmark so that this evens out |
| The very first update after a page opens | 🧪 It takes about 50% more instructions than with React today, because the browser compiles 48 functions then instead of 20. It was 80% in release 0db9d4bd59. [Compile hints](https://github.com/sebmck/react/issues/16) take it from 1.0 ms to 0.2 in Chrome, and React today takes 0.7. They're decided and being built |
| `Suspense` | 🧪 Solved for data that takes a moment, but not merged yet. React rendered four times for each new piece of data, and [two of those aren't needed](https://github.com/sebmck/react/issues/15), so it takes 21% less time without them. If data arrives before React has rendered behind the fallback, there's nothing to leave out. That case takes 6.75 µs instead of 6.00 today, and we're looking for the rest. It needs data that's requested as early as today first, and that comes one batch before. Hiding and showing an `Activity` is as fast as today in Chrome |
| Swap or move one of a few rows | 🧪 Close to today the first 500 times: swapping two of 3 rows takes 6.8 µs, and 6.4 with React today. Moving the last of 3 takes 6.4 instead of 5.6. After a warm-up, moving is 1.2x faster than today. What's left is code that compiles for the first time |
| `useTransition` and `startTransition` | 🧪 [Merged](https://github.com/sebmck/react/commit/03bc7e7d08), and no longer slower. The first 500 updates with `startTransition` take 10.2 µs, and 10.4 with React today. After a warm-up, `startTransition` is 1.2x faster, and `useTransition` 1.3x |
| Update a row while something next to it still waits for data | 🔨 34.0 µs instead of 25.2 the first 500 times. After a warm-up it's as fast as today or a bit faster. Most of it is the browser compiling and optimizing our functions, and it only happens within 300 ms after a fallback appeared, because React holds the content back until then. We're looking for what can go |
| Open a page, or click while it opens | 🔨 On a fast processor, React is done after 12.6 ms instead of 11.7 when a page opens, and after 12.5 instead of 11.4 if it comes from a server. On a slow one, that's within the noise, but the first click while a page opens takes 84.3 ms instead of 74.8. The newest version took 3% off that click. We're splitting it into its parts to find what else can go |
| Go to another page, and back | 🔨 What's left is compiling: the browser compiles 242 functions in that moment, and 161 with React today. If the build marks the ones that run first, Chrome compiles them while the page loads. Then going to another page is faster than today, 22.4 ms instead of 25.5 on a slow processor, and the first click while a page opens gets more than halfway there. [That's decided](https://github.com/sebmck/react/issues/16) and being built. Going back takes about 6% longer until React is done, because creating elements and setting their props costs more, but the page is painted about as soon as today. The reason is that Chrome puts 27 optimized functions of ours in place in that moment, and 18 of React today. Joining some of them cost 0.65 KB and gained almost nothing, so we stopped there |
| Many updates in Firefox, above all nested components and rows with their own comparison | 🔨 [Up to 50% slower than with React today](#known-gaps), after a warm-up. We found that with a new timing in Firefox today, and know the cause of the two largest. Taking it out makes them faster in Chrome too. Other long lists were between 6% faster and 6% slower |

### In progress

| Work | State |
| --- | --- |
| Small updates as cheap as today: one element, a menu that opens, a click | 🧪 Most [are there](#known-gaps), also the first 500 times and in apps that render the whole document. Form actions are 8% faster than today, and the first click while a page opens takes 13% longer |
| Need less memory on ordinary pages too, not only in long lists | 🔨 0.06 MB less since the last batch. What's left is mostly compiled code, so it gets better with less code |
| Be as fast as today the first time something happens, not only after a warm-up | 🧪 The first keys in a page [are there](https://github.com/sebmck/react/commit/af38566ae4), and so are [the first 500 of most small updates](https://github.com/sebmck/react/commit/3e6c119b69). The very first update, the first click and going to another page are still slower |
| Be as fast as today in Firefox and Safari too | 🔨 With what's in review, one element that updates takes 13 to 29% fewer instructions than with React today in both, and form actions and `useTransition` take less too. What's slower there than in Chrome: 40 components inside of each other take 31% more in Firefox, and 10,000 that set their own state 22%. In Safari's engine, hiding and showing an `Activity` takes 50% more. We're looking for the causes. Clicks and keys take about the same number of instructions everywhere, but [16% longer in Firefox](#known-gaps) |
| Keep the fallback from the server until the content is ready | 🔨 [Decided today](https://github.com/sebmck/react/issues/10). React did this for three weeks in 2022 and took it back, probably because other parts of the page then waited too. We'll hydrate the fallback like other HTML, so that doesn't happen |
| Make the bundle smaller, above all in real apps | 🔨 We measured [what each part costs](#what-the-extra-size-buys), and found nothing that can go for free. So it gets smaller where we need less code for the same thing, and where every app downloads code that only the experimental version uses. Short names and one way to compare children just took away 1.7 KB. Next is hydration |
| Element templates: with a compiler, React only compares values | 🧪 Finished and reviewed, also with components and lists inside. Compared to the same compiler without templates, rows take 16 to 28% fewer instructions to mount, and 34 to 44% fewer to update, but only 11% if there's a component inside. Hydrating those takes 5.6% more. It costs every app 0.5 to 0.6 KB, also those without a compiler, so we may wait with it until one can be used |
| More realistic benchmarks | 🔨 Being built |

### Known gaps

- **A list can show its rows in the wrong order, or freeze the page for good.** That happens if a transition updates rows of a list, React pauses it, and an urgent update then moves, adds or removes rows. The rows can stay in the wrong order after everything has finished. In releases 0db9d4bd59 and 3e6c119b69, React can also end up in an endless loop, so the tab stops responding. The wrong order is in every release since 4c6f6c52d2, so in 12 of 18. React today does neither. In random apps made only to do this, about 3 in 100 went wrong. A fix is written and being tested, and it comes out alone, before everything else. **If your app changes lists while transitions run, please use React today until then.**
- **`useDeferredValue` can keep showing its old value,** if two unrelated transitions wait for data at the same time. The next update of the page brings the new value up. That was 1 of 1,500 random apps. React today has the same bug, and there the old value even stays after that update.
- **A page from a server can keep rendering without a break until its data arrives,** if a boundary and its fallback both wait for data, and a transition and then an urgent update change a context above them. That was 9 of 1,440 random pages. The page still responds, but it keeps the processor busy. React today has the same bug. The [fix](#in-progress) is written and being reviewed.
- **Rarely, a page can keep rendering until its data arrives,** if a component uses `useDeferredValue` with an initial value in a `SuspenseList`, or while it hydrates. That's 2 of 5,350 random apps, and 1,285 with React today. The page still responds, but it uses a lot of processor time and battery.
- **Some data behind a fallback is requested later than with React today,** mostly within 300 ms after the fallback appeared, or in a `SuspenseList`. We had fixed that, but had to [take it back](https://github.com/sebmck/react/commit/8709d9a6d0), because pages could render without an end. It comes again with the fix for that.
- **Some small updates still take longer than with React today the first 500 times,** for example rows that move, or an element that comes and goes. [The list](PERFORMANCE.md#whats-slower) has all of them. The browser hasn't optimized our code yet by then, so every function that runs counts, and people see most updates only a few times. That's why it comes before everything else. React asks once at the start whether anything special is going on, like a paused render, and if not, it leaves out everything it doesn't need then. These are the times of the most common ones on the main branch, compared to React today:

  | | A title, with `flushSync` | A parent renders again | `setState` |
  | --- | --- | --- | --- |
  | The first 500 times | 🟢 4.2 µs instead of 5.2 | 🔴 6.0 µs instead of 5.6 | 🟢 8.75 µs instead of 9.2 |
  | After a warm-up | 🟢 0.35 µs instead of 0.75 | 🟢 0.45 µs instead of 0.75 | 🟢 2.05 µs instead of 2.45 |

- **In Firefox, many updates take longer than with React today, some up to 1.5x as long.** These were timed on a Mac with [release 0db9d4bd59](https://github.com/sebmck/react/releases/tag/one-update-path-0db9d4bd59), after a warm-up. The newest release has no fix for them yet, and we haven't timed it there. React today differed from itself by 1% between the runs, and by 6% for the key. The reason for the first two is that we do more small steps for each component and create more objects, which costs more in Firefox than in Chrome. We're taking that out now, and nested components get close to React today with it. For `Activity`, there's no single cause: hiding or showing one renders from the root with new fibers, which is about 20% more work than in React today, spread over many small steps:

  | In Firefox | React today | This branch | |
  | --- | --- | --- | --- |
  | 4,000 rows with their own comparison, all change | 1.84 ms | 2.72 ms | 🔴 48% slower |
  | Update 40 nested components | 4.78 µs | 6.77 µs | 🔴 42% slower |
  | Hide and show an `Activity` | 1.95 µs | 2.62 µs | 🔴 34% slower |
  | `Suspense` shows its fallback, then data | 33.2 µs | 40.8 µs | 🔴 23% slower |
  | Press a key in a page with 20 rows | 3.27 µs | 3.81 µs | 🔴 17% slower |
  | Click in a page with 20 rows | 5.73 µs | 6.64 µs | 🔴 16% slower |
  | Update 10 nested components | 2.11 µs | 2.32 µs | 🔴 10% slower |
  | Remove a root with `Suspense` and add it again | 9.64 µs | 9.10 µs | 🟢 6% faster |
  | Show other elements | 3.13 µs | 2.78 µs | 🟢 11% faster |
  | `startTransition` | 8.05 µs | 6.60 µs | 🟢 18% faster |
  | Move the mouse in a page with 20 rows | 10.57 µs | 7.58 µs | 🟢 28% faster |

- **A page that a transition shows inside of an element can lose its first few milliseconds of work,** for example with a router that puts pages into a `<main>`. That only happens if something interrupts it before it paused for the first time. From then on, it keeps what's finished. React today always starts over. With 60 rows and someone typing every 4 ms, we lost 7 rows in 1 of 27 runs. [We tried to keep those too](#-lessons-and-dead-ends), but then typing waits longer.
- **Without `memo`, an interrupted page starts over if the component above it renders again,** for example because it has the text that someone types. Every finished row then renders again with each key, as in React today. [What we tried against that](#-lessons-and-dead-ends) had worse problems.
- **Apps with Next.js's App Router don't get this branch.** In the browser, they load a copy of React that Next.js brings along, and not the `react-dom` in your `package.json`. We checked that with real builds of Next.js 15.5.29, with webpack and with Turbopack. Pages in the Pages Router do use it.
- **On a slow connection, a page shows a bit later,** because React is larger. With 4 Mbit/s, a small page that's mostly React shows after 312 ms, and after 299 with React today. On a fast connection, it's 11.3 ms instead of 13.1. That's the median of 15 and 21 runs in Chrome on a Mac.
- **Going to another page takes longer than with React today.** In [an ordinary app](PERFORMANCE.md#an-ordinary-app) with a processor that's 6 times slower, React is done after 29.8 ms instead of 26.6, the first time someone does it. The browser has to compile our second way of comparing, only for the few links that stay on the page. A version without that second way took 27.6 ms, but it [didn't work out](#-lessons-and-dead-ends). Going back is 4 to 6% slower until React is done.
- **An ordinary page needs about 10% more memory than with React today,** 2.84 MB instead of 2.58 after 200 updates. Its objects take less, but the browser compiles more of our functions, and that's about 0.4 MB more. It stays, also if the page is idle for minutes. Large apps have enough objects to make up for it, [as in the four real ones](PERFORMANCE.md#real-apps). Every function that an update no longer runs helps, and the faster small updates leave out many.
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
4. **Bundle size.** This is the biggest problem of this branch. Fixing a bug always comes first, also if that makes it larger. Everyone who opens a page downloads React, also if they never notice that updates are faster. The bundle is 5% larger than React's today, or 11% if an app hydrates, and the goal is to make it smaller than that. Measure it with `yarn size` for every change to React's code, and write the difference in the commit. Getting slightly larger is fine for a speedup that's worth it. A small one for a rare case isn't.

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
6. **Elements without fibers.** An element that only has elements and text in it gets a fiber, but what's in it doesn't. It keeps a list of their DOM nodes, and they're created, hydrated, compared and updated from the previous and next elements. If one of them needs more, like a ref or a component, a render creates the fibers for all of them first.
7. **Paused renders.** An interrupted render is kept. When it continues, only what changed in the meantime begins again.

These are all in `packages/react-reconciler/src`. Start with the first two:

| File | What's in it |
| --- | --- |
| `ReactFiberPermanentTree.js` | Moving finished work into the permanent fibers |
| `ReactFiberDirectUpdates.js` | The list, and comparing children for it |
| `ReactFiberDirectChildren.js` | Adding and removing nodes through the list |
| `ReactFiberEarlyRender.js` | Rendering components while their parent is compared |
| `ReactFiberPlainElements.js` | Elements without fibers |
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
| `onChange` runs for a field that the browser filled in again, for example after going back | The app doesn't know what's in the field | Nothing |
| While someone composes text, React doesn't write to the field, unless the app empties it. Otherwise letters appear twice | It writes | If an app formats a field while someone types, that shows once the composition ends |
| An `<output>` with more than a text in it keeps its content when its form is reset. For that, it has an empty `form` attribute for a moment | Firefox and Safari replace the content with its text, and React can throw later | Nothing |
| If someone types the same text again after a form was reset, `onChange` runs | It's lost | Nothing |
| The `action` of a form in a portal, for example in a dialog, runs even if a form around the portal calls `preventDefault()` in its `onSubmit`. That one is still called | The action never runs, and what someone submitted [is lost](https://github.com/sebmck/react/issues/9) | If an outer form should stop the action, call `preventDefault()` in the inner form |
| If the element under the mouse is removed, `onMouseLeave` still runs | It doesn't in Safari | Nothing |
| `onLoad` of an empty `<iframe>` runs, right after the commit | It's missed | Nothing |

**Rendering**

| Here | React today | What to do |
| --- | --- | --- |
| Actions that start in different events don't wait for each other. One slow action held back all others and every navigation. A form is also reset once its own action is done. If they start outside of an event, for example after an `await`, they still do, unless they use the function from the same `useTransition` | They finish together | If one needs the result of another, await it. After an `await`, use the function from the same `useTransition`: the browser doesn't tell React which code continued, so anything else could be the next step of any action that runs |
| Updates from scrolling and resizing render before the browser paints, so that a list doesn't show an empty frame | They can render later | If that takes long, use `startTransition` or `useDeferredValue` |
| If an urgent update fails while a transition waits, the content stays, unless the transition fixes the error | Fallbacks replace what was on the page | Nothing |
| If something suspends while it mounts or in a transition, what finished next to it doesn't render again, and keeps its state and memos. If an urgent update puts new content into a boundary that's already there, it still renders again | It renders again, and starts with a new state | Tests that count renders may need other numbers. A promise that's created while rendering can seem to work here, but gets stuck later, so keep caching it |
| If someone goes back in the browser and something has to wait for data, it's [like after a click](https://github.com/sebmck/react/commit/f9f087e538): urgent updates show at once, and transitions wait. If something urgent waits for data without a `Suspense` boundary around it, the old page stays until the data is there. If an urgent update only works together with a transition that waits like that, the error it throws stays on the page | It tries to show everything at once, with fallbacks. In those two cases, it shows the new page or its content | Put a `Suspense` boundary around what waits for data |
| If someone goes back and the data isn't there yet, the page stays until it is | The fallback shows | Nothing |
| An initializer of `useState` that reads something outside of React, like `localStorage`, can run earlier if the page gets interrupted, and doesn't run again | With an urgent update in between, it runs again | Use `useSyncExternalStore` for values that can change |
| In a transition, React calls `getSnapshot` of a store once more for each component that read the same value, so that two components never show different ones | Only for components that read another value | Nothing. It has to be fast and without side effects anyway |
| The comparison of a `memo` component can run before the components next to it render | It runs after them | Don't rely on side effects in it |
| If several transitions wait, the oldest one finishes first | After every 10th transition, a newer one can be first | Nothing |
| In rare cases, components in a list render in another order than their siblings: in 16 of about 5,850 random renders. Their effects keep the order | From top to bottom | Don't rely on the order in which components render |
| If a page has two roots and a transition waits in one of them, a task that the app plans with the `scheduler` package can run before the passive effects of the other root | The effects run first | Nothing. Timers, promises and messages aren't affected |
| A `ref` that changed doesn't count as a change to the page in a view transition. An inline `ref` is new in every render | It's animated | Nothing |
| A `Profiler` only calls `onPostCommit` if something in it rendered, and the `startTime` of a render that continued is when it first began | It also calls it with a duration of 0 | Nothing |
| In a browser without `Reflect`, such as Safari 9, the stack of a class component has [its name, but not its file](https://github.com/sebmck/react/commit/13f4ff41c5) | It has the file too | Nothing |

**Servers and custom elements**

| Here | React today | What to do |
| --- | --- | --- |
| If a server waits for the whole page, with `onAllReady` or `allReady`, its HTML is complete and in order. Prerendered pages stay as they are, because they can be continued | Large parts are hidden until a script moves them | Nothing |
| Custom elements get their properties when a page hydrates, and when they're defined after React rendered them | They only get them once something changes | Nothing |
| A `<link>` that belongs into the head moves there when the page hydrates | It stays where it is | Nothing |
| A `<title>` with several parts shows them joined | It warns, and the title is empty | Nothing |
| If a form is reset, a `<select>` goes to its newest `defaultValue`, like text fields | It goes back to the first one | Keep passing the first value if you want that one back |
| A Server Component can send an object under a name with `:` or `%` only once, and it's written differently for that | It's sent twice | Use the same version on the server and in the browser |
| `{a: undefined}` arrives from a Server Component with its property | The property is missing | Nothing |

**Builds**

| Here | React today | What to do |
| --- | --- | --- |
| `import React from 'react'` is read-only in production, so that bundlers can leave out what an app doesn't use | It can be changed | [Use `require('react')`, or turn the ES modules off](#-es-modules) |
| Names that no stable version of React ever had, like `useMutableSource`, stop the build | They're `undefined` | Remove the import, or tell us |
| Production builds of `react-dom/client` have short names for about 150 fields that only React uses, such as `memoizedProps` of a fiber. That's 1.4 KB less for every app. Nothing in React's documentation mentions them, but tools like react-scan, bippy and Playwright's `_react` selectors read some | They have their long names | Use those tools with a development build. The 8 fields that react-three-fiber and react-konva need keep their names. If something you need stopped working, tell us which field |
| The React DevTools extension from the store doesn't work, and very old browsers aren't supported | Both work | [Install the extension of the release](#-use-it-in-your-app) |

## 📌 Decisions

Don't change these without asking. If one changes, update it here.

**Open decisions are [issues with the label `decision`](https://github.com/sebmck/react/issues?q=is%3Aissue%20label%3Adecision).** Each one says what happens today, what could change and what it costs. If you have a case that we don't know about, please add it there. Once something is decided, it goes into this table or the [list of differences](#-differences-from-react-today).

| Decision | Why |
| --- | --- |
| Very old browsers aren't supported, such as Internet Explorer | Everyone downloads the code for them, and almost nobody uses them. From reading the code, it needs at least Chrome 51, Edge 16, Firefox 49 or Safari 10.1, but we haven't tried those. React dropped Internet Explorer with version 18, but still has the code |
| Everything that's only for Meta goes | This branch isn't built for their site and apps. The builds on npm don't change, and what everyone uses for React Native stays |
| The old React Compiler and `eslint-plugin-react-hooks` aren't part of this repository | The new compiler [has its own](https://github.com/react/compiler). The plugin needs its source, and oxlint has the same rules built in |
| React [leaves out the second render behind a `Suspense` fallback](https://github.com/sebmck/react/issues/15) if it can't start anything new | It's work that has no use. It isn't merged, because our first rule left it out in cases where it's needed |
| `autoFocus` [only works on buttons and form fields](https://github.com/sebmck/react/issues/8), like in React today | On every element, it broke React Aria's Picker, and other libraries may pass it on too |
| A transition that takes more than 5 seconds [is finished in one go](https://github.com/sebmck/react/issues/11), like in React today | It's rare, and the fix costs every app 0.24 KB |
| The build [adds compile hints for Chrome](https://github.com/sebmck/react/issues/16) | The first update, the first click and going to another page are slower than today without them, and nothing else fixed that. It costs about 0.4 KB, and Firefox and Safari don't get faster. It isn't merged yet |
| Production builds [get short names](https://github.com/sebmck/react/issues/14) for internal fields, except 8 | Every app gets 1.4 KB smaller. Tools that read fibers in production break, but not react-three-fiber |
| The action of a form in a portal [runs even if an outer form prevents its own](https://github.com/sebmck/react/issues/9) | What someone submitted is lost otherwise, without an error |
| The fallback from the server [stays until the content is ready](https://github.com/sebmck/react/issues/10) | Spinners and skeletons start over otherwise |
| `findDOMNode` stays in React DOM's internals | It isn't a public API, but libraries may still use it |
| There are no flags for one tree or for resuming | Two versions of everything made each change harder to get right. The pull request still has the flags |
| Fixes made here don't go into the pull request | It stays as it is, and this branch moves on without it |
| Lists move the same rows as in React today | Moving fewer is faster, but then other rows move, and that can reset an iframe, a video or the focus |
| If the HTML of a page is still arriving, hydration waits for what's missing, for at most 3 to 10 seconds | Otherwise React hydrates faster than the browser reads the HTML, and throws away a page that's right. A real mismatch directly in `<body>` is repaired later because of that |
| After 100 levels of elements with new props, comparing continues from a fiber | It's recursive there, and a deep tree would overflow the stack. Levels that don't change have no limit, because going through them isn't recursive |
| A render that can pause adds at most 200 elements at once without fibers | They're all created in one go, and that would block the page |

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
| A smaller file for renders that are paused | Joining code that looks alike saved 20 lines, but not a byte: gzip had found it already. What did make it smaller, at most 0.13 KB, made some steps up to twice as slow |
| Keep what a new page inside of an element rendered before its first pause | Work got lost there in 1 of 27 runs with fast typing, 7 rows. To keep it, every first pause comes about 2 ms later, so everyone who types while a page opens would wait longer |
| Update several components at once without the root, like we do for one | It happens a lot in apps with libraries: all of antd's updates that we counted are like that, and most of tldraw's. But it only saves 4,000 instructions per update after a warm-up, and the smallest one there takes 7 million |
| Set the props of new elements in a simpler way, so that going back to a page is faster | 7% fewer instructions before the browser optimizes, but no difference in time in 17 runs on a slow processor. It costs 0.14 KB |
| Do less in a form action, and in forms without one | A form action takes 9.55 µs instead of 10.3, but of 43 other updates, 18 got more than 2% slower and 2 faster. It costs 0.5 KB, and React today takes 11.25 µs anyway |
| Joining functions in the build so that a page opens faster from the browser's cache | The realistic app still takes 2% more instructions than with React today, 5% without it, and a small page stays at 7% more. Joining everything costs 6 KB |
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
| Render all function components with one shared fiber, and only keep what the commit needs, because Firefox needs long for new objects | 4 to 5% fewer instructions in Firefox, but 3 to 4% more in Chromium. Reusing the entries of the list as well made it 32 to 40% more there |
| Have a compiler say which components don't need to run when a page hydrates | In a large app, that's true for 1 to 5% of its 2,138 components. Most use a hook, a handler or something that isn't known |
| Order functions in the bundle so that similar ones are next to each other | 1.4% smaller with gzip, but only 0.3% with Brotli, and React today gains the same |
| Skip the bookkeeping of server rendering if nothing suspends | No difference that could be measured |
| Shorter markers in server HTML, such as `<!$>` | Saves 0.4% once it's compressed, and changes what tests expect |
| Many components in a row, each inside the last one, without any fibers | Not faster (3.5 instead of 3.3 ms), although each level needs a fiber that's copied back after the commit |
| Leave out view transitions in apps that never use them | 3.6 KB less in a small app, but 0.5 to 0.8 KB more in react-admin, antd and tldraw. Their libraries look for newer hooks in ways that bundlers can't follow, such as `{...React}`, so everything in `react` stays |
| Replace the text of an element with other elements without a fiber | The first letter in a list that highlights matches took 17% more instructions. A transition can only add 200 elements that way, so most rows are probably compared twice |
| Use fibers for the first update after a page opens, and update without them from then on | The first click gets 10% cheaper, and the click that switches costs twice as much as that saved, because the browser compiles the other functions then |
| Reuse temporary fibers from a pool | 6.5 instead of 6.6 ms, and it keeps 0.4 MB |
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
| Does everything work if someone uses a page while it still loads? A real mouse and keyboard clicked and typed in 250 random pages per browser, while the HTML arrived in pieces and hydrated. | Not public yet | **Yes, and better than today.** Nothing that someone typed or clicked was lost, in Chromium, Firefox and Safari's engine. If React today starts before the HTML is complete, it threw away the server's elements in 95 to 121 of the 250 pages, and lost input in some. The other side: because we keep the elements and wait for the rest, 81% of mouse moves onto an element reached their handler right away in those pages, and 87% with React today |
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
| Can plain elements have no fiber at all? | [Merged](https://github.com/sebmck/react/commit/926e3d09d3) | Yes. 10,000 rows take 24% less memory and mount 12% faster. It costs 1.6 KB, because everything with a ref, a form or a component in it still needs the code for fibers |
| Can an app ship only the parts of React that it uses? Someone who never uses view transitions downloads them too. | [`sebmck/wip-pay-for-use`](https://github.com/sebmck/react/tree/sebmck/wip-pay-for-use) | Partly: apps that never hydrate [don't ship hydration](https://github.com/sebmck/react/commit/9e98260642). Leaving out view transitions [didn't help real apps](#-ideas) |
| Can React's own code start faster? Browsers compile each function when it's called for the first time, and everyone waits for that once per visit. | Not public yet | Just started |
| Where does the time of a whole app go, also in the browser's engine and in the processor? Until now, we only looked at the parts we were changing. | Not public yet | Just started |
| Can React skip renders that return the same, without `memo` everywhere and without a compiler? | Not public yet | **Not safely.** In four apps, 69 to 90% of the renders in updates return the same. But React can't know that before it calls them, and what's inside may read something that changed. Reusing only equal elements without components is nearly safe, and saved no renders. Skipping everything with equal props saves up to 28% of the work, often nothing, and breaks 345 of React's tests |
| Can forms and inputs work with less code and fewer bugs, such as a cursor that jumps? | [`sebmck/wip-better-forms`](https://github.com/sebmck/react/tree/sebmck/wip-better-forms) | **Fewer bugs, yes, but not less code.** 18 of React's open issues with forms are fixed, most of them by one rule: React leaves a field alone while the browser changes it, and restores it afterwards. The fixes add slightly more code than what could go, and they're merged |
| Why is React so much slower in development, and does it have to be? | [`sebmck/wip-faster-development`](https://github.com/sebmck/react/tree/sebmck/wip-faster-development) | **More than half of the time goes into one thing:** an `Error` for every element, so that a warning can say which component created it. Mounting is 15% faster now and hydrating 12%, with the same warnings, and that's merged. More would cost some of those stacks. With DevTools open, updates are slower here than in React today, 57 instead of 35 ms for 200 rows, which has to be fixed |
| Can server rendering take less time and send less HTML? | [`sebmck/wip-faster-server`](https://github.com/sebmck/react/tree/sebmck/wip-faster-server) | Less time, yes, and it's merged. Half of a streamed render was measuring, encoding and copying thousands of small pieces of HTML. Now a whole segment is encoded at once, so streams are about 1.2 to 1.6x faster, and the server files are 3% smaller. Those timings were noisy. Less HTML isn't worth it: what's only there for React is small once it's compressed |
| Can React keep working if a translator or an extension changed the page? Today, that's one of the most common crashes. | [`c2628c7`](https://github.com/sebmck/react/commit/c2628c7641) | **Yes.** If a node isn't where React left it, its parent gets the right children back after the commit. When we imitated what Chrome, Edge, Firefox and Safari do, 415 of 500 random apps failed with React today, and none with this. The new text isn't translated until the translator runs again. It costs 0.2 KB, down from 1.1. A page that a browser really translated works too |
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

After a change, run new seeds, not only those that passed before. To trust a random test, break something on purpose and check that it fails.

## 🧪 Tests

```sh
yarn test
yarn test --prod
yarn test -r=stable
```

Also run `yarn test --persistent` after a change to the commit, because React Native uses that mode.

All of them pass. If one fails, something is wrong.

**Libraries.** For each release, we run the tests of 32 libraries with React today and with ours, among them react-router, React Query, MUI, Base UI, Radix, React Aria, react-hook-form, motion, react-three-fiber, Lexical, Slate and Apollo. That's about 70,500 tests, most of them in development. With [the current release](https://github.com/sebmck/react/releases/tag/one-update-path-dff0c46727), nothing fails that isn't on purpose. They found four bugs of ours before that, which are fixed: a page with React Aria crashed when it hid a list, a field kept the value of the HTML when the page hydrated with another one, errors of a form action didn't show in React Aria, and a slider of Base UI could throw. What still differs are tests that expect actions to wait for each other, that count how often something renders or how many listeners there are, or that check something [we changed on purpose](#-differences-from-react-today). Tools that read fibers from DOM nodes can get the one of an element around it.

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

- **Review before merging.** Check the main claim of a report yourself, then the change against the [priorities](#-priorities). The measurement can be right and the explanation wrong.
- **Change this file with the work.** A finished task updates [Status](#-status), and [Milestones](#-milestones) if it's a big step. An idea that failed goes in [Ideas](#-ideas).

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
- **Try Safari, and phones.** We only tested WebKit and Firefox as Playwright brings them, and everything was measured in Chromium. Run the [benchmarks](PERFORMANCE.md#how-to-measure-it-yourself) or your own app in Safari or on a phone. A speedup may only be there in Chromium's JavaScript engine, and focus, forms and view transitions work differently in each browser.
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
- If a page is thousands of elements deep, most of it [can be missing](https://github.com/sebmck/react/commit/50bf62c94c) in the HTML from the server, without an error.
- If a Server Component's result is read so deep in a page that the stack overflows, the server [keeps that error](https://github.com/sebmck/react/commit/3249ecba17) instead of trying again.
- In Safari's engine, if the element under the mouse is removed, `onMouseEnter` [is called again](https://github.com/sebmck/react/commit/124cfeeb6b) for elements that the mouse never left.
- If a context is used as a child in several places next to each other, only the first [gets the new value](https://github.com/sebmck/react/commit/bcc3003260) when it changes.
- If a store changes while content appears again, the page [can show the old value](https://github.com/sebmck/react/commit/c2fa6c9676) for a moment.
- If a row of a `SuspenseList` waits for data in an update, [all of its rows render twice](https://github.com/sebmck/react/commit/afce09fe74).
- Elements [keep the names](https://github.com/sebmck/react/commit/4f62c0f0d2) they had during a view transition.
- A boundary is animated in a view transition [if only a `ref` changed](https://github.com/sebmck/react/commit/29a853d967).
- If many empty components in a list each show an element, [it gets slow much faster](https://github.com/sebmck/react/commit/df92b0a516) than the list gets longer: 4,000 take 44 ms, and here 2.3. With [two elements each](https://github.com/sebmck/react/commit/c1c16532a3), it's 113 ms, and here 3.5.
- Content in a hidden `Activity` [can go missing for good](https://github.com/sebmck/react/commit/cd8ad5f778) if it needs a stylesheet.
- HTML that React has hidden itself [is thrown away as a mismatch](https://github.com/sebmck/react/commit/71469f8c4e) when it hydrates.
- A `<textarea>` that has its text as children [becomes empty](https://github.com/sebmck/react/commit/34d16bf4a8) when its component renders again.
- Typing in a form [gets slower with every input](https://github.com/sebmck/react/commit/d5260049bb) in it. With 1,000 inputs, a keystroke takes 0.12 ms, and here 0.01.
- Selecting another row [takes longer the longer the list is](https://github.com/sebmck/react/commit/184b4ade28), although only two rows change. Doing that 200 times in 16,000 rows takes 129 ms, and here 0.6.
- A page freezes if a transition shows `useDeferredValue(value, initialValue)` for the first time and [waits for data](https://github.com/sebmck/react/commit/be30d785a8) in a new Suspense boundary and in one that was already there. [react/react#37682](https://github.com/react/react/issues/37682) describes another way to get there.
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
| [#18098](https://github.com/react/react/issues/18098), [#26936](https://github.com/react/react/issues/26936) | Setting the same state renders once more |
| [#21706](https://github.com/react/react/issues/21706), [#28981](https://github.com/react/react/issues/28981) | Memory grows if the state is set to the same value again and again |
| [#25814](https://github.com/react/react/issues/25814), [#17185](https://github.com/react/react/issues/17185) | A newer transition or deferred value waits until the outdated one is done |
| [#33939](https://github.com/react/react/issues/33939) | If a fallback keeps updating, slow content behind it never shows |
| [#37762](https://github.com/react/react/issues/37762) | "Cannot commit the same tree as before" when Suspense shows its content |
| [#37610](https://github.com/react/react/issues/37610), [#38252](https://github.com/react/react/issues/38252) | A Fragment's ref gives another answer after every other render, or finds what a suspended transition had rendered |
| [#38232](https://github.com/react/react/issues/38232) | Filling a list takes time quadratic to its length |
| [#38322](https://github.com/react/react/issues/38322) | Error 390 while HTML streams over a slow connection |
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
| Probably fixed already | 25 |
| Needs a test to know | 32 |
| Needs a decision, because behavior or an API would change | 147 |
| Somewhere else | 38 |
| Nothing to fix | 144 |

## 🎓 Lessons and dead ends

- **Components without fibers, only in production.** Faster, but development took another path, so it tested something else than what people use. Rendering early replaced it, and works the same in both.
- **Added and removed nodes in their own list.** It didn't say where between their siblings their effects belong, so anything with effects around them went back to fibers. As entries in the one list, the order is right by itself.
- **Keep a page that's opening also without `memo`, and render it once more after it's open.** If someone types in the same component, it opens in 1.1 s instead of 6. But for about a second, it can show something old, which React today never does, and effects without a list of dependencies run twice. Rows with `memo`, or the React Compiler, solve it without that, and make typing fast after the page is open too.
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

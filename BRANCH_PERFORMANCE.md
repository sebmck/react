# How fast is this branch?

All performance numbers of [this branch](BRANCH.md), compared with React today. What's slower comes first, everywhere. If something isn't measured, it says so.

<!-- contents -->

- [The short answers](#the-short-answers)
- [How the numbers stay honest](#how-the-numbers-stay-honest)
- [Speedometer 3](#speedometer-3)
- [How much our tests reach](#how-much-our-tests-reach)
- [What’s slower](#whats-slower)
- [What’s faster](#whats-faster)
- [Small updates](#small-updates)
- [Small changes and events](#small-changes-and-events)
- [An ordinary app](#an-ordinary-app)
- [Create, change and clear lists](#create-change-and-clear-lists)
- [Long lists and big pages](#long-lists-and-big-pages)
- [Memory and size](#memory-and-size)
- [Real apps](#real-apps)
- [In each browser](#in-each-browser)
- [How far from the floor](#how-far-from-the-floor)
- [Does the larger bundle matter?](#does-the-larger-bundle-matter)
- [What the extra size buys](#what-the-extra-size-buys)
- [How to measure it yourself](#how-to-measure-it-yourself)
- [Profiling](#profiling)

<!-- /contents -->

## The short answers

| Question | Where we are | What speaks against it |
| --- | --- | --- |
| **Is it faster?** | Small updates and long lists mostly are: in Chrome's engine, 42 of 53 small cases are faster and 6 slower. **An ordinary app mostly isn't:** [opening pages and going to another one](#the-ordinary-app-in-each-browser) take 7 to 18% longer until React is done | [What's slower](#whats-slower) is mostly the first time that something runs. In Firefox, [some updates take up to 1.4x as long](BRANCH.md#known-gaps) |
| **Does the larger bundle matter?** | [Yes, a little, on each first visit](#does-the-larger-bundle-matter). A page can be used 6 to 25 ms later than with React today on a fast connection, and 50 to 80 ms later on a slow one | In our small app and in tldraw, faster updates never make up for it. In react-admin and antd they may, after 50 to 80 clicks or keys, but we can't say that for sure. For people who come back with the script in their cache, we couldn't measure a difference |
| **Do we measure and test enough?** | [Every case is in the graphs](#how-the-numbers-stay-honest), small updates, lists, an app and four real ones. Our checks [run 98% of the functions](#how-much-our-tests-reach) that a browser loads | Much of the code for servers never runs in them, only 59% of the functions for the edge. The small cases are measured in [three browsers](#in-each-browser), and so is an ordinary app. Long lists only in Chrome so far. Real Safari and phones aren't measured at all |
| **Do we pick cases that favor us?** | Once we did, without knowing it: [opening a page](#an-ordinary-app) was only measured with a bundler that's better for us than Vite 8 and webpack. Those are measured now, and the first click is slower. Otherwise not on purpose, and [a set of rules](#how-the-numbers-stay-honest) is there to stop it. We started with long lists, which this branch is best at, and the graphs for each browser only had those until December 23. Now they have [all 53 small cases](#in-each-browser) | Nearly all benchmarks are our own. In [Speedometer 3](#speedometer-3), which others made, this branch needs 4% less time overall in Chrome and 9% less in Firefox, and in Safari's engine there's no clear difference. 4, 7 and 4 of its 8 apps are clearly faster. One is slower, a chat room in Safari's engine. Two of its steps in a social network take 6% longer |

## How the numbers stay honest

We've had graphs that left out what's slower, and numbers from old versions next to new ones. Remembering to fix that doesn't work, so these are the rules, and a script will check them for each release. It's being written, and until then we check by hand.

1. **Every case that we measure is in the graphs.** Nobody picks them. A case without a result shows as "not measured", and one that's left out needs a reason in this guide.
2. **Every case runs in every browser that can run it,** and in each graph the slowest comes first.
3. **Numbers belong to a release.** For each release, everything is measured again with exactly the files that people download. Older numbers count as missing.
4. **A slow case that someone finds is added before it's fixed,** and it stays after that. So the list grows, and a fix can't make a case disappear.
5. **When we change how we measure,** we show the old and the new way next to each other once, and say what got worse.
6. **A result counts if it's larger than the noise.** The same build runs twice, and we say how far it's from itself. A gain in instructions is only called faster once it shows in time.
7. **Someone else looks for what's missing.** For each release, an agent that didn't write the code searches random apps for slower cases, and reads the claims against the data.
8. **Text gets its numbers from the data** where it can. A number that's written by hand names its version.

**Where we are:** not there yet. Of the numbers in our graphs, the ones for lists, memory, size and the ordinary app are from the newest release, [d14eb92](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e). The 53 small cases are from the one before, and 10 operations on long lists are older. The graphs for each browser have all 53 small cases, and the ordinary app has a table for each browser. Long lists are missing there. About 350 numbers in this guide are written by hand. Everything is being measured again now, and in Firefox and Safari's engine for the first time.

**The Mac wasn't quiet for releases 23 and 24.** A test of ours left 12 endless loops running next to all of its timings on December 23, from 5:31 in the morning until 1:13 in the afternoon. From about 9:30, another one ran up to 14 more processes, on and off. Both versions took turns, so neither was favored, but the runs vary more than they should, and times are longer than on a quiet Mac. Everything is being timed again with release 25, and now we record what else runs. The numbers from our server aren't affected.

## Speedometer 3

Others made this benchmark, and browsers are compared with it. It has nine apps that use React. This is [release 23](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f) against React 19.3.1 in Chrome's engine, on a server, with 8 rounds of 10 iterations. Half of the apps are clearly faster, and none is clearly slower:

| App | React today | This branch | Difference in time | React today with itself |
| --- | --- | --- | --- | --- |
| TodoMVC with react-redux 7 in a large page | 54.3 ms | 49.6 ms | 🟢 8.7% less (4.2 to 12.9) | 0.0% |
| TodoMVC with react-redux 7 | 50.5 ms | 46.8 ms | 🟢 7.3% less (1.5 to 12.8) | 1.8% |
| TodoMVC with React | 49.2 ms | 46.4 ms | 🟢 5.6% less (0.3 to 10.6) | 0.4% |
| Stormbox | 1,614 ms | 1,564 ms | 🟢 3.2% less (0.4 to 5.9) | 1.7% |
| TodoMVC with React in a large page | 50.5 ms | 48.5 ms | ⚪ 4.2% less (-1.0 to 9.1) | 3.2% |
| A chat room | 340 ms | 331 ms | ⚪ 2.7% less (-7.3 to 11.8) | 1.5% |
| A news site with Next.js | 191 ms | 189 ms | ⚪ 1.2% less (-2.1 to 4.4) | 1.0% |
| A social network | 1,180 ms | 1,172 ms | ⚪ 0.7% less (-1.2 to 2.5) | 0.1% |
| **All of them** | **173 ms** | **166 ms** | **🟢 4.2% less (1.3 to 7.0)** | **0.9%** |

**In Firefox, it's more: 9% less time overall.** Seven of the eight apps are clearly faster, and none is slower:

| App | React today | This branch | Difference in time | React today with itself |
| --- | --- | --- | --- | --- |
| TodoMVC with react-redux 7 | 88.4 ms | 75.8 ms | 🟢 14.3% less (12.0 to 16.5) | 0.0% |
| TodoMVC with react-redux 7 in a large page | 96.2 ms | 85.8 ms | 🟢 10.9% less (6.0 to 15.6) | 1.6% |
| A social network | 1,718 ms | 1,538 ms | 🟢 10.5% less (6.4 to 14.5) | 0.4% |
| Stormbox | 2,465 ms | 2,225 ms | 🟢 9.7% less (6.5 to 12.8) | 0.0% |
| TodoMVC with React in a large page | 86.9 ms | 78.5 ms | 🟢 9.6% less (5.7 to 13.3) | 0.5% |
| TodoMVC with React | 79.6 ms | 72.2 ms | 🟢 9.3% less (5.2 to 13.2) | 2.9% |
| A news site with Next.js | 295 ms | 279 ms | 🟢 5.7% less (2.1 to 9.2) | 0.8% |
| A chat room | 406 ms | 399 ms | ⚪ 1.8% less (-1.7 to 5.3) | 0.7% |
| **All of them** | **271 ms** | **246 ms** | **🟢 9.0% less (6.4 to 11.6)** | **0.7%** |

Of the 76 steps in Firefox, 29 are clearly faster. One is slower, scrolling in the chat room, by 4.4% (0.6 to 8.2), which can be chance.

**In Safari's engine, there's no clear difference overall, and one app is slower.** This is WebKit as Playwright brings it for Linux, not Safari itself:

| App | React today | This branch | Difference in time | React today with itself |
| --- | --- | --- | --- | --- |
| A chat room | 545 ms | 586 ms | 🔴 7.6% more (4.4 to 10.8) | 3.9% |
| A news site with Next.js | 232 ms | 235 ms | ⚪ 1.2% more (-1.6 to 4.0) | 3.0% |
| A social network | 2,348 ms | 2,352 ms | ⚪ 0.2% more (-1.7 to 2.1) | 3.1% |
| Stormbox | 3,290 ms | 3,246 ms | ⚪ 1.3% less (-1.0 to 3.5) | 1.3% |
| TodoMVC with react-redux 7 in a large page | 93.7 ms | 87.4 ms | 🟢 6.7% less (0.6 to 12.4) | 0.2% |
| TodoMVC with react-redux 7 | 86.0 ms | 80.2 ms | 🟢 6.7% less (1.9 to 11.2) | 1.1% |
| TodoMVC with React in a large page | 87.7 ms | 80.8 ms | 🟢 7.7% less (4.0 to 11.3) | 2.0% |
| TodoMVC with React | 82.8 ms | 76.3 ms | 🟢 7.9% less (2.6 to 13.0) | 2.5% |
| **All of them** | **294 ms** | **285 ms** | **⚪ 2.8% less (-0.1 to 5.7)** | **2.1%** |

Of the 76 steps there, 12 are clearly faster and 13 clearly slower. The largest losses are loading older messages in the chat room (73.4 to 84.2 ms, 15% more), changing the order of comments (87.3 to 96.7, 11% more), searching while typing (114 to 125, 9% more) and opening a dialog in the social network (57.8 to 62.9, 9% more). Nearly all of the slower steps create many elements at once. We don't know the reason yet, but it isn't what React does to the page: in the chat room's three slower steps, it makes the same changes in the same order as React today. So it's our JavaScript, or what the browser does around it.

**In Chrome's engine, some steps inside of the apps are slower too.** Of 76 that are measured alone, 12 are clearly faster and 7 clearly slower. About two of each would look like that by chance.

| Step | React today | This branch | Difference in time |
| --- | --- | --- | --- |
| Social network: load more comments | 71.0 ms | 74.9 ms | 🔴 5.5% more (1.4 to 9.7) |
| Social network: type a comment | 52.4 ms | 55.5 ms | 🔴 6.0% more (1.9 to 10.3) |
| Stormbox: the frame after changing the theme | 3.3 ms | 4.4 ms | 🔴 37% more (10 to 71), and React today differs from itself by 10% |
| TodoMVC in a large page: add 100 to-dos, only what runs at once | 3.9 ms | 4.4 ms | 🔴 12.7% more |
| TodoMVC: the same | 4.2 ms | 4.5 ms | 🔴 7.1% more |

The other two are frames in the social network, after refreshing its feed and opening a dialog. They take 0.1 and 0.3 ms longer.

- **react-redux was slower before:** with release a225940c1c, its two apps took 12 and 9% longer than with React today.
- **You can't compare the score with others.** It's 6.07 in Chrome's engine, 4.08 in Firefox and 3.52 in Safari's engine, and 5.81, 3.71 and 3.42 with React today, but only the apps with React ran, without a window, while other measurements ran on the server's other cores.
- **React-Stockcharts is missing.** Its library needs an API that React 19 removed, so it doesn't run with React today either.
- **What we changed in the apps:** the start files of two of them, because React 19 needs `createRoot`. It's the same for both.
- **What's still missing:** newer releases. Release 24 is running in Chrome's engine. Safari itself isn't measured either.

## How much our tests reach

**In a browser, nearly all of React's code runs in at least one of our checks: 98% of its functions and 93% of its branches. On a server, much of it doesn't.** This is what's worst:

<!-- coverage-files -->

| File | Functions that run | Branches that run |
| --- | --- | --- |
| Server Components, the loader for Node | 🔴 0% | 🔴 0% |
| `react-dom`, on the server with Server Components | 🔴 4% | 🔴 3% |
| `renderToString` for browsers and the edge | 🔴 48% | 🔴 18% |
| `react`, on the server with Server Components | 🔴 37% | 🔴 22% |
| `react-dom/server` for the edge | 🔴 59% | 🔴 33% |
| `react-dom/server` for browsers | 🔴 72% | 🔴 47% |
| Server Components, on the server for browsers | 🔴 70% | 🔴 47% |
| `renderToString` for Node | 🟡 75% | 🔴 51% |
| Server Components, on the server for the edge | 🔴 74% | 🔴 53% |
| Server Components, on the server for Node | 🟡 81% | 🔴 59% |
| `scheduler` | 🔴 68% | 🔴 59% |
| Server Components, in the client for browsers | 🟡 82% | 🔴 65% |
| Server Components, in the client for the edge | 🟡 81% | 🔴 66% |
| Server Components, in the client for Node | 🟡 77% | 🔴 67% |
| `react-dom` | 🔴 67% | 🔴 72% |
| `react-dom/server` for Node | 🟢 92% | 🟡 79% |
| `react` | 🟢 93% | 🟡 83% |
| `react-dom/client` | 🟢 98% | 🟢 93% |

<!-- /coverage-files -->

🔴 is less than 75%, and 🟡 less than 90%. The servers for browsers and the edge are mostly the same code as the one for Node. But they're files of their own, and most of our checks only use the one for Node.

**That code runs doesn't mean that anything checks what it does.** A test can go through a line and not notice that it's wrong. So we also planted 100 mistakes in `react-dom/client`, chosen at random before we looked at any: a condition turned around, a part of one ignored, or a statement left out.

**Of the 89 mistakes that make a difference, our checks noticed 78, so about 9 in 10.** For the other 11, a test was missing. Now each has one.

- **Who noticed:** React's own tests and ours noticed 73 of them. Random apps noticed 5 more, for which no test failed. Now there's a test for each of those, too.
- **How sure that is:** with 89 mistakes, the real share is somewhere between 79 and 93%. The new tests are only for these 11, so there are more like them: about 1 in 10 mistakes still gets through.
- **The other 11 of the 100 make no difference** that we could find, for example a value that's only worked out twice.
- **What it doesn't say:** nothing about mistakes of another kind. The tests of libraries, Firefox and WebKit didn't run on them, so they may notice more.

**On the server it's fewer: about 8 in 10.** We did the same with `react-dom/server`. Of the 86 mistakes that make a difference, our checks noticed 68. The real share is somewhere between 69 and 86%.

- **Who noticed:** tests noticed 65, and random pages 3 more.
- **What the 18 others have in common:** 7 are about a page that was prerendered and is continued later, above all with an array inside of another one. 5 are about details of single elements, for example the `formTarget` of a button. Most of the rest are about what comes after something else failed or was stopped.
- **Now:** 17 of the 18 have a test, and so do the 3 that only random pages noticed. The last one only changes a name in the stack of an error. Random pages can also compare every byte now, which notices 5 of the 18. That's only for two builds that should write the same. One more shows up in more pages that are continued.
- **What it doesn't say:** random pages ran with the file for Node. The one for browsers was too slow for that.

Of the 1,169 tests that this branch added, we checked whether each can fail, by undoing the change it's for or by breaking the code on purpose, and for a few only by reading. Two couldn't and are repaired, and one we couldn't check. That says that a test can fail, not how many mistakes the tests would find.

This is which checks reach `react-dom/client`:

<!-- coverage-checks -->

| Of 1,893 functions and 9,205 branches | Functions | Branches | Branches that only these reach |
| --- | --- | --- | --- |
| Benchmarks | 72% | 57% | 2 |
| The tests of libraries | 81% | 67% | 33 |
| Random apps | 78% | 71% | 24 |
| Checks in Firefox | 86% | 74% | 0 |
| Checks in Chromium | 86% | 75% | 0 |
| Checks in WebKit | 86% | 75% | 0 |
| Random pages from a server, also hydrated | 86% | 76% | 24 |
| React’s own tests, with ours | 97% | 91% | 594 |
| **All of them** | 98% | 93% |  |
| All without React’s own tests | 93% | 87% |  |

<!-- /coverage-checks -->

<!-- coverage-version -->

These numbers are from [ce0c1b17f5](https://github.com/sebmck/react/commit/ce0c1b17f5161fece21d6defe43bcd7bab19b82e), in the stable channel. Of `react-dom/client`, nothing reaches 39 functions and 626 branches.

<!-- /coverage-version -->

- **What nothing reaches:** the largest groups are `root.unstable_scheduleHydration`, stylesheets that change or are hidden, images that a view transition waits for, `xlink` attributes in SVG, and errors that shouldn't happen.
- **How it's counted:** we change a build so that each function and each branch writes down that it ran, and run the checks with it. Branches are each `if`, `else`, `?:`, `&&`, `||`, `??`, `case` and `catch`, and an `if` without `else` counts both ways. It's the production build before Closure makes it smaller, so that functions still have their names. What isn't in the shipped file doesn't count. A few branches can't be told apart between development and production. If only a test for development reached one of those, it counts as never reached.
- **A page that's used for long:** we clicked, typed and moved around at random in an app for 17 minutes, four times, with release a225940c1c next to React today. After each of the 44,500 steps, both pages were the same. Nothing leaked: memory settles after the first quarter in both, and event listeners don't add up. Ours needs about 0.5 MB more all along, 5.7 MB instead of 5.2. That was in Chrome.
- **What isn't in here:** the experimental channel, code that only development has, React Native, and real Safari.
- **Do it again:** `yarn coverage /tmp/coverage` in `fixtures/update-bench` makes these tables.

### Which features are used

This counts in how many tests, random apps and pages each feature is used. **These have a gap somewhere,** with the largest first:

<!-- coverage-gaps -->

|  | React’s tests | Libraries’ tests | Random apps and pages | Pages in Chromium, Firefox, WebKit | Benchmarks |
| --- | --- | --- | --- | --- | --- |
| The compiler’s cache | 3 | 🔴 0 | 🔴 0 | 🔴 0 | 🔴 0 |
| `useDebugValue` | 9 | 10,132 | 🔴 0 | 🔴 0 | 🔴 0 |
| Custom elements | 69 | 🔴 0 | 1,254 | 21, 20, 21 | 🔴 0 |
| Events before hydrating | 2 | 🔴 0 | 527 | 29, 7, 38 | 🔴 0 |
| `useImperativeHandle` | 6 | 11,821 | 1,292 | 27, 22, 27 | 🔴 0 |
| `useInsertionEffect` | 22 | 22,223 | 6,644 | 400, 367, 400 | 🔴 0 |
| `forwardRef` | 55 | 23,537 | 1,017 | 20, 15, 20 | 🔴 0 |
| `SuspenseList` | 91 | 🔴 0 | 688 | 39, 33, 39 | 1 |
| `useFormStatus` | 19 | 🔴 0 | 2,369 | 80, 67, 80 | 1 |
| View transitions | 76 | 11 | 1,055 | 52, 48, 52 | 🔴 0 |
| `textarea` | 92 | 180 | 1,842 | 33, 43, 33 | 🔴 0 |
| `preload` and `preinit` | 29 | 9 | 712 | 23, 21, 23 | 🔴 0 |
| Typing with an IME | 15 | 39 | 675 | 23, 25, 23 | 🔴 0 |
| HTML that doesn’t match | 395 | 4 | 1,345 | 264, 88, 112 | 🔴 0 |
| `useEffectEvent` | 3 | 10 | 255 | 6, 4, 6 | 1 |

<!-- /coverage-gaps -->

<details><summary>The other features, which every kind of check uses</summary>

<!-- coverage-features -->

|  | React’s tests | Libraries’ tests | Random apps and pages | Pages in Chromium, Firefox, WebKit | Benchmarks |
| --- | --- | --- | --- | --- | --- |
| Error boundaries | 69 | 212 | 2,071 | 35, 33, 35 | 1 |
| `Profiler` | 12 | 812 | 949 | 21, 18, 21 | 1 |
| `StrictMode` | 65 | 16,553 | 543 | 52, 45, 52 | 1 |
| Refs of fragments | 118 | 1 | 929 | 24, 22, 24 | 1 |
| `Context.Consumer` | 34 | 43 | 1,278 | 48, 39, 48 | 1 |
| `useDeferredValue` | 17 | 128 | 2,712 | 50, 42, 50 | 1 |
| Async actions | 110 | 12 | 2,138 | 72, 65, 72 | 1 |
| `useOptimistic` | 23 | 767 | 2,352 | 81, 68, 81 | 1 |
| `useActionState` | 42 | 29 | 2,482 | 80, 66, 80 | 1 |
| Forms with actions | 49 | 156 | 2,432 | 75, 68, 75 | 1 |
| Forms that reset | 43 | 29 | 2,360 | 75, 66, 75 | 1 |
| `dangerouslySetInnerHTML` | 58 | 93 | 1,226 | 56, 46, 56 | 1 |
| Stylesheets and scripts | 35 | 34 | 1,269 | 32, 35, 32 | 1 |
| `<html>`, `<head>` and `<body>` | 77 | 1 | 2,670 | 4, 10, 4 | 1 |
| `useTransition` | 50 | 48 | 673 | 7, 4, 7 | 2 |
| Mouse enters or leaves | 58 | 5,607 | 1,478 | 171, 126, 169 | 2 |
| `useRef` | 149 | 29,456 | 3,675 | 407, 370, 407 | 5 |
| Refs | 633 | 24,646 | 8,709 | 407, 370, 407 | 6 |
| `lazy` | 66 | 28 | 1,664 | 58, 46, 58 | 7 |
| `Activity` | 132 | 44 | 6,444 | 89, 75, 89 | 7 |
| Portals | 88 | 8,019 | 4,824 | 82, 65, 81 | 8 |
| Suspense that hydrates | 202 | 12 | 1,797 | 369, 331, 367 | 11 |
| A fallback that shows | 168 | 609 | 4,305 | 83, 89, 83 | 12 |
| `hydrateRoot` | 1,129 | 116 | 1,874 | 371, 366, 371 | 15 |
| `useReducer` | 23 | 12,655 | 1,113 | 16, 11, 16 | 23 |
| `useCallback` | 17 | 28,776 | 7,673 | 354, 324, 354 | 27 |
| `select` | 123 | 357 | 1,464 | 34, 24, 34 | 19 |
| `style` | 97 | 18,328 | 951 | 25, 17, 24 | 21 |
| `onSelect` | 62 | 10,596 | 2,114 | 210, 162, 176 | 22 |
| `useId` | 32 | 19,256 | 4,883 | 400, 367, 400 | 23 |
| `use` with a promise | 315 | 672 | 8,127 | 461, 403, 461 | 27 |
| `useMemo` | 136 | 29,183 | 3,770 | 87, 74, 87 | 28 |
| `onChange` | 153 | 2,690 | 1,995 | 176, 120, 174 | 30 |
| `useSyncExternalStore` | 87 | 18,549 | 4,611 | 58, 48, 58 | 31 |
| Class components | 687 | 3,291 | 10,626 | 400, 367, 400 | 33 |
| `useContext` | 123 | 28,538 | 7,814 | 391, 358, 391 | 33 |
| Transitions | 500 | 806 | 12,201 | 590, 585, 590 | 33 |
| `Suspense` | 421 | 2,917 | 10,140 | 469, 423, 467 | 44 |
| `useEffect` | 201 | 28,484 | 11,032 | 655, 614, 655 | 49 |
| `input` | 364 | 11,233 | 5,678 | 444, 413, 444 | 52 |
| Any event | 982 | 17,206 | 5,814 | 781, 749, 770 | 54 |
| Fragments | 493 | 11,119 | 11,231 | 775, 703, 775 | 61 |
| `memo` | 242 | 5,824 | 10,484 | 399, 366, 399 | 68 |
| `useLayoutEffect` | 241 | 27,697 | 12,398 | 402, 369, 402 | 70 |
| Context providers | 194 | 26,158 | 8,225 | 392, 359, 392 | 71 |
| Elements that are removed | 1,188 | 31,964 | 14,089 | 420, 411, 419 | 73 |
| `useState` | 914 | 27,644 | 14,405 | 829, 758, 828 | 182 |

<!-- /coverage-features -->

</details>

- **What counts as a use:** a test, a random app or a page that renders something with it in the client.
- **In browsers, 100 of the random apps have everything.** Until now, theirs had no `Suspense` that waits, no error boundaries and none of the newer hooks.
- **No random app had some of these before:** `forwardRef`, `Profiler`, a ref on a fragment, a custom element, `style`, `preload` or an IME. 1,000 random apps with them do the same as with React today, except for what's different on purpose: React today overwrites a field while someone writes in it with an IME.
- **`useDebugValue` does nothing in production,** and random apps only run that here.
- **Code that breaks React's rules** isn't in the table either, and it was our largest gap. No random app changed an array in place, so we didn't notice that all of our releases before e3aeae89e4 got it wrong. Now, searches for that and for apps written like older ones run for each release.
- **What isn't in the table:** the server and Server Components, see the files above. DevTools and the experimental channel have checks of their own, which aren't counted here. View transitions have 13 more pages for that channel.
- **Safari:** nothing. WebKit from Playwright is close to it, but it isn't Safari.

<!-- graphs -->

Everything that we time is here, whether it’s faster or slower than React today. Nobody picks what to show. What’s in neither of the first two is about the same, or the runs are too far apart to say.

## What’s slower

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/slower-dark.png">
  <img alt="Everything we time that’s slower than React today" src="branch-graphs/slower-light.png">
</picture>

## What’s faster

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/faster-dark.png">
  <img alt="Everything we time that’s faster than React today" src="branch-graphs/faster-light.png">
</picture>

## Small updates

A component with one element, in a page with nothing else. Its first 500 updates are apart from the later ones, because browsers only optimize code that runs often. In an app, most things only happen a few times.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/small-updates-dark.png">
  <img alt="Small updates: one element that changes" src="branch-graphs/small-updates-light.png">
</picture>

## Small changes and events

One small thing changes, again and again, after a warm-up. [The benchmark](fixtures/update-bench/small.js) is in this repository. What the page itself needs is taken off.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/small-changes-dark.png">
  <img alt="Small changes and events, after a warm-up" src="branch-graphs/small-changes-light.png">
</picture>

## An ordinary app

What someone waits for in an app with pages, forms, a table, a feed and a dialog. The page is slowed down 6 times, and it’s [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e), bundled like with Vite 8.

**The first click while a page opens and going to another page are slower than with React today.** The browser has more of our code to compile, and that happens the first time that something is used. This is until React is done, with the release before next to it:

| From React today to this branch | Slowed down 6 times | Full speed | The release before |
| --- | --- | --- | --- |
| First click while a page opens | ⚪ 87.3 → 97.0 ms | 🔴 20.0 → 21.7 ms | 12% and 12% slower |
| Go to another page | ⚪ 34.8 → 39.0 ms | ⚪ 5.45 → 5.84 ms | 13% and 11% slower |
| Go to another page, in a transition | ⚪ 40.6 → 46.2 ms | ⚪ 5.25 → 5.80 ms | 17% and 14% slower |
| Open a page from a server | ⚪ 87.8 → 92.4 ms | ⚪ 18.7 → 20.3 ms | 3% and 10% slower |
| Open a page | ⚪ 81.6 → 84.4 ms | ⚪ 19.7 → 20.5 ms | 4% and 3% slower |
| 6 parts of a page get their data | ⚪ 15.3 → 16.7 ms | ⚪ 1.98 → 2.11 ms | 4% and 11% slower |
| Open a dialog | ⚪ 6.69 → 6.99 ms | ⚪ 1.17 → 1.19 ms | 6% and 10% slower |
| Go back | ⚪ 25.7 → 22.3 ms | ⚪ 3.84 → 3.62 ms | 1% faster and 3% slower |
| Sort a table of 1,000 rows | ⚪ 88.3 → 84.2 ms | ⚪ 11.6 → 10.7 ms | 8% and 11% faster |
| Check a box in a table of 1,000 rows | 🟢 5.64 → 4.25 ms | 🟢 0.88 → 0.70 ms | 23% and 20% faster |
| Keep typing while a page opens, until it’s open | 🟢 5,150 → 368 ms | 🟢 53.1 → 45.2 ms | 17 times faster and 18% faster |

🔴 and 🟢 are only there if the difference is larger than the noise, and ⚪ is unclear or about the same. Each is the median of 9 runs in Chrome on a Mac that also did other things, so compare the two versions and not these times with others. In the last row, React today starts over with each key. How much longer going to another page takes [depends on the computer](BRANCH.md#known-gaps).

With webpack, we only have an older release: with a225940c1c, the first click took 10 to 11% longer until React was done.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/app-seen-dark.png">
  <img alt="An ordinary app on a slow processor: until people see it" src="branch-graphs/app-seen-light.png">
</picture>

The same app, but only until React is done:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/app-react-dark.png">
  <img alt="An ordinary app on a slow processor: React’s part" src="branch-graphs/app-react-light.png">
</picture>

The same app again on an Apple M5 Pro, as fast as it is:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/app-fast-dark.png">
  <img alt="The same app on a fast processor: until people see it" src="branch-graphs/app-fast-light.png">
</picture>

## Create, change and clear lists

What tables and feeds do, until React is done. The browser’s own layout isn’t in here, and it’s most of what someone waits for.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/list-operations-dark.png">
  <img alt="Create, change and clear lists" src="branch-graphs/list-operations-light.png">
</picture>

## Long lists and big pages

Thousands of rows or components, after a warm-up. That’s where this branch started, so it’s also where it’s best.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/lists-dark.png">
  <img alt="Long lists and big pages" src="branch-graphs/lists-light.png">
</picture>

## Memory and size

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/cost-dark.png">
  <img alt="Memory and size: this branch compared to React today" src="branch-graphs/cost-light.png">
</picture>

<!-- /graphs -->

## Real apps

Most of what's slower above takes microseconds, so we also measure seven whole apps: react-admin, antd, tldraw, Excalidraw, MUI's data grid with 1,000 orders, a long document in an editor made with Lexical, and [our own](fixtures/update-bench/src/realistic-app.js). They do 33 actions like typing, checking boxes and changing the theme. This is [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) in Chrome's engine on a server, with 21 rounds, bundled like with Vite 8.

**Most real apps are faster, but the first time that something happens, some are slower.** This is all actions of an app together, without opening it. The first number is until React is done, and the second until people see it. Less is faster:

| | The first time | The first time, slowed down 6 times | Later | Later, slowed down 6 times |
| --- | --- | --- | --- | --- |
| Lexical | 🟢 -9% and -7% | 🟢 -6% and -3% | 🟢 -5% and -13% | 🟢 -8% and -8% |
| tldraw | 🟢 -1% and -3% | 🟢 -5% and -5% | 🟢 -3% and -11% | 🟢 -7% and -7% |
| antd | 🟢 -1% and -5% | 🟢 -2% and -5% | 🟢 -5% and -7% | 🟢 -4% and -5% |
| react-admin | 🟢 -2% and -4% | 🟢 -2% and -1% | 🔴 +1% and +4% | 🟢 -2% and -1% |
| MUI's data grid | 🔴 0% and +4% | 🔴 +4% and +1% | 🟢 -2% and -3% | ⚪ +1% and 0% |
| Excalidraw | 🔴 +1% and +3% | 🔴 +5% and +4% | ⚪ +2% and -1% | 🔴 +1% and +1% |
| Our own | ⚪ +8% and -11% | 🔴 +6% and +3% | 🟢 -4% and -4% | 🔴 0% and +2% |

The colors only say which way both numbers go, not whether they're larger than the noise. Of the 292 numbers for single actions, 54 are clearly faster and 16 clearly slower. About 7 each would look like that by chance. These are the largest on both sides:

| Action | React today | This branch | Change |
| --- | --- | --- | --- |
| Lexical: make a text bold, later | 2.65 ms | 2.24 ms | 🟢 16% less |
| Our own: change the theme, later | 9.2 ms | 7.8 ms | 🟢 15% less |
| antd: change the theme, the first time, until it's seen | 227 ms | 197 ms | 🟢 13% less |
| tldraw: change the theme, later | 16.3 ms | 14.2 ms | 🟢 13% less |
| Data grid: next page and back, later, until it's seen | 53.6 ms | 47.8 ms | 🟢 11% less |
| react-admin: type, later, until it's seen | 7.4 ms | 9.2 ms | 🔴 24% more |
| Excalidraw: change the theme, the first time, slowed down, until it's seen | 192 ms | 227 ms | 🔴 18% more |
| Our own: change the theme, the first time, slowed down | 51.0 ms | 59.4 ms | 🔴 17% more |
| Our own: go to another page, the first time | 11.6 ms | 13.1 ms | 🔴 13% more |
| Data grid: select a cell, the first time, until it's seen | 20.8 ms | 22.9 ms | 🔴 10% more |
| tldraw: open it, until it's seen | 371 ms | 392 ms | 🔴 6% more |

- **Why the first time is slower:** the browser has to compile and optimize more of our functions, because we update in two ways. For the first cell in the data grid, it optimizes 19 of them instead of 11. The components run equally often.
- **Typing in react-admin** isn't more work for React. Single frames come 4 to 7 ms late, at the 8th or 9th letter, because Chrome's graphics process is busy. That happens with React today just as well.

**Memory and battery** are from an older release, [`dff0c46`](https://github.com/sebmck/react/commit/dff0c46727), and only for four of the apps:

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Memory that stays in antd and react-admin | 15 to 21 MB | 12 to 16 MB | 🟢 14 to 27% less |
| Memory that stays in tldraw | 13 to 14 MB | 11 to 12 MB | 🟢 11 to 12% less |
| Memory that stays in our own app | 3.3 to 3.9 MB | 3.4 to 3.9 MB | ⚪ 4% less to 6% more |
| Memory that opening needs, in all four | 2.6 to 42 MB | 2.3 to 37 MB | 🟢 10 to 16% less |
| Our own app: change the theme once, all threads | 16.6 ms | 11.3 ms | 🟢 32% less |
| antd: the first two letters, all threads | 32.4 ms | 37.4 ms | 🔴 15% more |

"All threads" is what the processor does in total, so it's about battery and not about waiting. The numbers in this table are older, from release dff0c46727. For antd's first letters, a [newer count](#the-apps-we-test) says 13% fewer instructions, but with everything on one thread. We haven't looked into the difference yet.

**About half of the memory that apps save comes from the format, not from React.** Our packages are ES modules. React today only has CommonJS, and for that, esbuild adds small functions to every file that imports React, over 16,000 in antd. With both as CommonJS, antd keeps 15% less, react-admin 10% and tldraw 4%. That was measured on Linux after 20 actions, and we haven't tried other bundlers.

<details>
<summary>What happens on servers and while developing</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/app-other-dark.png">
  <img alt="Rendering on a server, and developing" src="branch-graphs/app-other-light.png">
</picture>

</details>

## In each browser

This has all 53 of our small cases in three browsers, the slowest first: updates, clicks, keys, dialogs, rows, `Suspense` and `Activity`. They ran on a Mac with [release 63677c336f](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f). For many of them, the runs overlap too much to be sure:

| | Slower | Faster | Similar or unclear |
| --- | --- | --- | --- |
| Chromium 161, Chrome's engine | 🔴 6 | 🟢 42 | 5 |
| WebKit 27.2, Safari's engine | 🔴 2 | 🟢 19 | 32 |
| Firefox 159 | 🔴 7 | 🟢 34 | 12 |

**The first updates of a row next to content that waits are still the largest loss in Chrome's engine.** They take 1.4x as long there, and 1.3x in Firefox. **Firefox has the most losses:** hiding and showing an `Activity` takes 1.4x as long there, `Suspense` with new data 1.3x, and 40 nested components 1.2x. A click in a page with 200 rows and 4,000 rows with their own comparison were 1.2x before. Now the click's runs overlap, and the rows take 1.09x.

WebKit's clock only counts in half microseconds here, so its smallest numbers are rough: 1.0 against 0.5 µs shows as 2x.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/browsers-dark.png">
  <img alt="This branch compared to React today in Chrome’s engine, Safari’s engine and Firefox" src="branch-graphs/browsers-light.png">
</picture>

### The ordinary app in each browser

**In an ordinary app, more is slower than faster, in every browser.** Above all what happens for the first time: opening a page, the first click, going to another page and back. Only Firefox goes to another page faster. That's 1 to 3 ms on this fast Mac, so nobody sees a single one of them, but on a slow phone it's more. What we do about it is in [Status](BRANCH.md#slower-than-today-and-what-we-do-about-it).

"Until React is done" is when the change is in the page, and "until people see it" is after the browser has painted it:

| | Until React is done | | | Until people see it | | |
| --- | --- | --- | --- | --- | --- | --- |
| | Slower | Faster | Unclear | Slower | Faster | Unclear |
| Google Chrome 159 | 🔴 9 | 🟢 5 | 9 | 🔴 7 | 🟢 1 | 13 |
| WebKit 27.2, Safari's engine | 🔴 11 | 🟢 4 | 8 | 🔴 6 | 🟢 2 | 13 |
| Firefox 159 | 🔴 10 | 🟢 6 | 7 | 🔴 4 | 🟢 4 | 13 |

Each action runs in a new page, 9 times, bundled with Vite 8's bundler and with [release 2379473430](https://github.com/sebmck/react/releases/tag/one-update-path-2379473430). 🔴 and 🟢 are only there if at least 80% of the runs agree and the difference is larger than between two runs of React today. The slowest comes first:

| Milliseconds, React today → this branch | Google Chrome | Safari's engine | Firefox |
| --- | --- | --- | --- |
| Type while a page opens, longest wait | 🔴 2.38 → 3.27, 38% slower | ⚪ 5.10 → 6.32 | ⚪ 2.54 → 2.82 |
| Go back, in a transition | ⚪ 3.88 → 4.19 | 🔴 6.08 → 7.18, 18% slower | 🔴 8.86 → 11.0, 24% slower |
| 6 parts of a page get their data | ⚪ 1.91 → 2.03 | 🔴 2.32 → 2.80, 21% slower | 🔴 2.64 → 3.24, 23% slower |
| Go back | 🔴 3.66 → 4.29, 18% slower | 🔴 5.90 → 6.42, 9% slower | 🔴 9.04 → 10.9, 21% slower |
| First click while a page opens | 🔴 18.9 → 22.0, 16% slower | 🔴 23.9 → 27.3, 14% slower | ⚪ 38.6 → 52.4 |
| Go to another page, in a transition | 🔴 4.94 → 5.73, 16% slower | ⚪ 7.98 → 8.16 | 🟢 9.92 → 8.68, 13% faster |
| Open a page from the server | 🔴 18.5 → 21.3, 16% slower | 🔴 39.3 → 41.8, 7% slower | ⚪ 34.0 → 39.4 |
| Go to another page | 🔴 5.02 → 5.72, 14% slower | 🔴 7.56 → 8.08, 7% slower | 🟢 10.9 → 9.10, 16% faster |
| 20 live values change | ⚪ 0.19 → 0.21 | 🔴 0.28 → 0.30, 7% slower | 🔴 0.46 → 0.52, 13% slower |
| Open a dialog | ⚪ 0.97 → 1.07 | ⚪ 1.02 → 1.24 | 🔴 1.94 → 2.18, 12% slower |
| Load React | 🔴 7.57 → 8.49, 12% slower | 🔴 8.24 → 9.04, 10% slower | 🔴 10.4 → 11.7, 12% slower |
| Open a page | 🔴 18.8 → 21.1, 12% slower | 🔴 25.1 → 27.8, 11% slower | ⚪ 30.8 → 31.8 |
| Filter 1,000 items | 🔴 7.23 → 8.09, 12% slower | 🔴 20.8 → 21.7, 4% slower | ⚪ 14.0 → 12.8 |
| Close a dialog | ⚪ 0.37 → 0.41 | 🔴 0.68 → 0.76, 12% slower | 🔴 0.76 → 0.84, 11% slower |
| Type in a form | ⚪ 0.27 → 0.25 | ⚪ 0.50 → 0.40 | 🔴 0.60 → 0.66, 10% slower |
| Star something | ⚪ 0.38 → 0.39 | ⚪ 0.52 → 0.52 | 🔴 0.84 → 0.92, 10% slower |
| Load 50 more posts | ⚪ 1.48 → 1.49 | ⚪ 2.04 → 2.04 | 🔴 3.46 → 3.74, 8% slower |
| Type in a search field above 1,000 items | 🟢 0.63 → 0.58, 7% faster | ⚪ 1.04 → 1.04 | ⚪ 0.98 → 0.96 |
| Sort a table of 1,000 rows | 🟢 12.9 → 11.9, 8% faster | ⚪ 25.6 → 25.6 | 🟢 22.3 → 19.6, 12% faster |
| Change the theme | 🟢 0.98 → 0.89, 10% faster | 🟢 1.16 → 1.06, 9% faster | ⚪ 2.16 → 1.98 |
| Type while a page opens, until it is open | 🟢 52.4 → 46.0, 12% faster | 🟢 89.6 → 72.1, 19% faster | 🟢 104.9 → 93.2, 11% faster |
| Drag a card, each move | ⚪ 0.13 → 0.10 | 🟢 0.40 → 0.34, 15% faster | 🟢 0.52 → 0.46, 12% faster |
| Check a box in a table of 1,000 rows | 🟢 0.81 → 0.65, 19% faster | 🟢 1.28 → 1.02, 20% faster | 🟢 1.58 → 1.36, 14% faster |

<details>
<summary>The same, until people see it</summary>

| Milliseconds, React today → this branch | Google Chrome | Safari's engine | Firefox |
| --- | --- | --- | --- |
| Drag a card, each move | ⚪ 0.42 → 0.39 | 🔴 3.96 → 11.5, 191% slower | 🟢 4.36 → 3.88, 11% faster |
| Filter 1,000 items | ⚪ 15.1 → 15.5 | ⚪ 40.7 → 41.3 | 🔴 23.2 → 29.4, 27% slower |
| Go back | 🔴 10.4 → 11.3, 8% slower | ⚪ 20.3 → 20.9 | 🔴 18.6 → 22.8, 22% slower |
| First click while a page opens | 🔴 21.8 → 25.0, 15% slower | 🔴 39.2 → 42.7, 9% slower | ⚪ 41.2 → 56.4 |
| Type while a page opens, longest wait | 🔴 8.69 → 9.54, 10% slower | ⚪ 17.2 → 17.5 | ⚪ 8.82 → 9.16 |
| Go to another page | 🔴 8.24 → 8.96, 9% slower | 🔴 13.1 → 13.7, 4% slower | ⚪ 15.9 → 16.5 |
| Go to another page, in a transition | 🔴 9.96 → 10.8, 8% slower | ⚪ 14.3 → 14.2 | ⚪ 17.6 → 16.4 |
| Type in a search field above 1,000 items | 🔴 7.25 → 7.79, 7% slower | ⚪ 12.7 → 12.6 | 🟢 8.02 → 7.36, 8% faster |
| Go back, in a transition | ⚪ 11.9 → 11.9 | 🔴 21.1 → 22.6, 7% slower | ⚪ 21.7 → 29.2 |
| Open a page | 🔴 31.7 → 33.9, 7% slower | 🔴 56.8 → 58.7, 3% slower | 🟢 78.5 → 66.4, 16% faster |
| Load 50 more posts | ⚪ 4.43 → 4.50 | 🔴 9.14 → 9.72, 6% slower | ⚪ 8.36 → 8.26 |
| 20 live values change | ⚪ 0.96 → 0.95 | ⚪ 12.5 → 12.5 | 🔴 1.52 → 1.60, 5% slower |
| Open a dialog | ⚪ 1.96 → 2.03 | ⚪ 12.6 → 12.7 | 🔴 3.58 → 3.76, 5% slower |
| Type in a form | ⚪ 1.13 → 1.09 | 🟢 1.44 → 0.80, 44% faster | ⚪ 2.20 → 2.20 |
| Close a dialog | ⚪ 1.22 → 1.25 | ⚪ 12.3 → 12.1 | ⚪ 1.64 → 1.72 |
| Sort a table of 1,000 rows | ⚪ 76.0 → 75.2 | ⚪ 172.7 → 182.6 | ⚪ 80.6 → 74.4 |
| Change the theme | ⚪ 4.98 → 4.88 | ⚪ 12.6 → 12.3 | ⚪ 8.84 → 9.42 |
| Star something | ⚪ 1.48 → 1.44 | ⚪ 12.4 → 12.3 | ⚪ 1.90 → 1.92 |
| 6 parts of a page get their data | ⚪ 5.55 → 5.61 | ⚪ 15.3 → 14.8 | ⚪ 8.36 → 9.78 |
| Check a box in a table of 1,000 rows | ⚪ 4.32 → 4.23 | ⚪ 12.2 → 12.2 | ⚪ 3.22 → 2.92 |
| Type while a page opens, until it is open | 🟢 123.4 → 117.1, 5% faster | 🟢 231.1 → 213.8, 7% faster | 🟢 177.2 → 164.7, 7% faster |

In Safari's engine, painting often waits for the next frame, so many of these are about 12 ms, and dragging a card jumps between two frames.

</details>

**What's missing:** long lists in each browser, which are being measured now, the app on a slow processor in Firefox and WebKit, and Safari itself. We only measure its engine.

<details>
<summary>Each browser alone, with how far its runs are apart</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/chrome-dark.png">
  <img alt="Google Chrome: this branch compared to React today" src="branch-graphs/chrome-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/webkit-dark.png">
  <img alt="WebKit, Safari’s engine: this branch compared to React today" src="branch-graphs/webkit-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/firefox-dark.png">
  <img alt="Firefox: this branch compared to React today" src="branch-graphs/firefox-light.png">
</picture>

</details>

"Similar" and "Unclear" mean that the runs overlap too much to be sure.

<!-- numbers -->

<details>
<summary>All numbers in these graphs</summary>

**Small updates: one element that changes**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Render a parent again, first times. With flushSync, the first 500 times | 8.00 µs | 8.40 µs | ⚪ About the same |
| Set a state, first times. With setState, the first 500 times | 13.4 µs | 12.3 µs | 🟢 8% faster |
| Update in a transition, first times. startTransition, the first 500 times | 15.5 µs | 14.1 µs | 🟢 10% faster |
| Change a title in a whole document, first times. Like with Next.js, the first 500 times | 7.20 µs | 6.40 µs | 🟢 13% faster |
| Change a title, first times. With flushSync, the first 500 times | 7.40 µs | 6.55 µs | 🟢 13% faster |
| Change a text, first times. With flushSync, the first 500 times | 7.40 µs | 6.40 µs | 🟢 16% faster |
| Update in a transition, later. startTransition, after 40,000 times | 3.95 µs | 3.20 µs | 🟢 23% faster |
| Set a state, later. With setState, after 40,000 times | 3.80 µs | 3.05 µs | 🟢 25% faster |
| Render a parent again, later. With flushSync, after 40,000 times | 1.05 µs | 0.60 µs | 🟢 75% faster |
| Change a text, later. With flushSync, after 40,000 times | 0.90 µs | 0.50 µs | 🟢 80% faster |
| Change a title, later. With flushSync, after 40,000 times | 0.95 µs | 0.50 µs | 🟢 1.9x faster |
| Change a title in a whole document, later. Like with Next.js, after 40,000 times | 1.20 µs | 0.50 µs | 🟢 2.4x faster |

Measured on [`63677c3`](https://github.com/sebmck/react/commit/63677c336f).

**Small changes and events, after a warm-up**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Update a row while others wait, first times. Next to a Suspense boundary, the first 500 times | 36.4 µs | 52.4 µs | 🔴 44% slower |
| Move the last of 3 rows, first times. Each is a memo component, the first 500 times | 8.00 µs | 9.80 µs | 🔴 22% slower |
| Show other elements, first times. Like in a menu or a tab, the first 500 times | 10.0 µs | 11.6 µs | 🔴 16% slower |
| Suspense waits for new data. And then shows it | 9.40 µs | 10.4 µs | 🔴 11% slower |
| Hide and show an Activity. With a few elements | 1.45 µs | 1.60 µs | 🔴 10% slower |
| Swap two of 3 rows, first times. With keys, the first 500 times | 9.20 µs | 10.0 µs | 🔴 9% slower |
| Hide and show, and render hidden. With Activity | 4.60 µs | 4.80 µs | ⚪ About the same |
| Update 40 nested components, older JSX. With createElement, all get a new prop | 4.65 µs | 4.55 µs | 🟢 2% faster |
| Update 40 nested components. All get a new prop | 4.45 µs | 4.30 µs | ⚪ About the same |
| Run a form action. With one field | 16.9 µs | 15.8 µs | 🟢 7% faster |
| Press a key in a page with 200 rows. With a handler | 4.15 µs | 3.85 µs | ⚪ Unclear |
| Show another page, first times. Of the same app, the first 500 times | 41.8 µs | 37.6 µs | 🟢 11% faster |
| An effect sets state, first times. In the same component, the first 500 times | 17.6 µs | 15.8 µs | 🟢 11% faster |
| Press a key in a page with 20 rows. With a handler | 3.85 µs | 3.45 µs | 🟢 12% faster |
| Update a row while others wait. Next to a Suspense boundary | 18.6 µs | 16.5 µs | 🟢 12% faster |
| Update rows with own comparison. memo(Row, compare), 4,000 rows | 1.69 ms | 1.49 ms | 🟢 13% faster |
| Click in a page with 20 rows. With a handler | 7.15 µs | 6.25 µs | 🟢 14% faster |
| A child’s effect sets state, first times. And its parent renders too, the first 500 times | 18.1 µs | 15.8 µs | 🟢 15% faster |
| Remove and add a Suspense root. With one element | 3.95 µs | 3.40 µs | 🟢 16% faster |
| Scroll in a page with 100 rows. Nothing in it listens | 0.35 µs | 0.30 µs | ⚪ Unclear |
| Click in a page with 200 rows. With a handler | 7.05 µs | 5.95 µs | 🟢 18% faster |
| Choose another option. Of a select | 2.80 µs | 2.35 µs | 🟢 19% faster |
| Move the last of 3 rows. Each is a memo component | 1.45 µs | 1.20 µs | 🟢 21% faster |
| Open and close a dialog. While 100 rows change | 65.4 µs | 54.0 µs | 🟢 21% faster |
| Show another page. Of the same app | 25.8 µs | 19.8 µs | 🟢 30% faster |
| Show other elements. Like in a menu or a tab | 1.90 µs | 1.45 µs | 🟢 31% faster |
| An effect sets state. In the same component | 4.85 µs | 3.70 µs | 🟢 31% faster |
| Update 10 nested components. All get a new prop | 1.65 µs | 1.25 µs | 🟢 32% faster |
| Start a transition. With useTransition | 6.00 µs | 4.50 µs | 🟢 33% faster |
| A child’s effect sets state. And its parent renders too | 5.90 µs | 4.40 µs | 🟢 34% faster |
| Swap two of 40 rows. With keys | 15.5 µs | 11.4 µs | 🟢 36% faster |
| Swap two of 3 rows. With keys | 1.50 µs | 1.10 µs | 🟢 36% faster |
| Open and close a dialog over rows. 1,000 rows | 525 µs | 320 µs | 🟢 64% faster |
| Add or remove a row. 10 rows | 3.00 µs | 1.80 µs | 🟢 67% faster |
| Change a row in a portal. Like in a dialog | 1.40 µs | 0.80 µs | 🟢 75% faster |
| Update 1 row with own comparison. memo(Row, compare), 4,000 rows | 455 µs | 260 µs | 🟢 75% faster |
| Change the selection in a page with 100 rows. Nothing in it listens | 0.35 µs | 0.15 µs | 🟢 2.3x faster |
| Move the mouse in a page with 20 rows. With a handler | 15.3 µs | 5.45 µs | 🟢 2.8x faster |
| Move the mouse in a page with 200 rows. With a handler | 17.1 µs | 5.85 µs | 🟢 2.9x faster |
| An error in a transition. That was interrupted | 114 µs | 31.2 µs | 🟢 3.7x faster |
| Change an unread context. Above 100 rows | 2.55 µs | 0.60 µs | 🟢 4.3x faster |

Measured on [`63677c3`](https://github.com/sebmck/react/commit/63677c336f).

**An ordinary app on a slow processor: until people see it**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Go to another page. With 100 rows, not open before | 55.9 ms | 63.6 ms | ⚪ Unclear |
| Go to another page, in a transition. The old page works until then | 66.5 ms | 73.0 ms | ⚪ Unclear |
| Type in a search field. One letter, above a list of 1,000 | 21.1 ms | 23.1 ms | ⚪ Unclear |
| Click before React is ready. On a page from the server | 110 ms | 120 ms | 🔴 9% slower |
| Drag a card. Each time the pointer moves | 5.04 ms | 5.34 ms | ⚪ Unclear |
| Sort the table. 1,000 rows, by price or date | 559 ms | 586 ms | ⚪ About the same |
| Data arrives. 6 parts of a page show it | 30.8 ms | 32.1 ms | ⚪ About the same |
| Go back, in a transition. The first page is created again | 78.5 ms | 81.0 ms | ⚪ About the same |
| Open a page. 790 components that make 1,821 elements | 165 ms | 168 ms | ⚪ About the same |
| Open a dialog. With a form in it | 14.0 ms | 14.1 ms | ⚪ About the same |
| Filter 1,000 items. Until the list shows what matches | 104 ms | 104 ms | ⚪ About the same |
| Load 50 more posts. At the end of a feed | 28.8 ms | 28.7 ms | ⚪ About the same |
| Star something. The star and the count at the top | 9.84 ms | 9.72 ms | ⚪ About the same |
| Type in a form. One letter, in a form with 5 fields | 8.71 ms | 8.47 ms | ⚪ About the same |
| Switch to the dark theme. Nearly every component reads it | 34.5 ms | 33.5 ms | ⚪ About the same |
| Check a box in a table. 1,000 rows with 10 cells each | 36.2 ms | 34.7 ms | ⚪ About the same |
| Live prices. 20 prices change at once | 7.51 ms | 7.18 ms | ⚪ About the same |
| Close the dialog. And go back to the page | 8.70 ms | 8.28 ms | ⚪ Unclear |
| Go back. The first page is created again | 67.4 ms | 63.3 ms | ⚪ Unclear |
| Type while a big page opens. Longest wait until a letter shows | 46.3 ms | 32.8 ms | 🟢 41% faster |
| Open a big page while typing. 1,000 rows, a key every 110 ms | 5.56 s | 838 ms | 🟢 6.6x faster |

Measured on [`d14eb92`](https://github.com/sebmck/react/commit/d14eb92c8e).

**An ordinary app on a slow processor: React’s part**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Go to another page, in a transition. The old page works until then | 40.6 ms | 46.2 ms | ⚪ Unclear |
| Go to another page. With 100 rows, not open before | 34.8 ms | 39.0 ms | ⚪ Unclear |
| Click before React is ready. On a page from the server | 87.3 ms | 97.0 ms | 🔴 11% slower |
| Type in a search field. One letter, above a list of 1,000 | 4.14 ms | 4.53 ms | ⚪ Unclear |
| Data arrives. 6 parts of a page show it | 15.3 ms | 16.7 ms | ⚪ Unclear |
| Load React. The browser reads its file and runs it | 14.5 ms | 15.6 ms | ⚪ Unclear |
| Go back, in a transition. The first page is created again | 28.3 ms | 30.3 ms | ⚪ Unclear |
| Open a page that came from the server. It’s visible already. Until it works | 87.8 ms | 92.4 ms | ⚪ Unclear |
| Open a dialog. With a form in it | 6.69 ms | 6.99 ms | ⚪ About the same |
| Open a page. 790 components that make 1,821 elements | 81.6 ms | 84.4 ms | ⚪ About the same |
| Filter 1,000 items. Until the list shows what matches | 54.9 ms | 54.9 ms | ⚪ About the same |
| Type in a form. One letter, in a form with 5 fields | 1.80 ms | 1.77 ms | ⚪ About the same |
| Sort the table. 1,000 rows, by price or date | 88.3 ms | 84.2 ms | ⚪ About the same |
| Live prices. 20 prices change at once | 1.30 ms | 1.23 ms | ⚪ Unclear |
| Star something. The star and the count at the top | 2.63 ms | 2.41 ms | ⚪ Unclear |
| Type while a big page opens. Longest wait until a letter shows | 20.9 ms | 19.1 ms | ⚪ Unclear |
| Load 50 more posts. At the end of a feed | 9.59 ms | 8.70 ms | ⚪ Unclear |
| Close the dialog. And go back to the page | 2.50 ms | 2.21 ms | ⚪ Unclear |
| Switch to the dark theme. Nearly every component reads it | 6.76 ms | 5.93 ms | 🟢 14% faster |
| Go back. The first page is created again | 25.7 ms | 22.3 ms | 🟢 15% faster |
| Drag a card. Each time the pointer moves | 1.70 ms | 1.47 ms | 🟢 15% faster |
| Check a box in a table. 1,000 rows with 10 cells each | 5.64 ms | 4.25 ms | 🟢 33% faster |
| Open a big page while typing. 1,000 rows, a key every 110 ms | 5.15 s | 368 ms | 🟢 14x faster |

Measured on [`d14eb92`](https://github.com/sebmck/react/commit/d14eb92c8e).

**The same app on a fast processor: until people see it**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Click before React is ready, fast processor. On a page from the server | 23.1 ms | 25.0 ms | 🔴 9% slower |
| Type while a big page opens, fast processor. Longest wait until a letter shows | 9.00 ms | 9.71 ms | ⚪ Unclear |
| Type in a form, fast processor. One letter, in a form with 5 fields | 1.16 ms | 1.25 ms | ⚪ Unclear |
| Load 50 more posts, fast processor. At the end of a feed | 4.40 ms | 4.69 ms | ⚪ Unclear |
| Go to another page, in a transition, fast processor. The old page works until then | 12.2 ms | 12.9 ms | ⚪ Unclear |
| Data arrives, fast processor. 6 parts of a page show it | 6.11 ms | 6.43 ms | ⚪ Unclear |
| Go to another page, fast processor. With 100 rows, not open before | 8.83 ms | 9.28 ms | ⚪ Unclear |
| Close the dialog, fast processor. And go back to the page | 1.43 ms | 1.47 ms | ⚪ About the same |
| Open a page, fast processor. 790 components that make 1,821 elements | 33.3 ms | 33.9 ms | ⚪ About the same |
| Go back, in a transition, fast processor. The first page is created again | 12.6 ms | 12.7 ms | ⚪ About the same |
| Filter 1,000 items, fast processor. Until the list shows what matches | 16.1 ms | 16.3 ms | ⚪ About the same |
| Open a dialog, fast processor. With a form in it | 2.34 ms | 2.34 ms | ⚪ About the same |
| Sort the table, fast processor. 1,000 rows, by price or date | 70.1 ms | 69.9 ms | ⚪ About the same |
| Drag a card, fast processor. Each time the pointer moves | 0.69 ms | 0.68 ms | ⚪ About the same |
| Live prices, fast processor. 20 prices change at once | 1.11 ms | 1.09 ms | ⚪ About the same |
| Switch to the dark theme, fast processor. Nearly every component reads it | 4.63 ms | 4.54 ms | ⚪ About the same |
| Go back, fast processor. The first page is created again | 10.8 ms | 10.6 ms | ⚪ About the same |
| Type in a search field, fast processor. One letter, above a list of 1,000 | 7.66 ms | 7.44 ms | ⚪ About the same |
| Star something, fast processor. The star and the count at the top | 1.38 ms | 1.32 ms | ⚪ About the same |
| Open a big page while typing, fast processor. 1,000 rows, a key every 110 ms | 127 ms | 117 ms | ⚪ Unclear |
| Check a box in a table, fast processor. 1,000 rows with 10 cells each | 5.70 ms | 5.15 ms | 🟢 11% faster |

Measured on [`d14eb92`](https://github.com/sebmck/react/commit/d14eb92c8e).

**Create, change and clear lists**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Clear 10,000 rows. All of them | 11.1 ms | 8.00 ms | 🟢 39% faster |
| Clear 1,000 rows. All of them | 1.00 ms | 0.70 ms | 🟢 43% faster |
| Remove one of 1,000 rows. With keys | 0.30 ms | 0.20 ms | ⚪ Unclear |
| Create 1,000 rows. In an empty list | 1.70 ms | 1.10 ms | 🟢 55% faster |
| Replace 1,000 rows. All of them | 3.50 ms | 2.10 ms | 🟢 67% faster |
| Add 1,000 rows. To a list of 10,000 | 3.00 ms | 1.60 ms | 🟢 87% faster |
| Swap two of 1,000 rows. With keys | 1.90 ms | 1.00 ms | 🟢 90% faster |
| Reverse 1,000 rows. With keys | 2.00 ms | 1.00 ms | 🟢 2.0x faster |
| Render the parent of 10,000 rows. None of them changes | 1.40 ms | 0.60 ms | 🟢 2.3x faster |
| Create 10,000 rows. In an empty list | 88.7 ms | 8.50 ms | 🟢 10x faster |

Measured on [`0db9d4b`](https://github.com/sebmck/react/commit/0db9d4bd59).

**Long lists and big pages**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Update nested components. 100 chains, each 300 deep | 4.05 ms | 4.20 ms | ⚪ About the same |
| Mount 10,000 rows. After a warm-up | 10.9 ms | 11.3 ms | ⚪ About the same |
| Hydrate 10,000 rows. The first time in a page | 29.7 ms | 30.2 ms | ⚪ About the same |
| Type into 1 of 1,000 fields. All of them share their state | 0.75 ms | 0.70 ms | ⚪ Unclear |
| Update 10,000 components. Each one sets its own state | 3.70 ms | 3.35 ms | 🟢 10% faster |
| Change a context. 10,000 components read it | 3.25 ms | 2.80 ms | 🟢 16% faster |
| Update all 10,000 rows. Every row has new props | 5.40 ms | 4.60 ms | 🟢 17% faster |
| Update a store. 10,000 components read it | 4.10 ms | 3.40 ms | 🟢 21% faster |
| Switch pages. While another one still opens, no router | 179.7 ms | 105.3 ms | 🟢 71% faster |
| Update 100 places in a page. State that is 10 levels deep | 0.21 ms | 0.0900 ms | 🟢 2.3x faster |
| Remove 10,000 rows. After a warm-up | 4.20 ms | 1.20 ms | 🟢 3.5x faster |
| Update 100 of 4,000 rows. Each one sets its own state | 0.24 ms | 0.0500 ms | 🟢 4.8x faster |
| Open a page while someone types. Until it opens | 5.92 s | 0.97 s | 🟢 6.1x faster |
| Reverse a list. 10,000 rows with their own lists | 373.6 ms | 29.4 ms | 🟢 13x faster |
| Change a context for 1 reader. In a page with 2,000 rows | 0.13 ms | 0.0050 ms | 🟢 27x faster |
| Fill an empty list. 16,000 rows, script only | 308.0 ms | 6.40 ms | 🟢 48x faster |
| Update 1 row of 10,000. The other rows are memoized | 0.50 ms | 0.0010 ms | 🟢 500x faster |

Measured on [`d14eb92`](https://github.com/sebmck/react/commit/d14eb92c8e).

**Memory and size: this branch compared to React today**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| react-dom/client with hydrateRoot. The stable build in an app, minified and gzipped | 68.8 KB | 83.6 KB | 🔴 21% larger |
| react-dom/client with createRoot. The stable build in an app, minified and gzipped | 68.8 KB | 77.6 KB | 🔴 13% larger |
| Memory of an ordinary page. After 200 updates | 2.59 MB | 2.63 MB | ⚪ About the same |
| Memory after 10 interruptions. 10,000 rows | 21.4 MB | 19.4 MB | 🟢 9% less |
| Memory after an update. 10,000 rows | 21.1 MB | 12.3 MB | 🟢 42% less |

Measured on [`d14eb92`](https://github.com/sebmck/react/commit/d14eb92c8e).

</details>

<!-- /numbers -->

<!-- floor -->

## How far from the floor

Two versions of React only show which one is faster, and not how much is left. So we wrote by hand the least that has to happen: call the app's own components once, and make exactly the same changes to the page, without React. We call that the floor.

This is how much longer this branch takes than that, worst first. Each cell has the times by hand → this branch, and React today in parentheses:

| | Chromium | Firefox | Safari's engine |
| --- | --- | --- | --- |
| 40 nested components, after many updates | 🔴 **11x**: 0.9 → 10.3 µs (🟢 10.8) | 🔴 **12x**: 1.89 → 22.6 µs (🔴 20.5) | 🔴 **6.3x**: 1.5 → 9.5 µs (🔴 8) |
| One element, its first 500 updates | 🔴 **7.4x**: 2.6 → 19.3 µs (⚪ 21.5) | 🔴 **11x**: 2.95 → 33.2 µs (🟢 45.5) | 🔴 **5.0x**: 6 → 30 µs (🟢 44) |
| First click while a page opens | 🔴 **3.8x**: 16.3 → 61.2 ms (🔴 51.2) | 🔴 **4.6x**: 26.4 → 121 ms (🔴 99.7) | 🔴 **4.7x**: 16.6 → 78.1 ms (⚪ 73.1) |
| One element, after many updates | 🔴 **2.6x**: 0.6 → 1.55 µs (🟢 2.5) | 🔴 **3.6x**: 1.04 → 3.71 µs (🟢 4.82) | 🔴 **2.0x**: 1 → 2 µs (🟢 3) |
| Create 1,000 rows, until React is done | 🔴 **1.8x**: 2.6 → 4.8 ms (🟢 6.2) | 🔴 **2.2x**: 7.08 → 15.7 ms (🟢 23) | 🔴 **1.8x**: 6 → 11 ms (⚪ 12) |
| Create 1,000 rows, until the page is laid out | 🔴 **1.1x**: 25.3 → 28.7 ms (⚪ 29.2) | 🔴 **1.1x**: 39.9 → 44.6 ms (🟢 56.3) | 🔴 **1.1x**: 54 → 59 ms (⚪ 62) |

The mark in front is about the floor. The one in the parentheses is about React today: 🟢 this branch is faster, 🔴 it's slower, and ⚪ is unclear, because fewer than 80% of the runs agree.

This is what the time goes into, with the case that people notice most on top. "Slower" at the right is this branch against the floor, not against React today:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/floor-parts-dark.png">
  <img alt="Four cases, by hand, with React today and with this branch, split into React, the app, compiling, waiting and the browser" src="branch-graphs/floor-parts-light.png">
</picture>

**What the floor is, and what it isn't**

- **It does the same.** It runs in the same benchmarks as both versions of React, and they check that the page ends up the same.
- **Nobody can reach it.** It knows in advance what will change. React has to find that out, and has to be able to stop, go on, and handle errors.
- **40 nested components are flattering.** By hand, it's a loop that only ever calls one component, and browsers make that much faster than anything that has to work for all components. So that line looks worse than it is.
- **For the first click, it still calls 762 components once,** because each could have read something else than on the server. It leaves out the 40 of the comments, which React also only starts after the click.

### Where the first click goes

From adding the script to the page until the click has changed it, in Chromium and with Vite 8's bundler. It has about 1,800 elements and comes from a server:

| | By hand | This branch | React today | |
| --- | --- | --- | --- | --- |
| Run code, React's and the app's | 4.2 ms | 24.8 ms | 20.6 ms | 🔴 +4.3 ms |
| Wait for the script, which another thread reads | 6.2 ms | 24.0 ms | 20.0 ms | 🔴 +4.0 ms |
| Compile functions when they're called | 3.0 ms | 19.7 ms | 14.5 ms | 🔴 +5.2 ms |
| Collect garbage | 0.0 ms | 1.7 ms | 1.8 ms | ⚪ -0.1 ms |
| Make code faster that runs often | 0.3 ms | 1.8 ms | 1.6 ms | ⚪ +0.1 ms |
| **All of it** | **14.7 ms** | **74.7 ms** | **60.1 ms** | **🔴 +14.6 ms** |
| Functions that are compiled | 111 | 557 | 367 | 🔴 +190 |

Each line is a median of its own, so they don't add up exactly. Recording also makes everything slower, so these times are longer than in the table above. **Compiling is about 35% of our extra time.** We call 190 more functions.

**Which features those functions belong to,** with how many are compiled until the click is handled, and how long the browser needs for that:

**These are the most that a feature costs here, and not what an app would save without it.** Where the older parts take less than in React today, the new ones do their work. With one of those gone, that work would come back.

| | This branch | React today | |
| --- | --- | --- | --- |
| Updates without fibers | 48, 2.4 ms | – | 🔴 +2.4 ms |
| Elements without fibers | 16, 0.6 ms | – | 🔴 +0.6 ms |
| Hydration | 44, 1.4 ms | 19, 0.9 ms | 🔴 +0.5 ms |
| Scheduling and the render loop | 65, 2.5 ms | 48, 2.2 ms | 🔴 +0.4 ms |
| One tree instead of two | 12, 0.3 ms | – | 🔴 +0.3 ms |
| Rendering components early | 8, 0.3 ms | – | 🔴 +0.3 ms |
| Pausing a render and going on later | 9, 0.2 ms | – | 🔴 +0.2 ms |
| Fields of forms | 15, 0.4 ms | 5, 0.2 ms | 🔴 +0.2 ms |
| Entry points, elements and the rest | 36, 0.8 ms | 31, 0.6 ms | 🔴 +0.2 ms |
| What the page changed itself | 5, 0.1 ms | – | 🔴 +0.1 ms |
| Suspense, Activity and lazy | 17, 0.5 ms | 15, 0.5 ms | ⚪ About the same |
| Context | 11, 0.2 ms | 7, 0.3 ms | 🟢 -0.1 ms |
| Events | 37, 1.3 ms | 29, 1.4 ms | 🟢 -0.1 ms |
| Comparing children | 10, 0.6 ms | 14, 0.8 ms | 🟢 -0.2 ms |
| Properties and nodes of the page | 44, 1.4 ms | 27, 1.6 ms | 🟢 -0.2 ms |
| Class components | 12, 0.5 ms | 10, 0.8 ms | 🟢 -0.2 ms |
| Committing | 26, 1.4 ms | 18, 1.6 ms | 🟢 -0.3 ms |
| Rendering | 39, 1.7 ms | 30, 2.0 ms | 🟢 -0.4 ms |
| Hooks | 34, 0.9 ms | 44, 1.4 ms | 🟢 -0.5 ms |
| **All of React** | 488, 17.6 ms | 297, 14.4 ms | 🔴 +3.2 ms |

This only has what the browser says about each function. The work around that isn't in it, so it's less than in the table above. A function counts once, for the feature whose file it's in, also if others call it. What a feature costs to download isn't in here, and neither is reading the code of functions that never run.

<details>
<summary>The four cases as flame graphs, compared with React today</summary>

The first row is what kind of work it is, and the second which function it was for. Red takes longer than with React today, and blue less. Striped functions only exist in this branch, and that's most of them, because they have other names. So look at the first row first.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/floor-first-click-dark.png">
  <img alt="Flame graph: The first click while a page opens, Chromium. This branch takes 1.19 times as long as React today" src="branch-graphs/floor-first-click-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/floor-40-nested-firefox-dark.png">
  <img alt="Flame graph: Updating 40 nested components 1,000 times, Firefox. This branch takes 1.11 times as long as React today" src="branch-graphs/floor-40-nested-firefox-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/floor-one-element-dark.png">
  <img alt="Flame graph: Changing one element 1,000 times, Chromium. This branch is 1.61 times as fast as React today" src="branch-graphs/floor-one-element-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/floor-1000-rows-dark.png">
  <img alt="Flame graph: Creating 1,000 rows, Chromium, with the layout. No clear difference to React today" src="branch-graphs/floor-1000-rows-light.png">
</picture>

</details>

**How it's measured:** with release 21, commit [`2379473`](https://github.com/sebmck/react/commit/2379473430), on Linux and not on the Mac that the other graphs are from. Each time is the median of 15 runs, and of 30 for the first click. In the pictures, the length is that time, and how it's split comes from a profile. "Many updates" is after 40,000. Safari itself isn't measured, only its engine, and its clock only has whole milliseconds. `floor-report.js` writes this section, see [the README](fixtures/update-bench/README.md#how-far-it-is-from-the-floor).

<!-- /floor -->

## Does the larger bundle matter?

**Yes, a little, each time someone opens an app for the first time. In most apps, faster updates don't make up for it.** This is how much later a page can be used than with React today, bundled with Vite 8's bundler, in Chrome's engine on a server, with 95% ranges:

| App | 100 Mbit/s | 1.6 Mbit/s, like slow 4G | After 100 clicks and keys, on slow 4G |
| --- | --- | --- | --- |
| Our app, a small page | 🔴 6 ms (5 to 12) | 🔴 77 ms (69 to 86) | 🔴 97 ms behind (59 to 119) |
| Our app, an ordinary page | 🔴 20 ms (8 to 31) | 🔴 76 ms (64 to 108) | 🔴 106 ms behind (77 to 170) |
| The same page, from a server | ⚪ 7 ms | 🔴 78 ms (70 to 90) | 🔴 129 ms behind (71 to 229) |
| tldraw | 🔴 79 ms (17 to 93) | 🔴 73 ms (51 to 93) | 🔴 75 ms behind (47 to 97) |
| react-admin | ⚪ 25 ms | 🔴 62 ms (44 to 93) | ⚪ Between 459 ms ahead and 122 behind |
| antd | 🔴 23 ms (8 to 38) | 🔴 51 ms (32 to 78) | ⚪ Between 466 ms ahead and 106 behind |

- **Can someone notice it?** On a fast connection it's about one frame, so mostly not. On a slow one it's 3 to 5 frames, for pages that take 0.7 to 3.4 seconds to open.
- **Pages from a server show just as early.** Only the moment when they react to clicks comes later.
- **Why larger apps may catch up:** 100 clicks and keys take 5% less processor time in react-admin and 6% less in antd, and that's certain. The time that someone waits varies too much from run to run to show it. In tldraw and our own app, both versions need about the same.
- **So size decides, not speed.** Each KB that we take off helps every first visit.
- **What reading more code costs,** measured from both sides with release 24 on our server: we added code that never runs to React today, and took code out of ours. In Firefox, 5,000 tokens more, like names, numbers and brackets, make a page open about 1.6 ms later (0.8 to 2.3), and that explains most of what we lose there: with 23,000 more tokens, as many as we have, React today opened a page as late as ours. In Chrome's engine, the number of functions counts too, even if they never run. Of the 4.1 ms that we lose there, about half comes from the larger amount of code and most of the rest from having 475 more functions: 10,000 tokens more cost about 0.8 ms, and 100 more functions 0.3 to 0.5. We measured each of the two alone, not a version without both. The first click while a page opens loses about 1.5 ms more, for a reason that we don't know yet. We're trying a build that joins functions that rarely run. In Safari's engine, it wasn't the reason for the largest loss, a page from a server. That was a repaint, and it's fixed.
- **How it was measured:** release a225940c1c, 15 runs of each. A second copy of React today shows the noise. For tldraw on the fast connection, that copy was 34 ms off, so don't trust that number much.
- **What's still missing:** slower processors, Firefox and Safari's engine.

**For people who come back, it makes no difference that we could measure.** If the browser has the script in its cache, content showed between 1 ms sooner and 5 ms later in the same four apps, and a second copy of React today was up to 6 ms off. In react-admin, the runs vary so much that up to 43 ms are possible. That was release a225940c1c, 12 runs of each, in Chromium on a fast processor.

### Does pausing help when someone doesn't wait?

**Once in seven situations, and two others got slower.** The code for pausing a render and going on later is 3.9 KB, so we looked for situations where someone acts while React still works. In our trial, a render was really interrupted in 6 of 22 of them. These are the seven that we timed, with [release e3aeae89e4](https://github.com/sebmck/react/releases/tag/one-update-path-e3aeae89e4), 15 runs of each in Chromium. "Slow" is a processor that's slowed down 4 times:

| Situation | React today | This branch |
| --- | --- | --- |
| Type over a list of 1,000 products, the slowest letter, slow | 191 ms | 🟢 52 ms sooner (14 to 83) |
| Check a box 50 ms after a page from a server shows, slow | 68 ms | 🔴 30 ms later (16 to 45) |
| Click a link 60 ms after a letter over 1,000 products, until the new page shows, slow | 639 ms | 🔴 44 ms later (7 to 57) |
| Check a box 400 ms after a page from a server shows, slow | 40 ms | ⚪ 6 ms later, and a second copy of React today was too |
| Type on an ordinary page, the slowest letter | 21 ms | ⚪ About the same |
| Switch the theme while another page opens, until that page shows | 200 ms | ⚪ About the same |
| The same, until the theme changes | 40 ms | ⚪ Unclear |

- **Who gains from it:** people who type over a long list on a slow device. If nobody interrupts a render, pausing never runs: not once in 100 calm clicks and keys in our app, react-admin, antd and tldraw.
- **What we do about the two losses:** we're looking for their causes. The box is probably the first click while a page still starts, and [a fix for that](BRANCH.md#slower-than-today-and-what-we-do-about-it) comes with the next batch.
- **What this can't say:** we compared whole versions, so other changes can be behind each of these numbers.

## What the extra size buys

**Where it is.** This is a small app with `createRoot`, bundled with esbuild and gzipped, with release 3e6c119b69. Gzip makes everything smaller together, so each part gets its share by its length:

| Part of React | React today | This branch | Difference | |
| --- | --- | --- | --- | --- |
| Updates without fibers | 1.0 KB | 9.0 KB | 🔴 +7.9 KB | Only what changed is compared and updated |
| Scheduling and the render loop | 9.1 KB | 14.0 KB | 🔴 +4.8 KB | Also goes on after a pause, and has a short way for the update of one component |
| Pausing renders | 0 | 3.9 KB | 🔴 +3.9 KB | An interrupted render goes on later instead of starting over |
| Elements without fibers | 0 | 1.4 KB | 🔴 +1.4 KB | Plain elements need less memory. [Gone since](BRANCH.md#-lessons-and-dead-ends) |
| One tree instead of two | 0.8 KB | 1.3 KB | 🔴 +0.4 KB | Each component has one permanent fiber |
| Events, forms and properties | 19.6 KB | 19.3 KB | 🟢 -0.3 KB | With all the fixes for forms |
| React, the scheduler and shared code | 2.8 KB | 1.7 KB | 🟢 -1.0 KB | Bundlers leave out more of what an app doesn't use |
| Hooks and state | 6.4 KB | 4.4 KB | 🟢 -2.0 KB | One way for mounting and updating, instead of two |
| Hydration | 2.5 KB | 0.1 KB | 🟢 -2.4 KB | Only apps that hydrate load it |
| The rest of the core | 26.8 KB | 23.1 KB | 🟢 -3.7 KB | |
| **All of it** | **69.1 KB** | **78.1 KB** | **🔴 +9.0 KB** | |

**It didn't grow because of leftovers.** We left out one condition, branch, call or statement of the core at a time, 8,437 in all, and random apps looked for a difference. The largest one that nobody missed is 138 bytes, and it's there for speed. So React only gets clearly smaller if a feature goes.

**What each part is worth.** An app that uses `hydrateRoot` is about 12 KB larger than with React today. We took out one part after the other and built it again, to see what each costs and what gets slower without it. "Work" is the number of instructions, not time. The parts share code, so they don't add up exactly.

| Part | Size | Without it |
| --- | --- | --- |
| **Updates without fibers.** Most updates change the page directly, without copying React's internal tree first | 5.3 KB | 25 to 48% more work if all rows of a list update. In a realistic app, 9% more to change the theme, and 3% to type |
| **Paused renders.** A render that's interrupted continues later | 4.5 KB | A page doesn't open until someone stops typing, 5.9 s instead of 1.0 |
| **Plain elements.** Elements with only elements and text in them get no fibers. [Gone since](BRANCH.md#-lessons-and-dead-ends), because it was worth the least | 2.0 KB | 10,000 rows need 11.6 MB instead of 8.8. In an ordinary app, it makes no clear difference |
| **Comparing children where they are,** and leaving out those that have nothing to do | 1.0 KB | 10 to 60% more work for nearly all rows |
| **Actions that don't wait for each other** | 1.1 KB | A fast one waits for the slowest |
| **Pages that a translator changed** | 0.8 KB | React throws, or shows old text |
| **What someone typed before hydration,** and what the browser filled in again | 0.4 KB | The app never hears about it |
| **HTML that still arrives** while the page hydrates | 0.4 KB | React renders that part again |
| **Custom elements that are defined later** | 0.4 KB | They don't get their properties |
| **About 100 other fixes and small features** | under 0.3 KB each | |

Without the first three, an app would be 0.7 KB larger than with React today. So all fixes together cost about as much as our simplifications saved. We also took out every part that looked unnecessary. Each one that isn't a fix saves work somewhere, or our measurements didn't cover it. One design for the first two parts could save 1 to 1.5 KB, but large pages would open much later if something keeps interrupting them, so we don't build it.

## How to measure it yourself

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

| | |
| --- | --- |
| Processor | Apple M5 Pro, 15 cores (5 super, 10 performance) |
| Memory | 48 GB |
| System | macOS 26.7.3, on AC power, without low power mode |
| Node | 26.15.1 |
| Browser | Chromium 161.0.8219.4, from Playwright 1.66.1, without a window. The small cases for each browser are from the same Chromium, Firefox 159 and WebKit 27.2. The ordinary app's are from Google Chrome 159 |

Every time in [Status](BRANCH.md#-status) can be repeated: `yarn updates` has the updates, reversing, mounting and removing, `yarn interruptions` opening and switching pages, `yarn lists` filling a list, and `yarn hydration` hydrating.

`yarn lists` also checks that nothing grows faster than the tree. Run it after each change to how children are compared, added or removed. It exits with 1 if four times as many elements take more than eight times as long.

### The apps we test

Our own benchmarks only have the kinds of components that we thought of. So we also compare builds in apps made with popular libraries, which have thousands of components with `forwardRef`, contexts and effects:

| App | What's in it | What we do in it |
| --- | --- | --- |
| [react-admin](fixtures/update-bench/src/library-apps/react-admin.js) 5.15.9, which uses MUI | An admin page with a list of 200 people, filters, and a form to edit one | Check one box or all, change the theme, go to the form and back |
| [antd](fixtures/update-bench/src/library-apps/antd.js) 5.29.3 | A menu, some numbers, a table of 60 people, a form and cards | Type in the search field, check a box, change the theme, go to another page |
| [tldraw](fixtures/update-bench/src/library-apps/tldraw.js) 3.15.6 | A drawing with 60 shapes | Choose a tool, select everything, move a shape, change the theme |
| [Our own](fixtures/update-bench/src/realistic-app.js) | An online shop's tasks, orders and news. Its ordinary page has 790 components and about 1,800 elements, more than 9 out of 10 websites | Type, check boxes, change the theme, go to another page. It also has a list of 1,000 products, a table of 1,000 orders, a feed, and 100 parts that load their own data |

This is how many more or fewer instructions an action takes than with React today, with [release 3e6c119b69](https://github.com/sebmck/react/releases/tag/one-update-path-3e6c119b69). "The first times" is the first 80 in a new browser, added up. "After many times" is what one takes after 320, because V8 isn't done before that. It's all of the page's work, not only React's:

| | The first times | After many times |
| --- | --- | --- |
| Our own: type | ⚪ 1% more | ⚪ 2% fewer |
| Our own: check all boxes | 🟢 13% fewer | 🟢 2% fewer |
| Our own: change the theme | 🟢 8% fewer | 🟢 5% fewer |
| Our own: go to another page | ⚪ 1% fewer | ⚪ 2% fewer |
| Our own: check a box in a card | 🟢 5% fewer | 🟢 3% fewer |
| Our own: open and close a dialog | ⚪ 1% more | ⚪ The same |
| react-admin: check all boxes | ⚪ 1% fewer | 🟢 4% fewer |
| react-admin: check a box in a row | 🟢 4% fewer | 🟢 7% fewer |
| react-admin: change the theme | 🟢 6% fewer | ⚪ The same |
| react-admin: type | 🟢 4% fewer | 🟢 2% fewer |
| react-admin: go to another page | 🟢 3% fewer | 🟢 4% fewer |
| antd: type | 🟢 11% fewer | 🟢 12% fewer |
| antd: check a box | 🟢 8% fewer | 🟢 8% fewer |
| antd: go to another page | ⚪ 2% fewer | 🟢 3% fewer |
| antd: change the theme | Unclear | Unclear |
| tldraw: choose a tool | 🟢 7% fewer | 🟢 4% fewer |
| tldraw: select everything | 🔴 3% more | ⚪ 1% more |
| tldraw: move a shape | 🟢 24% fewer | ⚪ Unclear |
| tldraw: change the theme | 🟢 3% fewer | ⚪ 2% fewer |

⚪ is within 2%, or unclear. The very first two times cost more in three places: selecting everything in tldraw takes 10% more then, and moving a shape there and typing in our own app 3% more. So what we work on is the first few times.

- **How it's counted:** each number is from at least 4 rounds, and two halves of the rounds agree within 1%. Both versions have to show the same page. If they don't agree after 20 rounds, it says "unclear".
- **They're counts, not times.** Other work on the machine changes them less, but an instruction isn't always equally fast. So we use them to find what got slower, and measure the time after that.
- **Add up all actions from the first one on.** V8 compiles at another moment in each build, so counting only some of the first can show anything. Moving a shape in tldraw seemed to take 31% more once, and selecting everything 11%. Added up from the start, the latter was 1%.
- **They only compare with the same versions** of the libraries, on the same kind of processor. The top of [library-apps.js](fixtures/update-bench/library-apps.js) says what to install.

## Profiling

```sh
PROFILE=1 yarn rows /tmp/before /tmp/after --only plain
PROFILE=1 yarn updates /tmp/before /tmp/after --only inside
```

This prints the functions with the largest difference between two builds: how long each takes in one update, and how often it's called. The number of calls is exact and doesn't need an idle machine, so look at that first. If a function is called twice as often as there are components, something is done twice.

It also saves a profile of each build in `fixtures/update-bench/profiles`. Open those in the Performance panel of Chrome DevTools. Function names are readable, because these builds aren't minified.

Compare the totals of whole phases before single functions. Work often only moves: here, `commitDirectUpdates` does what `commitMutationEffectsOnFiber` and others do in React today.

**Other engines.** What's faster in Chromium can be slower in Firefox and Safari, so count in all three. In Firefox, our compiled code costs as much as React's today. What's slower is creating objects that live from the render to the commit. Firefox keeps 16 fields inside of an object, and more need a second allocation. An object that gets its fields one by one has to grow, so create it as a literal with all of them. Reusing objects helped Firefox, but made Chromium slower. What helps everywhere is an object that isn't needed at all.


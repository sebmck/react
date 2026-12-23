# How much our tests reach

How much of [this branch](BRANCH.md) our checks run, and how many mistakes they notice. How fast it is has [its own page](BRANCH_PERFORMANCE.md).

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

## Real apps with their own tests

We built four open source apps with this branch, and ran the tests that they have for a browser. That's how they notice if something looks or works differently. These ran in Chromium with production builds, with [release 26](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff) or a version from shortly before it, next to React today:

| App | Tests | Full rounds | Fail with both | Only with this branch |
| --- | --- | --- | --- | --- |
| Actual, without screenshots | 259 | 1 | 1, but another one in each | 0 |
| Maputnik | 242 | 3 | 1 | 0 |
| Docusaurus, a screenshot of each page | 291 | 4 | 0 | 0 |
| Gutenberg, the pages of its components | 86 | 3 | 9 | 0 |

A test that failed in a round only with this branch ran again and again with both versions. None of them is a mistake of this branch:

- **Actual:** its test for a filter fails because of a race in the app. If someone filters while the page still changes to another account, the filter is lost. That happened in 25 of 60 runs with React today, and in 6 of 60 with this branch.
- **Maputnik:** a timer in its map closes a popup after a second, sometimes before the test does. That happened in 29 of 100 runs with React today, and in 28 of 100 with this branch. Two others only ran out of time, because the server was busy.
- **Docusaurus:** a file was preloaded twice in [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e), and 2 tests noticed. That's fixed since [release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67).
- **Gutenberg:** its tests ask for old names of the pages, so we changed those. It has no screenshots to compare with, so React today made them.
- **Not covered:** Firefox, Safari's engine, and development. We last compared Actual's screenshots shortly before release 24.

## Which features are used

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

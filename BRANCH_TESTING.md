2304
# How much our tests reach

How much of [this branch](BRANCH.md) our checks run, and how many mistakes they notice. How fast it is has [its own page](BRANCH_PERFORMANCE.md).

**In a browser, nearly all of React's code runs in at least one of our checks: 99% of its functions and 94% of its branches. On a server it's less: 73 to 84% of the branches of `react-dom/server`, and 64 to 68% for Server Components.** This is what's worst:

<!-- coverage-files -->

| File | Functions that run | Branches that run |
| --- | --- | --- |
| `react`, on the server with Server Components | 🟡 82% | 🔴 50% |
| `react-dom`, on the server with Server Components | 🟡 85% | 🔴 50% |
| `renderToString` for browsers and the edge | 🟡 76% | 🔴 52% |
| `renderToString` for Node | 🟡 79% | 🔴 56% |
| `scheduler` | 🔴 68% | 🔴 59% |
| Server Components, the loader for Node | 🔴 69% | 🔴 59% |
| Server Components, on the server for browsers | 🟡 83% | 🔴 64% |
| Server Components, on the server for Node | 🟡 90% | 🔴 68% |
| Server Components, on the server for the edge | 🟡 87% | 🔴 68% |
| `react-dom/server` for the edge | 🟡 90% | 🔴 73% |
| Server Components, in the client for Node | 🟡 84% | 🔴 74% |
| `react-dom/server` for browsers | 🟢 91% | 🟡 76% |
| Server Components, in the client for the edge | 🟡 88% | 🟡 77% |
| Server Components, in the client for browsers | 🟡 90% | 🟡 79% |
| `react` | 🟢 93% | 🟡 83% |
| `react-dom/server` for Node | 🟢 94% | 🟡 84% |
| `react-dom` | 🟢 100% | 🟢 92% |
| `react-dom/client` | 🟢 99% | 🟢 94% |

<!-- /coverage-files -->

🔴 is less than 75%, and 🟡 less than 90%. The servers for browsers and the edge are mostly the same code as the one for Node, but they're files of their own.

**On the server, that's much more than the last time we measured,** with an older version. Random pages only used the file for Node then. Now they use all three, and have more of what apps use.

| Branches that run | Before | Now |
| --- | --- | --- |
| `react-dom/server` for the edge | 33% | 73% |
| `react-dom/server` for browsers | 47% | 76% |
| `renderToString` for browsers and the edge | 18% | 52% |
| Server Components, on the server for browsers | 47% | 64% |
| Server Components, the loader for Node | 0% | 59% |

`react-dom` only looked worse before. We counted a helper that isn't in the files that we publish.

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
- **What it doesn't say:** random pages only ran these mistakes with the file for Node. The one for browsers was too slow for that.

Of the 1,169 tests that this branch added, we checked whether each can fail, by undoing the change it's for or by breaking the code on purpose, and for a few only by reading. Two couldn't and are repaired, and one we couldn't check. That says that a test can fail, not how many mistakes the tests would find.

This is which checks reach `react-dom/client`:

<!-- coverage-checks -->

| Of 1,903 functions and 9,093 branches | Functions | Branches | Branches that only these reach |
| --- | --- | --- | --- |
| Benchmarks | 73% | 57% | 1 |
| The tests of libraries | 80% | 65% | 21 |
| Random apps | 84% | 75% | 31 |
| Checks in Chromium | 87% | 76% | 0 |
| Checks in Firefox | 87% | 76% | 0 |
| Checks in WebKit | 87% | 76% | 2 |
| Random pages from a server, also hydrated | 88% | 77% | 30 |
| React’s own tests, with ours | 98% | 92% | 567 |
| **All of them** | 99% | 94% |  |
| All without React’s own tests | 94% | 88% |  |

<!-- /coverage-checks -->

<!-- coverage-version -->

These numbers are from [978b3e0fff](https://github.com/sebmck/react/commit/978b3e0fff1535a6fb4230e1b891004ecbc4b3bc), in the stable channel. Of `react-dom/client`, nothing reaches 25 functions and 510 branches.

<!-- /coverage-version -->

- **What nothing reaches in a browser:** the largest groups are `root.unstable_scheduleHydration`, stylesheets that change or are hidden, view transitions that fail or wait for images, and errors that shouldn't happen.
- **What nothing reaches on a server:** mostly what comes after an error, such as its message and its stack, or after something was stopped halfway. Some is for what hardly anyone uses, like `<menuitem>`. And `renderToString` has code for streaming in its file that it never needs.
- **How it's counted:** we change a build so that each function and each branch writes down that it ran, and run the checks with it. Branches are each `if`, `else`, `?:`, `&&`, `||`, `??`, `case` and `catch`, and an `if` without `else` counts both ways. It's the production build before Closure makes it smaller, so that functions still have their names. What isn't in the shipped file doesn't count. A few branches can't be told apart between development and production. If only a test for development reached one of those, it counts as never reached.
- **A page that's used for long:** we clicked, typed and moved around at random in an app for 17 minutes, four times, with release a225940c1c next to React today. After each of the 44,500 steps, both pages were the same. Nothing leaked: memory settles after the first quarter in both, and event listeners don't add up. Ours needs about 0.5 MB more all along, 5.7 MB instead of 5.2. That was in Chrome.
- **What isn't in here:** the experimental channel, code that only development has, React Native, real Safari, and the files for Bun. For Server Components it's only the files for webpack, without their JSX runtime.
- **Not on real platforms:** the files for browsers and the edge ran in Node, not in a service worker or on an edge platform.
- **Which checks:** the code is from release 26. Some of the random pages and the check of the loader are newer.
- **Do it again:** `yarn coverage /tmp/coverage` in `fixtures/update-bench` makes these tables.

## Real apps with their own tests

We built four open source apps with this branch, and ran the tests that they have for a browser. That's how they notice if something looks or works differently. These ran in Chromium with production builds, with [release 26](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff) or a version from shortly before it, next to React today:

| App | Tests | Full rounds | Fail with both | Only with this branch |
| --- | --- | --- | --- | --- |
| Actual, once with screenshots | 259 | 2 | 1 | 0 |
| Maputnik | 242 | 4 | 1 | 0 |
| Docusaurus, a screenshot of each page | 291 | 4 | 0 | 0 |
| Gutenberg, the pages of its components | 86 | 4 | 9 | 0 |

A test that failed in a round only with this branch ran again and again with both versions. None of them is a mistake of this branch:

- **Actual:** its test for a filter fails because of a race in the app. If someone filters while the page still changes to another account, the filter is lost. That happened in 25 of 60 runs with React today, and in 6 of 60 with this branch.
- **Maputnik:** a timer in its map closes a popup after a second, sometimes before the test does. That happened in 29 of 100 runs with React today, and in 28 of 100 with this branch. Two others only ran out of time, because the server was busy.
- **Docusaurus:** a file was preloaded twice in [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e), and 2 tests noticed. That's fixed since [release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67).
- **Gutenberg:** its tests ask for old names of the pages, so we changed those. It has no screenshots to compare with, so React today made them.
- **Firefox and Safari's engine:** nothing fails only with release 26 in three rounds each. Docusaurus passes 289 of 291 in Firefox and 282 of 291 in Safari's engine, where nine pages are too tall for a screenshot. Its tests also fail if a browser complains that there's no network, so we let them ignore that. Maputnik passes 238 of 242 in Safari's engine. It needs WebGL2, which Firefox doesn't have on our servers.
- **Not covered:** Actual and Gutenberg in Firefox and Safari's engine, and development.

## Which features are used

This counts in how many tests, random apps and pages each feature is used. **These have a gap somewhere,** with the largest first:

<!-- coverage-gaps -->

|  | React’s tests | Libraries’ tests | Random apps and pages | Pages in Chromium, Firefox, WebKit | Benchmarks |
| --- | --- | --- | --- | --- | --- |
| The compiler’s cache | 3 | 🔴 0 | 🔴 0 | 🔴 0 | 🔴 0 |
| `useDebugValue` | 9 | 10,136 | 🔴 0 | 🔴 0 | 🔴 0 |
| Custom elements | 76 | 🔴 0 | 12,584 | 21, 21, 21 | 🔴 0 |
| Events before hydrating | 4 | 🔴 0 | 574 | 28, 9, 38 | 🔴 0 |
| `useImperativeHandle` | 6 | 11,821 | 4,459 | 28, 28, 28 | 🔴 0 |
| `useInsertionEffect` | 57 | 22,230 | 15,847 | 400, 400, 400 | 🔴 0 |
| `forwardRef` | 56 | 23,548 | 4,122 | 21, 21, 21 | 🔴 0 |
| `SuspenseList` | 95 | 🔴 0 | 5,086 | 39, 39, 39 | 2 |
| `useFormStatus` | 21 | 🔴 0 | 5,637 | 81, 81, 81 | 1 |
| View transitions | 85 | 11 | 1,690 | 53, 53, 53 | 🔴 0 |
| `textarea` | 94 | 180 | 5,409 | 33, 54, 33 | 🔴 0 |
| `preload` and `preinit` | 30 | 9 | 1,646 | 23, 23, 23 | 🔴 0 |
| Typing with an IME | 16 | 39 | 675 | 24, 28, 24 | 🔴 0 |
| HTML that doesn’t match | 406 | 4 | 1,427 | 184, 78, 60 | 🔴 0 |
| `useEffectEvent` | 3 | 10 | 3,415 | 6, 6, 6 | 1 |

<!-- /coverage-gaps -->

<details><summary>The other features, which every kind of check uses</summary>

<!-- coverage-features -->

|  | React’s tests | Libraries’ tests | Random apps and pages | Pages in Chromium, Firefox, WebKit | Benchmarks |
| --- | --- | --- | --- | --- | --- |
| Error boundaries | 93 | 214 | 12,020 | 63, 61, 63 | 1 |
| `Profiler` | 16 | 812 | 4,303 | 22, 22, 22 | 1 |
| `StrictMode` | 71 | 16,553 | 3,967 | 62, 62, 62 | 1 |
| Refs of fragments | 118 | 1 | 1,515 | 24, 24, 24 | 1 |
| `Context.Consumer` | 36 | 43 | 5,811 | 62, 62, 62 | 1 |
| Async actions | 114 | 12 | 3,738 | 72, 72, 72 | 1 |
| `useOptimistic` | 24 | 768 | 7,074 | 82, 82, 82 | 1 |
| `useActionState` | 43 | 29 | 7,664 | 81, 81, 81 | 1 |
| Forms with actions | 53 | 156 | 2,440 | 75, 75, 75 | 1 |
| Forms that reset | 46 | 29 | 2,380 | 75, 73, 75 | 1 |
| `dangerouslySetInnerHTML` | 60 | 97 | 8,966 | 58, 58, 58 | 1 |
| `<html>`, `<head>` and `<body>` | 78 | 1 | 12,349 | 6, 14, 6 | 2 |
| `useTransition` | 52 | 48 | 6,113 | 7, 7, 7 | 2 |
| Stylesheets and scripts | 38 | 34 | 10,103 | 32, 40, 32 | 2 |
| Mouse enters or leaves | 61 | 5,609 | 1,597 | 174, 131, 152 | 2 |
| `useDeferredValue` | 49 | 128 | 11,245 | 51, 51, 51 | 3 |
| `useRef` | 175 | 29,464 | 13,775 | 410, 410, 410 | 7 |
| `lazy` | 67 | 28 | 4,627 | 69, 69, 69 | 7 |
| Refs | 707 | 24,647 | 19,014 | 410, 410, 410 | 8 |
| Portals | 129 | 8,019 | 10,634 | 88, 88, 88 | 8 |
| `Activity` | 180 | 44 | 25,766 | 91, 91, 91 | 9 |
| Suspense that hydrates | 218 | 12 | 5,185 | 369, 340, 361 | 11 |
| `hydrateRoot` | 1,198 | 116 | 5,705 | 371, 371, 371 | 15 |
| `useReducer` | 60 | 12,655 | 11,483 | 16, 16, 16 | 23 |
| A fallback that shows | 192 | 609 | 15,670 | 94, 115, 94 | 19 |
| `select` | 126 | 358 | 5,860 | 35, 35, 35 | 19 |
| `style` | 101 | 18,332 | 5,664 | 24, 24, 24 | 22 |
| `useId` | 33 | 19,263 | 22,629 | 400, 400, 400 | 23 |
| `useCallback` | 45 | 28,783 | 17,212 | 354, 354, 354 | 27 |
| `useMemo` | 138 | 29,190 | 14,526 | 87, 87, 87 | 28 |
| `onSelect` | 75 | 10,397 | 1,919 | 218, 173, 158 | 29 |
| `onChange` | 157 | 2,700 | 2,099 | 177, 133, 156 | 30 |
| `useSyncExternalStore` | 101 | 18,556 | 10,382 | 58, 58, 58 | 31 |
| Class components | 755 | 3,292 | 36,604 | 400, 400, 400 | 33 |
| `use` with a promise | 416 | 672 | 34,238 | 464, 431, 444 | 33 |
| `useContext` | 154 | 28,545 | 32,368 | 391, 391, 391 | 36 |
| Transitions | 697 | 807 | 31,348 | 590, 590, 590 | 39 |
| `Suspense` | 535 | 2,917 | 29,597 | 469, 447, 461 | 51 |
| `input` | 385 | 11,242 | 13,412 | 451, 472, 451 | 53 |
| `useEffect` | 250 | 28,491 | 28,882 | 655, 655, 655 | 54 |
| Any event | 1,048 | 17,187 | 22,185 | 787, 767, 777 | 61 |
| Fragments | 615 | 11,153 | 44,894 | 775, 749, 761 | 71 |
| Context providers | 255 | 26,193 | 33,687 | 392, 392, 392 | 72 |
| `useLayoutEffect` | 310 | 27,705 | 31,161 | 403, 403, 403 | 84 |
| Elements that are removed | 1,501 | 31,973 | 38,016 | 446, 461, 445 | 87 |
| `memo` | 335 | 5,826 | 27,136 | 399, 399, 399 | 88 |
| `useState` | 1,262 | 27,659 | 49,622 | 836, 825, 834 | 210 |

<!-- /coverage-features -->

</details>

- **What counts as a use:** a test, a random app or a page that renders something with it in the client.
- **In browsers, 100 of the random apps have everything.** Until now, theirs had no `Suspense` that waits, no error boundaries and none of the newer hooks.
- **No random app had some of these before:** `forwardRef`, `Profiler`, a ref on a fragment, a custom element, `style`, `preload` or an IME. 1,000 random apps with them do the same as with React today, except for what's different on purpose: React today overwrites a field while someone writes in it with an IME.
- **`useDebugValue` does nothing in production,** and random apps only run that here.
- **Code that breaks React's rules** isn't in the table either, and it was our largest gap. No random app changed an array in place, so we didn't notice that all of our releases before e3aeae89e4 got it wrong. Now, searches for that and for apps written like older ones run for each release.
- **What isn't in the table:** the server and Server Components, see the files above. DevTools and the experimental channel have checks of their own, which aren't counted here. View transitions have 13 more pages for that channel.
- **Safari:** nothing. WebKit from Playwright is close to it, but it isn't Safari.

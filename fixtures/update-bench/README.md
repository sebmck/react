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

Then make a build of each version you want to compare:

```sh
yarn build-react /tmp/before main
yarn build-react /tmp/after
```

The first one builds a branch or commit, the second one your files as they are now. Both work in a temporary copy, so nothing in your checkout changes. `DEV=1` makes a development build with the runtime of Fast Refresh, and `SERVER=1` adds `react-dom/server`. `CHANNEL=stable` builds what npm has, instead of the experimental channel. The scripts only compare builds of the same channel.

All builds remember each file that they compiled, in the temporary folder of the system. So with the files of an earlier build, only the changed ones are compiled again.

`FAST=1` takes 10 to 20 seconds the first time, and 2 to 4 after that. It's for the scripts that check or compare what React does, such as `compare-apps`. Those behave the same with it, but it isn't the code we ship: it leaves out Closure, and uses another bundler for some files. So the scripts that measure size, memory or speed refuse such a build. Check with a real build too before you ship something.

```sh
FAST=1 yarn build-react /tmp/after
```

`yarn pack-react /tmp/packages` builds the stable channel instead, and packs `react` and `react-dom` for an app to install. It also makes a package `@types/react` for them, from the published one. `yarn pack-devtools /tmp/packages` makes the React DevTools extension for them, for Chrome and Firefox.

### Parallel compilation of the DOM client

For a production browser build, try separating independent functions from the renderer. With module preloads the browser can compile the app, renderer and helpers at the same time. This trades extra requests and some additional JavaScript for a shorter wait on machines with spare cores. The default build still bundles the client in one file.

```sh
CHANNEL=stable yarn build-react /tmp/before
CHANNEL=stable SPLIT_DOM_CLIENT=1 yarn build-react /tmp/after
BROWSER=firefox SPLIT_DOM_CLIENT=1 ROUNDS=12 yarn scenarios /tmp/before /tmp/after --only open
```

At build time `SPLIT_DOM_CLIENT=1` generates a separate helper module for the production ES module entry. CommonJS and development entries stay the same. When running `scenarios`, the flag tells Rolldown to put the renderer in its own chunk in **every** build and to keep the helpers separate when present. This requires external scripts. The fixture warms the HTTP cache first and starts the timer before attaching any module preload links. Omit the flag from `scenarios` to measure a single application bundle.

In a Rolldown app, use the two `output.codeSplitting.groups` rules in [bundle-app.js](bundle-app.js). Serve the emitted chunks alongside the entry and add `<link rel="modulepreload">` links for the entry's static dependencies, largest first. Use the generated URLs from the build manifest. Without those rules a bundler can merge the modules again. Check the timing on the devices and networks you support.

## Scripts

Each takes the folders of the builds. The first is what the others are compared to.

| Script | Purpose |
| --- | --- |
| `TODAY=/tmp/today yarn scorecard /tmp/results <commit>` | Everything that a release has to pass, except for speed, and a table of what was tested, on which file of React, and what wasn't. It takes about an hour with 40 cores. The top of [scorecard.js](scorecard.js) says which builds it needs, and [scorecard-checks.js](scorecard-checks.js) has all checks. A row is only green if nothing failed. Differences that are explained are in [scorecard-accepted.json](scorecard-accepted.json), each with a fingerprint of what's different, and have their own color. `yarn test-scorecard` puts failures in and checks that none of them is green. |
| `yarn long-session /tmp/before /tmp/after` | Someone uses an app at random for a long time, with both builds. The page has to be the same after every step, and nothing may pile up in memory. |
| `yarn check-numbers /tmp/numbers/<release> <commit> /tmp/numbers/<release before>` | Whether every benchmark has a number from this release in each browser, and what got slower. The numbers come from the benchmarks, if they run with `RESULTS=/tmp/numbers/<release>`. |
| `yarn scenarios /tmp/before /tmp/after` | How long people wait in an app: opening a page, typing, dialogs, a table, a theme, other pages, data that arrives and dragging. `CPU=6` makes the processor of this machine 6x slower, to be more like a slow phone. It isn't a real phone. `--only open dialog` runs some of them, and `ROUNDS=9` more rounds than 7. Builds with `SERVER=1` also hydrate a page and render it on a server, and those with `DEV=1` have their own scenarios with Fast Refresh. Start here, the others are for one kind of work at a time or for far more rows than a page has. The app is bundled with Rolldown like in Vite 8, and loaded from a URL. `BUNDLER=webpack` or `BUNDLER=esbuild` uses another bundler, which matters for how fast an app starts, and `INLINE=1` puts the script into the page as text. |
| `yarn rows /tmp/before /tmp/after` | How long an update of 4,000 rows takes, for each kind of row in [src/row-kinds.js](src/row-kinds.js). `--only plain portal` runs some of them, and `ROUNDS=9` more rounds than 5. `PROFILE=1` records a CPU profile of each instead. |
| `yarn plain-rows /tmp/before /tmp/after` | How long it takes to mount, update and unmount 10,000 rows that are mostly plain elements. |
| `yarn updates /tmp/before /tmp/after` | One kind of work at a time: own state, new props, contexts, stores, inputs, Suspense, Activity, dialogs, memo components with their own comparison, many roots, reversing, mounting and removing. `--only inside` runs those with that in their name. |
| `yarn small /tmp/before /tmp/after` | How long small updates and events take: one element, an effect that sets state, a few rows, `Activity`, `Suspense`, a portal, a dialog, a form action, an error, and the mouse and keys in a page with 20 and 200 rows. The name of each says how often it ran before. Those with `the first 500 times` are what people see most, before V8 has compiled everything. Long lists hide what React does once per update, and this is mostly that. Each run gets a new browser, and the first build is measured again as `<name> again`. What the browser needs for an event without React is taken off, and shown in the column `taken off`. `--only Suspense swap` runs some of them, `PART=2/8` the second of eight parts, and `ROUNDS=9` more rounds than 7. The page has a library that calls `require('react')`, like 8 of the 33 in `library-tests` lead to. With esbuild, V8 can compile less of React into the code then, and `createElement` loses the most. `LIBRARY=0` leaves it out. |
| `yarn instructions /tmp/before /tmp/after` | How many processor instructions the updates of `yarn rows` take, on a Mac or on Linux. Other work on the machine doesn't change that, so it doesn't have to wait for a quiet moment. A copy of a build is up to 1.5% different, and more in the cases with a transition, because those pause at other points each time. It isn't the same as time, so use `yarn rows` to say how much faster something is. It takes `--only` and `ROUNDS` too, and `--updates` counts the cases of `yarn updates` instead. Linux needs `perf`, and `sudo` for it without a password. Counts from different kinds of processors, such as those of a Mac and of a server, can't be compared, so run both builds on the same machine. |
| `yarn lists /tmp/before /tmp/after` | Whether something gets slow with more elements: each time for one, two and four times as many. It exits with 1 if one grows much faster than the number of elements. Also how many elements are created, and updates of deep trees. |
| `yarn list-operations /tmp/before /tmp/after` | Creating, adding, replacing, swapping, reversing, removing and clearing up to 10,000 rows, until React is done and until the page is laid out. `--only 'swap 2 of 1,000 rows'` runs some of them, and `ROUNDS=5` more rounds than 3. |
| `PACKAGES=/tmp/packages node library-apps.js /tmp/before /tmp/after` | How many components render, how much is allocated and how many instructions it takes to use apps made with react-admin (MUI), antd and tldraw, and a realistic one of our own. It also checks that the pages are the same. The packages aren't a part of this repository. The top of [library-apps.js](library-apps.js) says which ones to install in another folder, and `PACKAGES` is that folder. `--only realistic` needs none. `METRIC` is `renders`, `kilobytes` or `instructions`, for only one of them. Instructions are counted from the first action in a new browser on: the first 80 added up, and what one takes after 320, because V8 isn't done before that. It runs until each build stays within 1% of itself, and says so if it doesn't. `--only tldraw/theme` counts a single action. |
| `node small-updates.js /tmp/before /tmp/after` | How long one element takes to change, in its first 500 updates, which is what people have, and once V8 is done with it. Nothing between those is comparable. `JSON=/tmp/runs.json` saves each run. |
| `node floor.js /tmp/before /tmp/after by-hand` | What React spends its time on in four benchmarks, next to the least that's needed: [How far it is from the floor](#how-far-it-is-from-the-floor). |
| `ROUNDS=21 node trace-start.js /tmp/before /tmp/after` | Where the time goes when an app starts, from adding its script until a click is handled: waiting for the script, compiling, running code and collecting garbage, and how many functions are compiled. `SCENARIO=open` or `hydrate` looks at those instead, and `BUNDLER` and `INLINE` are the same as for `scenarios`. Only for Chromium. |
| `COMMITS=<before>,<after> node compiled-features.js /tmp/before /tmp/after` | Which functions of React a page compiles until a click in it is handled, by the feature that they belong to, and how long that takes. `SCENARIO=open` or `hydrate` looks at those instead. `after-mount-update`, `after-mount-click` and `after-mount-dialog` only count what comes after a small page mounted, and `ROWS=10` is how many components it has. |
| `node every-call.js /tmp/after` | Whether React stays right if the stack is full at any place while it renders. Each call throws once, one after the other. |
| `PACKAGES=/tmp/packages COMMITS=<before>,<after> node unused-code.js /tmp/before /tmp/after` | Which functions of React a browser reads but never calls, in a page that's hydrated and clicked and in the four apps of `library-apps`. It adds them up by file for both builds, because only what one has more of makes a difference. `JSON=<file>` also writes down each function, with its size and callers. "Never called" doesn't mean that it isn't needed: those apps have no errors or view transitions. |
| `PACKAGES=/tmp/packages node profile-apps/metrics.js /tmp/before /tmp/after` | Everything that matters about what someone does in those apps: [All metrics of an action](#all-metrics-of-an-action). |
| `PACKAGES=/tmp/packages node profile-apps/batch.js /tmp/before /tmp/after` | Which functions, and what V8 and the browser do, changed most: [What a batch changed](#what-a-batch-changed). |
| `yarn memory /tmp/before /tmp/after` | How much memory React needs: for a list of 10,000 rows, and for an app that someone uses for a while, see [src/memory-app.js](src/memory-app.js). It shows what stays after collecting garbage, how much each update allocates, and how many elements exist. `--only table feed` runs the scenarios with that in their name, and `ROUNDS=9` more rounds than 5. The page from the server needs a build with `SERVER=1`. |
| `yarn interruptions /tmp/before /tmp/after` | How long a page takes to open in a transition, with and without someone typing, also in an app with a router and in one that has the text in the same component as the page, and how often its components render. Also how long it takes to switch to another page while the first still opens. |
| `yarn responsiveness /tmp/before /tmp/after` | How long someone waits for a click or a letter while React is busy, and what the slowest 2% wait for: opening and updating a page in a transition, hydrating, data in many pieces, a socket, a page that takes 7 seconds, and one that starts over with each letter. It also opens the long page during animations, some of which undo its work, and while other transitions start. It runs in a real page, but with a simulated clock, so other work on the machine makes no difference. `OTHER_BROWSER=1` lets tasks run between an input and the next paint, which Chromium often avoids. `REAL=1` uses real input and real time instead, and needs a quiet machine. `--only open long` runs some of them, and `TIMES=50` each of them less often than 200 times. |
| `yarn search-field /tmp/before /tmp/after` | How long a letter takes in a search field whose list follows with `useDeferredValue`, how long its list takes, and a letter that comes soon after another. The top of [search-field.js](search-field.js) has its options. |
| `yarn growing /tmp/before /tmp/after` | How many instructions an update takes with more on the page: a row that's added next to 100 and 800 others, and a list below 1 and 32 levels. It fails if the last build takes more than 1.3 times as many as the first one. `DEV=1` is for development builds, which can be slow where production isn't. |
| `yarn check-shapes /tmp/before /tmp/after` | Checks in Chromium that V8 doesn't have to give React's objects another shape, one by one. That happens if a field gets a number that isn't a small integer in Chrome. No other script shows it, because there aren't more calls or operations. It exits with 1 if that happens in the last build. |
| `yarn first-mount /tmp/before /tmp/after` | How many instructions the first mount in a page takes: a small page, and one with fields, on the client and from a server. Most of that is compiling, because browsers compile a function when it's called first. So a function that only finds out that there's nothing to do costs more than all of its calls after that. `FUNCTIONS=1` lists the functions that only one of the builds calls, with their size in characters, which is where to look. `MAX_MORE=3` makes it exit with 1 if a page takes over 3% more than in the first build. Pages from a server need builds with `SERVER=1`. Other work on the machine doesn't change it, and it needs the same as `yarn instructions`. |
| `yarn hydration /tmp/before /tmp/after` | How long it takes to hydrate 10,000 rows, the first time in a page and after it ran before. |
| `yarn replay-inputs /tmp/before /tmp/after` | Hydrate an order form where the browser filled every field before React loaded. Checks the event count, committed state and DOM values. Defaults to 250, 500 and 1,000 fields over five rounds. Use `SIZES=64,128 ROUNDS=3` for a shorter run. Both builds must replay changes made before hydration. |
| `yarn development /tmp/before /tmp/after` | How long development builds take to mount, update and hydrate an ordinary app, also next to production builds. `DEVTOOLS=1` attaches a debugger like an open DevTools does, which makes each error that React creates much slower. |
| `yarn devtools-updates /tmp/before,backend.js /tmp/after,backend.js` | How many instructions mounting and updating take with React DevTools in the page. Only works on a Mac. The `backend.js` is `packages/react-devtools-core/dist/backend.js` of the DevTools that belong to each build. |
| `yarn start-functions` | Finds the functions of React that run when a page opens and in small updates, and writes their names to [startFunctions.json](../../scripts/rollup/startFunctions.json). It makes the builds that it needs. The build of React puts the functions in `joined` into those that call them, so that small updates have fewer functions to compile and call, and Chrome can compile those in `start` while React loads. Run it after large changes. With `--check` it only says whether the list is outdated. |
| `yarn size /tmp/before /tmp/after` | The size of React in four small apps, minified and gzipped, with esbuild and with Rolldown, which Vite 8 uses: only `createRoot`, only `hydrateRoot`, a library that uses `require('react')`, and most of React's features. With `PACKAGES=/tmp/packages` in front, also the apps of `library-apps.js`, which are closer to what people ship. |
| `yarn find-slow /tmp/today /tmp/after` | Finds what needs more work than before without knowing where to look: random apps do the same steps with two stable builds, and it makes the worst steps smaller until only the cause is left. With `MAX_SLOWER=3` it exits with 1 if a step needs over 3% more than in the first build, for comparing with the version before. The top of [find-slow.js](find-slow.js) has its options. |
| `yarn compare-apps /tmp/before /tmp/after` | Runs random apps with two builds, interrupts their renders, and compares the DOM, the order of effects and events, and errors. The top of [compare-apps.js](compare-apps.js) has its options. |
| `yarn search /tmp/before /tmp/after` | Runs the random apps in [searches](searches) with two builds for about a minute, and compares the same. After each step it also checks React's own tree, so it notices rows that only look right. Each search is for one kind of app that broke before: lists with moves, trees that are hidden and shown, updates from effects and of other roots, contexts, paused renders, what changed next to data that was missing, rows that move while a render is paused, rows that such a render added and that change meanwhile, urgent updates while a transition renders, hidden pages inside of each other while other things render, arrays and objects that the app changes in place, classes and plugins like in older apps, rows with forms that are kept meanwhile, rows that are removed while something mounts in them, data that's requested late, commits that throw, the first fallback after a click, portals, also if something else changes what's in them or on translated pages, view transitions, transitions and form actions, and the order of effects. Run it for each change to the reconciler, next to `compare-apps`. `yarn search --mistakes` checks that each of them still finds a bug that's put into the source. `yarn search --today /tmp/today /tmp/after` compares with React today, and finds bugs that all of our versions have. The top of [search.js](search.js) has its options, and how to add one. |
| `SERVER=/tmp/today yarn search --today /tmp/today /tmp/after pairs pairs-hydrated updates-before-hydration` | Goes through every two features of React together, in the same component and next to each other, in each situation: paused, with an urgent update in between, hidden, when data arrives, and in pages from a server. The last one has small pages that are updated before they have hydrated. It takes about 10 minutes on 24 cores. `SEED` and `COUNT` split it into parts. `/tmp/today` is React today with what's different on purpose, see the top of [search.js](search.js), and needs `SERVER=1` for its HTML. Each app that differs, or can't be decided, has to be in [known-differences.json](searches/known-differences.json), with who's right and why, or it fails. Look at every step that differs before you write that, not only at the first one. |
| `yarn count-pairs /tmp/after` | Counts which two features meet in the random apps of each search, and in which situation, and prints how many pairs never do. `LIST=missing` prints them. Use it before you add a search. |
| `yarn keep-searching /tmp/after /tmp/found` | Makes random apps for ten minutes, or as long as `MINUTES` says. It makes what's wrong as small as possible and saves it in the folder, together with a list of what never ran. With `SEARCHES=server` it does this for pages of a server, and `RUNTIME` says for which platform. `node find-first-bad.js /tmp/found/wrong/<file> <good commit>` finds the commit that broke one. The top of [keep-searching.js](keep-searching.js) has its options. |
| `yarn compare-apps-in-browser /tmp/before /tmp/after` | The same random apps in a real browser instead of jsdom. |
| `yarn compare-older-apps-in-browser /tmp/before /tmp/after` | Apps like before hooks in Chromium, Firefox and WebKit, with what loses something if React moves or creates it again: frames, sounds, animations, scroll positions, dialogs, custom elements, the focus and the selection. With `--mistakes`, it checks that it still notices that. |
| `yarn check-browsers /tmp/before /tmp/after` | Uses pages like a person would, and compares what happens: the focus and the selection while a list changes, the mouse, touch, events, media, view transitions, and a page that streams in. `SERVER=/tmp/before` includes the last one, with a build that has `react-dom/server`. |
| `yarn check-forms /tmp/before /tmp/after` | Types, clicks, composes text and resets forms, and checks if the fields and the state are right. |
| `yarn compare-hydration /tmp/before /tmp/after` | Renders random apps to HTML, hydrates it with two builds while more of it arrives and things change, and compares the same. Make the first build with `SERVER=1`. `yarn compare-hydration --mistakes` checks that it still finds a bug that's put into the source. The top of [compare-hydration.js](compare-hydration.js) has its options. |
| `BROWSER=chromium,firefox,webkit yarn check-loading /tmp/before /tmp/after` | Loads pages from a server that stops in the middle of the HTML until React has started, and checks that React keeps every element once the rest is there. Make the first build with `SERVER=1`. The top of [check-loading.js](check-loading.js) has its options. |
| `yarn check-old-states /tmp/before /tmp/after` | Updates a list many times in a browser, and counts how many of the old states are still in memory, in development and in production. It fails if the second build keeps more than the first one, which has to be React today. Make both with `COMPLETE=1`. |
| `BROWSER=chromium,firefox,webkit yarn check-fallbacks /tmp/before /tmp/after` | Hydrates pages whose content failed on the server and has to wait on the client too, and checks that the fallback from the server stays: its animation goes on, its iframe doesn't load again, and its effects and clicks work. Make the first build with `SERVER=1`. |
| `SERVER=/tmp/after yarn check-small-cases /tmp/today /tmp/after` | Runs all combinations of what a few small apps can have in React today and in a build: old and initial deferred values that wait, a fallback next to everything that has effects or state, and pages from a server that are used before their hidden content has rendered. Fails if a page shows something else, or its effects run in another order. Make the build with `SERVER=1`. `yarn check-small-cases --mistakes /tmp/today` checks that each group still finds the mistake planted for it. |
| `SERVER=/tmp/after yarn check-resting-pages /tmp/today /tmp/after` | Looks at random pages each time that React has nothing left to do while some of their data is missing. The other searches only compare once everything has arrived. A page fails if it never comes to rest, if it isn't like a new root once all data is there, or if it leaves out something that React today shows with the same data. Four known differences, and values that aren't final yet, are only counted, for both sides. Pages only use what both builds export, so experimental builds check more: React today has no `SuspenseList` in stable. Make the build with `SERVER=1`. `yarn check-resting-pages --mistakes /tmp/today` checks that it still finds the mistakes planted for it, and needs an experimental build of React today. |
| `BROWSER=chromium,firefox,webkit yarn check-early-use /tmp/before /tmp/after` | Uses pages with a real mouse and keyboard while they load and hydrate, and compares which handlers are called and in which order, what's in the fields, and what has the focus. It also checks that nothing is called twice and nothing that someone typed is lost. Make the first build with `SERVER=1`. The top of [check-early-use.js](check-early-use.js) has its options. |
| `yarn check-error-messages /tmp/before /tmp/after` | Checks that an error in production has the same number, the same link and the same meaning as in React today, and that no error has its text in the files of an app. |
| `SERVER=/tmp/server yarn check-failed-calls /tmp/today /tmp/after` | Lets each call of the DOM fail once, in small apps that render, update and hydrate, and checks that React isn't stuck after it: another root on the page still has to render. An extension or a script can cause such an error, and React can't leave a commit that throws where it doesn't expect it. It takes a few minutes, and exits with 1 if that's after a call where it isn't with the first build. `SERVER` is a build made with `SERVER=1`. |
| `yarn compare-server /tmp/before /tmp/after` | Renders random apps on the server in all ways that React has for it, with slow readers, aborts and data in a random order. Checks that each render ends, and that the finished page is what the client renders from scratch. Make both builds with `SERVER=1`. The top of [compare-server.js](compare-server.js) has its options. |
| `yarn compare-flight /tmp/before /tmp/after` | Sends random Server Components and arguments of Server Functions, cut into random pieces, and checks that they arrive as they were. Make both builds with `SERVER=1`. With `RUNTIME=edge` or `browser` it uses the files for those, which need `SERVER=all`. The top of [compare-flight.js](compare-flight.js) has its options. |
| `yarn check-loader /tmp/after` | Changes random files with `"use client"` and `"use server"` with the loader for Node, runs them, and checks what they export and register. Make the build with `SERVER=all`. The top of [check-loader.js](check-loader.js) has its options. |
| `BROWSER=chromium,firefox,webkit yarn check-view-transitions /tmp/before /tmp/after` | Runs view transitions of several apps on one page, with slow images, stylesheets and data, a router and gestures, and checks that each app soon shows its last update, and that no animation is skipped. Only a real browser can show if one of them waits forever. |
| `yarn compare-props /tmp/before /tmp/after` | Updates random elements with random props, sends them events, and compares the page, the state of form controls, the listeners and errors. `DEV=1` also compares the warnings of development builds. The top of [compare-props.js](compare-props.js) has its options. |
| `yarn check-fixtures /tmp/before /tmp/after` | Opens React's own fixtures in a browser, uses them like a person would, and compares the page, the logs and screenshots. `yarn check-fixtures /tmp/before /tmp/after ssr throttle` runs only those. Without arguments, it says which builds it needs. |
| `LIBRARIES=/tmp/libraries node library-tests.js /tmp/after` | Runs the tests of 33 libraries, such as MUI, React Aria, react-router, Lexical and react-three-fiber, and prints what fails, but not with React today and not on purpose. It downloads and installs those that aren't there yet, and runs their code in a sandbox, so it needs Linux. With `BEFORE=<the logs of another build>` it also prints which tests got slower. With `--production` it runs React's production files, and with `--modules` the ES modules that Vite takes. Both add an `act` from outside, and compare with React today's production files. 1,038 of the 71,121 tests fail with those too, so they can't find anything, and 780 of them are Apollo's. react-three-fiber and react-pdf have their own copy of React's renderer, so they only test `react` and `scheduler`. Make the build with `COMPLETE=1 CHANNEL=stable`. The top of [library-tests.js](library-tests.js) says what else it needs, and [libraries.js](library-tests/libraries.js) has the versions and what's different on purpose. |
| `yarn check-devtools /tmp/after` | Runs the DevTools tests with a build, and lists which failed. `yarn check-devtools /tmp/after store-test` runs only those files. Without arguments, it says which build it needs. |
| `yarn coverage /tmp/coverage` | How much of React runs in at least one check, and what never does: its own tests, random apps, pages from a server, three browsers and the benchmarks, each with a build that writes down what ran. It also counts how many tests and apps use each feature. `LIBRARIES=/tmp/libraries` adds the tests of libraries, and `GUIDE=../../BRANCH_TESTING.md` puts the tables into the guide. `--only tests` runs only some, and `--report` only reads the results again. It takes about 20 minutes with 32 cores. A line that ran can still be wrong without any test noticing. `yarn test-coverage` checks that it can't pass off numbers that are too low. |
| `yarn test-all` | Runs React's own tests in five setups, and lists what failed in each. `yarn test-all stable experimental` runs only those, and `yarn test-all stable -- ReactHooks` only some tests. Known failures are in [BRANCH.md](../../BRANCH.md#-tests). |
| `yarn trace-app /tmp/before /tmp/after 42 all --component r/2/5` | Runs one app that `compare-apps` found again, and shows what each build did to a component, or each call of a function in React. The top of [trace-app.js](trace-app.js) has its options. |
| `yarn test-without <commit> ReactHooks` | Runs tests with a change to the source and without it, to see if they check it. What's after the commit goes to `yarn test`, and `uncommitted` instead of a commit takes what isn't committed yet. It works in a temporary copy. |

`PROFILE=1` in front of `rows` or `updates` shows which functions make the difference, see [BRANCH.md](../../BRANCH.md#-profiling).

`yarn check-es-modules /tmp/after` checks that an app gets one copy of React, no matter how it and its libraries import it. It needs a build with the development and the production files. It skips bundlers that aren't installed, and says which. To include Vite, add a folder that has it in `node_modules`. It also builds the app with plugins that give Node's `process` to every file, and checks that they don't find it in React. For Rollup and Vite, that folder also needs `rollup-plugin-polyfill-node` or `vite-plugin-node-polyfills`. It can also have `parcel`, and `vitest`: version 3 with Vite 5 is the one that once got two copies.

`BROWSER=firefox` or `BROWSER=webkit` in front of a benchmark, `compare-apps-in-browser`, `check-browsers` or `check-forms` uses that browser, after `yarn playwright install firefox webkit`. For Google Chrome, download `chrome-headless-shell` from [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/), and use `BROWSER=chrome CHROME=/path/to/chrome-headless-shell`. Those that need Chromium's protocol, like `memory` and `development`, don't run in Firefox and WebKit.

`JSON=/tmp/result.json` in front of a benchmark also saves every run, for a graph for example.

## How far it is from the floor

Two versions of React only say which one is faster, and not how much is left. [by-hand](by-hand) is the least that any implementation needs: it calls the same components once, and changes the page without React. It looks like a build, so these run it like one, and compare what's on the page:

```sh
yarn small /tmp/before /tmp/after by-hand --only 'one element, flushSync' '40 components inside'
yarn list-operations /tmp/before /tmp/after by-hand --only 'create 1,000 rows'
yarn scenarios /tmp/before /tmp/after by-hand --only first-click
```

It has nothing for the other benchmarks. `floor.js` says what the difference is spent on, with the same phases for each version. It needs Linux and `perf`, and its cycles are only for comparing shares, because recording makes compiling slower.

```sh
COMMITS=<before>,<after> node floor.js /tmp/before /tmp/after by-hand --only 'first click'
```

For a release, `floor-report.js` measures all of it in Chromium, Firefox and WebKit, and writes [the section about it](../../BRANCH_PERFORMANCE.md#how-far-from-the-floor) and the files for its pictures. It takes about an hour, and can go on if it's stopped:

```sh
node floor-report.js names /tmp/floor <commit of React today> <commit of the release>
node floor-report.js measure /tmp/floor /tmp/today /tmp/release
node floor-report.js write /tmp/floor --label 'release 20' --commit e3aeae89e4
```

No version of React gets all the way there. V8 can optimize a loop that only ever calls one component more than one that has to work for all of them, so the floor of nested components is lower than it could be in practice.

## All metrics of an action

Fewer instructions don't always mean less time. `metrics.js` has everything side by side for two builds: how long it takes until the next paint, the main thread, all threads, energy, cycles, instructions, wrong branches, cache misses, compiling, optimizing, garbage collection, calls, and memory. It's for opening each app, the first two times of an action, and later ones.

Times and energy come from a Mac that has nothing else to do, and counts from Linux, with `perf` and `sudo` without a password. For one report with both, start on Linux, and copy the folder to the Mac:

```sh
PACKAGES=/tmp/packages node profile-apps/metrics.js /tmp/before /tmp/after
scp -r server:/tmp/metrics /tmp/metrics
MAX_SECONDS=220 node profile-apps/metrics.js --only antd
PRINT=1 node profile-apps/metrics.js
```

- **The first build is measured twice.** If both of its runs differ as much as the builds do, or it could be chance, it says `unclear`. `same` means that a difference would show. Times are compared within each round, because other work on the machine changes from one round to the next. They need 8 rounds. Of 190 comparisons of a build with itself, none was called clear.
- **Until the next paint** is like INP: a real click or key, until the frame that shows what it did. The browser only paints every 16.7 ms, so a small change of the main thread often doesn't show there. That's not a mistake, nobody would see it either.
- **All threads, energy, cycles and instructions** are for the whole process of the page. The ones with "main thread" aren't.
- At the end, it lists where the time and the instructions disagree, and what else changed there.

## What a batch changed

Run `batch.js` for each batch of changes, against the one before. It needs Linux, and takes about 10 minutes on a server that also does other things.

```sh
PACKAGES=/tmp/packages COMMITS=<after>,<before> node profile-apps/batch.js /tmp/before /tmp/after
```

It lists what changed most, the largest first, in percent of an average action: what the page does, parts and functions of React, code that V8 threw away, accesses of a property with too many shapes, what's optimized twice, what's inlined where, what the browser did, and the first 500 updates of one element. Only what's more than chance is there, and more than the first build differs from itself.

- **More calls aren't always slower.** V8 puts small functions into others. If calls changed but no function did, it doesn't matter.
- If a function goes down and another one up by as much, the work only moved. Look at the parts of React first.
- With `KEEP=1`, the raw profiles stay.

## Reading the results

- Times are in ms, so lower is better. `1.20x` is how many times faster a build is than the first one.
- In `memory`, the JavaScript objects are React's and the app's own, like its data. The app's part is the same for each build, so React's part differs by more than the table shows.
- Times only mean something on a machine that isn't doing anything else. `rows` and `updates` measure the first build a second time, as `<name> again`. If another build differs by less than that one did in any round, there's a `?` behind the number, because it could be chance. For small differences, use `yarn instructions`.
- `rows` measures rendering and committing. The rows are hidden, so layout and painting aren't in it.
- `find-slow` counts operations, like reading a property or comparing. They're exact, but they aren't time: fewer operations can still be slower. With `CHECK` it counts instructions in Chromium, so do that before saying that something got faster or slower.
- Don't conclude from instructions or time in jsdom how fast an update is. Its DOM is so slow in places that it hides React. One small update took 33% fewer instructions than with React today in jsdom, and 41% more in Chromium.
- Keeping old results in memory can look like a speedup. In Chromium, it took up to 9% fewer instructions with one thread, probably because the garbage collector has less to do. So if a change reuses objects, also count it with everything in them cleared that isn't needed anymore. If the gain is gone then, it was only a leak.
- Before you call a difference a bug, run it with `PAUSES=40` in front, for `compare-apps` and `compare-hydration`. What React does depends on where its renders are stopped, so this runs the app 40 more times with each build and stops at other places. If the first build then does what the second one did, it's only timing. The other way around proves nothing: every bug that needs a pause looks like that.
- `compare-apps`, `compare-apps-in-browser`, `compare-hydration`, `search` and `find-slow` say which files of each build they loaded, and exit with 2 if those are the same in both folders. All of them load CommonJS files, except `find-slow` with `CHECK`, which loads ES modules like an app does. So if you change a finished build by hand, change both. `yarn test-loaded-files <build>` checks this.
- Before you call a difference a bug, run it with `PAUSES=40` in front, for `compare-apps` and `compare-hydration`. What React does depends on where its renders are stopped, so this runs the app 40 more times with each build and stops at other places. If the first build then does what the second one did, it's only timing. The other way around proves nothing: every bug that needs a pause looks like that.
- `compare-apps` exits with 1 if anything was different. That isn't always a bug, for example if one build has less left to render after an interruption.
- A seed is only the same app with the same version of `compare-apps` and the same features. `all` got more features on December 22, 2026: `children`, and later `editable`, `forms`, `throws`, `inputs`, `longlists` and `rare`. So an older seed with `all` is another app now. To run one again, list the features from before: `portal,suspense,store,activity,error,deferred,toggle,suspenselist,viewtransition,kinds,lateeffect,single,memorows`, with `children` at the end if it had that.
- `compare-apps` with the feature `time` lets time pass, so transitions expire, lists stop early and data arrives late. Add `suspense,suspenselist`, because most of what depends on the time happens there. It found lists that never showed their content, and lists that rendered forever. If an app runs forever, the command doesn't end, so put `timeout 1000` in front.
- When you add a hook or a feature to React, add it to [random-inputs.js](src/random-inputs.js) too. It uses each hook with values from every place that they can come from. A test that only uses own state missed that `useDeferredValue` never showed a new value from props.
- If a change makes a search differ on purpose, that search can't find its bugs anymore: they look like the difference that everyone expects. Before the change counts as reviewed, it needs a search that knows by itself what's right, or a reason for each kind of difference. We learned that when we left out React's second render behind a fallback. Eight searches differed, as expected, and a fallback that stayed for good was one of those. Now half of the apps in [`deferred-values`](searches/deferred-values.js) never get some of their data, and it checks that the page is right without it.
- Some differences from React today are on purpose. `yarn build-decisions /tmp/decisions <commit of React today>` makes builds of it with each of them, from the patches in [decisions](decisions), and one with all of them. With `DECISIONS=/tmp/decisions` in front of `compare-apps` or `compare-hydration`, they only report what these don't explain. `compare-hydration` only tries all of them together, and with `VERBOSE=1` it says which one it was:
  - `actions`: actions that start in different events don't wait for each other, and errors don't wait for them.
  - `contexts`: a context that's a child of an element, like `<b>{Theme}</b>`, always shows its latest value. That's a bug in React today.
  - `fields`: if someone changed several fields of a component before it hydrated, the app hears about all of them. If a field changes in the event that hydrates it, its handlers run once, in that event.
  - `resets`: a reset, also after an action, sets controlled fields to their state.
  - `retries`: a retry that suspends again, and changes nothing on the page, doesn't start a view transition.
  - `refs`: a changed `ref` doesn't count as a change in a view transition.
  - `errors`: if an urgent update fails while a transition waits, the content stays, unless the transition fixes the error.
  - `names`: elements don't keep the names of a view transition that's done.
  - `mouse`: if what the mouse was over is gone, Safari says that the mouse comes from nowhere. The elements around it aren't entered again then, also if what it's over next only hydrates after that. That's a bug in React today.
  - `textarea`: `<textarea>text</textarea>` from a server keeps its text when it renders again. That's a bug in React today.
  - `typed`: `onChange` also runs for what someone typed or clicked before the page hydrated. In React today, that's only in the experimental channel.
  - `roots`: if a component updates another root while it renders, and that root waits for a stylesheet, contexts keep their values. That's a [bug in React today](https://github.com/react/react/issues/38040).

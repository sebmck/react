# How fast is this branch?

Every performance number of [this branch](BRANCH.md), compared with React today, and exactly how each was measured. If something isn't measured, it says so.

**Most numbers here are from release 28 or older.** After it, we took out [the second way to update](BRANCH.md#-lessons-and-dead-ends), so React got 9 KB smaller, opening a page and the first click got faster, and long lists got slower. We don't know yet about small updates. Each part says which release it's from. We're measuring all of it again.

<!-- contents -->

- [The results](#the-results)
- [What is compared](#what-is-compared)
- [What’s slower](#whats-slower)
- [What’s faster](#whats-faster)
- [Speedometer](#speedometer)
- [Real apps](#real-apps)
- [An ordinary app](#an-ordinary-app)
- [Small updates](#small-updates)
- [Create, change and clear lists](#create-change-and-clear-lists)
- [Long lists and big pages](#long-lists-and-big-pages)
- [Memory and size](#memory-and-size)
- [Where the time goes](#where-the-time-goes)
- [How far from the floor](#how-far-from-the-floor)
- [Does the larger bundle matter?](#does-the-larger-bundle-matter)
- [What the extra size buys](#what-the-extra-size-buys)
- [How many instructions actions take](#how-many-instructions-actions-take)
- [What isn’t measured](#what-isnt-measured)
- [The rules for these numbers](#the-rules-for-these-numbers)
- [How to measure it yourself](#how-to-measure-it-yourself)
- [All numbers](#all-numbers)

<!-- /contents -->

## The results

🟢 is faster than with React today, 🔴 is slower, and ⚪ is about the same or unclear. Each cell counts apps, actions or cases. "Release" is the one that was measured, and the newest is [release 28](https://github.com/sebmck/react/releases/tag/one-update-path-81bd6ef3fb).

| Benchmark | What it is | Release | Chrome's engine | Firefox | Safari's engine |
| --- | --- | --- | --- | --- | --- |
| [Speedometer](#speedometer) | 8 apps that others wrote | 23 | 🟢 4, 🔴 0, ⚪ 4. All together 🟢 4.2% less time | 🟢 7, 🔴 0, ⚪ 1. All together 🟢 9.0% less | 🟢 4, 🔴 1, ⚪ 3. All together ⚪ 2.8% less |
| [Real apps](#real-apps) | 33 actions in 7 apps made with popular libraries | 24 | 🟢 54, 🔴 16, ⚪ 222 of 292 times | Not measured | Not measured |
| [An ordinary app](#an-ordinary-app) | 23 actions in an app of ours, until React is done | 21 | 🟢 5, 🔴 9, ⚪ 9 | 🟢 6, 🔴 10, ⚪ 7 | 🟢 4, 🔴 11, ⚪ 8 |
| [Small updates](#small-updates) | 53 small cases: one update, click or key | 23 | 🟢 42, 🔴 6, ⚪ 5 | 🟢 34, 🔴 7, ⚪ 12 | 🟢 19, 🔴 2, ⚪ 32 |
| [Long lists](#long-lists-and-big-pages) | 27 things in lists of up to 16,000 rows | 17 and 25 | Mostly 🟢, up to 400x. 🔴 13% slower: 100 chains of 300 nested components | Not measured | Not measured |
| [Memory](#memory-and-size) | 10,000 rows, and an ordinary page | 25 | 🟢 9 to 42% less with 10,000 rows, 🔴 4% more in an ordinary page | Not measured | Not measured |
| [Size](#memory-and-size) | `react-dom/client` in a small app, gzipped | 27 | 🔴 14% larger with `createRoot`, 🔴 23% with `hydrateRoot` | The same file | The same file |

**In short:** small updates and long lists are mostly faster. An ordinary app is mostly slower the first time that something happens: opening it, the first click and going to another page take about 3 to 14% longer until React is done, which is 1 to 3 ms on a fast Mac. React is larger, so [a first visit takes longer too](#does-the-larger-bundle-matter).

**Not measured at all:** Safari itself, phones, and any graphics card or screen. "Safari's engine" is always Playwright's build of WebKit.

## What is compared

### The two versions of React

Both are always production builds from the stable channel. That's what an app gets from npm, so without experimental features. Nothing here compares development builds.

| | React today | This branch |
| --- | --- | --- |
| **What it is** | React's `main` at [b8346a2](https://github.com/react/react/commit/b8346a23d1) from December 18, 2026. This branch starts from that commit, so every difference is ours | A release of [this branch](https://github.com/sebmck/react/releases). Each section says which |
| **Where the files are from** | We build it with React's own build script, `CHANNEL=stable`, and change nothing | The published packages, the same files that people download. [Real apps](#real-apps) use our own build of the same commit |
| **Files that apps load** | CommonJS, `react-dom-client.production.js`. React doesn't have anything else | ES modules, `react-dom-client.exports.production.js` |
| **Exceptions** | [Speedometer](#speedometer) uses `react@19.3.1` from npm. We haven't compared that with `main` | The sections under [Where the time goes](#where-the-time-goes) are from older releases |

**CommonJS against ES modules is part of the result.** Bundlers choose these files by themselves, so that's what an app gets. But some of the difference comes from the format and not from how React works. For [memory in real apps](#real-apps), it was about half.

### The apps

Components and elements are counted in the open page, before anyone does something.

| App | What's in it | Components | Elements | Where it's used |
| --- | --- | --- | --- | --- |
| **react-admin** 5.15.9, with MUI | A list of 200 people, 50 on a page, with filters and a form to edit one | 6,886 | 1,390 | [Real apps](#real-apps), [first visits](#does-the-larger-bundle-matter), [instructions](#how-many-instructions-actions-take) |
| **MUI X Data Grid** 9.18.0 | 1,000 orders with 12 columns, 100 on a page. Only the visible rows exist | 2,171 | 724 | Real apps |
| **tldraw** 3.15.6 | A drawing with 60 shapes | 2,121 | 578 | Real apps, first visits, instructions |
| **antd** 5.29.3 | A menu, three numbers, a table of 60 people with 30 on a page, a form and cards | 1,182 | 730 | Real apps, first visits, instructions |
| **[Our ordinary app](fixtures/update-bench/src/realistic-app.js)** | A shop's tasks, orders and news. It also has a list of 1,000 products, a table of 1,000 orders with 10 cells each, a feed, a form with 5 fields and a dialog | 791 | 1,822, more than 9 out of 10 websites | [An ordinary app](#an-ordinary-app), real apps, first visits, instructions |
| **Excalidraw** 0.18.0 | A drawing with 60 rectangles, on a canvas | 163 | 209 | Real apps |
| **Lexical** 0.54.0 | An editor that we made with it: 400 paragraphs, 10 headings, 20 lists and 20 polls | 72 | 1,893 | Real apps |
| **8 apps of Speedometer** | TodoMVC in four versions, a news site with Next.js, a chat room, a social network, and Stormbox | Not counted | Not counted | [Speedometer](#speedometer) |
| **[53 small cases](fixtures/update-bench/src/small-app.js)** | One component with one element, 3 to 200 rows, or 40 nested components. Two of them have 4,000 rows | 1 to 4,000 | | [Small updates](#small-updates) |
| **[Lists](fixtures/update-bench/src/updates-app.js)** | 1,000 to 16,000 rows and nothing else | 1,000 to 30,000 | | [Long lists](#long-lists-and-big-pages) |
| **[Size apps](fixtures/update-bench/src/size-app.js)** | An app that only calls `createRoot` or `hydrateRoot` | | | [Size](#memory-and-size) |

### The browsers

All of them come with Playwright and run **without a window**. So there's no screen, no real graphics card, and no extensions.

| | On the Mac | On the server | |
| --- | --- | --- | --- |
| **Chrome's engine** | Chromium 161.0.8219.4 | Chromium 161.0.8219.4 | Playwright's headless shell. One table with release 21 used Google's headless shell 159 |
| **Firefox** | 159.0 | 162.0.1 | Its clock is switched to full precision |
| **Safari's engine** | WebKit 27.2 for macOS | WebKit 27.2 for Linux | Not Safari. Its clock has large steps, so small numbers are rough |

### The machines

| | The Mac | The server |
| --- | --- | --- |
| **Processor** | Apple M5 Pro, 15 cores (5 super, 10 performance) | AMD EPYC 7642, in two virtual machines with 16 and 64 cores. Its speed isn't visible from inside |
| **Memory** | 48 GB | 31 and 125 GB |
| **System** | macOS 26.7.3, on AC power, no low power mode | Debian 13, Linux 6.12 |
| **Node** | 26.15.1 | 26.15.1 |
| **What else runs** | One benchmark at a time. macOS may do its own things | Other benchmarks at the same time. Each has cores of its own, but they share memory and caches |

**The Mac wasn't quiet for releases 23 and 24.** A test of ours left 12 endless loops running next to all of its timings on December 23, from 5:31 in the morning until 1:13 in the afternoon. From about 9:30, another one ran up to 14 more processes, on and off. Both versions took turns, so neither was favored, but the runs vary more than they should, and times are longer than on a quiet Mac. Everything is being timed again with release 25, and now we record what else runs. The server isn't affected.

**Never compare a time from one machine with one from the other.** Only compare the two versions next to each other.

### The words we use

| | What it means |
| --- | --- |
| **Until React is done** | From the click, key or start of the script until the change is in the page. That's React and the app, without the browser's layout and painting |
| **Until people see it** | The same, until the browser has also done styles, layout and painting. A real screen adds up to 16.7 ms |
| **The first 500 times** | A new browser that has never run the code. Most of what people do in an app is like this |
| **After a warm-up** | The same update has run tens of thousands of times, so the browser has optimized the code |
| **Slowed down 6 times** | Chrome's own setting for a slower processor, meant to be like a slow phone. As far as we know, it only slows down the page's main thread, and not the one that reads and compiles scripts. So it's not a real slow phone |
| **Instructions** | How many steps the processor needs. It's a count, not a time. We use it to find what got slower, not to say that something is faster |
| **Tokens** | Names, numbers and brackets in the code. It's how much a browser has to read |

### How we decide what's faster

- **The versions take turns.** Each round runs all of them, and another one goes first each time.
- **Every run starts in a new browser or a new process,** so nothing is compiled or cached from the run before.
- **React today runs twice** wherever it says so. How far it's from itself is the noise.
- **Every time is a median,** of 5 to 21 rounds. Each section says how many.
- **The page has to be the same.** If the two versions show something different in the end, the benchmark fails.
- **When it counts as faster or slower:**
  - **In the graphs:** if no runs overlap, or chance would do it less than 1 in 100 times.
  - **In the tables for our ordinary app:** if at least 80% of the runs agree, and the difference is larger than between two runs of React today.
  - **For Speedometer, real apps and first visits:** if the 95% interval doesn't include 0.
- **With many numbers, some look clear by chance.** Where that matters, the text says how many to expect.

## What’s slower

Everything that we time in Chrome’s engine on the Mac and that’s slower than with React today, from all of the benchmarks below apart from Speedometer and real apps. Nobody picks what to show.

<!-- graph slower -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/slower-dark.png">
  <img alt="Everything we time that’s slower than React today" src="branch-graphs/slower-light.png">
</picture>

<!-- /graph slower -->

**Known losses that aren’t in this picture:** [first visits](#does-the-larger-bundle-matter), [single actions of real apps](#real-apps), [single steps of Speedometer](#speedometer), and [other browsers](#small-updates-in-each-browser). [Known gaps](BRANCH.md#known-gaps) explains each of them.

## What’s faster

The same for what’s faster. What’s in neither of the two is about the same, or the runs are too far apart to say.

<!-- graph faster -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/faster-dark.png">
  <img alt="Everything we time that’s faster than React today" src="branch-graphs/faster-light.png">
</picture>

<!-- /graph faster -->

## Speedometer

Browser makers wrote this benchmark to compare browsers. We use its React apps to compare two versions of React.

**This isn’t an official Speedometer score.** It’s the development version of Speedometer 4, and only its apps with React. 3 of the 8 are in its default set: TodoMVC in a large page, TodoMVC with react-redux, and the news site. The other five are in its repository, but aren’t switched on by default, and the chat room and the social network are marked as experimental. We called this “Speedometer 3” here before, and that was wrong.

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 23](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f), the published packages |
| **React today** | `react@19.3.1` and `react-dom@19.3.1` from npm. All other benchmarks here use `main` |
| **Benchmark** | [Speedometer](https://github.com/WebKit/Speedometer) at `a9ba16a2e6`, version 4.0.0-alpha, from December 9, 2026 |
| **How React gets in** | Each app is built twice with its own bundler, and only the version of React differs. TodoMVC: webpack 5.90. Chat room and social network: Vite 4.5. Stormbox: Vite 8.0. News site: Next.js 13.3. All of it is minified |
| **What we changed** | The start files of two TodoMVC apps call `createRoot`, because React 19 needs it. It’s the same for both versions |
| **Machine** | The server, with 3 cores for each run. Up to 11 other benchmarks ran on other cores |
| **Browsers** | Chromium 161, Firefox 162 and WebKit 27.2 for Linux, without a window. The page is 1200 x 900, and the app in it 800 x 600 |
| **Runs** | 8 rounds of 3 runs: React today, this branch, and React today again. Each is a new browser with 10 iterations, and its result is their average |
| **What the ± range is** | The 95% interval of the 8 ratios. 🟢 and 🔴 mean that it doesn’t include 0 |

### Speedometer in Chrome’s engine

4 of 8 apps are clearly faster, and none is clearly slower.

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

**In Chrome's engine, some steps inside of the apps are slower too.** Of 76 that are measured alone, 12 are clearly faster and 7 clearly slower. About two of each would look like that by chance.

| Step | React today | This branch | Difference in time |
| --- | --- | --- | --- |
| Social network: load more comments | 71.0 ms | 74.9 ms | 🔴 5.5% more (1.4 to 9.7) |
| Social network: type a comment | 52.4 ms | 55.5 ms | 🔴 6.0% more (1.9 to 10.3) |
| Stormbox: the frame after changing the theme | 3.3 ms | 4.4 ms | 🔴 37% more (10 to 71), and React today differs from itself by 10% |
| TodoMVC in a large page: add 100 to-dos, only what runs at once | 3.9 ms | 4.4 ms | 🔴 12.7% more |
| TodoMVC: the same | 4.2 ms | 4.5 ms | 🔴 7.1% more |

The other two are frames in the social network, after refreshing its feed and opening a dialog. They take 0.1 and 0.3 ms longer.

### Speedometer in Firefox

7 of 8 apps are clearly faster, and none is slower.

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

### Speedometer in Safari’s engine

There’s no clear difference overall. 4 of 8 apps are faster. The chat room takes longer, but one of its steps [doesn’t do the same work in both versions](#loading-older-messages-isnt-comparable-there).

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

Of the 76 steps there, 12 are clearly faster and 13 clearly slower. The largest losses are changing the order of comments (87.3 to 96.7 ms, 11% more), searching while typing (114 to 125, 9% more) and opening a dialog in the social network (57.8 to 62.9, 9% more). These do the same work in both versions, and we don't know the reason yet. **We measured the social network again with [release 26](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff),** with 18 rounds. The whole app takes 1.3% less time than with React today (0.1 to 2.4). Changing the order of comments isn't clearly slower anymore: 2.3% more, but it could be anything from 0.3% less to 4.9% more. The other two still are: searching while typing takes 115 ms instead of 106, 9% more (5 to 13), and opening the dialog 57 instead of 53, 9% more (5 to 12). We thought that creating many elements is slow there, but it's faster: with release 25, creating 1,000 rows takes 14% less time than with React today, and 5,000 rows 46% less. Only the first 100 may take a bit longer, and deleting 5,000 rows takes 5 to 7% longer.

#### Loading older messages isn’t comparable there

We listed this step of the chat room as our largest loss in Safari’s engine, 15% more with release 23 and 11% with releases 25 and 26. That was wrong. The step scrolls to the top five times and then waits for the browser, not for React. By the time that it ends, this branch has rendered one more page of messages: it makes 5,988 changes to the page, and React today 4,630. So it does 29% more in 11% more time. In Chrome’s engine and Firefox, both make the same number of changes.

The time of the whole chat room contains this step. With release 26, it’s 1.9% more (0.2 to 3.8), and scrolling and switching rooms show no clear difference anymore. Speedometer doesn’t check whether two versions do the same work in a step, so our next benchmarks count it for each one.

### What to know about Speedometer

- **Both versions do the same work in all other steps.** We counted the changes to the page in all 38 steps of these 8 apps with release 26, in three browsers. Loading older messages in Safari’s engine is the only one where they differ every time.
- **The news site and Stormbox vary by themselves.** Their steps don’t wait for the app, so how much happens within one changes from run to run, by up to 45% with the same version. Small differences there mean nothing.
- **React-Stockcharts is missing.** Its library needs an API that React 19 removed, so it doesn’t run with React today either.
- **react-redux was slower before:** with release 19, its two apps took 12 and 9% longer than with React today.
- **You can’t compare the score with others.** It’s 6.07 in Chrome’s engine, 4.08 in Firefox and 3.52 in Safari’s engine, and 5.81, 3.71 and 3.42 with React today. That’s only for these eight apps, on a server without a screen.
- **You can’t compare the browsers with each other** either. They ran at other hours and on other cores.
- **Newer releases are missing.** Release 24 is running in Chrome’s engine.

## Real apps

Most of what’s slower in small cases takes microseconds, so we also measure whole apps that are made with popular libraries.

**Most of these apps are faster, but the first time that something happens, some are slower.**

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e), built from its commit. The published files only have another version number |
| **React today** | `main` at b8346a2, stable, production |
| **Bundler** | Rolldown 1.5.1, which is what Vite 8 uses. One minified module. It takes CommonJS from React today and ES modules from this branch |
| **Machine** | The server, with 3 cores for each run. react-admin, antd and the data grid ran on the smaller of its two virtual machines, the other four on the larger one. Up to 3 and up to 11 other benchmarks ran next to them, on other cores |
| **Browser** | Chromium 161 for Linux, without a window, 1400 x 900, with no limit for frames |
| **Input** | The browser's own mouse and keyboard events, sent by Playwright |
| **Until React is done** | From the event until it's over, with its microtasks. For another page, until its content is there. What an app does later isn't in it, like react-admin's search, which waits half a second |
| **Until people see it** | Until the browser has painted the next frame |
| **The first time** | Times 1 and 2 of an action. The page is new, but the actions before it in the list have already run |
| **Later** | Times 7 to 10 of the same action in the same page |
| **Slowed down** | 6 times for half of the numbers. Only the page’s main thread gets slower |
| **Runs** | 21 rounds, and React today twice in each. Every run has a new browser, and another version goes first each time |
| **When it’s clear** | If the 95% interval doesn’t include 0 |
| **Script** | Not in this repository yet |

**Some of these differences are only chance.** An interval of 95% is wrong about once in 20 times, and this section has many of them. So one small difference on its own says little, unless a second measurement finds it too.

**What we do in each app,** 33 actions in all, in this order. Each runs 10 times in a row. If something goes there and back, both are in the number:

| App | Actions |
| --- | --- |
| react-admin | Type a letter in the search and delete it. Change the theme. Open a person's form and go back. Check a box in a row. Check all boxes |
| antd | Type a letter in the search and delete it. Change the theme. Go to another page and back. Check a box in a row |
| MUI's data grid | Select a cell. Check a box in a row. Check all boxes. Sort by a column. Next page and back. Smaller rows and back |
| tldraw | Choose a tool. Select everything. Move all shapes with the arrow keys. Change the theme |
| Excalidraw | Choose a tool. Select everything. Move all shapes with the arrow keys. Open and close the menu. Change the theme |
| Lexical | Type a letter and delete it. Bold and back. New paragraph and back. Open and close a menu. Vote in a poll in the document |
| Our own | Type a letter in the search and delete it. Change the theme. Go to another page and back. Check a box in a card |

### All actions of an app together

The average of all actions, without opening the app. It has no interval. The first number is until React is done, and the second until people see it. Less is faster:

| | The first time | The first time, slowed down 6 times | Later | Later, slowed down 6 times |
| --- | --- | --- | --- | --- |
| Lexical | 🟢 -9% and -7% | 🟢 -6% and -3% | 🟢 -5% and -13% | 🟢 -8% and -8% |
| tldraw | 🟢 -1% and -3% | 🟢 -5% and -5% | 🟢 -3% and -11% | 🟢 -7% and -7% |
| antd | 🟢 -1% and -5% | 🟢 -2% and -5% | 🟢 -5% and -7% | 🟢 -4% and -5% |
| react-admin | 🟢 -2% and -4% | 🟢 -2% and -1% | 🔴 +1% and +4% | 🟢 -2% and -1% |
| MUI's data grid | 🔴 0% and +4% | 🔴 +4% and +1% | 🟢 -2% and -3% | ⚪ +1% and 0% |
| Excalidraw | 🔴 +1% and +3% | 🔴 +5% and +4% | ⚪ +2% and -1% | 🔴 +1% and +1% |
| Our own | ⚪ +8% and -11% | 🔴 +6% and +3% | 🟢 -4% and -4% | 🔴 0% and +2% |

The colors only say which way both numbers go, not whether they’re larger than the noise.

### Single actions

Of 292 numbers for single actions, 54 are clearly faster and 16 clearly slower. About 7 each would look like that by chance, and React today was clearly different from itself in 12. These are the largest on both sides:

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

### Memory and battery of real apps

**This is much older:** [release 10](https://github.com/sebmck/react/releases/tag/one-update-path-dff0c46727), and only four of the apps.

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Memory that stays in antd and react-admin | 15 to 21 MB | 12 to 16 MB | 🟢 14 to 27% less |
| Memory that stays in tldraw | 13 to 14 MB | 11 to 12 MB | 🟢 11 to 12% less |
| Memory that stays in our own app | 3.3 to 3.9 MB | 3.4 to 3.9 MB | ⚪ 4% less to 6% more |
| Memory that opening needs, in all four | 2.6 to 42 MB | 2.3 to 37 MB | 🟢 10 to 16% less |
| Our own app: change the theme once, all threads | 16.6 ms | 11.3 ms | 🟢 32% less |
| antd: the first two letters, all threads | 32.4 ms | 37.4 ms | 🔴 15% more |

"All threads" is what the processor does in total, so it’s about battery and not about waiting. For antd’s first letters, a [newer count](#how-many-instructions-actions-take) says 13% fewer instructions, but with everything on one thread. We haven’t looked into the difference yet.

**About half of the memory that apps save comes from the format, not from React.** Our packages are ES modules. React today only has CommonJS, and for that, esbuild adds small functions to every file that imports React, over 16,000 in antd. With both as CommonJS, antd keeps 15% less, react-admin 10% and tldraw 4%. That was measured on Linux after 20 actions, and we haven't tried other bundlers.

## An ordinary app

A shop’s admin app that we wrote for this, with the kinds of pages that most apps have. [Its source](fixtures/update-bench/src/realistic-app.js) is in this repository.

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) for the graphs and the first table, [Release 21](https://github.com/sebmck/react/releases/tag/one-update-path-2379473430) for the table of [each browser](#the-ordinary-app-in-each-browser) |
| **React today** | `main` at b8346a2, stable, production |
| **App** | The first page has 790 components and 1,821 elements. It’s bundled and minified with Rolldown, like in a new app with Vite 8 |
| **Actions** | 23: load React, open a page, open it from a server’s HTML, click before React is ready, go to another page and back, type, filter 1,000 items, sort 1,000 rows, open a dialog and so on. Each table has all of them |
| **Machine** | The Mac. It wasn’t quiet, see [the machines](#the-machines) |
| **Browser** | Chromium 161 without a window, with no limit for frames. For each browser: Google’s headless shell 159, Firefox 159, WebKit 27.2 |
| **Slowed down** | 6 times for the graphs of a slow processor, and not at all for the fast one and for each browser |
| **Runs** | 9 of each action, each in a new browser. The script comes from the same computer, so the network isn’t in it |
| **Script** | `CPU=6 yarn scenarios` |

### The first time is slower

**The first click while a page opens and going to another page take longer than with React today.** The browser has more of our code to compile, and that happens the first time that something is used.

These are the surest numbers that we have, for the three things that happen when a page opens. They come from our server, with [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) and 63 to 126 rounds for each job. The range is where the real difference is with 95% certainty. React today against its own copy stays within 2%.

| Longer than with React today | Chrome’s engine | Firefox | Safari’s engine |
| --- | --- | --- | --- |
| Open a page | 🔴 7% (6 to 8) | 🔴 3% (2 to 5) | 🔴 4% (2 to 6) |
| Open a page from a server | 🔴 6% (5 to 7) | 🔴 7% (5 to 9) | 🔴 5% (3 to 7) |
| First click while a page opens | 🔴 12% (11 to 13) | 🔴 8% (6 to 10) | 🔴 10% (8 to 12) |

**Later visits don’t help in Safari’s engine,** because it reads React’s whole file again each time, although it’s cached. In four visits to the same page with [release 26](https://github.com/sebmck/react/releases/tag/one-update-path-978b3e0fff), our script started about 5 ms later in each of them, after 25 instead of 20 ms. In Chrome’s engine, a page opens 8 to 9 ms sooner from the third visit on, with both versions, because the browser keeps the compiled code then. If our loss gets smaller with that, 25 rounds couldn’t show it.

We said other percentages here before. Some were from release 23, in which Firefox took 12 to 14% longer, and some from 9 rounds on a Mac that wasn’t quiet, which isn’t enough to be sure of less than about 10%. The table below is from that Mac. Only its red and green marks are sure:

| From React today to this branch | Slowed down 6 times | Full speed |
| --- | --- | --- |
| First click while a page opens | ⚪ 87.3 → 97.0 ms | 🔴 20.0 → 21.7 ms |
| Go to another page | ⚪ 34.8 → 39.0 ms | ⚪ 5.45 → 5.84 ms |
| Go to another page, in a transition | ⚪ 40.6 → 46.2 ms | ⚪ 5.25 → 5.80 ms |
| Open a page from a server | ⚪ 87.8 → 92.4 ms | ⚪ 18.7 → 20.3 ms |
| Open a page | ⚪ 81.6 → 84.4 ms | ⚪ 19.7 → 20.5 ms |
| 6 parts of a page get their data | ⚪ 15.3 → 16.7 ms | ⚪ 1.98 → 2.11 ms |
| Open a dialog | ⚪ 6.69 → 6.99 ms | ⚪ 1.17 → 1.19 ms |
| Go back | ⚪ 25.7 → 22.3 ms | ⚪ 3.84 → 3.62 ms |
| Sort a table of 1,000 rows | ⚪ 88.3 → 84.2 ms | ⚪ 11.6 → 10.7 ms |
| Check a box in a table of 1,000 rows | 🟢 5.64 → 4.25 ms | 🟢 0.88 → 0.70 ms |
| Keep typing while a page opens, until it’s open | 🟢 5,150 → 368 ms | 🟢 53.1 → 45.2 ms |

In the last row, React today starts over with each key. How much longer going to another page takes [depends on the computer](BRANCH.md#known-gaps). With webpack, we only have release 19: the first click took 10 to 11% longer until React was done.

### Until people see it, on a slow processor

<!-- graph seen -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/app-seen-dark.png">
  <img alt="An ordinary app on a slow processor: until people see it" src="branch-graphs/app-seen-light.png">
</picture>

This is [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) against React’s `main` at b8346a2.

<!-- /graph seen -->

### Until React is done, on a slow processor

<!-- graph react -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/app-react-dark.png">
  <img alt="An ordinary app on a slow processor: React’s part" src="branch-graphs/app-react-light.png">
</picture>

This is [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) against React’s `main` at b8346a2.

<!-- /graph react -->

### Until people see it, on a fast processor

The Mac as fast as it is.

<!-- graph fast -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/app-fast-dark.png">
  <img alt="The same app on a fast processor: until people see it" src="branch-graphs/app-fast-light.png">
</picture>

This is [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) against React’s `main` at b8346a2.

<!-- /graph fast -->

### The ordinary app in each browser

**More is slower than faster, in every browser.** Above all what happens for the first time: opening a page, the first click, going to another page and back. Only Firefox goes to another page faster. That’s 1 to 3 ms on this fast Mac, so nobody sees a single one of them, but on a slow phone it’s more. What we do about it is in [Status](BRANCH.md#slower-than-today-and-what-we-do-about-it).

This is release 21, and three releases changed these actions since. All of it is being timed again with release 25.

| | Until React is done | | | Until people see it | | |
| --- | --- | --- | --- | --- | --- | --- |
| | Slower | Faster | Unclear | Slower | Faster | Unclear |
| Google Chrome 159 | 🔴 9 | 🟢 5 | 9 | 🔴 7 | 🟢 1 | 13 |
| WebKit 27.2, Safari's engine | 🔴 11 | 🟢 4 | 8 | 🔴 6 | 🟢 2 | 13 |
| Firefox 159 | 🔴 10 | 🟢 6 | 7 | 🔴 4 | 🟢 4 | 13 |

**Until React is done,** the slowest first:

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

In Safari’s engine, painting often waits for the next frame, so many of these are about 12 ms, and dragging a card jumps between two frames.

</details>

## Small updates

One small thing changes in a page: a text, a row, a click, a key. In an app, this is what happens most. The numbers are millionths of a second, so nobody notices a single one.

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 23](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f) |
| **React today** | `main` at b8346a2, stable, production |
| **Page** | 53 cases. Most have one component with one element, or 3 to 200 rows. [Their source](fixtures/update-bench/src/small-app.js) |
| **Bundler** | esbuild, as one script and not minified. A library that uses `require('react')` is in it, like in many apps |
| **First 500 times** | A new browser, and the first 500 updates, divided by 500 |
| **After a warm-up** | 40,000 updates that don’t count, and then 10 times 2,000. The median of those |
| **What’s taken off** | What the page itself needs for the loop and the event, measured with a case that does nothing |
| **Machine** | The Mac. It wasn’t quiet, see [the machines](#the-machines) |
| **Browsers** | Chromium 161, Firefox 159 and WebKit 27.2, without a window |
| **Runs** | 7 of each case, each in a new browser |
| **Script** | `yarn small` |

### One element that changes

<!-- graph updates -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/small-updates-dark.png">
  <img alt="Small updates: one element that changes" src="branch-graphs/small-updates-light.png">
</picture>

This is [release 23](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f) against React’s `main` at b8346a2.

<!-- /graph updates -->

### Small changes and events

<!-- graph changes -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/small-changes-dark.png">
  <img alt="Small changes and events, after a warm-up" src="branch-graphs/small-changes-light.png">
</picture>

This is [release 23](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f) against React’s `main` at b8346a2.

<!-- /graph changes -->

### Small updates in each browser

All 53 cases, the slowest first:

| | Slower | Faster | Similar or unclear |
| --- | --- | --- | --- |
| Chromium 161, Chrome's engine | 🔴 6 | 🟢 42 | 5 |
| WebKit 27.2, Safari's engine | 🔴 2 | 🟢 19 | 32 |
| Firefox 159 | 🔴 7 | 🟢 34 | 12 |

**The first updates of a row next to content that waits are still the largest loss in Chrome’s engine.** They take 1.4x as long there, and 1.3x in Firefox. **Firefox has the most losses:** hiding and showing an `Activity` takes 1.4x as long there, `Suspense` with new data 1.3x, and 40 nested components 1.2x.

WebKit’s clock only counts in half microseconds here, so its smallest numbers are rough: 1.0 against 0.5 µs shows as 2x.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/browsers-dark.png">
  <img alt="This branch compared to React today in Chrome’s engine, Safari’s engine and Firefox" src="branch-graphs/browsers-light.png">
</picture>

<details>
<summary>Each browser alone, with how far its runs are apart</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/chrome-dark.png">
  <img alt="Chromium: this branch compared to React today" src="branch-graphs/chrome-light.png">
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

## Create, change and clear lists

What tables and feeds do, until React is done. The browser’s own layout isn’t in here, and it’s most of what someone waits for.

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 17](https://github.com/sebmck/react/releases/tag/one-update-path-0db9d4bd59), the oldest numbers on this page. They’re being measured again |
| **React today** | `main` at b8346a2, stable, production |
| **Page** | A visible list of 1,000 or 10,000 rows, and nothing else |
| **Bundler** | esbuild, not minified |
| **Machine and browser** | The Mac, Chromium without a window. We didn’t write down its version |
| **Runs** | 5 rounds, each in a new page. A round does it 3 times to warm up, and then 7 times. Garbage is collected before each |
| **Script** | `yarn list-operations` |

<!-- graph operations -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/list-operations-dark.png">
  <img alt="Create, change and clear lists" src="branch-graphs/list-operations-light.png">
</picture>

This is [release 17](https://github.com/sebmck/react/releases/tag/one-update-path-0db9d4bd59) against React’s `main` at b8346a2.

<!-- /graph operations -->

## Long lists and big pages

Thousands of rows or components, after a warm-up. That’s where this branch started, so it’s also where it’s best. **Few apps have lists this long without only rendering what’s visible,** so don’t expect these numbers in yours.

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67) |
| **React today** | `main` at b8346a2, stable, production |
| **Page** | 1,000 to 16,000 rows or components, and nothing else. The graph says how many |
| **Bundler** | esbuild, not minified |
| **Machine and browser** | The Mac, Chromium 161 without a window. macOS was looking through photos on one or two of the 15 cores |
| **Warm-up** | 20 updates that don’t count, then 40 that do. Opening a page while someone types and filling an empty list happen for the first time |
| **Runs** | 5 to 7 of each, in turns |
| **Scripts** | `yarn updates`, `yarn interruptions`, `yarn lists`, `yarn hydration` |

<!-- graph lists -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/lists-dark.png">
  <img alt="Long lists and big pages" src="branch-graphs/lists-light.png">
</picture>

This is [release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67) against React’s `main` at b8346a2.

<!-- /graph lists -->

## Memory and size

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67) |
| **React today** | `main` at b8346a2, stable, production |
| **Size** | All the JavaScript of [an app that only calls `createRoot`](fixtures/update-bench/src/size-app.js), or `hydrateRoot`, bundled and minified with Rolldown 1.5.1, which Vite 8 uses, then gzipped at level 9. React today is npm's 19.3.1. Until December 23, this was esbuild and React's `main`, where React today has 68.8 KB. It’s exact, so there’s only one run |
| **Memory** | What’s left in Chrome’s JavaScript memory after collecting garbage. The elements of the page aren’t in it, they’re the same in both |
| **Machine and browser** | The Mac, Chromium 161 without a window |
| **Runs** | 5 for memory |
| **Scripts** | `yarn size`, `yarn memory` |

<!-- graph cost -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="branch-graphs/cost-dark.png">
  <img alt="Memory and size: this branch compared to React today" src="branch-graphs/cost-light.png">
</picture>

This is [release 27](https://github.com/sebmck/react/releases/tag/one-update-path-3e18c04463) and [release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67) against React’s `main` at b8346a2.

<!-- /graph cost -->

## Where the time goes

The rest explains the numbers above. These measurements are from different releases, so each says which.

<!-- floor -->

## How far from the floor

**Conditions:** release 21 against React’s `main` at b8346a2, on the server, in Chromium 161, Firefox 162 and WebKit 27.2 without a window. 15 runs of each, and 30 for the first click.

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

**Yes, a little, each time someone opens an app for the first time. In most apps, faster updates don’t make up for it.** This is how much later a page can be used than with React today.

**How it’s measured**

| | |
| --- | --- |
| **This branch** | [Release 19](https://github.com/sebmck/react/releases/tag/one-update-path-a225940c1c), the published files |
| **React today** | React’s `main`, stable, production. We didn’t write down the commit, but it’s most likely b8346a2 |
| **Bundler** | Rolldown, minified, and gzipped at level 9 |
| **Machine and browser** | The server with 3 cores for each run, Chromium 161 without a window, 1280 x 900 |
| **Connection** | Imitated by the browser. Fast: 100 Mbit/s with 20 ms of delay. Slow 4G: 1.6 Mbit/s with 150 ms |
| **Cache** | Empty. Each visit is a new browser |
| **When a page can be used** | Its content is there, and the browser has nothing to do for the first time |
| **After 100 clicks and keys** | **Calculated, not measured.** The 100 were made by a script in separate visits on the fast connection, and their time is added to the opening |
| **Runs** | 15 of each, with React today twice. In parentheses are 95% intervals |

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
- **What reading more code costs,** measured from both sides with release 24 on our server: we added code that never runs to React today, and took code out of ours. In Firefox, 5,000 tokens more, like names, numbers and brackets, make a page open about 1.6 ms later (0.8 to 2.3), and that explains most of what we lose there: with 23,000 more tokens, as many as we have, React today opened a page as late as ours. In Chrome's engine, the number of functions counts too, even if they never run. Of the 4.1 ms that we lose there, nearly half comes from the larger amount of code and about a third from having 475 more functions: 10,000 tokens more cost about 0.8 ms, and 100 more functions 0.2 to 0.3. We measured each of the two alone, not a version without both. **Nearly all of that is before our first line runs:** in release 25, the page waits 3.4 to 3.6 ms longer until another thread has read the script. React today gets 1.7 ms slower too (0.4 to 3.0) if we add 500 small functions that nobody calls. The first click while a page opens loses about 1.5 to 2 ms more. For the click itself, the browser compiles 123 of our functions, and 77 of React today's, which probably explains it.
- **Putting React in a file of its own doesn't close the gap,** because the page waits for that file either way. But it can help both: in an app with 700 KB of its own code, opening a page got about 5 ms faster in Chrome's engine and 13 to 26 in Firefox if React's file was preloaded with `modulepreload`, with React today just as much. In Safari's engine it gained nothing. Without the preload, two files are slower than one. That was with release 25, without a network in between.
- **In Safari's engine,** the larger file wasn't the reason for the largest loss, a page from a server. That was a repaint, and it's fixed.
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

### What keeping interrupted work is for

About half of that code keeps the unfinished tree, and knows what changed while it waited: updates, contexts and stores. The rest is for cases where that's not enough: a component above the page renders again, new content has to keep its state, data arrives next to something that's finished, and someone types again before a deferred list is done. We turned off each part in 17 pages, most of which open in 0.6 s while someone types. Without any of it, 14 of them take 5.6 s or never open, because each key makes React start over. The part for the React Compiler matters as much: if the text is in the component around a compiled page, it opens in 0.6 s instead of 5.5.

**Most of what people do never needs it.** In two realistic apps with a processor that's 6 times slower, it saved fewer than 60 calls of components in 13 of 16 things that someone does, and mostly none. Whoever waits for a result gets it just as fast without. It helps if someone goes on while React still works: deleting a search right after typing it calls 637 components instead of 831, and picking a filter and typing right after it 676 instead of 913. The 17 pages are made to need it, so they show what it can do, and not what an ordinary app gains.

## What the extra size buys

**Since release 28, there's hardly any extra size left without hydration.** A small app that only calls `createRoot` has 67.4 KB of React, and 67.1 with React today, bundled with Vite 8 and gzipped. With `hydrateRoot`, it's 73.4 and 67.2 KB. The rest of this part is from before that, when it was 76.6 and 82.5 KB.

**Conditions:** release 18 against React’s `main` at b8346a2. A small app that only calls `createRoot`, bundled and minified with esbuild and gzipped.

**Where it is.** Gzip makes everything smaller together, so each part gets its share by its length:

| Part of React | React today | This branch | Difference | |
| --- | --- | --- | --- | --- |
| Updates without fibers | 1.0 KB | 9.0 KB | 🔴 +7.9 KB | Only what changed is compared and updated. [Gone since](BRANCH.md#-lessons-and-dead-ends) |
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

**Hydrating is only a small part of it.** With release 27, an app with `hydrateRoot` is 5.9 KB larger than one with `createRoot`. With React today, both are the same size, because it puts its code for hydrating into every app. Compared by what it does, ours is about 1.5 KB larger, and nearly all of that is fixes, such as keeping what someone typed before React started and waiting for HTML that's still arriving.

**It didn't grow because of leftovers.** We left out one condition, branch, call or statement of the core at a time, 8,437 in all, and random apps looked for a difference. The largest one that nobody missed is 138 bytes, and it's there for speed. So React only gets clearly smaller if a feature goes.

**What each part is worth.** An app that uses `hydrateRoot` is 15.6 KB larger than with React today in [release 27](https://github.com/sebmck/react/releases/tag/one-update-path-3e18c04463). In release 18, it was about 12 KB. We took out one part after the other and built it again, to see what each costs and what gets slower without it. "Work" is the number of instructions, not time. The parts share code, so they don't add up exactly.

| Part | Size | Without it |
| --- | --- | --- |
| **Updates without fibers.** Most updates change the page directly, without copying React's internal tree first. [Gone since](BRANCH.md#-lessons-and-dead-ends) | 5.3 KB | 25 to 48% more work if all rows of a list update. In a realistic app, 9% more to change the theme, and 3% to type |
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

## How many instructions actions take

**Conditions:** [release 18](https://github.com/sebmck/react/releases/tag/one-update-path-3e6c119b69) against React’s `main` at b8346a2, on the server, in Chromium 161 without a window. It counts the instructions of all of the page’s work, and not only React’s.

**These apps were bundled with esbuild, and part of the gain comes from that.** Our packages are ES modules, and React today is CommonJS. For CommonJS, esbuild makes an object for each file that imports React, 468 in react-admin, and reading `useState` through those takes longer. In a newer count of react-admin with [release 27](https://github.com/sebmck/react/releases/tag/one-update-path-3e18c04463), that was 13.4 of the 17.6 million instructions that an action saves. Rolldown, which is in Vite 8, only makes 2 such objects for the whole app. We’re counting all of these apps again with Rolldown.

This is how many more or fewer instructions an action takes than with React today, in the same apps as [above](#the-apps). "The first times" is the first 80 in a new browser, added up. "After many times" is what one takes after 320, because V8 isn't done before that:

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

## What isn’t measured

- **Safari itself,** on a Mac or an iPhone. We only have Playwright’s build of its engine.
- **Phones.** A slower processor is imitated, and only for the page’s main thread.
- **A screen and a graphics card.** All browsers run without a window.
- **Real apps, long lists and memory in Firefox and Safari’s engine.**
- **An ordinary app on a slow processor in Firefox and Safari’s engine.** They don’t have a setting for that.
- **Development builds and rendering on a server with a current release.** We had a graph of both from December 22, and it’s too old to show.
- **Speedometer with React’s `main`,** and everything else with npm’s `react@19.3.1`.

## The rules for these numbers

We’ve had graphs that left out what’s slower, and numbers from old versions next to new ones. Remembering to fix that doesn’t work, so these are the rules:

1. **Every case that we measure is in the graphs.** Nobody picks them. A case without a result shows as "not measured", and one that's left out needs a reason in this guide.
2. **Every case should run in every browser that can run it.** That isn’t so yet, see above. And in each graph the slowest comes first.
3. **Numbers belong to a release.** For each release, everything is measured again with exactly the files that people download. Older numbers count as missing.
4. **A slow case that someone finds is added before it's fixed,** and it stays after that. So the list grows, and a fix can't make a case disappear.
5. **When we change how we measure,** we show the old and the new way next to each other once, and say what got worse.
6. **A result counts if it's larger than the noise.** The same build runs twice, and we say how far it's from itself. A gain in instructions is only called faster once it shows in time.
7. **Someone else looks for what's missing.** For each release, an agent that didn't write the code searches random apps for slower cases, and reads the claims against the data.
8. **Text gets its numbers from the data** where it can. A number that's written by hand names its version.

**Where we break them today:** this page has numbers from releases 10 and 17 to 25. All timings on the Mac are being repeated with release 25 now. About 350 numbers in the text are written by hand.

## How to measure it yourself

Everything is in [`fixtures/update-bench`](fixtures/update-bench). You need two builds of React, and these make them:

```sh
CHANNEL=stable node build.js /tmp/before b8346a23d1
CHANNEL=stable node build.js /tmp/after
```

Then compare them:

```sh
yarn small /tmp/before /tmp/after            # Small updates
CPU=6 yarn scenarios /tmp/before /tmp/after  # An ordinary app
yarn list-operations /tmp/before /tmp/after  # Create, change and clear lists
yarn updates /tmp/before /tmp/after          # Long lists
yarn interruptions /tmp/before /tmp/after
yarn lists /tmp/before /tmp/after
yarn hydration /tmp/before /tmp/after
yarn memory /tmp/before /tmp/after
yarn size /tmp/before /tmp/after
```

`BROWSER=firefox` or `BROWSER=webkit` in front uses that browser, and `ROUNDS=9` more rounds. Speedometer and the seven real apps aren’t in this repository yet.

- Compare with a build of React without these changes, and with the previous commit.
- Close everything else. With other work on the machine, plain rows were 1.12x faster in one run and the same in the next.
- Compare a build with a copy of itself first. A smaller difference than that means nothing.
- Check that a new benchmark measures what it says. "Every row reads a store" and "every row has a component that reads a store" gave opposite results.

`yarn lists` also checks that nothing grows faster than the tree. Run it after each change to how children are compared, added or removed. It exits with 1 if four times as many elements take more than eight times as long.

### Profiling

```sh
PROFILE=1 yarn rows /tmp/before /tmp/after --only plain
PROFILE=1 yarn updates /tmp/before /tmp/after --only inside
```

This prints the functions with the largest difference between two builds: how long each takes in one update, and how often it's called. The number of calls is exact and doesn't need an idle machine, so look at that first. If a function is called twice as often as there are components, something is done twice.

It also saves a profile of each build in `fixtures/update-bench/profiles`. Open those in the Performance panel of Chrome DevTools. Function names are readable, because these builds aren't minified.

Compare the totals of whole phases before single functions. Work often only moves: here, `commitDirectUpdates` does what `commitMutationEffectsOnFiber` and others do in React today.

**Other engines.** What's faster in Chromium can be slower in Firefox and Safari, so count in all three. In Firefox, our compiled code costs as much as React's today. What's slower is creating objects that live from the render to the commit. Firefox keeps 16 fields inside of an object, and more need a second allocation. An object that gets its fields one by one has to grow, so create it as a literal with all of them. Reusing objects helped Firefox, but made Chromium slower. What helps everywhere is an object that isn't needed at all.

## All numbers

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

This is [release 23](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f) against React’s `main` at b8346a2.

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
| Move the mouse in a page with 20 rows. Only React’s own part of it | 15.3 µs | 5.45 µs | 🟢 2.8x faster |
| Move the mouse in a page with 200 rows. Only React’s own part of it | 17.1 µs | 5.85 µs | 🟢 2.9x faster |
| An error in a transition. That was interrupted | 114 µs | 31.2 µs | 🟢 3.7x faster |
| Change an unread context. Above 100 rows | 2.55 µs | 0.60 µs | 🟢 4.3x faster |

This is [release 23](https://github.com/sebmck/react/releases/tag/one-update-path-63677c336f) against React’s `main` at b8346a2.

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

This is [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) against React’s `main` at b8346a2.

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

This is [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) against React’s `main` at b8346a2.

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

This is [release 24](https://github.com/sebmck/react/releases/tag/one-update-path-d14eb92c8e) against React’s `main` at b8346a2.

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

This is [release 17](https://github.com/sebmck/react/releases/tag/one-update-path-0db9d4bd59) against React’s `main` at b8346a2.

**Long lists and big pages**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| Update nested components. 100 chains, each 300 deep | 2.30 ms | 2.60 ms | 🔴 13% slower |
| Mount 10,000 rows. After a warm-up | 7.30 ms | 7.35 ms | ⚪ About the same |
| Change a context. 10,000 components read it | 2.10 ms | 2.10 ms | ⚪ About the same |
| Type into 1 of 1,000 fields. All of them share their state | 0.50 ms | 0.50 ms | ⚪ About the same |
| Hydrate 10,000 rows. The first time in a page | 19.8 ms | 18.4 ms | 🟢 8% faster |
| Update 10,000 components. Each one sets its own state | 2.80 ms | 2.55 ms | ⚪ Unclear |
| Update all 10,000 rows. Every row has new props | 3.90 ms | 3.30 ms | ⚪ Unclear |
| Update a store. 10,000 components read it | 3.15 ms | 2.60 ms | 🟢 21% faster |
| Switch pages. While another one still opens, no router | 123.3 ms | 72.3 ms | 🟢 71% faster |
| Update 100 places in a page. State that is 10 levels deep | 0.14 ms | 0.0600 ms | 🟢 2.3x faster |
| Remove 10,000 rows. After a warm-up | 2.90 ms | 0.80 ms | 🟢 3.6x faster |
| Update 100 of 4,000 rows. Each one sets its own state | 0.16 ms | 0.0350 ms | 🟢 4.7x faster |
| Open a page while someone types. Until it opens | 5.92 s | 0.97 s | 🟢 6.1x faster |
| Reverse a list. 10,000 rows with their own lists | 214.9 ms | 19.8 ms | 🟢 11x faster |
| Change a context for 1 reader. In a page with 2,000 rows | 0.11 ms | 0.0075 ms | 🟢 15x faster |
| Fill an empty list. 16,000 rows, script only | 206.8 ms | 4.50 ms | 🟢 46x faster |
| Update 1 row of 10,000. The other rows are memoized | 0.31 ms | 0.0007 ms | 🟢 440x faster |

This is [release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67) against React’s `main` at b8346a2.

**Memory and size: this branch compared to React today**

| | React today | This branch | Change |
| --- | --- | --- | --- |
| react-dom/client with hydrateRoot. The stable build in an app, minified and gzipped | 67.2 KB | 82.8 KB | 🔴 23% larger |
| react-dom/client with createRoot. The stable build in an app, minified and gzipped | 67.1 KB | 76.8 KB | 🔴 14% larger |
| Memory of an ordinary page. After 200 updates | 2.55 MB | 2.66 MB | 🔴 4% more |
| Memory after 10 interruptions. 10,000 rows | 21.4 MB | 19.5 MB | 🟢 9% less |
| Memory after an update. 10,000 rows | 21.1 MB | 12.3 MB | 🟢 42% less |

This is [release 27](https://github.com/sebmck/react/releases/tag/one-update-path-3e18c04463) and [release 25](https://github.com/sebmck/react/releases/tag/one-update-path-12fbc1dd67) against React’s `main` at b8346a2.

</details>

<!-- /numbers -->

**Moving the mouse takes much more than React's part.** The two rows above leave out what the browser needs, and a script sends the events. With a real mouse and the browser's work, each new element under it takes 105 to 132 µs in Chromium with release 26, and 153 to 161 with React today. So that's 1.2 to 1.5 times as fast, not 2.8. In Firefox, it's 171 to 205 instead of 216 to 225. If a script sends the events there and every element has `onMouseEnter`, release 26 is about 20% slower than React today. In Safari's engine, a real mouse takes 105 to 131 µs instead of 150 to 161, so it's 1.2 to 1.5 times as fast there too. That's from 15 rounds in Chromium and WebKit, and 9 in Firefox, on our server.

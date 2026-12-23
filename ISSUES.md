# React's open issues, sorted

Which of React's open issues should this branch fix? This is the state of December 22, 2026: 496 issues about React itself. About 400 others are about the compiler, ESLint and DevTools, which this branch doesn't change.

**Most of this comes from reading the issue and the code, not from running anything.** An issue is only fixed once it has a test that fails without the change. If something here is wrong, please [open an issue](https://github.com/sebmck/react/issues) on this fork. Don't comment on React's own issues because of this list.

Impact is how many people it affects and how badly, from 1 to 5. Effort goes from 1, a small change, to 5, a redesign.

| | Issues |
| --- | --- |
| [Should be fixed](#should-be-fixed) | 110 |
| [Probably fixed already](#probably-fixed-already) | 24 |
| [Needs a test to know](#needs-a-test-to-know) | 32 |
| [Needs a decision](#needs-a-decision) | 147 |
| [Somewhere else](#somewhere-else) | 38 |
| [Nothing to fix](#nothing-to-fix) | 145 |

## Should be fixed

| Issue | Problem | Impact | Effort | State |
| --- | --- | --- | --- | --- |
| [#37695](https://github.com/react/react/issues/37695) | With the document as root, as in Next.js, onSelect misses selection changes. If any other root or portal was created first, the document gets no event listeners at all and nothing can be clicked. | 5 | 1 | Fixed in [`9d76044`](https://github.com/sebmck/react/commit/9d7604415b) |
| [#37288](https://github.com/react/react/issues/37288) | A server keeps the data of finished renders in memory, up to a crash under load. | 5 | 1 | Fixed in [`fafb80b`](https://github.com/sebmck/react/commit/fafb80ba49) |
| [#30580](https://github.com/react/react/issues/30580) | After a form action, a controlled select jumps to its first option and no longer matches the state. | 5 | 2 | Fixed in [`75f5f49`](https://github.com/sebmck/react/commit/75f5f499fb) |
| [#37321](https://github.com/react/react/issues/37321) | If hydration is faster than the HTML arrives, React throws the page away and renders it again. | 5 | 4 | Fixed in [`ad8d992`](https://github.com/sebmck/react/commit/ad8d992ec4) |
| [#38431](https://github.com/react/react/issues/38431) | A Suspense fallback stays forever if the async action it waits for finishes before the fallback commits. | 4 | 1 | Fixed in [`bb16ee1`](https://github.com/sebmck/react/commit/bb16ee1342) |
| [#38398](https://github.com/react/react/issues/38398) | A boundary that has not hydrated yet misses a context change if something next to it has work, and then fails to hydrate. | 4 | 1 | Fixed in [`bab6d74`](https://github.com/sebmck/react/commit/bab6d74cfd) |
| [#38389](https://github.com/react/react/issues/38389) | A portal that mounts in a transition throws if its own child resolves right after, and contexts then return wrong values for the rest of the page's life. | 4 | 1 | Fixed in [`cda53d1`](https://github.com/sebmck/react/commit/cda53d1a32) |
| [#38359](https://github.com/react/react/issues/38359) | Unmounting a title, meta or link that a script already removed from the head throws, and breaks the commit. | 4 | 1 | Fixed in [`fcb5915`](https://github.com/sebmck/react/commit/fcb5915729) |
| [#38038](https://github.com/react/react/issues/38038) | FormData inside of the arguments of a Server Action arrives empty if its part has the number 10 or higher. | 4 | 1 | Fixed in [`60e4474`](https://github.com/sebmck/react/commit/60e4474d4c) |
| [#36594](https://github.com/react/react/issues/36594) | A boundary that has not hydrated yet misses a context change, and then shows old content or an error. | 4 | 1 | Fixed in [`bab6d74`](https://github.com/sebmck/react/commit/bab6d74cfd) |
| [#38789](https://github.com/react/react/issues/38789) | A finished request keeps its callbacks and written objects as long as a timer or other async work from the render is alive. | 4 | 2 | Fixed in [`dde4f03`](https://github.com/sebmck/react/commit/dde4f03a2f) |
| [#38696](https://github.com/react/react/issues/38696) | Every component that bails out walks up through all its ancestors to look for changed providers, so a render can cost bailouts times depth. | 4 | 2 | Fixed in [`e32c712`](https://github.com/sebmck/react/commit/e32c712ae7) |
| [#38490](https://github.com/react/react/issues/38490) | If the HTML of an Activity is not there yet when it hydrates, later transitions show fallbacks over content that was already visible. | 4 | 2 | Fixed in [`42c4105`](https://github.com/sebmck/react/commit/42c410518c) |
| [#38428](https://github.com/react/react/issues/38428) | Many unrelated updates in separate tasks throw "Maximum update depth exceeded", although nothing loops. | 4 | 2 | Fixed in [`b86aa68`](https://github.com/sebmck/react/commit/b86aa6825f) |
| [#38322](https://github.com/react/react/issues/38322) | A streamed response fails with an internal error if a component throws while the connection is slow. | 4 | 2 | Fixed in [`90f8da5`](https://github.com/sebmck/react/commit/90f8da57af) |
| [#37899](https://github.com/react/react/issues/37899) | A component loses its state if its type changes from a lazy component to what that resolved to, as with Server Components. | 4 | 2 | Fixed in [`047cabf`](https://github.com/sebmck/react/commit/047cabf1fd) |
| [#35056](https://github.com/react/react/issues/35056) | While a page streams, $RS throws if the fallback that its placeholder was in has already been replaced. | 4 | 2 | Fixed in [`0efa5b4`](https://github.com/sebmck/react/commit/0efa5b4070) |
| [#34556](https://github.com/react/react/issues/34556) | An effect never runs for its new dependencies if a setState without a change follows a pending transition. | 4 | 2 | Fixed in [`35d3434`](https://github.com/sebmck/react/commit/35d34344cb) |
| [#31695](https://github.com/react/react/issues/31695) | After a form action or form.reset(), controlled checkboxes and radios show their first value and not the state. | 4 | 2 | Fixed in [`75f5f49`](https://github.com/sebmck/react/commit/75f5f499fb) |
| [#23301](https://github.com/react/react/issues/23301) | autoFocus in a dialog doesn't work, because React focuses the field while the dialog is still closed. | 4 | 2 | Fixed in [`afb3a60`](https://github.com/sebmck/react/commit/afb3a60443) |
| [#17355](https://github.com/react/react/issues/17355) | In Firefox, an alert or breakpoint during a render lets the next task run, and React throws "Should not already be working". | 4 | 2 | Fixed in [`b74f6d5`](https://github.com/sebmck/react/commit/b74f6d5a12) |
| [#38444](https://github.com/react/react/issues/38444) | With hundreds of named view transitions, every transition blocks the page for seconds. | 4 | 3 | Fixed in [`6cf97ed`](https://github.com/sebmck/react/commit/6cf97ed884) |
| [#35966](https://github.com/react/react/issues/35966) | Going back shows the Suspense fallback instead of keeping the current page, although it's in startTransition. | 4 | 3 | Fixed in [`0e68bae`](https://github.com/sebmck/react/commit/0e68bae92b) |
| [#35125](https://github.com/react/react/issues/35125) | A large page of Server Components is split into thousands of tiny rows. | 4 | 3 | Fixed in [`cbe9c73`](https://github.com/sebmck/react/commit/cbe9c73bb3) |
| [#38881](https://github.com/react/react/issues/38881) | A Server Components stream that is cancelled leaves its queue for tainted values in a global set forever. | 3 | 1 | Fixed in [`ca95ee0`](https://github.com/sebmck/react/commit/ca95ee0476) |
| [#38872](https://github.com/react/react/issues/38872) | A lazy component suspends and shows its fallback although the promise it gets was already resolved and tracked by React. | 3 | 1 | Fixed in [`37d17b0`](https://github.com/sebmck/react/commit/37d17b0b03) |
| [#38478](https://github.com/react/react/issues/38478) | Clicks on nodes that React did not create, such as translated text, are lost inside of a hydrated Suspense or Activity. | 3 | 1 | Fixed in [`fc53396`](https://github.com/sebmck/react/commit/fc53396526) |
| [#38452](https://github.com/react/react/issues/38452) | After a view transition, an inline element with one block inside keeps display: block and negative margins forever. | 3 | 1 | Fixed in [`bdee475`](https://github.com/sebmck/react/commit/bdee475cca) |
| [#38394](https://github.com/react/react/issues/38394) | Hydration takes the import map that React itself added for the first inline script in the head. | 3 | 1 | Fixed in [`c19b785`](https://github.com/sebmck/react/commit/c19b785d50) |
| [#38118](https://github.com/react/react/issues/38118) | A stylesheet that fails to load causes an unhandled promise rejection, although React already handles the failure. | 3 | 1 | Fixed in [`0b534d5`](https://github.com/sebmck/react/commit/0b534d58f3) |
| [#38043](https://github.com/react/react/issues/38043) | A field named "reset" makes React throw after a form action, and one named "method" breaks useFormStatus().method. | 3 | 1 | Fixed in [`275a7db`](https://github.com/sebmck/react/commit/275a7db8ae) |
| [#37804](https://github.com/react/react/issues/37804) | React Refresh keeps roots in memory forever if they unmount before their first render commits, or commit null twice. | 3 | 1 | Fixed in [`b91a844`](https://github.com/sebmck/react/commit/b91a844cd6) |
| [#37765](https://github.com/react/react/issues/37765) | The first view transition in a root on a ShadowRoot throws, and the root never updates again. | 3 | 1 | Fixed in [`080ea9c`](https://github.com/sebmck/react/commit/080ea9c02a) |
| [#37561](https://github.com/react/react/issues/37561) | In development, a redirect in a Server Component can throw "cannot have a negative time stamp". | 3 | 1 | Fixed in [`e14eb69`](https://github.com/sebmck/react/commit/e14eb699ee) |
| [#38817](https://github.com/react/react/issues/38817) | On Bun, renderToPipeableStream writes every small string to the destination by itself. | 3 | 2 | Fixed in [`5ba5982`](https://github.com/sebmck/react/commit/5ba5982d86) |
| [#38491](https://github.com/react/react/issues/38491) | If a page falls back to rendering on the client, its JSON-LD script is there twice. | 3 | 2 | Fixed in [`21be78e`](https://github.com/sebmck/react/commit/21be78e48b) |
| [#38441](https://github.com/react/react/issues/38441) | A memo component loses its state if it's rendered through another lazy wrapper that resolves to the same memo. | 3 | 2 | Fixed in [`047cabf`](https://github.com/sebmck/react/commit/047cabf1fd) |
| [#38164](https://github.com/react/react/issues/38164) | Links and meta tags that stream in after the shell stay in the body after hydration. | 3 | 2 | Fixed in [`589cd8f`](https://github.com/sebmck/react/commit/589cd8f4c3) |
| [#38081](https://github.com/react/react/issues/38081) | Reordering inputs in a shadow root loses the focus and the selection. | 3 | 2 | Fixed in [`0da84c3`](https://github.com/sebmck/react/commit/0da84c34b0) |
| [#37809](https://github.com/react/react/issues/37809) | An error boundary shows an error that a second try would have fixed, if hydration interrupted that try. | 3 | 2 | Fixed in [`93e945d`](https://github.com/sebmck/react/commit/93e945df63) |
| [#37666](https://github.com/react/react/issues/37666) | Streamed Suspense content stays behind its fallback in a tab that opened in the background, until someone looks at it. | 3 | 2 | Fixed in [`1aafb37`](https://github.com/sebmck/react/commit/1aafb37d9f) |
| [#37374](https://github.com/react/react/issues/37374) | An act() inside of an effect that another act() is flushing clears the queue, warns wrongly, and leaves updates unflushed. | 3 | 2 | Fixed in [`ad0048a`](https://github.com/sebmck/react/commit/ad0048aade) |
| [#35446](https://github.com/react/react/issues/35446) | Events of custom elements do not work after hydration until the component renders with another handler. | 3 | 2 | Fixed in [`7d2abf7`](https://github.com/sebmck/react/commit/7d2abf7339) |
| [#35126](https://github.com/react/react/issues/35126) | In development, React reads every property of props to log them for the Performance panel, which calls getters that throw or have side effects. | 3 | 2 | Fixed in [`896b8cf`](https://github.com/sebmck/react/commit/896b8cf631) |
| [#35028](https://github.com/react/react/issues/35028) | A forwardRef component that gets a ref receives a new props object in every render, so memoization by props never works. | 3 | 2 | Fixed in [`0f64349`](https://github.com/sebmck/react/commit/0f643492dc) |
| [#31790](https://github.com/react/react/issues/31790) | use() with a new promise in every render loops forever, without the warning about uncached promises, if the promise takes a while. | 3 | 2 | Fixed in [`897021c`](https://github.com/sebmck/react/commit/897021cc00) |
| [#31702](https://github.com/react/react/issues/31702) | Code from the compiler crashes in Server Components with "Cannot read properties of undefined (reading 'H')". | 3 | 2 | Fixed in [`a53f445`](https://github.com/sebmck/react/commit/a53f4455be) |
| [#24391](https://github.com/react/react/issues/24391) | If the first Hook of a component is conditional, development logs "Expected static flag was missing" instead of naming the Hook. | 3 | 2 | Fixed in [`0e1ae74`](https://github.com/sebmck/react/commit/0e1ae74bf1) |
| [#19078](https://github.com/react/react/issues/19078) | After a form is reset, the next click on a checkbox doesn't call onChange. | 3 | 2 | Fixed in [`75f5f49`](https://github.com/sebmck/react/commit/75f5f499fb) |
| [#7711](https://github.com/react/react/issues/7711) | Clicking text inside of a button in a disabled fieldset still calls onClick. | 3 | 2 | Fixed in [`a70ac22`](https://github.com/sebmck/react/commit/a70ac2260e) |
| [#37712](https://github.com/react/react/issues/37712) | Types from addTransitionType go to whichever commit is next, so the transition they belong to doesn't animate. | 3 | 3 | Fixed in [`6dacda8`](https://github.com/sebmck/react/commit/6dacda8c08) |
| [#25282](https://github.com/react/react/issues/25282) | If a listener outside of React updates state in the capture phase of a click, a checkbox can't be checked and onChange never fires. | 3 | 3 | Fixed in [`9fca75f`](https://github.com/sebmck/react/commit/9fca75f776) |
| [#21094](https://github.com/react/react/issues/21094) | Setting state in a click listener outside of React keeps controlled radios and checkboxes from changing. | 3 | 3 | Fixed in [`9fca75f`](https://github.com/sebmck/react/commit/9fca75f776) |
| [#13424](https://github.com/react/react/issues/13424) | If a listener outside of React sets state in the capture phase, typing in a controlled input does nothing. | 3 | 3 | Fixed in [`9fca75f`](https://github.com/sebmck/react/commit/9fca75f776) |
| [#38085](https://github.com/react/react/issues/38085) | In development, each async operation on the server keeps everything that led to it in memory. | 3 | 4 | Fixed in [`904dc1e`](https://github.com/sebmck/react/commit/904dc1e557) |
| [#38561](https://github.com/react/react/issues/38561) | onToggle and onBeforeToggle never fire on a custom element with a popover that was rendered on the client. | 2 | 1 | Fixed in [`e319864`](https://github.com/sebmck/react/commit/e3198641d4) |
| [#38522](https://github.com/react/react/issues/38522) | Reading the connection speed can throw during a commit if navigator.connection becomes null between two reads. | 2 | 1 | Fixed in [`6aa1a20`](https://github.com/sebmck/react/commit/6aa1a20132) |
| [#38500](https://github.com/react/react/issues/38500) | In development, an error without stack frames and with a message of 1,024 characters or more crashes the Server Components client. | 2 | 1 | Fixed in [`c4fd0d9`](https://github.com/sebmck/react/commit/c4fd0d95a7) |
| [#38486](https://github.com/react/react/issues/38486) | Aborting a Server Components render gives onError a different error for streams than for other tasks. | 2 | 1 | Fixed in [`3fe7f46`](https://github.com/sebmck/react/commit/3fe7f46d92) |
| [#38481](https://github.com/react/react/issues/38481) | A portal whose only child is 0 is empty after an update. | 2 | 1 | Fixed in [`2cbee92`](https://github.com/sebmck/react/commit/2cbee92c1b) |
| [#38476](https://github.com/react/react/issues/38476) | After a commit that waited for images, a 60 s timer keeps those images and their removed page in memory. | 2 | 1 | Fixed in [`88bf88c`](https://github.com/sebmck/react/commit/88bf88c179) |
| [#38454](https://github.com/react/react/issues/38454) | The error message for a value that cannot be sent to the client overflows the stack if the value contains itself. | 2 | 1 | Fixed in [`1635bd2`](https://github.com/sebmck/react/commit/1635bd2425) |
| [#38453](https://github.com/react/react/issues/38453) | The webpack plugin for Server Components lists no files for a chunk if its first file is CSS. | 2 | 1 | Fixed in [`be2b452`](https://github.com/sebmck/react/commit/be2b4520be) |
| [#38331](https://github.com/react/react/issues/38331) | [server without Buffer] A Blob of about 200 KB throws a RangeError when it's turned into a data URL. | 2 | 1 | Fixed in [`feae121`](https://github.com/sebmck/react/commit/feae1212eb) |
| [#38330](https://github.com/react/react/issues/38330) | credentialless="" on an iframe is dropped without a warning, although it used to work. | 2 | 1 | Fixed in [`db22b92`](https://github.com/sebmck/react/commit/db22b92c33) |
| [#38253](https://github.com/react/react/issues/38253) | Listeners and observers of a Fragment ref do not reach children that hydrate later. | 2 | 1 | Fixed in [`1a59925`](https://github.com/sebmck/react/commit/1a59925f37) |
| [#38183](https://github.com/react/react/issues/38183) | If onSubmit removes the submit button with flushSync, the form action never runs. | 2 | 1 | Fixed in [`275a7db`](https://github.com/sebmck/react/commit/275a7db8ae) |
| [#38177](https://github.com/react/react/issues/38177) | [server] Destroying the unread result of prerenderToNodeStream leaves its abort listener on the caller's signal, and that keeps the request in memory. | 2 | 1 | Fixed in [`2316800`](https://github.com/sebmck/react/commit/2316800687) |
| [#38176](https://github.com/react/react/issues/38176) | onSelect doesn't fire for keyboard selections in an input inside of a shadow root. | 2 | 1 | Fixed in [`9e02108`](https://github.com/sebmck/react/commit/9e021087b6) |
| [#38163](https://github.com/react/react/issues/38163) | Controlled radios with type="RADIO" end up all unchecked after a click that doesn't change the state. | 2 | 1 | Fixed in [`c333b66`](https://github.com/sebmck/react/commit/c333b66a57) |
| [#38161](https://github.com/react/react/issues/38161) | In tests, a React task that runs after the DOM was torn down throws 'window is not defined'. | 2 | 1 | Fixed in [`daa9749`](https://github.com/sebmck/react/commit/daa97494a6) |
| [#38042](https://github.com/react/react/issues/38042) | Numbers for shapeImageThreshold, mathDepth and mask-border styles get px added, so browsers drop them. | 2 | 1 | Fixed in [`fa4d3ba`](https://github.com/sebmck/react/commit/fa4d3ba3da) |
| [#38031](https://github.com/react/react/issues/38031) | After an act() callback throws, later updates outside of act go to a queue that nothing flushes, so they never render. | 2 | 1 | Fixed in [`061a266`](https://github.com/sebmck/react/commit/061a26620b) |
| [#37837](https://github.com/react/react/issues/37837) | A form with a field named "action" cannot be submitted before hydration. | 2 | 1 | Fixed in [`198711d`](https://github.com/sebmck/react/commit/198711dad9) |
| [#37676](https://github.com/react/react/issues/37676) | Server rendering with useActionState fails in Node if FIPS mode is on, because it hashes with MD5. | 2 | 1 | Fixed in [`0f5f324`](https://github.com/sebmck/react/commit/0f5f324f7f) |
| [#37652](https://github.com/react/react/issues/37652) | After a streamed boundary is revealed with a view transition, view-transition-class has the value of view-transition-name. | 2 | 1 | Fixed in [`f0f4981`](https://github.com/sebmck/react/commit/f0f4981bb0) |
| [#29902](https://github.com/react/react/issues/29902) | [development only] createElement throws if its props are false, for example from {...(condition && props)} with the old JSX transform. | 2 | 1 | Fixed in [`5afcc0b`](https://github.com/sebmck/react/commit/5afcc0b24a) |
| [#27872](https://github.com/react/react/issues/27872) | A property that is undefined is missing when it arrives in a Client Component. | 2 | 1 | Fixed in [`d71750b`](https://github.com/sebmck/react/commit/d71750bb4e) |
| [#24469](https://github.com/react/react/issues/24469) | A select with size selects its first option if the value matches none. | 2 | 1 | Fixed in [`8fe57f3`](https://github.com/sebmck/react/commit/8fe57f3bfd) |
| [#21559](https://github.com/react/react/issues/21559) | Moving the mouse quickly over something that's being removed throws in Firefox. | 2 | 1 | Fixed in [`e81b0ed`](https://github.com/sebmck/react/commit/e81b0ed6f4) |
| [#14785](https://github.com/react/react/issues/14785) | defaultValue on a submit or reset input isn't shown at first. | 2 | 1 | Fixed in [`7c8490a`](https://github.com/sebmck/react/commit/7c8490ac0f) |
| [#11877](https://github.com/react/react/issues/11877) | A number input is cleared while typing if the app sets its value to NaN. | 2 | 1 | Fixed in [`0c63648`](https://github.com/sebmck/react/commit/0c63648e59) |
| [#38887](https://github.com/react/react/issues/38887) | In development, rendering a deep tree on the server overflows the stack, because every element is wrapped in console.createTask().run(). | 2 | 2 | Fixed in [`f7d64bd`](https://github.com/sebmck/react/commit/f7d64bd73d) and [`3249ecb`](https://github.com/sebmck/react/commit/3249ecba17) |
| [#38732](https://github.com/react/react/issues/38732) | If React fails while handling an error, for example because a componentDidCatch getter throws, context providers stay on the stack, and other roots read the wrong value. | 2 | 2 | Fixed in [`2b7a320`](https://github.com/sebmck/react/commit/2b7a320b27) |
| [#38554](https://github.com/react/react/issues/38554) | Rendering a JSON script on the client throws if a page enforces Trusted Types without a default policy. | 2 | 2 | Fixed in [`ffcc310`](https://github.com/sebmck/react/commit/ffcc3108bc) |
| [#38485](https://github.com/react/react/issues/38485) | [development only] If StrictMode mounts in an update together with a parent outside of it, its effects don't run twice. | 2 | 2 | Fixed in [`021cb76`](https://github.com/sebmck/react/commit/021cb7690b) |
| [#38477](https://github.com/react/react/issues/38477) | A submit input with a Server Action as formAction does not hydrate if it is the last child of anything but a form or button. | 2 | 2 | Fixed in [`547d50b`](https://github.com/sebmck/react/commit/547d50bbd3) |
| [#38451](https://github.com/react/react/issues/38451) | Decoding the arguments of a Server Action never finishes if the parser is closed early, and accepts files that were cut off. | 2 | 2 | Fixed in [`07166ed`](https://github.com/sebmck/react/commit/07166edf47) |
| [#38040](https://github.com/react/react/issues/38040) | If a store notifies one root while another one renders, contexts can be null in all roots afterwards. | 2 | 2 | Fixed in [`e6f4bc2`](https://github.com/sebmck/react/commit/e6f4bc2786) |
| [#37655](https://github.com/react/react/issues/37655) | Development warns about a changed order of hooks if a component suspends twice with use() and only has hooks like useContext in between. | 2 | 2 | Fixed in [`a4e41d6`](https://github.com/sebmck/react/commit/a4e41d6fa3) |
| [#25719](https://github.com/react/react/issues/25719) | Adding the first effect during a hot reload, or a conditional one, logs an internal React error. | 2 | 2 | Fixed in [`0e1ae74`](https://github.com/sebmck/react/commit/0e1ae74bf1) |
| [#23324](https://github.com/react/react/issues/23324) | A form with an input named nodeName, or a global variable with that name, crashes events and hydration. | 2 | 2 | Fixed in [`af18b48`](https://github.com/sebmck/react/commit/af18b482f0) |
| [#22214](https://github.com/react/react/issues/22214) | After a component calls renderToString, its next hook throws. | 2 | 2 | Fixed in [`0df7b29`](https://github.com/sebmck/react/commit/0df7b29069) |
| [#16416](https://github.com/react/react/issues/16416) | Calling renderToString inside of useMemo while rendering on the server throws. | 2 | 2 | Fixed in [`0df7b29`](https://github.com/sebmck/react/commit/0df7b29069) |
| [#6284](https://github.com/react/react/issues/6284) | A field named "nodeName" makes the events of its form throw, and one with the id "style" takes the form's styles. | 2 | 2 | Fixed in [`cf24b02`](https://github.com/sebmck/react/commit/cf24b02957) |
| [#37907](https://github.com/react/react/issues/37907) | Aborting a prerender that resumes another one gives up on a boundary instead of saving it for later. | 2 | 3 | Fixed in [`496dd01`](https://github.com/sebmck/react/commit/496dd01fc5) |
| [#24136](https://github.com/react/react/issues/24136) | A click in a portal inside of a shadow root calls the handlers of its React parents twice. | 2 | 3 | Fixed in [`934df7c`](https://github.com/sebmck/react/commit/934df7ccd6) |
| [#7135](https://github.com/react/react/issues/7135) | With one root inside of another, onMouseEnter and onMouseLeave are called when the mouse didn't enter or leave. | 2 | 3 | Fixed in [`3099b23`](https://github.com/sebmck/react/commit/3099b2377a) |
| [#6541](https://github.com/react/react/issues/6541) | [Chrome and Safari, not Firefox] onLoad of an iframe with about:blank never fires. | 2 | 3 | Fixed in [`99eabbd`](https://github.com/sebmck/react/commit/99eabbde2c) |
| [#38351](https://github.com/react/react/issues/38351) | A number for hyphenateLimitLines gets px added, so browsers drop the style. | 1 | 1 | Fixed in [`fa4d3ba`](https://github.com/sebmck/react/commit/fa4d3ba3da) |
| [#38039](https://github.com/react/react/issues/38039) | In development, file paths from a Windows server are not turned into file URLs. | 1 | 1 | Fixed in [`53067dd`](https://github.com/sebmck/react/commit/53067dd2af) |
| [#37885](https://github.com/react/react/issues/37885) | prefetchDNS(href, null) throws in development instead of warning. | 1 | 1 | Fixed in [`3e81a9f`](https://github.com/sebmck/react/commit/3e81a9f791) |
| [#37881](https://github.com/react/react/issues/37881) | In development, the warning about a value that cannot become a string crashes if the object has no prototype. | 1 | 1 | Fixed in [`6eed5b3`](https://github.com/sebmck/react/commit/6eed5b3c84) |
| [#37866](https://github.com/react/react/issues/37866) | Development warns about two view transitions with the same name after one of them already changed its name. | 1 | 1 | Fixed in [`e82b84b`](https://github.com/sebmck/react/commit/e82b84b3a3) |
| [#37409](https://github.com/react/react/issues/37409) | React Refresh schedules roots that were removed during the same refresh. | 1 | 1 | Fixed in [`c54d6f8`](https://github.com/sebmck/react/commit/c54d6f8d77) |
| [#22840](https://github.com/react/react/issues/22840) | Some code calls hasOwnProperty on objects instead of through the shared helper. | 1 | 1 | Fixed in [`2afc8f4`](https://github.com/sebmck/react/commit/2afc8f4c6d) |
| [#19848](https://github.com/react/react/issues/19848) | If the dependencies change size and contain a symbol, the warning itself throws a TypeError. | 1 | 1 | Fixed in [`0a6c130`](https://github.com/sebmck/react/commit/0a6c130468) |
| [#16342](https://github.com/react/react/issues/16342) | [development only] A textarea doesn't warn when it changes from uncontrolled to controlled. | 1 | 1 | Fixed in [`59b0a63`](https://github.com/sebmck/react/commit/59b0a635bc) |
| [#38521](https://github.com/react/react/issues/38521) | In experimental builds, a MediaStream as src of a video is turned into a string. | 1 | 2 | Fixed in [`07b5633`](https://github.com/sebmck/react/commit/07b56338fd) |
| [#17064](https://github.com/react/react/issues/17064) | With one root inside of another, onMouseEnter is called again when moving between the two. | 1 | 3 | Fixed in [`3099b23`](https://github.com/sebmck/react/commit/3099b2377a) |

## Probably fixed already

By this branch, or by a newer version of React. Each still needs a test that proves it.

| Issue | Problem | Impact | Effort | State |
| --- | --- | --- | --- | --- |
| [#38232](https://github.com/react/react/issues/38232) | Adding many siblings to a list in one commit takes time quadratic to its length. | 4 | 1 | Fixed in [`16a0f24`](https://github.com/sebmck/react/commit/16a0f24dd6) |
| [#37556](https://github.com/react/react/issues/37556) | Three sibling boundaries that throw promises render in an endless loop until their data arrives, also in production. | 4 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#11566](https://github.com/react/react/issues/11566) | The umbrella for continuing interrupted renders instead of starting over. | 4 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#16087](https://github.com/react/react/issues/16087) | An umbrella for memory leaks: old props and state stay in memory, and a leaked DOM node keeps its React tree. | 4 | 3 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#38408](https://github.com/react/react/issues/38408) | A state update that changes nothing can later undo an update made during render. | 3 | 1 | Open |
| [#37762](https://github.com/react/react/issues/37762) | With two roots, a delayed Suspense commit can throw because an effect of the other root updated the first one. | 3 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#25814](https://github.com/react/react/issues/25814) | With startTransition, a newer update waits until the outdated one has rendered. | 3 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#17609](https://github.com/react/react/issues/17609) | A controlled number input is cleared on blur after typing "12..". | 3 | 1 | Open |
| [#21668](https://github.com/react/react/issues/21668) | Can a transition starve if something keeps interrupting it? | 3 | 2 | Open |
| [#38701](https://github.com/react/react/issues/38701) | Adding or changing a ref on a Fragment does nothing if its child element is the same object as before. | 2 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#38396](https://github.com/react/react/issues/38396) | Rarely, a delayed Suspense commit throws 'Cannot commit the same tree as before'. | 2 | 1 | Open |
| [#38252](https://github.com/react/react/issues/38252) | Methods of a Fragment ref can read what a suspended transition rendered, and throw or answer wrongly. | 2 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#37610](https://github.com/react/react/issues/37610) | Comparing a Fragment ref's position gives another answer after every other render. | 2 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#19860](https://github.com/react/react/issues/19860) | Controlled radios change with the arrow keys although the state stays the same. | 2 | 1 | Open |
| [#18616](https://github.com/react/react/issues/18616) | Events don't work in a portal into another window. | 2 | 1 | Open |
| [#18098](https://github.com/react/react/issues/18098) | Setting the same state renders once more, if there was an update before. | 2 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#14057](https://github.com/react/react/issues/14057) | Props of older renders stay in memory with hooks. | 2 | 1 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#12334](https://github.com/react/react/issues/12334) | [Chrome only] The step buttons of a number input count from its first value. | 2 | 1 | Open |
| [#20088](https://github.com/react/react/issues/20088) | [Chrome only] Typing in an input and removing it keeps the whole tree in memory. | 2 | 2 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#18116](https://github.com/react/react/issues/18116) | Memory of previous renders isn't released. | 2 | 2 | Open |
| [#17581](https://github.com/react/react/issues/17581) | Browsers keep removed inputs for undo, and those keep React's fibers in memory. | 2 | 2 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#14962](https://github.com/react/react/issues/14962) | [Chrome only] A removed password input stays in memory with its component. | 2 | 2 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#16494](https://github.com/react/react/issues/16494) | DevTools got confused when React disconnected the second fiber of a node. | 1 | 1 | Open |
| [#11674](https://github.com/react/react/issues/11674) | Resetting a form while a controlled number input has the focus shows an old value. | 1 | 1 | Open |

## Needs a test to know

| Issue | Problem | Impact | Effort | State |
| --- | --- | --- | --- | --- |
| [#1159](https://github.com/react/react/issues/1159) | [most reports from Chrome, also on iPhones] Autofilled values don't reach the state if the browser fills them in without events, or before React is there. | 4 | 3 | Fixed in [`d3435a8`](https://github.com/sebmck/react/commit/d3435a8ce6) |
| [#36229](https://github.com/react/react/issues/36229) | Every input is written to again when its parent renders, also if none of its props changed. | 3 | 2 | Fixed in [`c333b66`](https://github.com/sebmck/react/commit/c333b66a57) |
| [#24232](https://github.com/react/react/issues/24232) | renderToPipeableStream had less throughput than renderToString. | 3 | 2 | Open |
| [#22692](https://github.com/react/react/issues/22692) | A context change in a layout effect right after hydration threw away the HTML of a boundary. | 3 | 2 | Real. If the code of a boundary isn't there yet, an urgent context change replaces its HTML with the fallback, also if nothing in it reads the context. We leave it like that: the old HTML could be wrong, and with `startTransition` it stays |
| [#38106](https://github.com/react/react/issues/38106) | In development, the list of async operations on the server grows for as long as it runs. | 3 | 3 | Open |
| [#29855](https://github.com/react/react/issues/29855) | In act(), use() together with useDeferredValue takes about five seconds if the input changes twice. | 3 | 3 | Fixed in [`7956e64`](https://github.com/sebmck/react/commit/7956e64885) |
| [#26886](https://github.com/react/react/issues/26886) | A promise rendered at the root crashes, or never resolves if the component created it in its own state. | 3 | 3 | The crash is gone, also with React today. A promise that a component creates in its own state still never resolves, because React doesn't keep the state of a component that suspends before it's on the page. We leave it like that |
| [#21802](https://github.com/react/react/issues/21802) | After an error and a redirect, the old page stayed next to the new one, outside of React's control. | 3 | 3 | Can't be shown: right in six variants, also with React today. Its reporters needed Blitz for it |
| [#21801](https://github.com/react/react/issues/21801) | If the browser restores a form, after going back or duplicating a tab, controlled checkboxes and radios don't match the state. | 3 | 3 | Fixed in [`83cfa3f`](https://github.com/sebmck/react/commit/83cfa3f62a) |
| [#20065](https://github.com/react/react/issues/20065) | [Chrome with an input method, Windows and macOS] onCompositionEnd isn't called if the app changes the value while composing. | 3 | 3 | Fixed in [`db755c6`](https://github.com/sebmck/react/commit/db755c6db2) |
| [#10109](https://github.com/react/react/issues/10109) | Moving the mouse from a disabled button to another element doesn't call onMouseEnter. | 3 | 3 | Can't be shown anymore, also with React today. Chromium, Firefox and WebKit send the mouse events of disabled buttons now |
| [#19419](https://github.com/react/react/issues/19419) | onMouseEnter isn't called if the mouse comes from a disabled button. | 3 | 4 | Can't be shown anymore, see #10109 |
| [#13956](https://github.com/react/react/issues/13956) | onMouseEnter isn't called for what's below an element that was removed. | 3 | 4 | Fixed in [`e63eebd`](https://github.com/sebmck/react/commit/e63eebdfb6) |
| [#37697](https://github.com/react/react/issues/37697) | After writing a file in an async action, isPending stays true for about 17 seconds. | 2 | 2 | Open. It needs a real file dialog |
| [#31566](https://github.com/react/react/issues/31566) | In one case, React doesn't start loading the siblings of a component that suspends with use(), but does if it throws the promise. | 2 | 2 | Open |
| [#26069](https://github.com/react/react/issues/26069) | Removing a focused input keeps its component in memory. | 2 | 2 | Fixed by [the new design](BRANCH.md#-how-it-works) |
| [#18502](https://github.com/react/react/issues/18502) | If the server selected another radio button, onChange does not fire and nothing warns. | 2 | 2 | Fixed in [`bbc0a1f`](https://github.com/sebmck/react/commit/bbc0a1fb5b) |
| [#13212](https://github.com/react/react/issues/13212) | [Firefox only, IE and old Edge too] A controlled select can't be changed with the mouse if an event updates state. | 2 | 2 | Can't be shown anymore, also with React today. With a real mouse in Firefox, each option can be chosen while mouse and focus events update the state, and the options too |
| [#12989](https://github.com/react/react/issues/12989) | [only needed for Safari on iPhones] React sets an empty onclick on every element with onClick. | 2 | 2 | Open. Whether Safari on iPhones still needs it can only be seen on one |
| [#28443](https://github.com/react/react/issues/28443) | "Should have a queue" was thrown in a React Native app while its code was edited. | 2 | 3 | Open |
| [#24634](https://github.com/react/react/issues/24634) | If many siblings throw and something updates in between, React renders them again and again and never shows the error. | 2 | 3 | Not shown. In our test, React stops at the first component that throws, also React today |
| [#21349](https://github.com/react/react/issues/21349) | [Windows, Chrome with a Chinese input method] Typing a symbol calls onChange twice if the app changes the value in onChange. | 2 | 3 | Open |
| [#18752](https://github.com/react/react/issues/18752) | onLoad of an iframe isn't called when moving it makes it load again. | 2 | 3 | Open |
| [#16566](https://github.com/react/react/issues/16566) | [Chrome, not Firefox] onMouseEnter is missing if what was under the mouse is removed. | 2 | 3 | Fixed in [`e63eebd`](https://github.com/sebmck/react/commit/e63eebdfb6) |
| [#12073](https://github.com/react/react/issues/12073) | Notes for React Native's new renderer: event handlers are updated while rendering, not in the commit. | 2 | 3 | Open |
| [#6951](https://github.com/react/react/issues/6951) | [Firefox only] A controlled select with multiple needs two clicks if onFocus sets state. | 2 | 3 | Fixed in [`f788b6e`](https://github.com/sebmck/react/commit/f788b6eafa) |
| [#15019](https://github.com/react/react/issues/15019) | The browser froze if React.lazy resolved to undefined. | 1 | 1 | Can't be shown anymore, also with React today. It loads once and throws one error |
| [#22650](https://github.com/react/react/issues/22650) | An error in an effect cleanup during unmount of a test renderer root logs an internal React error. | 1 | 2 | Open |
| [#18434](https://github.com/react/react/issues/18434) | A backwards SuspenseList without a tail waits for the rows at the top. | 1 | 2 | Open |
| [#13876](https://github.com/react/react/issues/13876) | [Safari only, old Edge too] Changing defaultChecked also changes the checkbox. | 1 | 2 | Open |
| [#11881](https://github.com/react/react/issues/11881) | [Chrome only] Holding backspace in an email input stops at spaces. | 1 | 2 | Open |
| [#1253](https://github.com/react/react/issues/1253) | Children of an iframe can't be hydrated after server rendering. | 1 | 2 | Open |

## Needs a decision

Fixing these changes how React behaves, or adds an API. This branch [doesn't do that](BRANCH.md#-this-has-to-stay-react) without a good reason.

| Issue | Problem | Impact | Effort | State |
| --- | --- | --- | --- | --- |
| [#29034](https://github.com/react/react/issues/29034) | Forms with an action are always reset afterwards, and there's no way to turn that off. | 5 | 2 | Open |
| [#11387](https://github.com/react/react/issues/11387) | Events in a portal always bubble to its React parents, and there's no way to turn that off. | 5 | 2 | Open |
| [#32478](https://github.com/react/react/issues/32478) | onCommand doesn't exist, although all browsers have the command event for buttons with commandfor. | 4 | 1 | Open |
| [#34966](https://github.com/react/react/issues/34966) | Waiting for the whole page before sending it still gives hidden content and scripts for large boundaries. | 4 | 2 | Open |
| [#22794](https://github.com/react/react/issues/22794) | onWheel, onTouchStart and onTouchMove can't prevent scrolling, because React's listeners are passive. | 4 | 3 | Open |
| [#19637](https://github.com/react/react/issues/19637) | Collects cases for and against events that bubble from a portal to its React parents. | 4 | 3 | Open |
| [#12363](https://github.com/react/react/issues/12363) | Removing a focused element doesn't call onBlur on its parents. | 4 | 3 | Stays as it is, see [the decisions](BRANCH.md#-decisions) |
| [#11896](https://github.com/react/react/issues/11896) | React copies the value of controlled inputs into the value attribute, and that's behind many bugs with browsers. | 4 | 3 | Open |
| [#9142](https://github.com/react/react/issues/9142) | onBlur isn't called if the focused button is disabled or removed. | 4 | 3 | Stays as it is, see [the decisions](BRANCH.md#-decisions) |
| [#8938](https://github.com/react/react/issues/8938) | [iOS only] Clear on a date input sets it back to the old value. | 4 | 3 | Open |
| [#6436](https://github.com/react/react/issues/6436) | Asks for a way to choose passive or active listeners. | 4 | 3 | Open |
| [#37091](https://github.com/react/react/issues/37091) | Asks for a build with only ES modules. | 4 | 4 | Open |
| [#22702](https://github.com/react/react/issues/22702) | Updating text that Chrome translated throws, because the translation replaced the text nodes. | 4 | 4 | Fixed in [`c2628c7`](https://github.com/sebmck/react/commit/c2628c7641) |
| [#17256](https://github.com/react/react/issues/17256) | The app crashes with a removeChild error after an extension or a translator changed the page. | 4 | 4 | Fixed in [`c2628c7`](https://github.com/sebmck/react/commit/c2628c7641) |
| [#15446](https://github.com/react/react/issues/15446) | Events that happen before hydration are lost, such as the error of an image. | 4 | 4 | Fixed for images that failed. Other events are open |
| [#11503](https://github.com/react/react/issues/11503) | React only ships CommonJS, so bundlers can't leave out unused exports. | 4 | 4 | Open |
| [#11211](https://github.com/react/react/issues/11211) | onBeforeInput is made from textInput and keypress, not from the browser's beforeinput event. | 4 | 4 | Open |
| [#10021](https://github.com/react/react/issues/10021) | Asks for ES modules in the npm package. | 4 | 4 | Open |
| [#33545](https://github.com/react/react/issues/33545) | An optimistic value stays until every unrelated action is done, not only its own. | 4 | 5 | Fixed in [`6dacda8`](https://github.com/sebmck/react/commit/6dacda8c08) |
| [#19150](https://github.com/react/react/issues/19150) | Asks for an option to make onChange work like the browser's change event. | 4 | 5 | Open |
| [#9657](https://github.com/react/react/issues/9657) | Proposes to rename onChange to onInput and to make both work like in browsers. | 4 | 5 | Open |
| [#3965](https://github.com/react/react/issues/3965) | Move a component to another parent without losing its state. | 4 | 5 | Open |
| [#38119](https://github.com/react/react/issues/38119) | With temporaryReferences, encodeReply turns an object without a prototype into an opaque reference instead of throwing, so the server silently loses its data. | 3 | 1 | Fixed in [`9e11a90`](https://github.com/sebmck/react/commit/9e11a90935) |
| [#34217](https://github.com/react/react/issues/34217) | Server rendering adds a preload link for every \<img> that isn't lazy, which makes the HTML larger and surprises people. | 3 | 1 | Open |
| [#10389](https://github.com/react/react/issues/10389) | \<video muted> gets no muted attribute on the client, only the property. | 3 | 1 | Open |
| [#34663](https://github.com/react/react/issues/34663) | On custom elements, aria-invalid={true} becomes an empty attribute, and setting a property that only has a getter, like form, throws. | 3 | 2 | The property without a setter is fixed. aria-invalid is open |
| [#34142](https://github.com/react/react/issues/34142) | Temporal objects cannot be passed to Client Components. | 3 | 2 | Open |
| [#33341](https://github.com/react/react/issues/33341) | \<title>{name} \| Page\</title> gives an empty title, and on the client there's not even a warning. | 3 | 2 | Fixed in [`57bcdce`](https://github.com/sebmck/react/commit/57bcdce389) |
| [#32251](https://github.com/react/react/issues/32251) | aria-disabled={true} on a custom element becomes an empty attribute, which doesn't mean true to screen readers. | 3 | 2 | Open |
| [#25038](https://github.com/react/react/issues/25038) | If the root renders nothing but the server sent HTML, the HTML stays without an error. | 3 | 2 | Fixed in [`a6be3a5`](https://github.com/sebmck/react/commit/a6be3a52ca) |
| [#24740](https://github.com/react/react/issues/24740) | hidden="until-found" is turned into a plain hidden attribute, so browser search can't find the content. | 3 | 2 | Open |
| [#13651](https://github.com/react/react/issues/13651) | A number input keeps showing "01" if the state is the number 1. | 3 | 2 | Open |
| [#13499](https://github.com/react/react/issues/13499) | Typing only "e" in a number input doesn't call onChange, and a controlled one shows it anyway. | 3 | 2 | Open |
| [#12811](https://github.com/react/react/issues/12811) | In production, "Maximum update depth exceeded" does not say which components are involved. | 3 | 2 | Open |
| [#9402](https://github.com/react/react/issues/9402) | A number input shows "01" while the state is 1. | 3 | 2 | Open |
| [#29757](https://github.com/react/react/issues/29757) | Asks for a built-in way to give one element several refs. | 3 | 3 | Open |
| [#28574](https://github.com/react/react/issues/28574) | An item that was added optimistically is there twice while another action is still running. | 3 | 3 | Open |
| [#27524](https://github.com/react/react/issues/27524) | Virtual lists go blank for a moment when scrolling fast with createRoot, because the update comes after the browser paints. | 3 | 3 | Fixed in [`4dffb80`](https://github.com/sebmck/react/commit/4dffb80c67) |
| [#27128](https://github.com/react/react/issues/27128) | preventDefault in onClick of a checkbox still calls onChange, so state and checkbox disagree. | 3 | 3 | Fixed in [`ec13b33`](https://github.com/sebmck/react/commit/ec13b33b77) |
| [#25082](https://github.com/react/react/issues/25082) | A transition doesn't wait for new Suspense boundaries inside of what it shows. | 3 | 3 | Open |
| [#23299](https://github.com/react/react/issues/23299) | [iOS only] Reset on a time input goes back to the last value and not to empty, and onChange doesn't fire. | 3 | 3 | Open |
| [#15739](https://github.com/react/react/issues/15739) | [Chrome only since Firefox 105] The browser doesn't remember what was typed in controlled inputs. | 3 | 3 | Open |
| [#15486](https://github.com/react/react/issues/15486) | \<details open={state}> gets out of sync when someone clicks it, because the browser changes it without React. | 3 | 3 | Open |
| [#14694](https://github.com/react/react/issues/14694) | [Chrome only] Autofill overwrites what someone typed in controlled fields. | 3 | 3 | Open |
| [#12615](https://github.com/react/react/issues/12615) | A portal in the first render causes a hydration mismatch. | 3 | 3 | Open |
| [#11826](https://github.com/react/react/issues/11826) | onBlur isn't called when a focused input becomes disabled. | 3 | 3 | Open |
| [#10657](https://github.com/react/react/issues/10657) | If the browser restores the values of a form, React does not know about them after hydration. | 3 | 3 | Fixed in [`d3435a8`](https://github.com/sebmck/react/commit/d3435a8ce6) |
| [#10382](https://github.com/react/react/issues/10382) | Moving the last row to the front moves all other rows instead. | 3 | 3 | Open |
| [#9023](https://github.com/react/react/issues/9023) | preventDefault in onClick of a checkbox doesn't stop onChange. | 3 | 3 | Fixed in [`ec13b33`](https://github.com/sebmck/react/commit/ec13b33b77) |
| [#3926](https://github.com/react/react/issues/3926) | [input methods for Chinese, Japanese and Korean] onChange fires for every step while composing. | 3 | 3 | Open |
| [#38403](https://github.com/react/react/issues/38403) | An effect's cleanup can't tell if an Activity was hidden or the component was removed. | 3 | 4 | Open |
| [#38155](https://github.com/react/react/issues/38155) | If a boundary is replaced before it hydrated, its title stays in the head next to the new one. | 3 | 4 | Open |
| [#37616](https://github.com/react/react/issues/37616) | An error on the server without a Suspense around it fails the whole page, and an error boundary cannot help. | 3 | 4 | Open |
| [#20068](https://github.com/react/react/issues/20068) | A request for layout effects that batch reads and writes for the whole tree, to avoid layout thrashing. | 3 | 4 | Open |
| [#15344](https://github.com/react/react/issues/15344) | dispatch should return a promise of the next state. | 3 | 4 | Open |
| [#13413](https://github.com/react/react/issues/13413) | A list of old features that make React larger. | 3 | 4 | Open |
| [#11972](https://github.com/react/react/issues/11972) | Asks to use the browser's own mouseenter and mouseleave instead of React's version. | 3 | 4 | Open |
| [#17386](https://github.com/react/react/issues/17386) | Two pages with the same layout component lose its state if the user switches between them. | 3 | 5 | Open |
| [#17275](https://github.com/react/react/issues/17275) | Contexts aren't shared between renderers, for example React DOM and react-pdf. | 3 | 5 | Open |
| [#15317](https://github.com/react/react/issues/15317) | Libraries like MobX can't clean up what they created for a component that never mounted. | 3 | 5 | Open |
| [#13332](https://github.com/react/react/issues/13332) | A portal can't render with another renderer, for example from React DOM into a canvas. | 3 | 5 | Open |
| [#13097](https://github.com/react/react/issues/13097) | Portals cannot be rendered on the server or hydrated. | 3 | 5 | Open |
| [#13044](https://github.com/react/react/issues/13044) | A component can't move to another parent and keep its state. | 3 | 5 | Open |
| [#38014](https://github.com/react/react/issues/38014) | A Node Buffer inside of an object is sent as JSON, but at the root as binary. | 2 | 1 | Open |
| [#31354](https://github.com/react/react/issues/31354) | The error for calling a temporary reference on the server is confusing, because it talks about client functions. | 2 | 1 | Open |
| [#24283](https://github.com/react/react/issues/24283) | Asks to turn off the "Download the React DevTools" message. | 2 | 1 | Open |
| [#18229](https://github.com/react/react/issues/18229) | A request to allow dependency arrays that change their size. | 2 | 1 | Open |
| [#15278](https://github.com/react/react/issues/15278) | A request for a guarantee that useMemo and useCallback don't forget their values. | 2 | 1 | Open |
| [#13954](https://github.com/react/react/issues/13954) | getDerivedStateFromError should also receive the previous state. | 2 | 1 | Open |
| [#13104](https://github.com/react/react/issues/13104) | Keyboard events have no isComposing. | 2 | 1 | Open |
| [#11667](https://github.com/react/react/issues/11667) | The client checks if attribute names are valid, although the browser does that too. | 2 | 1 | Open |
| [#8514](https://github.com/react/react/issues/8514) | [Chrome only] Undo in a controlled textarea only removes one letter at a time. | 2 | 1 | Open |
| [#7769](https://github.com/react/react/issues/7769) | With autoFocus, onFocus runs before the ref is set. | 2 | 1 | Open |
| [#35219](https://github.com/react/react/issues/35219) | Nothing can be written to the response after React is done, because pipe closes it. | 2 | 2 | Open |
| [#33635](https://github.com/react/react/issues/33635) | Chrome on iPad adds an attribute to inputs, and React warns about it in development. | 2 | 2 | Open |
| [#30993](https://github.com/react/react/issues/30993) | Libraries can't tell if an error that they caught comes from use(). | 2 | 2 | Open |
| [#22315](https://github.com/react/react/issues/22315) | Component stacks show the name of the function and ignore displayName. | 2 | 2 | Open |
| [#14543](https://github.com/react/react/issues/14543) | A request for a function that returns the latest state. | 2 | 2 | Open |
| [#13567](https://github.com/react/react/issues/13567) | Asks to only add px to a short, fixed list of styles instead of listing all exceptions. | 2 | 2 | Open |
| [#12525](https://github.com/react/react/issues/12525) | A component that renders itself forever freezes the tab without an error. | 2 | 2 | Open |
| [#11417](https://github.com/react/react/issues/11417) | Asks that value={null} means an empty input instead of an uncontrolled one. | 2 | 2 | Open |
| [#11369](https://github.com/react/react/issues/11369) | Asks for valueAsDate on date inputs. | 2 | 2 | Open |
| [#37691](https://github.com/react/react/issues/37691) | Asks for a public API to create React events, so that wrappers of web components can fire onChange. | 2 | 3 | Open |
| [#35983](https://github.com/react/react/issues/35983) | If only the name of a mounted view transition changes, nothing animates. | 2 | 3 | Open |
| [#35475](https://github.com/react/react/issues/35475) | [development only] The performance track reads the props of components deeply, and that triggers warnings in MobX. | 2 | 3 | Open |
| [#33041](https://github.com/react/react/issues/33041) | A request for a hook to adjust state when a prop changes. | 2 | 3 | Open |
| [#31981](https://github.com/react/react/issues/31981) | Editors want the exact source position of each JSX element back. | 2 | 3 | Open |
| [#31730](https://github.com/react/react/issues/31730) | Changing a store during render warns that another component is updated, also if it's the same component. | 2 | 3 | Open |
| [#31099](https://github.com/react/react/issues/31099) | An app cannot say which part of the page should hydrate first. | 2 | 3 | Open |
| [#30551](https://github.com/react/react/issues/30551) | A request to maintain react-test-renderer again. | 2 | 3 | Open |
| [#25675](https://github.com/react/react/issues/25675) | Unmounting a nested root in a ref or an effect cleanup of the outer one logs a warning about a race condition. | 2 | 3 | Open |
| [#21806](https://github.com/react/react/issues/21806) | Asks for a way to fire onChange from a custom input. | 2 | 3 | Open |
| [#20882](https://github.com/react/react/issues/20882) | To make a component stack, React calls components so that they fail, and debuggers stop at each of these errors. | 2 | 3 | Open |
| [#18402](https://github.com/react/react/issues/18402) | Batching makes it hard to focus something right after an update. | 2 | 3 | Open |
| [#17494](https://github.com/react/react/issues/17494) | Undo doesn't revert a controlled input if focusing it sets state. | 2 | 3 | Open |
| [#14540](https://github.com/react/react/issues/14540) | Apps can't ask if a node is inside of a component through portals. | 2 | 3 | Open |
| [#13508](https://github.com/react/react/issues/13508) | React handles invalid values the same way everywhere, which costs code and time. | 2 | 3 | Open |
| [#10703](https://github.com/react/react/issues/10703) | A proposal for a faster algorithm to compare lists. | 2 | 3 | Open |
| [#10506](https://github.com/react/react/issues/10506) | Asks for a mark on dangerouslySetInnerHTML, so that spreading JSON can't inject HTML. | 2 | 3 | Open |
| [#285](https://github.com/react/react/issues/285) | Asks for a way to add listeners to the window in JSX. | 2 | 3 | Open |
| [#30709](https://github.com/react/react/issues/30709) | use() of a promise from useState, without a Suspense boundary, never finishes and blames an async component. | 2 | 4 | Open |
| [#26091](https://github.com/react/react/issues/26091) | Suspense can't behave differently for the first load than for later updates. | 2 | 4 | Open |
| [#24358](https://github.com/react/react/issues/24358) | [Firefox only] onBeforeInput doesn't fire for spelling corrections and the accent menu. | 2 | 4 | Open |
| [#24333](https://github.com/react/react/issues/24333) | All effects of a commit run without a pause, so slow ones block typing. | 2 | 4 | Open |
| [#21742](https://github.com/react/react/issues/21742) | [Firefox differs from Chrome] Pasting calls onBeforeInput in Chrome but not in Firefox. | 2 | 4 | Open |
| [#21701](https://github.com/react/react/issues/21701) | Asks how a request is cancelled if a suspended component goes away. | 2 | 4 | Open |
| [#18499](https://github.com/react/react/issues/18499) | A request to change props of a host node without a render, for animations. | 2 | 4 | Open |
| [#16161](https://github.com/react/react/issues/16161) | [Firefox and old Edge] onBeforeInput comes after the character is already on the page, for emoji and Chinese. | 2 | 4 | Open |
| [#15988](https://github.com/react/react/issues/15988) | A proposal for control flow that skips normal error boundaries, like a redirect. | 2 | 4 | Open |
| [#9475](https://github.com/react/react/issues/9475) | A wishlist of features to remove so that React can be simpler. | 2 | 4 | Open |
| [#4594](https://github.com/react/react/issues/4594) | Keep the state of something that is not rendered, and restore it later. | 2 | 4 | Open |
| [#1355](https://github.com/react/react/issues/1355) | [phones and tablets] onTouchMove stops if the touched element is removed. | 2 | 4 | Open |
| [#22721](https://github.com/react/react/issues/22721) | Asks how to show the same component in another place without mounting it again. | 2 | 5 | Open |
| [#4595](https://github.com/react/react/issues/4595) | Make the state of the whole tree available outside of React. | 2 | 5 | Open |
| [#3227](https://github.com/react/react/issues/3227) | Mark elements with the shape of their props, so that comparing them is faster. | 2 | 5 | Open |
| [#22640](https://github.com/react/react/issues/22640) | react-is should list react as a peer dependency. | 1 | 1 | Open |
| [#21057](https://github.com/react/react/issues/21057) | useState calls a class that's passed as the initial state. | 1 | 1 | Open |
| [#20966](https://github.com/react/react/issues/20966) | A disabled button gets onMouseLeave but not onMouseEnter. | 1 | 1 | Open |
| [#17301](https://github.com/react/react/issues/17301) | findByType of the test renderer doesn't find components wrapped in memo. | 1 | 1 | Open |
| [#16589](https://github.com/react/react/issues/16589) | Passing something else than a function to useMemo throws an error with an internal name. | 1 | 1 | Open |
| [#15154](https://github.com/react/react/issues/15154) | A request for a custom comparison of dependencies. | 1 | 1 | Open |
| [#14398](https://github.com/react/react/issues/14398) | componentDidUpdate doesn't get the previous context. | 1 | 1 | Open |
| [#14319](https://github.com/react/react/issues/14319) | Asks for an API that returns the name of memo and forwardRef components. | 1 | 1 | Open |
| [#13400](https://github.com/react/react/issues/13400) | disabled="" counts as false in React, but as true in HTML. | 1 | 1 | Open |
| [#11935](https://github.com/react/react/issues/11935) | A request for a clearer warning if a key is undefined. | 1 | 1 | Open |
| [#11799](https://github.com/react/react/issues/11799) | HTML from the server has slashes that only XML needs. | 1 | 1 | Open |
| [#11570](https://github.com/react/react/issues/11570) | Asks for a friendlier warning about unknown properties. | 1 | 1 | Open |
| [#24722](https://github.com/react/react/issues/24722) | Asks for a Hook that combines a forwarded ref with a local one. | 1 | 2 | Open |
| [#24138](https://github.com/react/react/issues/24138) | A custom renderer can't use an element's props for the context of what's inside. | 1 | 2 | Open |
| [#23231](https://github.com/react/react/issues/23231) | If several fields have autoFocus, React focuses the last one and the browser would take the first. | 1 | 2 | Open |
| [#22439](https://github.com/react/react/issues/22439) | [development only] A controlled input without onChange warns, also if a parent handles the change. | 1 | 2 | Open |
| [#14125](https://github.com/react/react/issues/14125) | With autoFocus the cursor is at the end of the text, and without JavaScript at the start. | 1 | 2 | Open |
| [#9832](https://github.com/react/react/issues/9832) | Production should report if it gets JSX that was compiled for development. | 1 | 2 | Open |
| [#6683](https://github.com/react/react/issues/6683) | Choose with an environment variable which warnings are shown. | 1 | 2 | Open |
| [#1259](https://github.com/react/react/issues/1259) | Asks for a dataSet prop with all data attributes. | 1 | 2 | Open |
| [#28898](https://github.com/react/react/issues/28898) | Asks for StrictMode to find dependencies that change in every render. | 1 | 3 | Open |
| [#22700](https://github.com/react/react/issues/22700) | Wants inline handlers for load and error in the HTML from the server. | 1 | 3 | Open |
| [#21903](https://github.com/react/react/issues/21903) | Asks for refs that render again when they change. | 1 | 3 | Open |
| [#18661](https://github.com/react/react/issues/18661) | A nested SuspenseList shows a fallback for a row that's already loaded, but only in updates. | 1 | 3 | Open |
| [#11565](https://github.com/react/react/issues/11565) | The test renderer doesn't support portals from react-dom. | 1 | 3 | Open |
| [#37560](https://github.com/react/react/issues/37560) | The three functions that decode Server Action arguments give different results if the parts are in an unusual order. | 1 | 4 | Open |
| [#31520](https://github.com/react/react/issues/31520) | Asks for HTML's own names, like autoplay, instead of camelCase. | 1 | 4 | Open |
| [#24558](https://github.com/react/react/issues/24558) | A request for a hook that provides a context. | 1 | 4 | Open |
| [#21139](https://github.com/react/react/issues/21139) | Fast Refresh walks the whole tree after each edit, and misses functions that are called directly. | 1 | 4 | Open |
| [#7221](https://github.com/react/react/issues/7221) | Expose the path to a component, so that only what is between two paths renders again. | 1 | 5 | Open |
| [#6325](https://github.com/react/react/issues/6325) | Asks for React elements in attributes like placeholder. | 1 | 5 | Open |
| [#4751](https://github.com/react/react/issues/4751) | Discusses an event system that isn't built on the DOM. | 1 | 5 | Open |

## Somewhere else

The cause is in a browser or in a part of React that this branch doesn't change.

| Issue | Problem | Why |
| --- | --- | --- |
| [#33541](https://github.com/react/react/issues/33541) | [iOS Safari with VoiceOver only] A date input doesn't open its calendar if any parent has a click listener, and React's root always has one. | Happens without React, a maintainer has a plain page that shows it. React could only avoid it with no delegated click listener. |
| [#32339](https://github.com/react/react/issues/32339) | The browser warns that the source map of the DevTools script installHook.js can't be loaded. | It's the DevTools extension. |
| [#29890](https://github.com/react/react/issues/29890) | [iOS Safari only] onPointerDown doesn't fire if the container of the root has display: contents. | The reporter saw the same with a plain div and button, so it's a WebKit bug. A div inside of the container with that style works. |
| [#38229](https://github.com/react/react/issues/38229) | Fast Refresh resets the state of components inside memo() or forwardRef() that use an imported Hook. | It's in our repository but only runs in builds during development; cloning the callee for each use should fix it. |
| [#37571](https://github.com/react/react/issues/37571) | [phones, React Native only] Cancelling a touch with two fingers leaves the touch count too high, so the next tap is lost. | ResponderEventPlugin isn't in this repository anymore on the branch. It's only in React Native. |
| [#22733](https://github.com/react/react/issues/22733) | useId gives other ids if the server wraps the app in different components. | Both trees have to match. Only the documentation is unclear. |
| [#38440](https://github.com/react/react/issues/38440) | In React Native, a Fragment with a ref and plain text inside throws when it mounts. | It's a real bug in the native renderer in our packages, but that never ships to browsers or servers. |
| [#38064](https://github.com/react/react/issues/38064) | act() warns that it was not awaited if Zone.js patches queueMicrotask. | React waits two microtasks before the check, and Zone.js probably runs its nested ones before the native one that await uses. The order is from Zone.js. Not tested. |
| [#36769](https://github.com/react/react/issues/36769) | Fast Refresh's Babel plugin wraps functions in objects, so they lose their name. | It is in a development build plugin, not in what ships. |
| [#21212](https://github.com/react/react/issues/21212) | VoiceOver on iOS reads the old text of a heading after an update. | A WebKit bug (190437); writing textContent instead would avoid it, but makes every text update slower. |
| [#20770](https://github.com/react/react/issues/20770) | [Chrome only] Disabling the focused button stops a smooth scroll that just started. | The browser stops it when the focused element is disabled. Calling blur() first avoids it. |
| [#38538](https://github.com/react/react/issues/38538) | The compiler skips a component that contains a generator function. | React Compiler. |
| [#25533](https://github.com/react/react/issues/25533) | Asks for a compiler that writes elements as objects and not as calls to jsx(). | It's a build tool. The element templates in BRANCH.md go much further. |
| [#19611](https://github.com/react/react/issues/19611) | [JAWS and NVDA] Text in a portal is read as clickable, because its container has a click listener. | The screen reader guesses from listeners. If the empty onclick from #12989 goes away, test it again. |
| [#13798](https://github.com/react/react/issues/13798) | [JAWS with IE 11] Paragraphs are read as clickable. | The browser is gone, and what's left of it is #19611. |
| [#22314](https://github.com/react/react/issues/22314) | The webpack plugin for Server Components makes too many small chunks. | How to split chunks is up to the bundler or framework. |
| [#38869](https://github.com/react/react/issues/38869) | The client-only npm package has no license file. | That package has no source in this repository. |
| [#38654](https://github.com/react/react/issues/38654) | A Claude Code hook in the repository doesn't find its instructions if it starts in a subfolder. | It's tooling of the repository, and doesn't ship to anyone. |
| [#38054](https://github.com/react/react/issues/38054) | Asks for a docs example of focusing an input with a callback ref. | Docs live in another repository. |
| [#37933](https://github.com/react/react/issues/37933) | A highlight overlaps the example on react.dev. | The documentation website. |
| [#35728](https://github.com/react/react/issues/35728) | The preview links of react.dev are broken. | The documentation website. |
| [#35179](https://github.com/react/react/issues/35179) | The TypeScript type for pointerEvents has no "bounding-box". | The types are in DefinitelyTyped or csstype. |
| [#28956](https://github.com/react/react/issues/28956) | The README of react-reconciler doesn't mention many methods that renderers need. | Only documentation, and still missing. |
| [#15207](https://github.com/react/react/issues/15207) | Memo components show up without their name in enzyme and snapshots. | It's about enzyme and the shallow renderer, which isn't in this repository anymore. |
| [#13934](https://github.com/react/react/issues/13934) | The release script doesn't update a dependency on an alpha version. | It's release tooling from 2018, and doesn't change what ships. |
| [#11461](https://github.com/react/react/issues/11461) | [React Native] Asks if events for unknown tags should be ignored. | React Native only, and the old renderer it's about is gone from this repository. |
| [#9301](https://github.com/react/react/issues/9301) | Asks for a list of supported browsers. | It's documentation. |
| [#38523](https://github.com/react/react/issues/38523) | Proposes a workflow that bumps versions. | About release automation, and React already has its own release scripts. |
| [#36807](https://github.com/react/react/issues/36807) | CodeSandbox no longer builds pull requests since the repository moved. | CI configuration. |
| [#28589](https://github.com/react/react/issues/28589) | The examples for Server Components in the repository are hard to follow. | About the structure of the fixtures. |
| [#20161](https://github.com/react/react/issues/20161) | [Safari only] After changing the type of an input, Safari no longer checks minLength. | Happens without React too, so it's a Safari bug. |
| [#17831](https://github.com/react/react/issues/17831) | The website with React's DOM fixtures is old and belongs to one person. | It's about hosting, not about code that ships. |
| [#14170](https://github.com/react/react/issues/14170) | toTree() of react-test-renderer throws if there's a Suspense boundary. | A test tool that's deprecated, and it isn't part of what ships to browsers. |
| [#10871](https://github.com/react/react/issues/10871) | [Safari only] Focusing an input calls onFocus twice. | WebKit bug 179990, also seen with Elm. |
| [#21761](https://github.com/react/react/issues/21761) | Images in a \<picture> don't change with the window's size in Safari. | A WebKit bug that other frameworks had too, and for which a fix landed in 2021. |
| [#17281](https://github.com/react/react/issues/17281) | Editing a helper function does not refresh the components that use it. | The bundler integration decides what is refreshed. |
| [#15726](https://github.com/react/react/issues/15726) | DevTools runs components again to inspect them, which repeats their logs. | DevTools. |
| [#12717](https://github.com/react/react/issues/12717) | Buttons flash gray on iOS when tapped. | It happens without React too, with one listener on the document, so it's WebKit's behavior. |

## Nothing to fix

It works as intended, the app has to change something, React has fixed it since, or there's not enough to go on.

| Issue | Problem | Why |
| --- | --- | --- |
| [#37967](https://github.com/react/react/issues/37967) | An update made during render is lost if an earlier update with the same value is still queued at another priority. | React fixed it with #36981, after 19.3.1. The page from the issue is wrong with 19.3.1, and right with React today and with this branch. |
| [#38035](https://github.com/react/react/issues/38035) | A transition waits for the final deferred value instead of showing the initial one first. | Fixed on main by e358bedd83 (#38265), which the branch has, with two tests in ReactDeferredValue-test.js. The issue can be closed. |
| [#37830](https://github.com/react/react/issues/37830) | A navigation in Next.js sometimes never appeared until something else updated. | Fixed by #36134: the branch records a ping during render. The report is about 19.2. |
| [#37805](https://github.com/react/react/issues/37805) | Same as #37830, with another version of Next.js. | Fixed by #36134, which is on the branch. |
| [#37682](https://github.com/react/react/issues/37682) | The root rendered thousands of times if it suspended during hydration with a useDeferredValue in it. | Fixed by #38132 (d71b537241), which is on the branch: the lane is only spawned if there were updates. |
| [#24430](https://github.com/react/react/issues/24430) | Browser extensions that add nodes or attributes broke hydration. | Extra nodes in html, head and body are skipped since React 19; attributes only warn in development. Anything deeper is still a mismatch. |
| [#38049](https://github.com/react/react/issues/38049) | useId gave other ids on the client if a lazy component had to wait during hydration. | Fixed by #35518: Forked is part of StaticMask here, so the reset keeps it. |
| [#37751](https://github.com/react/react/issues/37751) | Hiding the page during a view transition reports an uncaught error in Chromium. | Fixed on main by c5ec5c6d18 (#38034), which the branch has: it lists 'Document hidden' and the other new messages. |
| [#37637](https://github.com/react/react/issues/37637) | A view transition inside another one that mounts at the same time doesn't get its own enter animation. | By design, only the outermost boundary enters or exits. The experimental parentEnter and parentExit props are for this. |
| [#33038](https://github.com/react/react/issues/33038) | React warned about valid markup in customizable selects. | Fixed by #34804, which is on the branch: there are no more rules for the children of select and option. |
| [#26801](https://github.com/react/react/issues/26801) | An async component on the client could freeze the page in an endless loop. | Both points are done: trackUsedThenable throws after 100 attempts in the shell, and development warns about uncached promises. |
| [#26612](https://github.com/react/react/issues/26612) | When a boundary suspends, portals deeper inside of it stayed visible. | Fixed on main by 5268492536 (#35091): hideOrUnhideNearestPortals in ReactFiberCommitWork.js looks for them at any depth. |
| [#25734](https://github.com/react/react/issues/25734) | A loading state set right before a slow timer sometimes does not show. | The browser may run the timer before it paints. React does not promise a paint between two tasks. |
| [#24090](https://github.com/react/react/issues/24090) | Asks for something like KeepAlive in Vue. | \<Activity> does this now. |
| [#23068](https://github.com/react/react/issues/23068) | Asks how to use a value that only the client knows without a mismatch. | useSyncExternalStore with a server snapshot does that. |
| [#20359](https://github.com/react/react/issues/20359) | The development JSX runtime crashed together with the production build of React. | setExtraStackFrame is no longer in the source. Mixing both builds is still not supported. |
| [#16956](https://github.com/react/react/issues/16956) | Asks why effects see old values unless everything is a dependency. | useEffectEvent is the answer to this now. |
| [#15240](https://github.com/react/react/issues/15240) | A discussion about callbacks that need the latest state without changing. | useEffectEvent is stable now, and covers the part that is about effects. |
| [#15069](https://github.com/react/react/issues/15069) | Asks for a way to stop the log of errors that a boundary caught. | onCaughtError of createRoot does that since React 19. |
| [#13991](https://github.com/react/react/issues/13991) | Hooks fail with a confusing error if there are two copies of React. | It's a mistake in how the app is built, and the message names it as a possible reason since. |
| [#7901](https://github.com/react/react/issues/7901) | Asks for event listeners on custom elements. | React 19 has it: on… props add a native listener. |
| [#21985](https://github.com/react/react/issues/21985) | hydrateRoot adds the app a second time if the HTML does not match. | A maintainer says it is by design, and React 18 reports the error. |
| [#7387](https://github.com/react/react/issues/7387) | Remember where setState was called, to explain why something rendered. | The performance tracks now keep a task for updates in development. Errors do not use it, see #12811. |
| [#22470](https://github.com/react/react/issues/22470) | A submit button in a portal doesn't submit the form around the portal. | The browser decides that by the DOM, where the button has no form. The form attribute on the button connects them. |
| [#38827](https://github.com/react/react/issues/38827) | Only an email address and a link to .nvmrc. | It is not about React's code. |
| [#38626](https://github.com/react/react/issues/38626) | An empty issue template with no report. | There is nothing to act on. |
| [#38625](https://github.com/react/react/issues/38625) | An empty issue template with no report. | There is nothing to act on. |
| [#38624](https://github.com/react/react/issues/38624) | An empty issue template with no report. | There is nothing to act on. |
| [#38542](https://github.com/react/react/issues/38542) | An empty issue template with no report. | There is nothing to act on. |
| [#38459](https://github.com/react/react/issues/38459) | An empty issue template with no report. | There is nothing to act on. |
| [#38400](https://github.com/react/react/issues/38400) | Asks about RLS (database rules), with no text. | It is not about React's code. |
| [#38367](https://github.com/react/react/issues/38367) | An empty issue template with no report. | There is nothing to act on. |
| [#38345](https://github.com/react/react/issues/38345) | Complains about empty issues in the tracker. | It is not about React's code. |
| [#38335](https://github.com/react/react/issues/38335) | A form remounts all the time, because the memo component is created inside of another component's render. | A new component type in every render has to mount again. That's a mistake in the app. |
| [#38126](https://github.com/react/react/issues/38126) | An empty issue template with no report. | There is nothing to act on. |
| [#38125](https://github.com/react/react/issues/38125) | An empty issue template with no report. | There is nothing to act on. |
| [#38112](https://github.com/react/react/issues/38112) | Says that they cannot reach a main session, with an otherwise empty template. | It is not about React's code. |
| [#38103](https://github.com/react/react/issues/38103) | An empty issue template with no report. | There is nothing to act on. |
| [#38097](https://github.com/react/react/issues/38097) | An empty issue template with no report. | There is nothing to act on. |
| [#38089](https://github.com/react/react/issues/38089) | An empty issue template with no report. | There is nothing to act on. |
| [#38041](https://github.com/react/react/issues/38041) | onResize gets an event without view and detail. | React only delivers onResize from media elements, and their resize event is a plain Event without those fields in the HTML spec. The issue dispatches a UIEvent by hand. |
| [#38016](https://github.com/react/react/issues/38016) | An empty issue template with no report. | There is nothing to act on. |
| [#38000](https://github.com/react/react/issues/38000) | Reported that a boundary stays on its fallback if a nested fallback suspends. | A comment shows that the script removed the instructions from the output before printing it; the real output is complete. |
| [#37891](https://github.com/react/react/issues/37891) | An empty issue template with no report. | There is nothing to act on. |
| [#37886](https://github.com/react/react/issues/37886) | An empty issue template with no report. | There is nothing to act on. |
| [#37792](https://github.com/react/react/issues/37792) | An empty issue template with no report. | There is nothing to act on. |
| [#37785](https://github.com/react/react/issues/37785) | A longer dependency array counts as unchanged if its first entries are the same. | The length has to stay the same, development warns, and a comment says why production doesn't check. It would cost a comparison for every hook. |
| [#37783](https://github.com/react/react/issues/37783) | An empty issue template with no report. | There is nothing to act on. |
| [#37747](https://github.com/react/react/issues/37747) | Clearing the page after a failed hydration throws if the rel of a link is not a string. | rel is always a string in browsers. It was only seen in a crawler with its own DOM, or with rel overridden. |
| [#37718](https://github.com/react/react/issues/37718) | Reports an error of a Supabase database. | It is not about React's code. |
| [#37715](https://github.com/react/react/issues/37715) | An empty issue template with no report. | There is nothing to act on. |
| [#37714](https://github.com/react/react/issues/37714) | An empty issue template with no report. | There is nothing to act on. |
| [#37707](https://github.com/react/react/issues/37707) | An empty issue template with no report. | There is nothing to act on. |
| [#37703](https://github.com/react/react/issues/37703) | An empty issue template with no report. | There is nothing to act on. |
| [#37678](https://github.com/react/react/issues/37678) | Only a link to a Supabase project. | It is not about React's code. |
| [#37675](https://github.com/react/react/issues/37675) | An empty issue template with no report. | There is nothing to act on. |
| [#37671](https://github.com/react/react/issues/37671) | An empty issue template with no report. | There is nothing to act on. |
| [#37664](https://github.com/react/react/issues/37664) | An empty issue template with no report. | There is nothing to act on. |
| [#37614](https://github.com/react/react/issues/37614) | Enter and exit animations didn't start in a Next.js page. | The view transition was inside of a DOM element, which the docs say doesn't work. The reporter confirmed that. |
| [#30056](https://github.com/react/react/issues/30056) | preload() does not add a tag if the same stylesheet is inserted right after. | A maintainer explained that this is on purpose: React writes the stylesheet itself instead. |
| [#29116](https://github.com/react/react/issues/29116) | A request to name the duplicate key in the warning about keys. | It does: "Encountered two children with the same key, `%s`". The quoted warning is about missing keys. |
| [#28926](https://github.com/react/react/issues/28926) | Asks for a replacement of findDOMNode, which React 19 removed. | Fragment refs are that replacement, and they're on without a flag in this source. |
| [#26608](https://github.com/react/react/issues/26608) | The Scheduler keeps Jest from exiting if jsdom gets Node's MessageChannel. | It only happens if a test setup adds one and not the other. The Scheduler prefers setImmediate for this reason, and a workaround would cost bytes for everyone. |
| [#26119](https://github.com/react/react/issues/26119) | The warning about functions as children should say which function it is. | It now prints the name of the function and its parent. Only logging the function itself is missing. |
| [#25928](https://github.com/react/react/issues/25928) | A meta tag without content rendered nothing on the server. | Every meta tag outside of a fallback is written now. |
| [#24670](https://github.com/react/react/issues/24670) | StrictMode didn't detach and attach refs when it runs effects twice. | It does now: disappearLayoutEffects detaches the refs, and there are tests for it. |
| [#24560](https://github.com/react/react/issues/24560) | The page kept showing "Loading" if the server closed the stream too early. | Once the document has loaded, a pending boundary now counts as failed and renders on the client. |
| [#24123](https://github.com/react/react/issues/24123) | Asks that a missing dependency array means an empty one. | No array means every render, which is documented. |
| [#24113](https://github.com/react/react/issues/24113) | StrictMode calls updater functions twice, which gives surprising results if they aren't pure. | It's what StrictMode is for. |
| [#24075](https://github.com/react/react/issues/24075) | A question about requestEventTime. | That function doesn't exist anymore. |
| [#23240](https://github.com/react/react/issues/23240) | Asks how to use MongoDB with Server Components. | Answered; async components can await any client now. |
| [#23045](https://github.com/react/react/issues/23045) | SWR's onSuccess doesn't work with Suspense. | It's about SWR's API. Suspense was never meant to report when data arrives. |
| [#22989](https://github.com/react/react/issues/22989) | Asks for hooks for custom renderers when the commit starts and ends. | prepareForCommit and resetAfterCommit in the host config already are called there. |
| [#22791](https://github.com/react/react/issues/22791) | An alpha of React 18 closed a stream before a slow promise was done. | It was never reproduced outside of an alpha of Hydrogen, and that server API was replaced. |
| [#22656](https://github.com/react/react/issues/22656) | "The above error" was logged before the error that it is about. | No longer the case for uncaught errors: the error is reported first, and the text now says "An error occurred in". |
| [#22626](https://github.com/react/react/issues/22626) | Data and then images each suspend, so the fallback shows twice. | The data wasn't cached correctly, and the reporter found that out in the discussion. |
| [#22149](https://github.com/react/react/issues/22149) | Reports a missing global called hasShadowRoot. | No such name in React. |
| [#22012](https://github.com/react/react/issues/22012) | Asks why a return pointer isn't restored when context changes. | Question about the two trees, and the branch has only one. |
| [#21685](https://github.com/react/react/issues/21685) | An old setImmediate polyfill turns concurrent rendering into one long task. | It takes a polyfill from very old tools like react-scripts 0.7. Preferring MessageChannel would keep Node.js processes from exiting. |
| [#21662](https://github.com/react/react/issues/21662) | Asks if time slicing will be the default. | Answered in the issue. |
| [#20838](https://github.com/react/react/issues/20838) | Chrome planned to remove displayName for functions. | React reads the property itself and does not need the browser for it. |
| [#20497](https://github.com/react/react/issues/20497) | A CSS variable that's only a space was removed. | The client no longer trims custom properties, and the server writes them with an empty value, which is valid. |
| [#20491](https://github.com/react/react/issues/20491) | Asks if packages should use the new JSX runtime. | Question about publishing packages, and React has no UMD builds anymore. |
| [#20159](https://github.com/react/react/issues/20159) | size="size" on an element is dropped without a warning. | size is a numeric attribute of HTML; data-size is meant for this. |
| [#20123](https://github.com/react/react/issues/20123) | A report about a hook after an early return. | The app breaks the rules of hooks, and the warning says so. |
| [#19865](https://github.com/react/react/issues/19865) | Scripts rendered in the browser do not run, without any warning. | There is a development warning for it now. |
| [#19851](https://github.com/react/react/issues/19851) | A symbol as a key throws. | Keys are strings. Development logs which type isn't supported before it throws (checkKeyStringCoercion). |
| [#19671](https://github.com/react/react/issues/19671) | A discussion about cleanups of useEffect that run after the commit. | It works as documented. useLayoutEffect cleans up during the commit. |
| [#19587](https://github.com/react/react/issues/19587) | React turned attribute values into strings, which broke Trusted Types. | Values are passed on as they are now, also by sanitizeURL and without a flag, and trustedTypes-test.internal.js covers it. |
| [#19416](https://github.com/react/react/issues/19416) | The warning about effects outside of act() is logged once for every effect. | The warning for effects doesn't exist anymore. Only those for updates and suspended data are left (ReactFiberWorkLoop.js). |
| [#18965](https://github.com/react/react/issues/18965) | selected on an \<option> causes a warning in development. | It's meant to be: value or defaultValue on the select does this, also for multiple. |
| [#18390](https://github.com/react/react/issues/18390) | The server wrote the code of an event handler into the HTML of a custom element. | Functions are skipped now. |
| [#17779](https://github.com/react/react/issues/17779) | A collapsed SuspenseList shows all of its fallbacks in an update. | React never hides content that's already shown, and new keys give the other behavior. The rest is a request to combine it with useTransition. |
| [#17436](https://github.com/react/react/issues/17436) | Asks how Suspense will work with a stream of values. | A discussion from 2019, and use with a promise covers the first value. |
| [#16606](https://github.com/react/react/issues/16606) | The Scheduler called requestAnimationFrame in a way that failed in Firefox extensions. | The Scheduler doesn't call requestAnimationFrame anymore. |
| [#15727](https://github.com/react/react/issues/15727) | Asks for performance events per root. | The performance tracks and scheduling profiler do this now. |
| [#15293](https://github.com/react/react/issues/15293) | A question about fetching in effects. | It's a discussion about how to write apps. |
| [#15255](https://github.com/react/react/issues/15255) | Asks for marks in the browser's performance recordings. | Listed under DevTools, but about the reconciler. The performance tracks do this now. |
| [#15187](https://github.com/react/react/issues/15187) | SVG icons caused a mismatch in Edge 18 and IE 11. | React does not support these browsers anymore. |
| [#15129](https://github.com/react/react/issues/15129) | Feedback that effects are harder to understand than lifecycles. | There's nothing to fix. |
| [#14443](https://github.com/react/react/issues/14443) | Asks for a warning if the versions of react and react-dom differ. | It throws an error now, on client and server. |
| [#14357](https://github.com/react/react/issues/14357) | Discusses how libraries can stop using findDOMNode. | React 19 removed it, and Fragment refs replace it. |
| [#14342](https://github.com/react/react/issues/14342) | [old Edge only] Inputs in another window throw. | That browser is gone. |
| [#14285](https://github.com/react/react/issues/14285) | An update in the cleanup of a component that unmounts does nothing. | The component is gone. React stopped warning about this on purpose. |
| [#14049](https://github.com/react/react/issues/14049) | getDerivedStateFromProps can overwrite the error state of a boundary. | It runs on every update, as documented. |
| [#13989](https://github.com/react/react/issues/13989) | shouldComponentUpdate doesn't get the next context. | It does, as the third argument, also with contextType. |
| [#13838](https://github.com/react/react/issues/13838) | An & in an attribute of a meta tag is written as &amp;. | This is correct HTML, and parsers turn it back. |
| [#13681](https://github.com/react/react/issues/13681) | [development only] Errors that a boundary caught also reached window.onerror and failed tests. | invokeGuardedCallback isn't in React anymore. |
| [#13559](https://github.com/react/react/issues/13559) | A list of tasks for the scheduler package from 2018. | What it's about, like interaction tracking and UMD builds, no longer exists. |
| [#13450](https://github.com/react/react/issues/13450) | unpkg shows the CommonJS build instead of the UMD one. | React 19 has no UMD builds. |
| [#13206](https://github.com/react/react/issues/13206) | A list of tasks for releasing Suspense. | Suspense was released, and nothing in it describes a bug. |
| [#12441](https://github.com/react/react/issues/12441) | A javascript: URL in href could run code. | React blocks those now. |
| [#11734](https://github.com/react/react/issues/11734) | A function or symbol as value of an input was turned into text. | Those become an empty string now, for input, textarea and select. |
| [#11347](https://github.com/react/react/issues/11347) | Asks for properties on custom elements. | React 19 has it; what's left of it is #32251. |
| [#11097](https://github.com/react/react/issues/11097) | A list of React DOM bugs from 2017. | It only links to other issues, and those are looked at one by one. |
| [#11073](https://github.com/react/react/issues/11073) | Notes about what is faster in a custom renderer. | Observations from 2017, nothing to fix. |
| [#10474](https://github.com/react/react/issues/10474) | [development only] Caught errors reach global error handlers. | React 19 removed the fake event. invokeGuardedCallback is gone. |
| [#10441](https://github.com/react/react/issues/10441) | Error boundaries got a made-up cross-origin error instead of the real one. | It came from running code inside of a fake event, and that code and message no longer exist. |
| [#10143](https://github.com/react/react/issues/10143) | A task to remove unstable_renderSubtreeIntoContainer. | The API is gone from react-dom. react-art still passes a parent, so what's left can only be removed from react-dom, where it's always null: a few lines to check with `yarn size`. |
| [#9999](https://github.com/react/react/issues/9999) | A wrong getDefaultProps warning if development and production builds are mixed. | The setup is not supported, and createClass is not part of React anymore. |
| [#9046](https://github.com/react/react/issues/9046) | Disabling a submit button in onClick stops the submit. | Browsers don't submit from a disabled button, and it's the same without React. Disable it in onSubmit. |
| [#7328](https://github.com/react/react/issues/7328) | [IE 11 and old Edge] The browser doesn't offer to save the password. | Those browsers are gone. |
| [#7249](https://github.com/react/react/issues/7249) | Asks for properties on custom elements. | React 19 has it. |
| [#5700](https://github.com/react/react/issues/5700) | dropEffect of a drag event can't be read in Internet Explorer and old Edge. | React doesn't support those browsers anymore. |
| [#2193](https://github.com/react/react/issues/2193) | key is wrong for letters in keydown. | All browsers have key now, and React passes it on. A comment confirmed it. The tables for old browsers could be removed to save bytes. |
| [#1739](https://github.com/react/react/issues/1739) | Asks for server rendering that waits for data. | Exists now with Suspense, use and prerender. |
| [#26259](https://github.com/react/react/issues/26259) | Children of an error boundary lose their state when it catches an error. | The React team said that it's intended, because the state may be what caused the error. |
| [#23237](https://github.com/react/react/issues/23237) | Asks for lazy components that renderToString can render. | prerender and renderToPipeableStream wait for them. |
| [#23015](https://github.com/react/react/issues/23015) | In StrictMode, a ref keeps its value for the second render of a class, but not of a function. | It's only visible if a render changes a ref, which it must not do. |
| [#17938](https://github.com/react/react/issues/17938) | Updating another root during render makes it render again and again. | The cause was the expiration times, which React replaced with lanes. Updating another component during render isn't supported either. |
| [#15238](https://github.com/react/react/issues/15238) | In the browser, React doesn't render the children of \<noscript>. | It's on purpose: with JavaScript, nobody sees them. Server rendering includes them. |
| [#10713](https://github.com/react/react/issues/10713) | A portal adds to its container instead of replacing what's in there. | That's how it works, and several portals can share a container; sharing one with React's own children isn't supported. |
| [#8733](https://github.com/react/react/issues/8733) | A question from 2017 whether an error boundary should drop its other updates when it catches an error. | It never described a wrong result, and the behavior has been the same for years. |
| [#6217](https://github.com/react/react/issues/6217) | In the touch responder system, onResponderGrant is called before onResponderTerminate. | That system isn't in this source anymore. |
| [#25548](https://github.com/react/react/issues/25548) | An array as style does not work with server rendering. | That is React Native syntax; React DOM accepts one object. |
| [#23090](https://github.com/react/react/issues/23090) | An effect doesn't run although its dependency changed, if a render was thrown away and the value lives outside of React. | The reporter confirmed that it works with createRoot. The other case in the comments updates a store inside of shouldComponentUpdate, which isn't supported. |
| [#22847](https://github.com/react/react/issues/22847) | A portal into an iframe is empty in Firefox. | Firefox replaces the document of the iframe after it's inserted; the app has to wait for onLoad. |
| [#17425](https://github.com/react/react/issues/17425) | SuspenseList doesn't order boundaries that are inside of a div. | By design, only direct children are rows, and the author said so. |
| [#8012](https://github.com/react/react/issues/8012) | Asks for named states for fibers. | Internal idea from 2016 about two fibers per node. The branch has one. |
| [#4166](https://github.com/react/react/issues/4166) | Asks for event attributes in the HTML to make mounting faster. | From when React mounted with innerHTML. It doesn't work with a strict CSP either. |
| [#1791](https://github.com/react/react/issues/1791) | Asks for an API to manage focus. | Refs and layout effects do this, as comments in the issue show. |
| [#17899](https://github.com/react/react/issues/17899) | The style attribute looks odd if padding uses a CSS variable and paddingRight is set too. | That's how browsers print such styles, and the page looks right; React warns about updates that mix both. |
| [#11101](https://github.com/react/react/issues/11101) | An idea to type fibers by their tag in Flow. | It's an old internal idea about types, and nothing is broken for anyone. |
| [#30444](https://github.com/react/react/issues/30444) | React doesn't restore nodes that other code removed through innerHTML. | React owns the nodes that it renders; a key that changes makes it create them again. |
| [#24987](https://github.com/react/react/issues/24987) | Content in a portal isn't next to its trigger in the page, which confuses screen readers. | Putting content somewhere else is what a portal is for; popover and fixed positioning solve it in the app. |

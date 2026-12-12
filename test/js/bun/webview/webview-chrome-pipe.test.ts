// The spawn-mode transport (Chrome's --remote-debugging-pipe: commands on the
// child's fd 3, replies on fd 4; one socketpair on POSIX, two pipes
// on Windows) exercised without a browser: fake-chrome-fixture.ts is
// spawned in Chrome's place, so this runs on every platform, including CI
// agents that cannot start a real browser. webview-chrome.test.ts covers the
// real thing where one is installed.
//
// Each scenario runs in its own bun process because the transport is a
// process-wide singleton and several scenarios destroy it on purpose. A
// scenario prints one JSON value; `outcome()` turns a promise into
// { resolved } or { rejected: message }.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "fake-chrome-fixture.ts");

// Same bytes fake-chrome-fixture.ts returns for Page.captureScreenshot.
const SCREENSHOT_BYTES = Buffer.alloc(100_000);
for (let i = 0; i < SCREENSHOT_BYTES.length; i++) SCREENSHOT_BYTES[i] = (i * 7) & 0xff;

// 300 KB of varying content, several times the transport's read buffer; built
// from this expression on whichever side needs it rather than passed around,
// since scenarios travel on the command line.
const BIG = "Array.from({ length: 300000 }, (_, i) => i % 10).join('')";

const prelude = /* js */ `
  const backend = {
    type: "chrome",
    url: false,
    path: ${JSON.stringify(bunExe())},
    argv: [${JSON.stringify(fixture)}],
    stderr: "inherit",
  };
  const newView = () => new Bun.WebView({ backend, width: 100, height: 100 });
  const outcome = promise => promise.then(resolved => ({ resolved }), e => ({ rejected: e.message }));
  const print = value => console.log(JSON.stringify(value));
  // The page runs \`script\` as the fake reads the view's next \`method\` command, before it answers.
  const pageDoesOnNext = (view, method, script) =>
    view.evaluate("__fake_on_next(" + JSON.stringify(method) + ", " + JSON.stringify(script) + ")");
  const big = ${BIG};
`;

async function runScenario(body: string): Promise<unknown> {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", prelude + body],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  return JSON.parse(stdout);
}

// Whichever of the two notifications (the pipe breaking, the process exit)
// the event loop sees first decides the message.
const transportLost = {
  rejected: expect.stringMatching(/^Chrome (process closed the pipe|exited|killed by signal \d+)$/),
};

test.concurrent("navigate, events and evaluate cross the pipes", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const value = await view.evaluate("({ answer: 6 * 7, text: 'from the fake' })");
    const undef = typeof (await view.evaluate("undefined"));
    print({ url: view.url, title: view.title, value, undef });
    view.close();
  `);
  expect(result).toEqual({
    url: "http://fake/page",
    title: "fake chrome",
    value: { answer: 42, text: "from the fake" },
    undef: "undefined",
  });
});

test.concurrent("a command reaches the browser while the event loop is blocked", async () => {
  using dir = tempDir("webview-blocked-loop", {});
  const result = await runScenario(`
    const marker = ${JSON.stringify(join(String(dir), "marker"))};
    const view = newView();
    await view.navigate("http://fake/");
    const written = view.evaluate("Bun.write(" + JSON.stringify(marker) + ", 'x')");
    const { existsSync } = require("fs");
    for (const deadline = Date.now() + 3000; !existsSync(marker) && Date.now() < deadline; ) Bun.sleepSync(1);
    print(existsSync(marker));
    await written;
    view.close();
  `);
  expect(result).toBe(true);
});

// A same-document navigation (a #fragment target, or a history traversal
// between two entries of one document) fires no load event, so the promise
// has to settle on Page.navigatedWithinDocument instead. The slot is shared,
// so a navigation that never settles wedges every later one.
test.concurrent("a same-document navigation settles navigate(), goBack() and goForward()", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    await view.navigate("http://fake/page#one");
    const afterFragment = { url: view.url, loading: view.loading };
    await view.goBack();
    const afterBack = view.url;
    await view.goForward();
    const afterForward = view.url;
    // The URL the view is already at is a same-document navigation too.
    await view.navigate("http://fake/page#one");
    print({ afterFragment, afterBack, afterForward, afterSame: view.url, urls });
    view.close();
  `);
  expect(result).toEqual({
    afterFragment: { url: "http://fake/page#one", loading: false },
    afterBack: "http://fake/page",
    afterForward: "http://fake/page#one",
    afterSame: "http://fake/page#one",
    urls: ["http://fake/page#one", "http://fake/page", "http://fake/page#one", "http://fake/page#one"],
  });
});

// Page.frameNavigated reports the fragment in frame.urlFragment, not in
// frame.url, and a subframe's commit arrives on the same session as the main
// frame's. view.url is the main frame's document URL, fragment and all.
test.concurrent("view.url follows the main frame and keeps its fragment", async () => {
  const result = await runScenario(`
    const view = new Bun.WebView({
      backend: { ...backend, argv: [...backend.argv, "--subframe-navigation"] },
      width: 100,
      height: 100,
    });
    const urls = [];
    view.onNavigated = url => urls.push(url);
    await view.navigate("http://fake/page#one");
    print({ url: view.url, title: view.title, urls });
    view.close();
  `);
  expect(result).toEqual({
    url: "http://fake/page#one",
    title: "fake chrome",
    urls: ["http://fake/page#one"],
  });
});

// A same-document commit the page makes on its own (an SPA router, a
// scroll-driven location.hash) moves view.url and reaches a listener of the
// CDP event. It does not fire onNavigated: nothing in (url, title) would tell
// it from a document, and a page can make one on every scroll.
test.concurrent("a same-document commit of the page's own moves view.url and does not fire onNavigated", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const urls = [];
    const heard = [];
    view.onNavigated = url => urls.push(url);
    view.addEventListener("Page.navigatedWithinDocument", event => heard.push([event.data.url, view.url]));
    await view.evaluate("__fake_replace_state('http://fake/page?scroll=1')");
    await view.evaluate("__fake_hash_change('http://fake/page?scroll=1#section')");
    print({ url: view.url, loading: view.loading, urls, heard });
    view.close();
  `);
  expect(result).toEqual({
    url: "http://fake/page?scroll=1#section",
    loading: false,
    urls: [],
    heard: [
      ["http://fake/page?scroll=1", "http://fake/page?scroll=1"],
      ["http://fake/page?scroll=1#section", "http://fake/page?scroll=1#section"],
    ],
  });
});

// A navigate() started from inside the delivery of that commit is a new,
// cross-document navigation: the commit must not settle it or clear
// view.loading. Its page never loads here, so it has to stay pending.
test.concurrent("a navigate() started from a listener of the page's own commit waits for its own load", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    let started;
    view.addEventListener("Page.navigatedWithinDocument", event => {
      if (event.data.url.endsWith("#spa")) started = view.navigate("http://fake/never-load");
    });
    await view.evaluate("__fake_replace_state('http://fake/page#spa')");
    const loading = view.loading;
    // The fake answers commands in order, so if the commit had queued a title
    // fetch for the new navigation, its reply would beat this evaluate's.
    const first = await Promise.race([
      started.then(() => "navigate() settled before its page loaded", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    print({ loading, first, url: view.url });
    view.close();
  `);
  expect(result).toEqual({ loading: true, first: "navigate() still pending", url: "http://fake/page#spa" });
});

// A load the page started on its own (a link, location.href) refreshes
// view.title once it finishes. Page.loadEventFired names no frame and no
// loader, so with a navigation of the view pending it is still that
// document's load event, not the navigation's: before Chrome has answered the
// navigation, and after.
test.concurrent("a load the page started on its own updates view.title and settles nothing", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const before = await view.evaluate("__fake_title_fetches()");
    await view.evaluate("__fake_page_commit('http://fake/own')");
    await view.evaluate("__fake_load_event()");
    const titleFetches = (await view.evaluate("__fake_title_fetches()")) - before;
    const own = { url: view.url, title: view.title, loading: view.loading, titleFetches };
    await pageDoesOnNext(view, "Page.navigate", "__fake_load_event()");
    const started = view.navigate("http://fake/never-load");
    await view.evaluate("__fake_load_event()");
    const first = await Promise.race([
      started.then(() => "navigate() settled", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    print({ own, first, loading: view.loading, url: view.url });
    view.close();
  `);
  expect(result).toEqual({
    own: { url: "http://fake/own", title: "page's own", loading: false, titleFetches: 1 },
    first: "navigate() still pending",
    loading: true,
    url: "http://fake/own",
  });
});

// A page can leave the document of a navigation as its load ends (a redirect
// in a load handler, a reload in a pageshow handler). The title fetch that
// would settle the navigation is then answered by the next document, which
// has committed and not loaded. That document continues the navigation.
test.concurrent("a document the page goes to before the navigation settles continues it", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const urls = [];
    const redirected = Promise.withResolvers();
    view.onNavigated = url => {
      urls.push(url);
      if (url === "http://fake/redirected") redirected.resolve();
    };
    // The next Runtime.evaluate the fake reads is the title fetch of the navigation below.
    await pageDoesOnNext(view, "Runtime.evaluate", "__fake_page_commit('http://fake/redirected')");
    const started = view.navigate("http://fake/redirects");
    await redirected.promise;
    // The fake answers in order, so the title fetch has its reply when this resolves.
    const first = await Promise.race([
      started.then(() => "navigate() settled before the document loaded", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    await view.evaluate("__fake_load_event()");
    print({ first, settled: await outcome(started), url: view.url, title: view.title, urls });
    view.close();
  `);
  expect(result).toEqual({
    first: "navigate() still pending",
    settled: {},
    url: "http://fake/redirected",
    title: "page's own",
    urls: ["http://fake/redirects", "http://fake/redirected"],
  });
});

// The same when Chrome answers that title fetch with an error because the
// document is gone: the navigation is not rejected, and the next document
// ends it. Any other failure of the fetch rejects, as it always has.
test.concurrent("a title fetch that finds its document gone does not reject the navigation", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const failed = [];
    view.onNavigationFailed = e => failed.push(e.message);
    await view.evaluate("__fake_fail_next_title_fetch()");
    const started = view.navigate("http://fake/page#x");
    const first = await Promise.race([
      started.then(() => "navigate() settled", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    await view.evaluate("__fake_page_commit('http://fake/left')");
    await view.evaluate("__fake_load_event()");
    const settled = await outcome(started);
    const left = view.url;
    await view.evaluate("__fake_fail_next_title_fetch('Internal error')");
    print({ first, settled, left, other: await outcome(view.navigate("http://fake/left#y")), failed });
    view.close();
  `);
  expect(result).toEqual({
    first: "navigate() still pending",
    settled: {},
    left: "http://fake/left",
    other: { rejected: "Internal error" },
    failed: [],
  });
});

// Chrome escapes every non-ASCII character, quote and backslash of a title.
test.concurrent("view.title is the text of the title, not its JSON", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.evaluate("__fake_set_title(decodeURIComponent('Caf%C3%A9%20%E2%80%94%20%22q%22%20%5C%20z'))").catch(() => {});
    await view.navigate("http://fake/page");
    print(view.title);
    view.close();
  `);
  expect(result).toBe('Caf\u00e9 \u2014 "q" \\ z');
});

// goBack() fills the slot and then looks the history entry up before it asks
// Chrome to traverse. A same-document commit of the page's own that lands
// during the lookup is not the traversal and must not settle the promise.
test.concurrent("goBack() is not settled by a commit of the page's own during the history lookup", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/a");
    await view.navigate("http://fake/b");
    await pageDoesOnNext(view, "Page.getNavigationHistory", "__fake_replace_state('http://fake/b#spa')");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    const duringLookup = [];
    view.addEventListener("Page.navigatedWithinDocument", () => duringLookup.push(view.url));
    await view.goBack();
    print({ url: view.url, urls, duringLookup });
    view.close();
  `);
  expect(result).toEqual({ url: "http://fake/a", urls: ["http://fake/a"], duringLookup: ["http://fake/b#spa"] });
});

// The same for the load event of a document the page navigated to during the
// lookup: that document committed before the traversal was asked for, so its
// load is not the traversal's. The traversal here never commits, so the
// promise has to stay pending.
test.concurrent("goBack() is not settled by the load of a document it did not commit", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/a");
    await view.navigate("http://fake/stall-on-return");
    await pageDoesOnNext(view, "Page.getNavigationHistory", "__fake_page_commit('http://fake/own')");
    const started = view.goBack();
    // The fake answers in order, so this resolves after it answered the
    // history lookup: the traversal command is out and has not committed.
    await view.evaluate("1");
    await view.evaluate("__fake_load_event()");
    const first = await Promise.race([
      started.then(() => "goBack() settled", () => "goBack() rejected"),
      view.evaluate("'goBack() still pending'"),
    ]);
    print({ first, url: view.url });
    view.close();
  `);
  expect(result).toEqual({ first: "goBack() still pending", url: "http://fake/own" });
});

// Chrome answers a traversal at once and commits it later: a cross-document
// one only after the network answered. history.pushState() and
// history.replaceState() of the page being left (a router, a scroll position
// saved in beforeunload) land in between. They do not land on the entry the
// traversal asked for and must not settle the promise: the target here never
// commits, so goBack() has to stay pending.
test.concurrent("goBack() is not settled by the page's own replaceState() behind the traversal's reply", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/stall-on-return");
    await view.navigate("http://fake/b");
    const started = view.goBack();
    // The fake answers in order, so this resolves after it answered the
    // history lookup: the traversal command is out. The next evaluate is
    // behind that command, so the fake has answered the traversal by then.
    await view.evaluate("1");
    await view.evaluate("__fake_replace_state('http://fake/b?scroll=1')");
    const first = await Promise.race([
      started.then(() => "goBack() settled", () => "goBack() rejected"),
      view.evaluate("'goBack() still pending'"),
    ]);
    print({ first, url: view.url });
    view.close();
  `);
  expect(result).toEqual({ first: "goBack() still pending", url: "http://fake/b?scroll=1" });
});

// A #fragment change of the page being left (a scroll spy, a link the user
// follows) is a same-document commit like a traversal's own. The traversal's
// commit lands on the entry it asked for, and this one does not.
test.concurrent("goBack() is not settled by a #fragment change of the page being left", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/stall-on-return");
    await view.navigate("http://fake/b");
    const started = view.goBack();
    // See the test above: the fake has answered the traversal by the second evaluate.
    await view.evaluate("1");
    await view.evaluate("__fake_hash_change('http://fake/b#section')");
    const first = await Promise.race([
      started.then(() => "goBack() settled", () => "goBack() rejected"),
      view.evaluate("'goBack() still pending'"),
    ]);
    print({ first, url: view.url });
    view.close();
  `);
  expect(result).toEqual({ first: "goBack() still pending", url: "http://fake/b#section" });
});

// The entry's URL comes from the history reply and the commit's from the
// event. Chrome escapes a quote in both, so they have to be compared decoded.
test.concurrent("goBack() settles over a same-document entry whose URL needs a JSON escape", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    await view.navigate('http://fake/page#"quoted"');
    await view.navigate("http://fake/page#two");
    print(await outcome(view.goBack()));
    view.close();
  `);
  expect(result).toEqual({});
});

// The same window exists behind the reply of a #fragment navigate(). Chrome
// 129 and later report history.replaceState() as "historyApi", which is never
// the navigation's own commit. That commit ends it.
test.concurrent("navigate() to a #fragment is not settled by the page's own replaceState()", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    const started = view.navigate("http://fake/page#never-load");
    await view.evaluate("__fake_replace_state('http://fake/page?scroll=1')");
    const first = await Promise.race([
      started.then(() => "navigate() settled", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    const afterPageCommit = { first, loading: view.loading, url: view.url };
    await view.evaluate("__fake_hash_change('http://fake/page#never-load')");
    print({ afterPageCommit, settled: await outcome(started), url: view.url, urls });
    view.close();
  `);
  expect(result).toEqual({
    afterPageCommit: { first: "navigate() still pending", loading: true, url: "http://fake/page?scroll=1" },
    settled: {},
    url: "http://fake/page#never-load",
    urls: ["http://fake/page#never-load"],
  });
});

// A Chrome older than 129 does not say what kind a same-document commit is.
// Every navigation still ends there.
test.concurrent("a Chrome that sends no navigationType still settles same-document navigations", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/no-navigation-type");
    await view.navigate("http://fake/no-navigation-type#x");
    const afterFragment = view.url;
    await view.goBack();
    print({ afterFragment, afterBack: view.url });
    view.close();
  `);
  expect(result).toEqual({
    afterFragment: "http://fake/no-navigation-type#x",
    afterBack: "http://fake/no-navigation-type",
  });
});

// A navigation that reaches the runtime after it wrote a navigation command,
// but before Chrome answered it, cannot be that command's: Chrome answers a
// navigation before its document commits.
test.concurrent("a navigation that arrives before the navigate command is answered settles nothing", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    await pageDoesOnNext(view, "Page.navigate", "__fake_replace_state('http://fake/page#spa')");
    const started = view.navigate("http://fake/never-load");
    const first = await Promise.race([
      started.then(() => "navigate() settled", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    print({ first, loading: view.loading, url: view.url });
    view.close();
  `);
  expect(result).toEqual({
    first: "navigate() still pending",
    loading: true,
    url: "http://fake/page#spa",
  });
});

// Once the commit that ends a navigation has queued its title fetch, the
// navigation is over. A second same-document commit behind it (a hashchange
// handler rewriting the URL) is the page's own and fetches nothing.
test.concurrent("a second same-document commit does not fetch the title again", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    // The fake counts document.title fetches only, so the difference is what
    // the navigation below sent.
    const before = await view.evaluate("__fake_title_fetches()");
    // The next Runtime.evaluate the fake reads is the navigation's title fetch.
    await pageDoesOnNext(view, "Runtime.evaluate", "__fake_replace_state('http://fake/page#canonical')");
    await view.navigate("http://fake/page#one");
    const titleFetches = (await view.evaluate("__fake_title_fetches()")) - before;
    print({ url: view.url, titleFetches });
    view.close();
  `);
  expect(result).toEqual({ url: "http://fake/page#canonical", titleFetches: 1 });
});

// A history traversal onto a page Chrome kept in its back-forward cache
// commits with type "BackForwardCacheRestore" and fires no load event: the
// page is complete as it commits, so goBack() settles there.
test.concurrent("goBack() onto a page restored from the back-forward cache settles", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/bfcached#top");
    await view.navigate("http://fake/b");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    await view.goBack();
    const afterBack = { url: view.url, loading: view.loading };
    await view.goForward();
    print({ afterBack, afterForward: view.url, urls });
    view.close();
  `);
  expect(result).toEqual({
    afterBack: { url: "http://fake/bfcached#top", loading: false },
    afterForward: "http://fake/b",
    urls: ["http://fake/bfcached#top", "http://fake/b"],
  });
});

// Chrome also keeps a page that has not loaded yet. Restored, it goes on
// loading and fires its load event, and goBack() ends with that.
test.concurrent("goBack() onto a back-forward cache page that had not loaded ends with its load", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/bfcached-loading");
    await view.navigate("http://fake/b");
    const committed = Promise.withResolvers();
    view.onNavigated = url => {
      if (url === "http://fake/bfcached-loading") committed.resolve();
    };
    const back = view.goBack();
    await committed.promise;
    const whileLoading = await Promise.race([
      back.then(() => "goBack() settled"),
      view.evaluate("'goBack() still pending'"),
    ]);
    await view.evaluate("__fake_load_event()");
    await back;
    print({ whileLoading, url: view.url, loading: view.loading });
    view.close();
  `);
  expect(result).toEqual({
    whileLoading: "goBack() still pending",
    url: "http://fake/bfcached-loading",
    loading: false,
  });
});

// Chrome's reply to Page.navigate says same-document when it plans no load,
// but the renderer can still load a document for it: a <frameset> page, or a
// pushState() that races the request. The commit that arrives is the
// navigation's, and its load ends it.
test.concurrent("a same-document navigate() that the renderer turns into a load settles on that load", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/restarts");
    await view.navigate("http://fake/restarts#x");
    print({ url: view.url, loading: view.loading });
    view.close();
  `);
  expect(result).toEqual({ url: "http://fake/restarts#x", loading: false });
});

// The main frame reports that it stopped loading for a reason of its own: an
// <iframe> that the page added has finished. That can land between Chrome's
// answer to a same-document navigate() and the commit. It does not end the
// navigation. The commit does.
test.concurrent("a same-document navigate() resolves when the frame stops loading before the commit", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/stops-first");
    const failed = [];
    view.onNavigationFailed = e => failed.push(e.message);
    const settled = await outcome(view.navigate("http://fake/stops-first#x"));
    print({ settled, failed, url: view.url, loading: view.loading });
    view.close();
  `);
  expect(result).toEqual({ settled: {}, failed: [], url: "http://fake/stops-first#x", loading: false });
});

// A same-document navigation on a document that has not fired its load event
// yet: the commit moves view.url at once, and the promise waits for that load,
// as it does for a navigation that loads a document.
test.concurrent("a #fragment navigate() on a document that still loads ends with that load", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    await view.evaluate("__fake_page_commit('http://fake/own')");
    const started = view.navigate("http://fake/own#x");
    const first = await Promise.race([
      started.then(() => "navigate() settled before the load", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    const committed = { first, url: view.url, loading: view.loading };
    await view.evaluate("__fake_load_event()");
    print({ committed, settled: await outcome(started), loading: view.loading });
    view.close();
  `);
  expect(result).toEqual({
    committed: { first: "navigate() still pending", url: "http://fake/own#x", loading: true },
    settled: {},
    loading: false,
  });
});

test.concurrent("goBack() over a same-document entry of a document that still loads ends with that load", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    await view.evaluate("__fake_page_commit('http://fake/own')");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    await view.evaluate("__fake_hash_change('http://fake/own#section')");
    const started = view.goBack();
    // The fake answers in order, so this resolves after it answered the
    // history lookup. The next evaluate is behind the traversal and its commit.
    await view.evaluate("1");
    const first = await Promise.race([
      started.then(() => "goBack() settled before the load", () => "goBack() rejected"),
      view.evaluate("'goBack() still pending'"),
    ]);
    const committed = { first, url: view.url };
    await view.evaluate("__fake_load_event()");
    print({ committed, settled: await outcome(started), urls });
    view.close();
  `);
  expect(result).toEqual({
    committed: { first: "goBack() still pending", url: "http://fake/own" },
    settled: {},
    urls: ["http://fake/own"],
  });
});

// The load of the document can come before the commit of a #fragment
// navigate(), or the commit never comes because the page cancelled it. That
// load ends the navigation, as it did before, and a commit behind it still
// moves view.url.
test.concurrent(
  "a #fragment navigate() ends with the load of its document when its commit has not arrived",
  async () => {
    const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    await view.evaluate("__fake_page_commit('http://fake/own')");
    const started = view.navigate("http://fake/own#never-load");
    await view.evaluate("__fake_load_event()");
    const settled = await outcome(started);
    const atSettle = { url: view.url, loading: view.loading };
    await view.evaluate("__fake_hash_change('http://fake/own#never-load')");
    print({ settled, atSettle, url: view.url });
    view.close();
  `);
    expect(result).toEqual({
      settled: {},
      atSettle: { url: "http://fake/own", loading: false },
      url: "http://fake/own#never-load",
    });
  },
);

// A document whose load is cut short (window.stop(), a download that the page
// starts) is complete and fires no load event. A same-document navigation in
// it ends on its commit.
test.concurrent("a #fragment navigate() on a document whose load was cut short resolves", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    await view.evaluate("__fake_page_commit('http://fake/own')");
    await view.evaluate("__fake_stop_loading()");
    await view.navigate("http://fake/own#x");
    print({ url: view.url, loading: view.loading });
    view.close();
  `);
  expect(result).toEqual({ url: "http://fake/own#x", loading: false });
});

// The same when the load is cut short after the commit: the navigation waits
// for a load event that does not come, and the stop of the frame ends it.
test.concurrent("a #fragment navigate() that waits for a load ends when that load is cut short", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    await view.evaluate("__fake_page_commit('http://fake/own')");
    const started = view.navigate("http://fake/own#x");
    const first = await Promise.race([
      started.then(() => "navigate() settled", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    await view.evaluate("__fake_stop_loading()");
    print({ first, settled: await outcome(started), url: view.url, loading: view.loading });
    view.close();
  `);
  expect(result).toEqual({
    first: "navigate() still pending",
    settled: {},
    url: "http://fake/own#x",
    loading: false,
  });
});

// The document of a navigate() can be cut short too: it commits, its frame
// stops, and no load event fires.
test.concurrent("navigate() to a document whose load is cut short ends when its frame stops", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    await view.navigate("http://fake/cut-short#x");
    print({ url: view.url, loading: view.loading, urls });
    view.close();
  `);
  expect(result).toEqual({ url: "http://fake/cut-short#x", loading: false, urls: ["http://fake/cut-short#x"] });
});

// Chrome can drop the Page.frameNavigated of a document: another navigation
// of the page ends without a commit while this one moves to a new renderer.
// The load event still arrives, or only the stop of the frame does. The
// runtime then asks which document is live, and a document that no commit
// announced is the navigation's.
test.concurrent("navigate() resolves when Chrome drops the events of its document", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    await view.navigate("http://fake/drops-commit#x");
    const commitDropped = { url: view.url, title: view.title, loading: view.loading };
    await view.navigate("http://fake/drops-events");
    const loadDropped = { url: view.url, loading: view.loading };
    await view.navigate("http://fake/next");
    print({ commitDropped, loadDropped, next: view.url, urls });
    view.close();
  `);
  expect(result).toEqual({
    commitDropped: { url: "http://fake/drops-commit#x", title: "fake chrome", loading: false },
    loadDropped: { url: "http://fake/drops-events", loading: false },
    next: "http://fake/next",
    urls: ["http://fake/drops-commit#x", "http://fake/drops-events", "http://fake/next"],
  });
});

// A script can open the document again with document.open() and never close
// it. It then stays "loading" and fires no load event. The stop of the frame
// behind the commit ends a navigation inside it.
test.concurrent("a #fragment navigate() in a document that was opened again and not closed resolves", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/reopened");
    await view.navigate("http://fake/reopened#x");
    print({ url: view.url, loading: view.loading });
    view.close();
  `);
  expect(result).toEqual({ url: "http://fake/reopened#x", loading: false });
});

// reload() is armed when it is called, so an answer to Page.reload that comes
// behind the commit and the load cannot leave it pending.
test.concurrent("reload() resolves on the load of the document it reloads", async () => {
  const result = await runScenario(`
    const view = newView();
    const urls = [];
    view.onNavigated = url => urls.push(url);
    await view.navigate("http://fake/page#top");
    await view.reload();
    const reloaded = { url: view.url, loading: view.loading };
    await view.navigate("http://fake/reload-early#top");
    await view.reload();
    print({ reloaded, early: view.url, urls });
    view.close();
  `);
  expect(result).toEqual({
    reloaded: { url: "http://fake/page#top", loading: false },
    early: "http://fake/reload-early#top",
    urls: [
      "http://fake/page#top",
      "http://fake/page#top",
      "http://fake/reload-early#top",
      "http://fake/reload-early#top",
    ],
  });
});

// A reload that never commits stays pending. The load of a document that the
// page went to before the reload was answered does not end it.
test.concurrent("reload() is not settled by the load of a document it did not commit", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/reload-stalls#top");
    const started = view.reload();
    await view.evaluate("__fake_load_event()");
    const first = await Promise.race([
      started.then(() => "reload() settled", () => "reload() rejected"),
      view.evaluate("'reload() still pending'"),
    ]);
    print({ first, url: view.url });
    view.close();
  `);
  expect(result).toEqual({ first: "reload() still pending", url: "http://fake/reload-stalls#top" });
});

// Chrome keeps a text directive ("#sec:~:text=hello") in the history entry
// and drops it from the document's URL, which is what a commit reports.
// view.url is the document's URL, and a traversal ends on its entry.
test.concurrent("a text directive is not part of view.url, and goBack() onto its entry settles", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page#intro:~:text=loaded");
    const loaded = view.url;
    await view.navigate("http://fake/page#sec:~:text=hello");
    const sameDocument = view.url;
    await view.navigate("http://fake/page#:~:text=bare");
    const bare = view.url;
    await view.goBack();
    print({ loaded, sameDocument, bare, afterBack: view.url });
    view.close();
  `);
  expect(result).toEqual({
    loaded: "http://fake/page#intro",
    sameDocument: "http://fake/page#sec",
    bare: "http://fake/page",
    afterBack: "http://fake/page#sec",
  });
});

// Two endings that still never settle, on main too. Each has a row that the
// scenario ran, and a row marked failing for what should happen.
const neverSettles = {
  // The page cancels the navigation (a Navigation API handler that calls
  // preventDefault()): Chrome answers it and nothing commits.
  "a same-document navigate() that the page cancels": `
    const view = newView();
    await view.navigate("http://fake/cancelled");
    const started = view.navigate("http://fake/cancelled#x");
    const first = await Promise.race([
      started.then(() => "settled", () => "settled"),
      view.evaluate("'still pending'"),
    ]);
    print(first);
    view.close();
  `,
  // The entry is one that an <iframe> made. The traversal moves only the
  // iframe, and Chrome reports no commit of the main frame for it.
  "goBack() over a history entry that an iframe made": `
    const view = newView();
    await view.navigate("http://fake/page");
    await view.evaluate("__fake_subframe_entry()");
    const started = view.goBack();
    await view.evaluate("1");
    const first = await Promise.race([
      started.then(() => "settled", () => "settled"),
      view.evaluate("'still pending'"),
    ]);
    print(first);
    view.close();
  `,
};
for (const [name, body] of Object.entries(neverSettles)) {
  let outcome: Promise<unknown> | undefined;
  const run = () => (outcome ??= runScenario(body));
  test.concurrent(`${name}: the scenario runs`, async () => {
    expect(await run()).toBeOneOf(["settled", "still pending"]);
  });
  test.concurrent.failing(`${name} settles`, async () => {
    expect(await run()).toBe("settled");
  });
}

// An <iframe>'s own same-document navigation arrives on the same session. It
// is not the view's: it ends nothing and view.url stays. The main frame's
// commit then ends the navigation.
test.concurrent("an iframe's #fragment change settles nothing, and the main frame's does", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const urls = [];
    view.onNavigated = url => urls.push(url);
    const started = view.navigate("http://fake/page#never-load");
    await view.evaluate("__fake_subframe_hash_change('http://fake/subframe#in')");
    const first = await Promise.race([
      started.then(() => "navigate() settled", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    const afterSubframe = { first, loading: view.loading, url: view.url };
    await view.evaluate("__fake_hash_change('http://fake/page#never-load')");
    print({ afterSubframe, settled: await outcome(started), url: view.url, urls });
    view.close();
  `);
  expect(result).toEqual({
    afterSubframe: { first: "navigate() still pending", loading: true, url: "http://fake/page" },
    settled: {},
    url: "http://fake/page#never-load",
    urls: ["http://fake/page#never-load"],
  });
});

// The title fetch after a load the view did not ask for can fail (the
// document is gone by the time the renderer runs it). That failure is not
// the pending navigation's.
test.concurrent("a failed title refresh neither rejects nor ends a pending navigate()", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const failed = [];
    view.onNavigationFailed = e => failed.push(e.message);
    const started = view.navigate("http://fake/never-load");
    await view.evaluate("__fake_fail_next_title_fetch()");
    await view.evaluate("__fake_load_event()");
    const first = await Promise.race([
      started.then(() => "navigate() settled", () => "navigate() rejected"),
      view.evaluate("'navigate() still pending'"),
    ]);
    print({ first, failed, loading: view.loading, title: view.title });
    view.close();
  `);
  expect(result).toEqual({ first: "navigate() still pending", failed: [], loading: true, title: "fake chrome" });
});

// Page.navigatedWithinDocument was never intercepted, so a listener for it has
// always heard it. The view's own bookkeeping on it must not end that.
test.concurrent("Page.navigatedWithinDocument still reaches addEventListener()", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const heard = [];
    view.addEventListener("Page.navigatedWithinDocument", event => heard.push(event.data.url));
    await view.navigate("http://fake/page#one");
    await view.evaluate("__fake_replace_state('http://fake/page#spa')");
    print(heard);
    view.close();
  `);
  expect(result).toEqual(["http://fake/page#one", "http://fake/page#spa"]);
});

// onNavigated runs before the listeners of the event. A view that the callback
// closes hears no more events, this one included.
test.concurrent("a view that onNavigated closes does not hear the commit as an event", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/page");
    const heard = [];
    view.addEventListener("Page.navigatedWithinDocument", event => heard.push(event.data.url));
    view.onNavigated = () => view.close();
    const navigated = await outcome(view.navigate("http://fake/page#one"));
    print({ navigated, heard });
    view.close();
  `);
  expect(result).toEqual({ navigated: { rejected: "WebView closed" }, heard: [] });
});

test.concurrent("a reply larger than the read buffer is reassembled", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    const value = await view.evaluate(${JSON.stringify(BIG)});
    print({ length: value.length, equal: value === big });
    view.close();
  `);
  expect(result).toEqual({ length: 300000, equal: true });
});

test.concurrent("a command larger than one write arrives whole", async () => {
  // The fake compares the 300 KB literal it received with a copy it builds itself.
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    print(await view.evaluate(JSON.stringify(big) + " === " + ${JSON.stringify(BIG)}));
    view.close();
  `);
  expect(result).toBe(true);
});

test.concurrent("screenshot bytes survive the trip back", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    const blob = await view.screenshot();
    const bytes = Buffer.from(await blob.arrayBuffer());
    print({ type: blob.type, size: bytes.length, hash: String(Bun.hash(bytes)) });
    view.close();
  `);
  expect(result).toEqual({
    type: "image/png",
    size: SCREENSHOT_BYTES.length,
    hash: String(Bun.hash(SCREENSHOT_BYTES)),
  });
});

test.concurrent("many views interleave their commands on the one transport", async () => {
  const result = await runScenario(`
    const views = Array.from({ length: 8 }, newView);
    await Promise.all(views.map((view, i) => view.navigate("http://fake/" + i)));
    const values = await Promise.all(views.map((view, i) => view.evaluate(String(i * 100))));
    print({ urls: views.map(view => view.url), values });
    for (const view of views) view.close();
  `);
  expect(result).toEqual({
    urls: Array.from({ length: 8 }, (_, i) => "http://fake/" + i),
    values: Array.from({ length: 8 }, (_, i) => i * 100),
  });
});

test.concurrent("an expression that throws rejects", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    print(await outcome(view.evaluate("(() => { throw new Error('inside the fake'); })()")));
    view.close();
  `);
  expect(result).toEqual({ rejected: expect.stringContaining("inside the fake") });
});

test.concurrent("the browser exiting rejects what it owed, and the next WebView respawns it", async () => {
  const result = await runScenario(`
    const first = newView();
    await first.navigate("http://fake/1");
    const death = await outcome(first.evaluate("__fake_exit(3)"));
    // Construction fails until the old process has been reaped; retry.
    let second;
    for (;;) {
      try {
        second = newView();
        break;
      } catch (e) {
        if (!/Failed to spawn Chrome/.test(e.message)) throw e;
        await Bun.sleep(1);
      }
    }
    await second.navigate("http://fake/2");
    print({ death, second: await second.evaluate("'alive again'") });
    second.close();
  `);
  expect(result).toEqual({ death: transportLost, second: "alive again" });
});

test.concurrent("closeAll() in a Worker kills the main thread's browser", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    const pending = outcome(view.evaluate("__fake_no_reply()"));
    new Worker(URL.createObjectURL(new Blob(["Bun.WebView.closeAll();"])));
    print(await pending);
  `);
  expect(result).toEqual(transportLost);
});

// close() is a user-initiated teardown, so the rejection of an in-flight
// operation must not surface as an unhandled rejection. The constructor's
// `url:` navigation is the worst case: its promise is internal, so nothing in
// user code could ever catch it (#40991).
test.concurrent("close() during the constructor url navigation raises no unhandled rejection", async () => {
  const result = await runScenario(`
    const unhandled = [];
    process.on("unhandledRejection", e => unhandled.push(e.message));
    const view = new Bun.WebView({ backend, width: 100, height: 100, url: "http://fake/initial" });
    view.close();
    // Nothing announces "no unhandled rejection is coming"; this is a
    // bounded window for one to appear (the reject itself ran synchronously).
    await Bun.sleep(50);
    print(unhandled);
  `);
  expect(result).toEqual([]);
});

test.concurrent("close() rejects a held navigate() catchably and a floating one quietly", async () => {
  const result = await runScenario(`
    const unhandled = [];
    process.on("unhandledRejection", e => unhandled.push(e.message));
    const first = newView();
    const held = first.navigate("http://fake/held");
    first.close();
    const heldOutcome = await outcome(held);
    const second = newView();
    second.navigate("http://fake/floating");
    second.close();
    // Nothing announces "no unhandled rejection is coming"; this is a
    // bounded window for one to appear (the reject itself ran synchronously).
    await Bun.sleep(50);
    print({ heldOutcome, unhandled });
  `);
  expect(result).toEqual({ heldOutcome: { rejected: "WebView closed" }, unhandled: [] });
});

// The browser dying (instead of close()) rejects the same internal
// constructor-url promise; that must be quiet too. A floating user promise
// is the opposite: a crash is not a requested teardown, so its rejection
// must stay loud. --no-title-reply keeps the Navigate slot pending past
// onNavigated, like a real browser whose title fetch has not come back yet.
test.concurrent(
  "a browser death is quiet for the constructor url promise and loud for a floating evaluate",
  async () => {
    const result = await runScenario(`
    const unhandled = [];
    process.on("unhandledRejection", e => unhandled.push(e.message));
    const view = new Bun.WebView({
      backend: { ...backend, argv: [...backend.argv, "--no-title-reply"] },
      width: 100,
      height: 100,
      url: "http://fake/initial",
    });
    await new Promise(resolve => { view.onNavigated = resolve; });
    view.evaluate("__fake_exit(3)"); // floating: a crash rejection must stay loud
    const deadline = Date.now() + 5000;
    while (unhandled.length === 0 && Date.now() < deadline) await Bun.sleep(10);
    // Both slots reject in the same teardown call; if the internal navigate
    // promise were loud too, its report would land in the same window.
    await Bun.sleep(50);
    print(unhandled);
  `);
    expect(result).toEqual([expect.stringMatching(/^Chrome (process closed the pipe|exited|killed by signal \d+)$/)]);
  },
);

// A genuine navigation failure (Chrome answers Page.navigate with errorText)
// stays observable: a held navigate() rejects with that text, and the
// constructor url, whose promise is internal and marked handled, reports
// through onNavigationFailed like the WebKit backend does.
test.concurrent("a navigation that Chrome fails with errorText rejects and fires onNavigationFailed", async () => {
  const result = await runScenario(`
    const unhandled = [];
    process.on("unhandledRejection", e => unhandled.push(e.message));
    const errBackend = { ...backend, argv: [...backend.argv, "--navigate-error=net::ERR_NAME_NOT_RESOLVED"] };
    const view = new Bun.WebView({ backend: errBackend, width: 100, height: 100 });
    const held = await outcome(view.navigate("http://fake/held"));
    view.close();
    const ctor = new Bun.WebView({ backend: errBackend, width: 100, height: 100, url: "http://fake/ctor" });
    const failed = await new Promise(resolve => { ctor.onNavigationFailed = resolve; });
    const loadingAfterFail = ctor.loading;
    ctor.close();
    // Nothing announces "no unhandled rejection is coming"; this is a
    // bounded window for one to appear (the reject itself ran synchronously).
    await Bun.sleep(50);
    print({ held, failedMessage: failed.message, loadingAfterFail, unhandled });
  `);
  expect(result).toEqual({
    held: { rejected: "net::ERR_NAME_NOT_RESOLVED" },
    failedMessage: "net::ERR_NAME_NOT_RESOLVED",
    loadingAfterFail: false,
    unhandled: [],
  });
});

test.concurrent("navigate() rejects with a generic message when errorText isn't valid UTF-8", async () => {
  const result = await runScenario(`
    const view = new Bun.WebView({
      backend: { ...backend, argv: [...backend.argv, "--malformed=navigate-bad-utf8"] },
      width: 100,
      height: 100,
    });
    let failedMessage;
    view.onNavigationFailed = e => { failedMessage = e.message; };
    const held = await outcome(view.navigate("http://fake/"));
    const loadingAfterFail = view.loading;
    view.close();
    print({ held, failedMessage, loadingAfterFail });
  `);
  expect(result).toEqual({
    held: { rejected: "navigation failed" },
    failedMessage: "navigation failed",
    loadingAfterFail: false,
  });
});

// A CDP protocol error ({"error":{"code":-32000}}) can fail a navigation at
// any stage: the attach chain, or Page.navigate itself (real Chrome answers
// "Cannot navigate to invalid URL" this way). The constructor url has no
// promise the user can see, so the failure must reach onNavigationFailed and
// clear loading, and must not surface as an unhandled rejection.
test.concurrent("a CDP protocol error failing the constructor url fires onNavigationFailed", async () => {
  const result = await runScenario(`
    const unhandled = [];
    process.on("unhandledRejection", e => unhandled.push(e.message));
    const view = new Bun.WebView({
      backend: { ...backend, argv: [...backend.argv, "--cdp-error-on=Page.navigate"] },
      width: 100,
      height: 100,
      url: "http://fake/ctor",
    });
    const failed = await new Promise(resolve => { view.onNavigationFailed = resolve; });
    const loadingAfterFail = view.loading;
    view.close();
    // Nothing announces "no unhandled rejection is coming"; this is a
    // bounded window for one to appear (the reject itself ran synchronously).
    await Bun.sleep(50);
    print({ failedMessage: failed.message, loadingAfterFail, unhandled });
  `);
  expect(result).toEqual({
    failedMessage: "Cannot navigate to invalid URL",
    loadingAfterFail: false,
    unhandled: [],
  });
});

// The quiet close() is scoped to promises rejected BY the teardown. A
// genuine failure of a floating user navigate() must stay loud, or a future
// over-suppression refactor would pass the whole suite.
test.concurrent("a floating navigate() that genuinely fails still raises an unhandled rejection", async () => {
  const result = await runScenario(`
    const unhandled = [];
    process.on("unhandledRejection", e => unhandled.push(e.message));
    const view = new Bun.WebView({
      backend: { ...backend, argv: [...backend.argv, "--navigate-error=net::ERR_NAME_NOT_RESOLVED"] },
      width: 100,
      height: 100,
    });
    view.navigate("http://fake/floating"); // floating: nobody handles it
    await new Promise(resolve => { view.onNavigationFailed = resolve; });
    // Nothing announces "no unhandled rejection is coming"; this is a
    // bounded window for one to appear (the reject itself ran synchronously).
    await Bun.sleep(50);
    view.close();
    print(unhandled);
  `);
  expect(result).toEqual(["net::ERR_NAME_NOT_RESOLVED"]);
});

// The navigate slot settles before onNavigationFailed runs, so the callback
// can retry with navigate() instead of hitting ERR_INVALID_STATE.
test.concurrent("onNavigationFailed can retry navigate() immediately", async () => {
  const result = await runScenario(`
    const view = new Bun.WebView({
      backend: { ...backend, argv: [...backend.argv, "--navigate-error=net::ERR_NAME_NOT_RESOLVED"] },
      width: 100,
      height: 100,
    });
    let retried = false;
    const outcomeStr = await new Promise(resolve => {
      view.onNavigationFailed = () => {
        if (retried) return resolve("retry was accepted and failed too");
        retried = true;
        try {
          view.navigate("http://fake/retry").catch(() => {});
        } catch (err) {
          resolve("retry threw " + err.code);
        }
      };
      view.navigate("http://fake/first").catch(() => {});
    });
    view.close();
    print(outcomeStr);
  `);
  expect(result).toBe("retry was accepted and failed too");
});

// Commands are routed to a page by the sessionId that Target.attachToTarget returns. CDP session ids are ASCII.
for (const kind of ["attach-no-session-id", "attach-bad-utf8", "attach-non-ascii"]) {
  test.concurrent(`an attach reply without a usable sessionId fails the navigation (${kind})`, async () => {
    const result = await runScenario(`
      const view = new Bun.WebView({
        backend: { ...backend, argv: [...backend.argv, "--malformed=${kind}"] },
        width: 100,
        height: 100,
      });
      const held = await outcome(view.navigate("http://fake/"));
      const loadingAfterFail = view.loading;
      view.close();
      print({ held, loadingAfterFail });
    `);
    expect(result).toEqual({ held: { rejected: "malformed attach response" }, loadingAfterFail: false });
  });
}

for (const kind of ["detach-no-session-id", "event-bad-utf8"]) {
  test.concurrent(`ignores an event without a usable sessionId (${kind})`, async () => {
    const result = await runScenario(`
      const view = new Bun.WebView({
        backend: { ...backend, argv: [...backend.argv, "--malformed=${kind}"] },
        width: 100,
        height: 100,
      });
      await view.navigate("http://fake/");
      print({ url: view.url, value: await view.evaluate("6 * 7") });
      view.close();
    `);
    expect(result).toEqual({ url: "http://fake/", value: 42 });
  });
}

// click(selector) waits for the element in the page, which returns the element's center as [cx, cy].
test.concurrent("click(selector) clicks at the position the page reported", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    await view.click("#target", { timeout: 100 });
    print(await view.evaluate("__fake_mouse_events()"));
    view.close();
  `);
  expect(result).toEqual([
    { type: "mousePressed", x: 12, y: 34 },
    { type: "mouseReleased", x: 12, y: 34 },
  ]);
});

for (const kind of ["click-no-value", "click-huge-value"]) {
  test.concurrent(`click() rejects when the reply has no usable position (${kind})`, async () => {
    const result = await runScenario(`
      const view = new Bun.WebView({
        backend: { ...backend, argv: [...backend.argv, "--malformed=${kind}"] },
        width: 100,
        height: 100,
      });
      await view.navigate("http://fake/");
      print(await outcome(view.click("#target", { timeout: 100 })));
      view.close();
    `);
    expect(result).toEqual({ rejected: "malformed click response" });
  });
}

// `bun test --isolate` replaces the global object between files. The transport
// is bound to the global that spawned the browser, so it has to go with that
// file: its open views are closed, their pending promises rejected, and the
// next file spawns a browser of its own. The fake outlives its pipes by 20 s
// like a real browser shutting down, so the next file cannot depend on the
// old process having gone away by itself.
test.concurrent("bun test --isolate retires the transport with the file that spawned it", async () => {
  const file = /* js */ `
    import { test } from "bun:test";
    const backend = {
      type: "chrome",
      url: false,
      path: ${JSON.stringify(bunExe())},
      argv: [${JSON.stringify(fixture)}, "--exit-delay=20000"],
      stderr: "inherit",
    };
    test("leaves a view open with a command in flight", async () => {
      const view = new Bun.WebView({ backend, width: 100, height: 100 });
      await view.navigate("http://fake/" + import.meta.file);
      console.log(JSON.stringify({ file: import.meta.file, url: view.url }));
      view.evaluate("__fake_no_reply()").catch(e => {
        console.log(JSON.stringify({ file: import.meta.file, rejected: e.message, isError: e instanceof Error }));
      });
    });
  `;
  using dir = tempDir("webview-isolate", { "a.test.ts": file, "b.test.ts": file });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "a.test.ts", "b.test.ts"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // The first stdout line is the `bun test` banner.
  const lines = stdout
    .split("\n")
    .filter(line => line.startsWith("{"))
    .map(line => JSON.parse(line));
  // The first file's evaluate is rejected when its global retires; the second
  // file's is still in flight when the run ends. Discovery order decides
  // which file is which.
  const [first, second] = lines[0]?.file === "b.test.ts" ? ["b.test.ts", "a.test.ts"] : ["a.test.ts", "b.test.ts"];
  expect(lines).toEqual([
    { file: first, url: "http://fake/" + first },
    { file: first, rejected: "WebView closed: its test file finished", isError: true },
    { file: second, url: "http://fake/" + second },
  ]);
  expect(stderr).toContain(" 2 pass");
  expect(exitCode).toBe(0);
});

// On POSIX fd 3 and fd 4 are one socket, so losing a single direction is not
// a state that exists there; on Windows they are two pipes with two failure
// modes of their own.
const windowsOnly = isWindows ? test.concurrent : test.skip;

windowsOnly("the reply pipe closing while the process lives rejects", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    print(await outcome(view.evaluate("__fake_close_replies()")));
  `);
  expect(result).toEqual({ rejected: "Chrome process closed the pipe" });
});

windowsOnly("a write to a command pipe nobody reads any more rejects", async () => {
  const result = await runScenario(`
    const view = newView();
    await view.navigate("http://fake/");
    const closing = await outcome(view.evaluate("__fake_close_commands()"));
    const next = await outcome(view.evaluate("1"));
    print({ closing, next });
  `);
  expect(result).toEqual({ closing: {}, next: { rejected: "Chrome process closed the pipe" } });
});

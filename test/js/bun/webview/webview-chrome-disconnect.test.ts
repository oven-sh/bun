// What happens to a Chrome-backend operation that is still waiting when
// the browser goes away (or, for the later mock cases, just the view's own
// page). The interesting case is a navigation-shaped op (navigate / reload
// / goBack): once Chrome has answered its command the backend only
// remembers it through the promise slot on the view, waiting for
// Page.loadEventFired. Losing Chrome after that point must still settle
// the promise and clear view.loading.
//
// Most tests here drive the backend from a mock CDP endpoint (a Bun.serve
// WebSocket speaking just enough of the protocol), so they run without a
// browser and can leave a navigation committed-but-never-loaded exactly.
// The last test repeats the scenario against a real Chrome in pipe mode.
//
// Every test runs in a subprocess: the CDP transport is a process-wide
// singleton, so each scenario needs a fresh one, and killing the browser
// would break any other test sharing it.

import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";

const mockCDP = /* js */ `
  function startMockCDP() {
    let sock;
    let targets = 0;
    let loads = 0;
    let lastUrl = "about:blank";
    const waiters = [];
    const closeWaiters = [];
    const mock = {
      // While true, a committed navigation is followed by Page.loadEventFired
      // so the op resolves. Scenarios turn it off to leave a navigation
      // committed but never loaded.
      completeLoads: true,
      emit(method, params, sessionId) {
        sock.send(JSON.stringify(sessionId ? { method, params, sessionId } : { method, params }));
      },
      // Every command received so far, in order.
      received: [],
      // WebSocket connections opened and closed so far. Bun closes its
      // connection when no view needs it, and the next view opens a new one.
      opens: 0,
      closes: 0,
      nextClose() {
        const waiter = Promise.withResolvers();
        closeWaiters.push(waiter.resolve);
        return waiter.promise;
      },
      // While true, new tabs behave like one whose renderer died before Bun
      // attached to it: the crash event was sent when nobody was listening,
      // Page.enable goes unanswered, and Chrome repeats the event only in
      // answer to Inspector.enable.
      deadOnAttach: false,
      // Resolves with the next command of that method.
      next(method) {
        const waiter = Promise.withResolvers();
        waiters.push({ method, resolve: waiter.resolve });
        return waiter.promise;
      },
      // A CDP error reply, for a command the mock left unanswered.
      fail({ id, sessionId }, message) {
        sock.send(JSON.stringify({ id, error: { code: -32000, message }, sessionId }));
      },
      // Abrupt connection loss, as if the browser died.
      drop() {
        sock.terminate();
      },
    };
    function commit(sessionId, url, loaderId) {
      lastUrl = url;
      mock.emit("Page.frameNavigated", { frame: { id: "F", loaderId, url, mimeType: "text/html" }, type: "Navigation" }, sessionId);
      if (mock.completeLoads) mock.emit("Page.loadEventFired", { timestamp: loads }, sessionId);
    }
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req, server) {
        if (server.upgrade(req)) return;
        return new Response(null, { status: 400 });
      },
      websocket: {
        open(ws) {
          sock = ws;
          mock.opens++;
        },
        close() {
          mock.closes++;
          for (const resolve of closeWaiters.splice(0)) resolve();
        },
        message(ws, raw) {
          const command = JSON.parse(String(raw));
          const { id, method, params = {}, sessionId } = command;
          const reply = result => ws.send(JSON.stringify(sessionId ? { id, result, sessionId } : { id, result }));
          mock.received.push(command);
          const waiting = waiters.findIndex(w => w.method === method);
          if (waiting !== -1) waiters.splice(waiting, 1)[0].resolve(command);
          switch (method) {
            case "Target.createTarget":
              targets++;
              return reply({ targetId: "T" + targets });
            case "Target.attachToTarget":
              return reply({ sessionId: "S" + params.targetId.slice(1) });
            case "Page.navigate": {
              const loaderId = "L" + ++loads;
              reply({ frameId: "F", loaderId });
              return commit(sessionId, params.url, loaderId);
            }
            case "Page.reload":
              reply({});
              return commit(sessionId, lastUrl, "L" + ++loads);
            case "Page.getNavigationHistory":
              return reply({ currentIndex: 1, entries: [{ id: 1, url: "about:blank" }, { id: 2, url: lastUrl }] });
            case "Page.navigateToHistoryEntry":
              reply({});
              return commit(sessionId, "about:blank", "L" + ++loads);
            case "Runtime.evaluate":
              // The backend fetches document.title after every load; answer
              // that. Any evaluate() a scenario sends itself is deliberately
              // left unanswered, so it is still waiting for a reply when the
              // connection goes away.
              if (params.expression === "document.title") return reply({ result: { type: "string", value: "mock" } });
              return;
            case "Page.enable":
              if (mock.deadOnAttach) return;
              return reply({});
            case "Inspector.enable":
              reply({});
              if (mock.deadOnAttach) mock.emit("Inspector.targetCrashed", {}, sessionId);
              return;
            case "Page.crash":
              // Chrome does not answer this one either: the renderer that
              // would have is gone.
              return;
            default:
              return reply({});
          }
        },
      },
    });
    mock.stop = () => server.stop(true);
    mock.url = "ws://127.0.0.1:" + server.port + "/devtools/browser/mock";
    mock.newView = () => new Bun.WebView({ backend: { type: "chrome", url: mock.url }, width: 100, height: 100 });
    return mock;
  }
`;

// Runs a scenario after the mock definitions in a fresh bun process and
// returns the JSON it printed.
async function runScenario(body: string): Promise<unknown> {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", mockCDP + body],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout, stderr).toEndWith("}\n");
  expect(exitCode, stderr).toBe(0);
  return JSON.parse(stdout);
}

const wsClosed = expect.stringMatching(/^rejected: Chrome WebSocket closed \(code \d+\)$/);

test.concurrent.each([
  ["navigate", `view.navigate("http://mock/2")`],
  ["reload", `view.reload()`],
  ["goBack", `view.goBack()`],
])("%s() rejects when the connection drops after the document committed", async (_, startOp) => {
  const result = await runScenario(`
    const mock = startMockCDP();
    const view = mock.newView();
    await view.navigate("http://mock/1");

    mock.completeLoads = false;
    const committed = Promise.withResolvers();
    view.onNavigated = () => committed.resolve();
    let outcome = "pending";
    ${startOp}.then(() => (outcome = "resolved"), e => (outcome = "rejected: " + e.message));
    // onNavigated fires on Page.frameNavigated, which the mock sends after
    // the op's own reply, so by now the backend has consumed that reply and
    // only the promise slot is waiting (for a load event that never comes).
    await committed.promise;

    // A request that is still waiting for its reply. It rejects as soon as
    // the disconnect has been processed, which is how we know when to look
    // at the op's promise.
    let unanswered = "pending";
    const unansweredDone = view.evaluate("1").then(
      () => (unanswered = "resolved"),
      e => (unanswered = "rejected: " + e.message),
    );

    mock.drop();
    await unansweredDone;
    console.log(JSON.stringify({ unanswered, outcome, loading: view.loading }));
    mock.stop();
  `);
  expect(result).toEqual({ unanswered: wsClosed, outcome: wsClosed, loading: false });
});

test.concurrent("a dropped connection rejects the committed navigation of every view", async () => {
  const result = await runScenario(`
    const mock = startMockCDP();
    const a = mock.newView();
    const b = mock.newView();
    await Promise.all([a.navigate("http://mock/a1"), b.navigate("http://mock/b1")]);

    mock.completeLoads = false;
    const committedA = Promise.withResolvers();
    const committedB = Promise.withResolvers();
    a.onNavigated = () => committedA.resolve();
    b.onNavigated = () => committedB.resolve();
    const nav = { a: "pending", b: "pending" };
    a.navigate("http://mock/a2").then(() => (nav.a = "resolved"), e => (nav.a = "rejected: " + e.message));
    b.navigate("http://mock/b2").then(() => (nav.b = "resolved"), e => (nav.b = "rejected: " + e.message));
    await Promise.all([committedA.promise, committedB.promise]);
    const loadingBefore = [a.loading, b.loading];

    // Only view a has a request waiting for a reply; view b has nothing in
    // flight except its committed navigation.
    const unanswered = a.evaluate("1").catch(() => {});
    mock.drop();
    await unanswered;
    console.log(JSON.stringify({ loadingBefore, nav, loadingAfter: [a.loading, b.loading] }));
    mock.stop();
  `);
  expect(result).toEqual({
    loadingBefore: [true, true],
    nav: { a: wsClosed, b: wsClosed },
    loadingAfter: [false, false],
  });
});

// The connection stays up but the view's own page goes away. The promise
// was already rejected on these paths; they also have to clear loading.
test.concurrent.each([
  ["view.close()", `view.close()`, "WebView closed"],
  // Browser-level event (no sessionId on the envelope) for the only
  // view's target, which is the first one the mock handed out.
  [
    "Target.detachedFromTarget",
    `mock.emit("Target.detachedFromTarget", { sessionId: "S1", targetId: "T1" })`,
    "page detached (crashed or closed)",
  ],
  // Session-level event: the renderer process behind the view died. Chrome
  // keeps the session attached, so no detach follows.
  ["Inspector.targetCrashed", `mock.emit("Inspector.targetCrashed", {}, "S1")`, "page crashed (renderer process died)"],
  [
    "Inspector.detached",
    `mock.emit("Inspector.detached", { reason: "Render process gone." }, "S1")`,
    "page detached (crashed or closed)",
  ],
])("%s during a load rejects navigate() and clears loading", async (_, takePageAway, reason) => {
  const result = await runScenario(`
    const mock = startMockCDP();
    const view = mock.newView();
    await view.navigate("http://mock/1");

    mock.completeLoads = false;
    const committed = Promise.withResolvers();
    view.onNavigated = () => committed.resolve();
    const nav = view.navigate("http://mock/2").then(() => "resolved", e => "rejected: " + e.message);
    await committed.promise;
    const loadingBefore = view.loading;

    ${takePageAway};
    const navigate = await nav;
    console.log(JSON.stringify({ loadingBefore, navigate, loadingAfter: view.loading }));
    mock.stop();
  `);
  expect(result).toEqual({ loadingBefore: true, navigate: `rejected: ${reason}`, loadingAfter: false });
});

// A view's renderer process can die while the browser lives on. Chrome keeps
// the view's session attached and reports the death on it: a crash or a kill
// as Inspector.targetCrashed, any other exit as Inspector.detached. From then
// on Chrome does not answer the page commands sent on that session. So either
// event is the end of the view: what was waiting rejects, the tab is closed,
// and a later call throws instead of waiting on a renderer that is not there.
//
// Inspector.detached is also the first thing Chrome sends when the tab is
// closed from outside Bun, followed by the browser-level
// Target.detachedFromTarget. Nothing tells the two apart, so that event says
// "crashed or closed". Whichever it was, a navigation that was waiting failed.
const crashedMessage = "page crashed (renderer process died)";
const detachedMessage = "page detached (crashed or closed)";
const closedError = (method: string, crashed: boolean) =>
  `ERR_INVALID_STATE: Invalid state: WebView.${method}: view is closed${crashed ? " (its renderer process crashed)" : ""}`;
const detached = `mock.emit("Inspector.detached", { reason: "Render process gone." }, "S1")`;
const detachedFromTarget = `mock.emit("Target.detachedFromTarget", { sessionId: "S1", targetId: "T1" })`;

test.concurrent.each([
  {
    name: "Inspector.targetCrashed",
    emit: `mock.emit("Inspector.targetCrashed", {}, "S1")`,
    crashed: true,
    event: {},
    closesTab: true,
  },
  {
    name: "Inspector.detached",
    emit: detached,
    crashed: false,
    event: { reason: "Render process gone." },
    closesTab: true,
  },
  {
    name: "Inspector.detached followed by Target.detachedFromTarget",
    emit: detached + "; " + detachedFromTarget,
    crashed: false,
    event: { reason: "Render process gone." },
    closesTab: true,
  },
  // The tab is already gone, so there is nothing to close. No session event
  // arrives, so no listener runs.
  { name: "Target.detachedFromTarget", emit: detachedFromTarget, crashed: false, event: null, closesTab: false },
])("$name rejects the view's pending work and closes the view", async ({ name, emit, crashed, event, closesTab }) => {
  const result = await runScenario(`
    const mock = startMockCDP();
    const view = mock.newView();
    const other = mock.newView();
    await view.navigate("http://mock/1");
    await other.navigate("http://mock/other");
    const outcome = promise => promise.then(() => "resolved", e => "rejected: " + e.message);
    const attempt = call => {
      try {
        call();
        return "did not throw";
      } catch (e) {
        return e.code + ": " + e.message;
      }
    };

    // One operation waiting in each of the navigate, evaluate and cdp slots.
    mock.completeLoads = false;
    const committed = Promise.withResolvers();
    view.onNavigated = () => committed.resolve();
    const navigate = outcome(view.navigate("http://mock/2"));
    await committed.promise;
    const evaluate = outcome(view.evaluate("new Promise(() => {})"));
    const crashReceived = mock.next("Page.crash");
    const crash = outcome(view.cdp("Page.crash"));
    const crashCommand = await crashReceived;

    let listener = null;
    view.addEventListener(${JSON.stringify(name.split(" ")[0])}, e => {
      listener = { data: e.data, reload: attempt(() => view.reload()) };
    });
    let navigationFailed = null;
    view.onNavigationFailed = e => {
      navigationFailed = { message: e.message, loading: view.loading, navigate: attempt(() => view.navigate("http://mock/3")) };
    };

    const before = mock.received.length;
    ${emit};
    const pending = await Promise.all([navigate, evaluate, crash]);

    const later = {
      navigate: attempt(() => view.navigate("http://mock/3")),
      reload: attempt(() => view.reload()),
      goBack: attempt(() => view.goBack()),
      goForward: attempt(() => view.goForward()),
      evaluate: attempt(() => view.evaluate("1")),
      screenshot: attempt(() => view.screenshot()),
      cdp: attempt(() => view.cdp("Browser.getVersion")),
      click: attempt(() => view.click("#b", { timeout: 1000 })),
      type: attempt(() => view.type("a")),
      press: attempt(() => view.press("Enter")),
      scroll: attempt(() => view.scroll(0, 10)),
      scrollTo: attempt(() => view.scrollTo("#b")),
      resize: attempt(() => view.resize(200, 200)),
    };
    view.close();

    // The late reply Chrome sends for a held command once a navigation gives
    // the tab a new renderer, and the same events a second time. None of
    // them has a view to reach any more.
    mock.fail(crashCommand, "Target crashed");
    ${emit};
    // The other view's round trip comes back after all of those.
    const otherView = await outcome(other.cdp("Browser.getVersion"));
    const sent = mock.received.slice(before).map(c => [c.method, c.sessionId ?? c.params.targetId]);

    console.log(JSON.stringify({ pending, loading: view.loading, listener, navigationFailed, later, otherView, sent }));
    other.close();
    mock.stop();
  `);
  const closed = (method: string) => closedError(method, crashed);
  const rejected = "rejected: " + (crashed ? crashedMessage : detachedMessage);
  expect(result).toEqual({
    pending: [rejected, rejected, rejected],
    loading: false,
    listener: event && { data: event, reload: closed("reload") },
    navigationFailed: {
      message: crashed ? crashedMessage : detachedMessage,
      loading: false,
      navigate: closed("navigate"),
    },
    later: Object.fromEntries(
      [
        "navigate",
        "reload",
        "goBack",
        "goForward",
        "evaluate",
        "screenshot",
        "cdp",
        "click",
        "type",
        "press",
        "scroll",
        "scrollTo",
        "resize",
      ].map(method => [method, closed(method)]),
    ),
    otherView: "resolved",
    // The tab is closed once. Nothing else goes to it.
    sent: [...(closesTab ? [["Target.closeTarget", "T1"]] : []), ["Browser.getVersion", "S2"]],
  });
});

// onNavigationFailed is for a navigation that was under way. The constructor
// url is one: its promise is internal, so the callback is the only report.
test.concurrent.each([
  ["Inspector.targetCrashed", `sessionId => mock.emit("Inspector.targetCrashed", {}, sessionId)`, crashedMessage],
  [
    "Inspector.detached",
    `sessionId => mock.emit("Inspector.detached", { reason: "Render process gone." }, sessionId)`,
    detachedMessage,
  ],
  [
    "Target.detachedFromTarget",
    `sessionId => mock.emit("Target.detachedFromTarget", { sessionId, targetId: "T" + sessionId.slice(1) })`,
    detachedMessage,
  ],
])("%s fires onNavigationFailed once for a pending navigation and never for an idle view", async (_, emit, message) => {
  const result = await runScenario(`
    const mock = startMockCDP();
    const unhandled = [];
    process.on("unhandledRejection", e => unhandled.push(e.message));
    const other = mock.newView();
    const idle = mock.newView();
    await other.navigate("http://mock/other");
    await idle.navigate("http://mock/idle");
    const failures = { idle: [], loading: [] };
    idle.onNavigationFailed = e => failures.idle.push(e.message);

    mock.completeLoads = false;
    const loading = new Bun.WebView({
      backend: { type: "chrome", url: mock.url },
      width: 100,
      height: 100,
      url: "http://mock/constructor",
    });
    loading.onNavigationFailed = e => failures.loading.push(e.message);
    await new Promise(resolve => { loading.onNavigated = resolve; });

    const emit = ${emit};
    emit("S2");
    emit("S3");
    // Comes back after both events.
    await other.cdp("Browser.getVersion");
    console.log(JSON.stringify({ failures, loading: [idle.loading, loading.loading], unhandled }));
    other.close();
    mock.stop();
  `);
  expect(result).toEqual({
    failures: { idle: [], loading: [message] },
    loading: [false, false],
    unhandled: [],
  });
});

// A renderer that died before Bun attached to the tab sent its crash event
// when no session existed to carry it. Bun asks for it again while it
// attaches, so the first navigate() rejects instead of waiting on Page.enable.
test.concurrent("navigate() rejects when the renderer died before the view attached", async () => {
  const result = await runScenario(`
    const mock = startMockCDP();
    mock.deadOnAttach = true;
    const view = mock.newView();
    const failures = [];
    view.onNavigationFailed = e => failures.push(e.message);
    const navigate = await view.navigate("http://mock/1").then(() => "resolved", e => "rejected: " + e.message);
    console.log(JSON.stringify({ navigate, failures, loading: view.loading }));
    mock.stop();
  `);
  expect(result).toEqual({ navigate: "rejected: " + crashedMessage, failures: [crashedMessage], loading: false });
});

// With ws:// Bun is a guest in a browser it did not start, and lets go of the
// connection when its last view is gone. A crash of the last view counts,
// unless the crash listener made a replacement before it returned.
test.concurrent("a crash of the only view releases the connection, unless the listener replaces the view", async () => {
  const result = await runScenario(`
    const mock = startMockCDP();
    const outcome = promise => promise.then(() => "resolved", e => "rejected: " + e.message);

    const first = mock.newView();
    await first.navigate("http://mock/1");
    let replacement;
    first.addEventListener("Inspector.targetCrashed", () => {
      replacement = mock.newView();
      replacement.navigation = outcome(replacement.navigate("http://mock/2"));
    });
    mock.emit("Inspector.targetCrashed", {}, "S1");
    await mock.next("Page.navigate");
    const replaced = { navigate: await replacement.navigation, opens: mock.opens, closes: mock.closes };

    // No listener this time, and nobody calls close().
    const released = mock.nextClose();
    mock.emit("Inspector.targetCrashed", {}, "S2");
    await released;
    const alone = { opens: mock.opens, closes: mock.closes };

    // A view made after that connects again.
    const again = mock.newView();
    const reconnected = { navigate: await outcome(again.navigate("http://mock/3")), opens: mock.opens, closes: mock.closes };
    console.log(JSON.stringify({ replaced, alone, reconnected }));
    again.close();
    mock.stop();
  `);
  expect(result).toEqual({
    replaced: { navigate: "resolved", opens: 1, closes: 0 },
    alone: { opens: 1, closes: 1 },
    reconnected: { navigate: "resolved", opens: 2, closes: 1 },
  });
});

// Same scenario against a real Chrome over the debugging pipe: closeAll()
// SIGKILLs it while a page is committed but still loading. Spawning Chrome
// is not implemented on Windows; elsewhere this needs a Chrome the runtime
// finds on its own (BUN_CHROME_PATH or one of the $PATH names it probes),
// otherwise todo.
const chromeInstalled =
  !isWindows &&
  (!!process.env.BUN_CHROME_PATH ||
    [
      "google-chrome-stable",
      "google-chrome",
      "chromium-browser",
      "chromium",
      "brave-browser",
      "microsoft-edge",
      "chrome",
    ].some(n => Bun.which(n)));

(chromeInstalled ? test.concurrent : test.todo)(
  "closeAll() rejects a navigate() whose page committed but never finished loading",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        // --no-sandbox: Chrome refuses to start as root otherwise (containers).
        const view = new Bun.WebView({ backend: { type: "chrome", url: false, argv: ["--no-sandbox"] }, width: 100, height: 100 });
        await view.navigate("data:text/html,<body></body>");

        // The document commits, but its <img> request is never answered, so
        // the load event never fires and navigate() stays pending.
        const server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch(req) {
            if (new URL(req.url).pathname === "/hang") return new Promise(() => {});
            return new Response("<img src='/hang'>", { headers: { "content-type": "text/html" } });
          },
        });
        const committed = Promise.withResolvers();
        view.onNavigated = () => committed.resolve();
        let navigate = "pending";
        view.navigate(server.url.href).then(() => (navigate = "resolved"), e => (navigate = "rejected: " + e.message));
        await committed.promise;
        const loadingBefore = view.loading;

        // Still waiting for Chrome's reply when it dies; rejects once the
        // death has been processed.
        let unanswered = "pending";
        const unansweredDone = view.evaluate("new Promise(() => {})").then(
          () => (unanswered = "resolved"),
          e => (unanswered = "rejected: " + e.message),
        );

        Bun.WebView.closeAll();
        await unansweredDone;
        console.log(JSON.stringify({ loadingBefore, unanswered, navigate, loadingAfter: view.loading }));
        server.stop(true);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout, stderr).toEndWith("}\n");
    // Whichever the event loop sees first, the pipe closing or the process
    // exit, decides the wording; both must settle everything.
    const died = expect.stringMatching(/^rejected: Chrome (killed by signal \d+|process closed the pipe|exited)$/);
    expect(JSON.parse(stdout)).toEqual({ loadingBefore: true, unanswered: died, navigate: died, loadingAfter: false });
    expect(exitCode, stderr).toBe(0);
  },
);

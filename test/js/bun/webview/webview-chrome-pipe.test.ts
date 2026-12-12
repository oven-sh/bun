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
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { existsSync, readdirSync } from "node:fs";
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
  const big = ${BIG};
`;

async function runScenario(body: string, env: Record<string, string | undefined> = {}): Promise<unknown> {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", prelude + body],
    env: { ...bunEnv, ...env },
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

// Without `dataStore.directory` the runtime makes a `--user-data-dir` under
// the temp dir (BUN_TMPDIR here) for the browser it spawns. That directory
// goes with the browser: when the browser is gone while bun keeps running
// (`closeAll()`, a crash, `bun test --isolate` moving on), and at process exit
// for a browser still up then (the usual case: `close()` leaves it running).
// Not on Windows: the helpers of a browser that has just ended still hold
// files of the profile open there, so the directory stays.
const deletesProfile = isWindows ? test.todo : test.concurrent;
const profileDirs = (dir: string) => readdirSync(dir).filter(name => name.endsWith(".bun-chrome"));

// Runs in the scenario: the profile directories under BUN_TMPDIR, and a wait for there to be none.
const profileProbe = /* js */ `
  import { existsSync, readdirSync, readFileSync } from "node:fs";
  import { join } from "node:path";
  const profileDirs = () => readdirSync(process.env.BUN_TMPDIR).filter(name => name.endsWith(".bun-chrome"));
  const untilNoProfileDirs = async () => {
    for (const deadline = Date.now() + 10_000; profileDirs().length && Date.now() < deadline; ) await Bun.sleep(10);
    return profileDirs();
  };
`;

deletesProfile("the temporary profile directory is deleted at process exit", async () => {
  using tmp = tempDir("webview-chrome-profile", {});
  const result = await runScenario(
    profileProbe +
      `
    const view = newView();
    await view.navigate("http://fake/");
    print({ whileRunning: profileDirs().length });
    view.close();
  `,
    { BUN_TMPDIR: String(tmp) },
  );
  expect({ result, afterExit: profileDirs(String(tmp)) }).toEqual({
    result: { whileRunning: 1 },
    afterExit: [],
  });
});

deletesProfile("the temporary profile directory is deleted once closeAll() has reaped its browser", async () => {
  using tmp = tempDir("webview-chrome-profile", {});
  const result = await runScenario(
    profileProbe +
      `
    const view = newView();
    await view.navigate("http://fake/");
    const whileRunning = profileDirs().length;
    Bun.WebView.closeAll();
    print({ whileRunning, afterCloseAll: await untilNoProfileDirs() });
  `,
    { BUN_TMPDIR: String(tmp) },
  );
  expect({ result, afterExit: profileDirs(String(tmp)) }).toEqual({
    result: { whileRunning: 1, afterCloseAll: [] },
    afterExit: [],
  });
});

deletesProfile("the temporary profile directory is deleted once a browser that died by itself is reaped", async () => {
  using tmp = tempDir("webview-chrome-profile", {});
  const result = await runScenario(
    profileProbe +
      `
    const view = newView();
    await view.navigate("http://fake/");
    const whileRunning = profileDirs().length;
    await outcome(view.evaluate("__fake_exit(0)"));
    print({ whileRunning, afterDeath: await untilNoProfileDirs() });
  `,
    { BUN_TMPDIR: String(tmp) },
  );
  expect({ result, afterExit: profileDirs(String(tmp)) }).toEqual({
    result: { whileRunning: 1, afterDeath: [] },
    afterExit: [],
  });
});

// After the reap a thread of the work pool deletes the profile. An exit at that
// moment waits for that deletion instead of leaving half of the profile.
deletesProfile("an exit while a reaped browser's profile is being deleted leaves nothing", async () => {
  using tmp = tempDir("webview-chrome-profile", {});
  const result = await runScenario(
    profileProbe +
      `
    backend.argv.push("--profile-files=10000");
    const view = newView();
    await view.navigate("http://fake/");
    const files = join(process.env.BUN_TMPDIR, profileDirs()[0], "Default");
    // The directory can go between two looks at it.
    const left = () => {
      try {
        return readdirSync(files).length;
      } catch {
        return 0;
      }
    };
    const whileRunning = left();
    Bun.WebView.closeAll();
    for (const deadline = Date.now() + 10_000; left() === whileRunning && Date.now() < deadline; ) await Bun.sleep(1);
    print({ whileRunning, deletionBegan: left() < whileRunning });
    process.exit(0);
  `,
    { BUN_TMPDIR: String(tmp) },
  );
  expect({ result, afterExit: profileDirs(String(tmp)) }).toEqual({
    result: { whileRunning: 100, deletionBegan: true },
    afterExit: [],
  });
});

// Two ways out delete the profile of a browser that is still up: the exit
// callback, and the teardown of the VM that the sanitizer lanes ask for with
// BUN_DESTRUCT_VM_ON_EXIT. Without the teardown the leak check reports the
// timer that a scenario polls with, so that child opts out of the check.
const exitArms = {
  "the exit callback": {
    BUN_DESTRUCT_VM_ON_EXIT: "0",
    ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
  },
  "the teardown of the VM": { BUN_DESTRUCT_VM_ON_EXIT: "1" },
};
for (const [arm, env] of Object.entries(exitArms)) {
  deletesProfile(`${arm} deletes the profile of a browser that is up, or not reaped yet`, async () => {
    using tmp = tempDir("webview-chrome-profile", { "up/.keep": "", "unreaped/.keep": "" });
    const run = (dir: string, end: string) =>
      runScenario(
        profileProbe +
          `
        const view = newView();
        await view.navigate("http://fake/");
        print({ whileRunning: profileDirs().length });
        ${end}
      `,
        { ...env, BUN_TMPDIR: join(String(tmp), dir) },
      );
    expect({
      up: await run("up", "view.close();"),
      unreaped: await run("unreaped", "Bun.WebView.closeAll();"),
      afterExit: [...profileDirs(join(String(tmp), "up")), ...profileDirs(join(String(tmp), "unreaped"))],
    }).toEqual({ up: { whileRunning: 1 }, unreaped: { whileRunning: 1 }, afterExit: [] });
  });
}

// The temp dir can be a relative path. The directory that the runtime made is
// the one it deletes, also after the working directory has changed.
deletesProfile("a relative temp dir and a later process.chdir() delete the same directory", async () => {
  using tmp = tempDir("webview-chrome-profile", { "tmp/.keep": "", "elsewhere/.keep": "" });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      prelude +
        `
      const { readdirSync } = require("node:fs");
      const view = newView();
      await view.navigate("http://fake/");
      print({ whileRunning: readdirSync("tmp").filter(name => name.endsWith(".bun-chrome")).length });
      process.chdir("elsewhere");
      view.close();
    `,
    ],
    cwd: String(tmp),
    env: { ...bunEnv, BUN_TMPDIR: "tmp" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, afterExit: profileDirs(join(String(tmp), "tmp")), exitCode }).toEqual({
    stdout: JSON.stringify({ whileRunning: 1 }),
    stderr: "",
    afterExit: [],
    exitCode: 0,
  });
});

// A real browser's helper processes outlive the browser process by a moment
// and write to the profile on their way out (the network service flushes its
// cache index). The fake's `--helper` does the same and then stays for a
// minute, so the directory only stays gone if the helper is killed with the
// browser. The helper holds the scenario's stdout, so runScenario returns only
// once the helper is killed; a helper left alive hangs it. BUN_FEATURE_FLAG_NO_ORPHANS,
// which the sanitizer lanes set, would have the kernel kill the helper with its parent.
const helperEnv = { BUN_FEATURE_FLAG_NO_ORPHANS: undefined };
const helperScenarios = {
  "process exit": [
    /* js */ `
    print({ whileRunning });
    view.close();`,
    { whileRunning: 1 },
  ],
  "process.exit()": [
    /* js */ `
    print({ whileRunning });
    process.exit(0);`,
    { whileRunning: 1 },
  ],
  "closeAll()": [
    /* js */ `
    Bun.WebView.closeAll();
    print({ whileRunning, afterCloseAll: await untilNoProfileDirs() });`,
    { whileRunning: 1, afterCloseAll: [] },
  ],
  "closeAll() and an exit before the reap": [
    /* js */ `
    Bun.WebView.closeAll();
    print({ whileRunning });`,
    { whileRunning: 1 },
  ],
  "the browser dying by itself": [
    /* js */ `
    await outcome(view.evaluate("__fake_exit(0)"));
    print({ whileRunning, afterDeath: await untilNoProfileDirs() });`,
    { whileRunning: 1, afterDeath: [] },
  ],
} as const;
for (const [name, [body, expected]] of Object.entries(helperScenarios)) {
  deletesProfile(`a helper that outlives the browser is killed with it on ${name}`, async () => {
    using tmp = tempDir("webview-chrome-profile", {});
    const result = await runScenario(
      profileProbe +
        `
    backend.stdout = "inherit";
    backend.argv.push("--helper");
    const view = newView();
    await view.navigate("http://fake/");
    const whileRunning = profileDirs().length;
  ` +
        body,
      { ...helperEnv, BUN_TMPDIR: String(tmp) },
    );
    expect({ result, afterExit: profileDirs(String(tmp)) }).toEqual({ result: expected, afterExit: [] });
  });
}

// A spawn that fails after the directory was made (here: no such binary) takes it with it.
test.concurrent("a failed spawn leaves no profile directory behind", async () => {
  using tmp = tempDir("webview-chrome-profile", {});
  const result = await runScenario(
    profileProbe +
      `
    backend.path = ${JSON.stringify(join(String(tmp), "no-such-browser"))};
    const failed = await outcome(Promise.resolve().then(() => newView()));
    print({ failed, afterFailure: profileDirs() });
  `,
    { BUN_TMPDIR: String(tmp) },
  );
  expect(result).toEqual({ failed: { rejected: expect.stringContaining("Failed to spawn Chrome") }, afterFailure: [] });
});

// A profile directory of the caller's, from `dataStore.directory` or from a
// `--user-data-dir` in `backend.argv`, is the browser's only one and is kept.
const callerProfile = {
  "dataStore.directory": [
    "--",
    (userDir: string) => /* js */ `
    const view = new Bun.WebView({ backend, width: 100, height: 100, dataStore: { directory: ${JSON.stringify(userDir)} } });`,
  ],
  "backend.argv": [
    "--",
    (userDir: string) => /* js */ `
    backend.argv.push("--user-data-dir=" + ${JSON.stringify(userDir)});
    const view = newView();`,
  ],
  // Chrome takes a switch with one dash too.
  "backend.argv (-user-data-dir)": [
    "-",
    (userDir: string) => /* js */ `
    backend.argv.push("-user-data-dir=" + ${JSON.stringify(userDir)});
    const view = newView();`,
  ],
} as const;
for (const [name, [dashes, makeView]] of Object.entries(callerProfile)) {
  test.concurrent(`a ${name} profile directory is the browser's only one`, async () => {
    using tmp = tempDir("webview-chrome-profile", { "profile/.keep": "" });
    const userDir = join(String(tmp), "profile");
    const result = await runScenario(
      profileProbe +
        makeView(userDir) +
        `
      await view.navigate("http://fake/");
      const flags = await view.evaluate("[...process.execArgv, ...process.argv].filter(a => /^--?user-data-dir/.test(a))");
      print({ flags, whileRunning: profileDirs().length });
      view.close();
    `,
      { BUN_TMPDIR: String(tmp) },
    );
    expect({
      result,
      afterExit: profileDirs(String(tmp)),
      userDirKept: existsSync(join(userDir, "Local State")),
    }).toEqual({
      result: { flags: [dashes + "user-data-dir=" + userDir], whileRunning: 0 },
      afterExit: [],
      userDirKept: true,
    });
  });

  // With a profile of the caller's, closeAll() kills the browser process only,
  // as before: a helper finishes what it was writing for the page. On Windows
  // the fake's helper ends with the fake, so there is nothing to see there.
  test.concurrent.skipIf(isWindows)(`closeAll() leaves the helpers of a ${name} profile to finish`, async () => {
    using tmp = tempDir("webview-chrome-profile", { "profile/.keep": "" });
    const userDir = join(String(tmp), "profile");
    const result = await runScenario(
      profileProbe +
        `
      backend.argv.push("--helper");` +
        makeView(userDir) +
        `
      await view.navigate("http://fake/");
      const helper = await view.evaluate("__fake_helper_pid()");
      const pending = outcome(view.evaluate("__fake_no_reply()"));
      Bun.WebView.closeAll();
      const closed = await pending;
      const index = ${JSON.stringify(join(userDir, "Cache", "Cache_Data", "index"))};
      for (const deadline = Date.now() + 10_000; !existsSync(index) && Date.now() < deadline; ) await Bun.sleep(10);
      const written = existsSync(index) && readFileSync(index, "utf8");
      process.kill(helper, "SIGKILL");
      print({ closed, written });
    `,
      { ...helperEnv, BUN_TMPDIR: String(tmp) },
    );
    expect({ result, userDirKept: existsSync(join(userDir, "Local State")) }).toEqual({
      result: { closed: transportLost, written: "late" },
      userDirKept: true,
    });
  });
}

// A browser with a temporary profile leads a session of its own, so that one
// kill takes its helpers too. A browser with the caller's profile stays in
// bun's process group. /proc is how the scenario reads the group and session.
test.concurrent.skipIf(!isLinux)("only a browser with a temporary profile leaves bun's process group", async () => {
  using tmp = tempDir("webview-chrome-profile", { "profile/.keep": "" });
  const ids = /* js */ `
    import { readFileSync } from "node:fs";
    const ids = pid => {
      const [pgrp, session] = readFileSync("/proc/" + pid + "/stat", "utf8").split(") ").pop().split(" ").slice(2, 4).map(Number);
      return { pgrp, session };
    };
  `;
  const run = (options: string) =>
    runScenario(
      ids +
        `
      const view = new Bun.WebView({ backend, width: 100, height: 100, ${options} });
      await view.navigate("http://fake/");
      const browser = await view.evaluate("process.pid");
      const theirs = ids(browser), ours = ids(process.pid);
      print({ leadsSession: theirs.session === browser, leadsGroup: theirs.pgrp === browser, inOurGroup: theirs.pgrp === ours.pgrp });
      view.close();
    `,
      { BUN_TMPDIR: String(tmp) },
    );
  expect({
    temporary: await run(""),
    callers: await run(`dataStore: { directory: ${JSON.stringify(join(String(tmp), "profile"))} }`),
  }).toEqual({
    temporary: { leadsSession: true, leadsGroup: true, inOurGroup: false },
    callers: { leadsSession: false, leadsGroup: false, inOurGroup: true },
  });
});

// Outside bun's process group, a browser that does not act on the EOF of its
// pipe (here: for 20 s) would outlive a bun that is killed. On Linux the kernel
// kills it with the thread that spawned it. BUN_FEATURE_FLAG_NO_ORPHANS would
// ask the kernel for the same for every child.
test.concurrent.skipIf(!isLinux)("a browser with a temporary profile does not outlive a killed bun", async () => {
  using tmp = tempDir("webview-chrome-profile", {});
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      prelude +
        `
      backend.argv.push("--exit-delay=20000");
      const view = newView();
      await view.navigate("http://fake/");
      print(await view.evaluate("process.pid"));
      await new Promise(() => {});
    `,
    ],
    env: { ...bunEnv, ...helperEnv, BUN_TMPDIR: String(tmp) },
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = proc.stdout.getReader();
  const browser = Number(new TextDecoder().decode((await reader.read()).value));
  expect(browser).toBeGreaterThan(0);
  const alive = () => {
    try {
      process.kill(browser, 0);
      return true;
    } catch {
      return false;
    }
  };
  expect(alive()).toBe(true);
  proc.kill("SIGKILL");
  await proc.exited;
  for (const deadline = Date.now() + 10_000; alive() && Date.now() < deadline;) await Bun.sleep(10);
  expect(alive()).toBe(false);
});

// `bun test --isolate` retires each file's browser as the file finishes, so
// its profile directory goes at that point, or at exit if the run ends first.
// `--parallel` ends each worker right after it retires its last file's
// browser. Each browser has a helper, which holds the stdout of the run: it
// ends only once every helper is killed.
// Serially, the second file sees the first file's directory go while it runs;
// with two workers both browsers are up at once, so only the end is checked.
for (const [flags, atMostWhileRunning] of [
  [["--isolate"], 1],
  [["--parallel=2"], 2],
] as const) {
  deletesProfile(`bun test ${flags.join(" ")} leaves no profile directory behind`, async () => {
    const file = /* js */ `
      import { test, expect } from "bun:test";
      import { readdirSync } from "node:fs";
      const backend = {
        type: "chrome",
        url: false,
        path: ${JSON.stringify(bunExe())},
        argv: [${JSON.stringify(fixture)}, "--exit-delay=20000", "--helper"],
        stdout: "inherit",
        stderr: "inherit",
      };
      const profileDirs = () => readdirSync(process.env.BUN_TMPDIR).filter(name => name.endsWith(".bun-chrome"));
      test("opens a view", async () => {
        const view = new Bun.WebView({ backend, width: 100, height: 100 });
        await view.navigate("http://fake/" + import.meta.file);
        let count = profileDirs().length;
        for (const deadline = Date.now() + 10_000; count > ${atMostWhileRunning} && Date.now() < deadline; ) {
          await Bun.sleep(10);
          count = profileDirs().length;
        }
        expect(count).toBeLessThanOrEqual(${atMostWhileRunning});
      });
    `;
    using dir = tempDir("webview-isolate-profile", { "a.test.ts": file, "b.test.ts": file, "tmp/.keep": "" });
    const tmp = join(String(dir), "tmp");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...flags, "a.test.ts", "b.test.ts"],
      cwd: String(dir),
      env: { ...bunEnv, ...helperEnv, BUN_TMPDIR: tmp },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 2 pass");
    expect(profileDirs(tmp)).toEqual([]);
    expect(exitCode).toBe(0);
  });
}

// With a profile of the caller's, `--isolate` still kills each file's browser
// as the file finishes. The browsers hold the stdout of the run and outlive
// their pipe by 20 s, so the run ends in time only if each one was killed.
test.concurrent("bun test --isolate kills each file's browser when the profile is the caller's", async () => {
  const file = /* js */ `
    import { test, expect } from "bun:test";
    const backend = {
      type: "chrome",
      url: false,
      path: ${JSON.stringify(bunExe())},
      argv: [${JSON.stringify(fixture)}, "--exit-delay=20000"],
      stdout: "inherit",
      stderr: "inherit",
    };
    test("opens a view", async () => {
      const view = new Bun.WebView({ backend, width: 100, height: 100, dataStore: { directory: process.env.PROFILE } });
      await view.navigate("http://fake/" + import.meta.file);
      expect(await view.evaluate("1 + 1")).toBe(2);
    });
  `;
  using dir = tempDir("webview-isolate-profile", {
    "a.test.ts": file,
    "b.test.ts": file,
    "tmp/.keep": "",
    "profile/.keep": "",
  });
  const tmp = join(String(dir), "tmp");
  const profile = join(String(dir), "profile");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "a.test.ts", "b.test.ts"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_TMPDIR: tmp, PROFILE: profile },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 2 pass");
  expect({ made: profileDirs(tmp), kept: existsSync(join(profile, "Local State")) }).toEqual({
    made: [],
    kept: true,
  });
  expect(exitCode).toBe(0);
});

// `bun test --bail` exits from inside a failing test, with its browser still up.
deletesProfile("bun test --bail leaves no profile directory behind", async () => {
  const file = /* js */ `
    import { test, expect } from "bun:test";
    const backend = {
      type: "chrome",
      url: false,
      path: ${JSON.stringify(bunExe())},
      argv: [${JSON.stringify(fixture)}, "--exit-delay=20000"],
      stderr: "inherit",
    };
    test("opens a view and fails", async () => {
      const view = new Bun.WebView({ backend, width: 100, height: 100 });
      await view.navigate("http://fake/");
      expect(1).toBe(2);
    });
  `;
  using dir = tempDir("webview-bail-profile", { "a.test.ts": file, "tmp/.keep": "" });
  const tmp = join(String(dir), "tmp");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--bail", "a.test.ts"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_TMPDIR: tmp },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 1 fail");
  expect(profileDirs(tmp)).toEqual([]);
  expect(exitCode).toBe(1);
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

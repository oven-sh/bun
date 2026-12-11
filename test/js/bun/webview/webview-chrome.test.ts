import { expect, test } from "bun:test";
import { bunEnv, bunExe, isCI, isMacOS, isMacOSVersionAtLeast, tempDir } from "harness";

// Chrome backend works on any platform with Chrome/Chromium installed.
// Mark tests todo if no Chrome found (CI may not have it). Mirrors
// ChromeProcess.rs's find_chrome() ($PATH names, then hardcoded absolute
// paths, then the Playwright cache) so the test detects Chrome whenever the
// runtime would. On Windows that is usually the preinstalled Edge.
import { dlopen, FFIType, ptr } from "bun:ffi";
import { accessSync, constants as fsConstants, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// shm_unlink for encoding:"shmem" test cleanup. macOS has no /dev/shm
// filesystem mount, so we go through libc. Linux exposes POSIX shm at
// /dev/shm/<name-without-leading-slash> — a plain unlink works.
const libcShm =
  process.platform === "darwin"
    ? dlopen("libc.dylib", {
        shm_unlink: { args: [FFIType.cstring], returns: FFIType.i32 },
      })
    : null;
function shmUnlinkChrome(name: string): void {
  if (process.platform === "darwin") {
    libcShm!.symbols.shm_unlink(ptr(Buffer.from(name + "\0")));
  } else if (process.platform === "linux") {
    rmSync("/dev/shm" + name, { force: true });
  }
}

function findChrome(): string | undefined {
  const isExecutable = (p: string) => {
    try {
      accessSync(p, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  };

  if (process.env.BUN_CHROME_PATH) {
    return isExecutable(process.env.BUN_CHROME_PATH) ? process.env.BUN_CHROME_PATH : undefined;
  }

  // $PATH — same as `which google-chrome` etc.
  const names =
    process.platform === "win32"
      ? ["chrome", "chromium", "brave", "msedge"]
      : [
          "google-chrome-stable",
          "google-chrome",
          "chromium-browser",
          "chromium",
          "brave-browser",
          "microsoft-edge",
          "chrome",
        ];
  for (const n of names) {
    const found = Bun.which(n);
    if (found) return found;
  }

  // Hardcoded absolute paths — app bundles aren't in $PATH on macOS.
  if (process.platform === "darwin") {
    const bundles = [
      "Google Chrome.app/Contents/MacOS/Google Chrome",
      "Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
      "Chromium.app/Contents/MacOS/Chromium",
      "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
    for (const b of bundles) {
      const sys = join("/Applications", b);
      if (isExecutable(sys)) return sys;
      const user = join(homedir(), "Applications", b);
      if (isExecutable(user)) return user;
    }
  } else if (process.platform === "linux") {
    const absolute = [
      "/usr/bin/google-chrome-stable",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium-browser",
      "/usr/bin/chromium",
      "/snap/bin/chromium",
      "/usr/bin/brave-browser",
      "/snap/bin/brave",
      "/usr/bin/microsoft-edge",
    ];
    for (const c of absolute) if (isExecutable(c)) return c;
  } else if (process.platform === "win32") {
    // Installer layout: <root>\<Vendor>\<Channel>\Application\<exe>. Same
    // candidate order and roots as find_chrome(); Edge lives under
    // "Program Files (x86)" even on 64-bit Windows.
    const relative = [
      "Google\\Chrome\\Application\\chrome.exe",
      "Google\\Chrome Beta\\Application\\chrome.exe",
      "Google\\Chrome Dev\\Application\\chrome.exe",
      "Google\\Chrome SxS\\Application\\chrome.exe",
      "Chromium\\Application\\chrome.exe",
      "BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "Microsoft\\Edge\\Application\\msedge.exe",
    ];
    const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(
      (root): root is string => !!root,
    );
    for (const rel of relative) {
      for (const root of roots) {
        const candidate = join(root, rel);
        if (isExecutable(candidate)) return candidate;
      }
    }
  }

  // Playwright cache fallback — mirrors find_playwright_shell().
  const cacheDir =
    process.platform === "darwin"
      ? join(homedir(), "Library/Caches/ms-playwright")
      : process.platform === "win32"
        ? join(process.env.LOCALAPPDATA ?? "", "ms-playwright")
        : join(homedir(), ".cache/ms-playwright");
  let bestRev = 0;
  let bestName = "";
  try {
    for (const name of readdirSync(cacheDir)) {
      const m = name.match(/^chromium_headless_shell-(\d+)$/);
      if (m && +m[1] > bestRev) {
        bestRev = +m[1];
        bestName = name;
      }
    }
  } catch {}
  if (!bestRev) return undefined;
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const plat = process.platform === "darwin" ? "mac" : "linux";
  const bin =
    process.platform === "win32"
      ? join(cacheDir, bestName, "chrome-headless-shell-win64", "chrome-headless-shell.exe")
      : join(cacheDir, bestName, `chrome-headless-shell-${plat}-${arch}`, "chrome-headless-shell");
  if (isExecutable(bin)) return bin;
  if (process.platform === "linux" && process.arch === "arm64") {
    const bin2 = join(cacheDir, bestName, "chrome-linux/headless_shell");
    if (isExecutable(bin2)) return bin2;
  }
  return undefined;
}

const chromePath = findChrome();
// TODO: macOS 13/14 aarch64 CI — findChrome() resolves the Playwright
// chrome-headless-shell, but it either throws ERR_DLOPEN_FAILED at spawn or
// launches and immediately closes the pipe on first navigate. Recent Chromium
// builds link against frameworks only present on macOS 15+, so the binary
// exists but can't run. Gate on CI + macOS < 15 rather than probing — a real
// probe needs an async navigate, which adds startup cost on every platform.
const chromeBroken = isCI && isMacOS && !isMacOSVersionAtLeast(15);
// The Windows CI images have only Edge, and the buildkite agent there runs as
// LocalSystem, under which every msedge.exe invocation (even --version) exits
// with code 234 without printing anything, so spawn-mode ends in "Chrome
// process closed the pipe". Detected through the account's profile directory;
// the user name is no use because the test runner overrides USERNAME, which is
// what userInfo() reports on Windows. Only CI is gated: a developer in the same
// situation should see the real failure. The Windows pipe transport itself is
// exercised on every lane by webview-chrome-pipe.test.ts, which needs no browser.
const edgeAsLocalSystem =
  isCI &&
  process.platform === "win32" &&
  /msedge\.exe$/i.test(chromePath ?? "") &&
  /\\config\\systemprofile$/i.test(homedir());
const it = chromePath && !chromeBroken && !edgeAsLocalSystem ? test : test.todo;

// url:false forces spawn-mode — skips DevToolsActivePort auto-detect
// which would connect to the dev's running Chrome, pop the "Allow remote
// debugging?" dialog on every test, and create visible tabs. The
// executable path is still auto-found.
//
// WebSocket-transport tests live in webview-chrome-ws.test.ts — the
// Transport singleton means you can't mix pipe-mode (this file) and
// connect-mode in one process.
const chrome = { type: "chrome" as const, url: false as const };

const html = (h: string) => "data:text/html," + encodeURIComponent(h);

it("backend: chrome constructor returns a WebView", () => {
  const view = new Bun.WebView({ backend: chrome, width: 400, height: 300 });
  expect(view).toBeInstanceOf(Bun.WebView);
  view.close();
});

it("chrome: navigate + evaluate round-trip", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 400, height: 300 });
  // First navigate kicks off the Target.createTarget → attachToTarget →
  // Page.enable → Page.navigate chain; awaiting it means the sessionId
  // is established and the load event fired. Subsequent ops go direct.
  await view.navigate(html("<h1 id=t>chrome</h1>"));
  const result = await view.evaluate("document.getElementById('t').textContent");
  expect(result).toBe("chrome");
});

it("chrome: evaluate returns native JS values", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // Runtime.evaluate with returnByValue serializes the result page-side;
  // handleResponse's Method::RuntimeEvaluate arm JSONParses it.
  expect(await view.evaluate("42")).toBe(42);
  expect(await view.evaluate("'hello'")).toBe("hello");
  expect(await view.evaluate("[1, 2, 3]")).toEqual([1, 2, 3]);
  expect(await view.evaluate("({a: 1})")).toEqual({ a: 1 });
  expect(await view.evaluate("null")).toBe(null);
  expect(await view.evaluate("undefined")).toBe(undefined);
  expect(await view.evaluate("true")).toBe(true);
});

it("chrome: evaluate awaits Promises", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // awaitPromise:true + the (async()=>{return await (...)})() wrap.
  expect(await view.evaluate("Promise.resolve(42)")).toBe(42);
  expect(await view.evaluate("new Promise(r => setTimeout(() => r('delayed'), 5))")).toBe("delayed");
  await expect(view.evaluate("Promise.reject(new Error('boom'))")).rejects.toThrow(/boom/);
});

it("chrome: screenshot returns a PNG Blob", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body style='background:red'></body>"));
  const blob = await view.screenshot();
  expect(blob).toBeInstanceOf(Blob);
  expect(blob.type).toBe("image/png");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // PNG magic: 89 50 4E 47
  expect(bytes[0]).toBe(0x89);
  expect(bytes[1]).toBe(0x50);
  expect(bytes[2]).toBe(0x4e);
  expect(bytes[3]).toBe(0x47);
  // Bun.write accepts the Blob directly — the MIME type carries through.
  expect(blob.size).toBeGreaterThan(100);
});

it("chrome: screenshot format options produce the right magic bytes", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body style='background:linear-gradient(red,blue)'></body>"));

  const jpeg = await view.screenshot({ format: "jpeg", quality: 90 });
  expect(jpeg.type).toBe("image/jpeg");
  const jb = new Uint8Array(await jpeg.arrayBuffer());
  // JPEG magic: FF D8 FF
  expect([jb[0], jb[1], jb[2]]).toEqual([0xff, 0xd8, 0xff]);

  const webp = await view.screenshot({ format: "webp", quality: 80 });
  expect(webp.type).toBe("image/webp");
  const wb = new Uint8Array(await webp.arrayBuffer());
  // WebP magic: "RIFF" <4-byte size> "WEBP"
  expect(String.fromCharCode(wb[0], wb[1], wb[2], wb[3])).toBe("RIFF");
  expect(String.fromCharCode(wb[8], wb[9], wb[10], wb[11])).toBe("WEBP");
});

it("chrome: screenshot encoding options", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body style='background:red'></body>"));

  const buf = await view.screenshot({ encoding: "buffer" });
  expect(Buffer.isBuffer(buf)).toBe(true);
  expect(buf[0]).toBe(0x89); // PNG magic

  // base64 — zero decode (CDP returns base64 natively). Same PNG
  // after we decode it.
  const b64 = await view.screenshot({ encoding: "base64" });
  expect(typeof b64).toBe("string");
  const decoded = Buffer.from(b64, "base64");
  expect(decoded[0]).toBe(0x89);
  expect(decoded[1]).toBe(0x50);

  // shmem — fresh segment written by the parent (Chrome doesn't use
  // shm internally, we create one after decoding). Name uses the
  // bun-chrome- prefix to disambiguate from WebKit's child-created
  // segments.
  if (process.platform !== "win32") {
    const shm = await view.screenshot({ encoding: "shmem" });
    expect(typeof shm.name).toBe("string");
    expect(shm.name.startsWith("/bun-chrome-")).toBe(true);
    expect(shm.size).toBeGreaterThan(100);
    // Clean up — the test owns it since we told the backend not to.
    // Kitty does this in real use after shm_open'ing.
    shmUnlinkChrome(shm.name);
  }
});

it("chrome: cdp() raw passthrough", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body><input id=q value='hello'></body>"));

  // DOM.getDocument → root nodeId. The result shape is documented CDP.
  const doc = await view.cdp<{ root: { nodeId: number } }>("DOM.getDocument");
  expect(typeof doc.root.nodeId).toBe("number");

  // DOM.querySelector chained through the nodeId.
  const { nodeId } = await view.cdp<{ nodeId: number }>("DOM.querySelector", {
    nodeId: doc.root.nodeId,
    selector: "#q",
  });
  expect(nodeId).toBeGreaterThan(0);

  // Runtime.evaluate as a sanity check — same mechanism as view.evaluate()
  // but we get the raw CDP result object (including .type).
  const r = await view.cdp<{ result: { type: string; value: string } }>("Runtime.evaluate", {
    expression: "document.querySelector('#q').value",
    returnByValue: true,
  });
  expect(r.result.type).toBe("string");
  expect(r.result.value).toBe("hello");

  // Unknown method rejects with Chrome's -32601.
  await expect(view.cdp("NotADomain.nope")).rejects.toThrow(/wasn't found|method/i);

  // Empty result object (Input.* style) — should resolve {}.
  const empty = await view.cdp<object>("Page.bringToFront");
  expect(empty).toEqual({});
});

it("chrome: cdp() guards — before navigate and params validation", async () => {
  // Chrome before first navigate → no sessionId → INVALID_STATE.
  const crView = new Bun.WebView({ backend: chrome, width: 100, height: 100 });
  try {
    expect(() => crView.cdp("Page.enable")).toThrow(/session.*navigate/i);
    // params validation: non-object rejected before any I/O.
    await crView.navigate(html("<body></body>"));
    expect(() => crView.cdp("Page.enable", 42 as any)).toThrow(/object/);
  } finally {
    crView.close();
  }
});

// Validation throws before any I/O — doesn't need Chrome installed, so
// `test` directly (not the `it` alias that todo-gates on chromePath).
test("chrome: constructor rejects url combined with spawn options", () => {
  expect(
    () =>
      new Bun.WebView({
        backend: { type: "chrome", url: "ws://localhost:9222/devtools/browser/x", path: "/foo" } as any,
      }),
  ).toThrow(/connect mode.*cannot be combined.*spawn/i);
  expect(
    () =>
      new Bun.WebView({
        backend: { type: "chrome", url: "ws://localhost:9222/devtools/browser/x", argv: ["--foo"] } as any,
      }),
  ).toThrow(/connect mode.*cannot be combined.*spawn/i);
});

it("chrome: cdp() enable + addEventListener receives CDP events", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  // First navigate to get a sessionId (cdp() guards before that).
  await view.navigate(html("<body>init</body>"));

  // Network.enable starts streaming. The listener type IS the CDP
  // method name — handleEvent's fallthrough dispatches any
  // non-internal event as a MessageEvent with the params as .data.
  await view.cdp("Network.enable");
  const events: any[] = [];
  const onReq = (e: MessageEvent) => events.push(e.data);
  view.addEventListener("Network.requestWillBeSent", onReq);

  // Second navigate triggers a Network.requestWillBeSent for the
  // data: URL itself. Await resolves on Page.loadEventFired — by
  // then Chrome has sent the Network event (it precedes load).
  await view.navigate(html("<body>second</body>"));

  expect(events.length).toBeGreaterThan(0);
  expect(events[0].request.url).toStartWith("data:text/html");
  expect(typeof events[0].requestId).toBe("string");

  // removeEventListener stops delivery. Third navigate generates
  // more Network events but the count shouldn't grow.
  view.removeEventListener("Network.requestWillBeSent", onReq as any);
  const before = events.length;
  await view.navigate(html("<body>third</body>"));
  expect(events.length).toBe(before);

  // Unhandled events without a listener are dropped (hasEventListeners
  // check) — no parse, no dispatch. This navigate also fired
  // Network.responseReceived but we never listened for it; no crash,
  // no accumulation.
});

it("chrome: screenshot quality option affects JPEG size", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  // Gradient + text → lossy compression has work to do.
  await view.navigate(
    html("<body style='background:linear-gradient(red,blue);color:white;font-size:40px'>Hello</body>"),
  );
  const lo = await view.screenshot({ format: "jpeg", quality: 10 });
  const hi = await view.screenshot({ format: "jpeg", quality: 95 });
  expect(lo.size).toBeLessThan(hi.size);
});

it("chrome: click dispatches mousedown/mouseup/click", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
      <script>
        window.__ev = [];
        document.addEventListener("mousedown", e => __ev.push("down:"+e.isTrusted), true);
        document.addEventListener("mouseup", e => __ev.push("up:"+e.isTrusted), true);
        document.addEventListener("click", e => __ev.push("click:"+e.isTrusted), true);
      </script>
      <button style="position:fixed;left:0;top:0;width:100px;height:100px">btn</button>
    `),
  );
  // Input.dispatchMouseEvent is sync-reply — Chrome processes the event
  // and THEN replies. No drain-barrier dance needed.
  await view.click(50, 50);
  const events = await view.evaluate<string>("JSON.stringify(window.__ev)");
  expect(JSON.parse(events)).toEqual(["down:true", "up:true", "click:true"]);
});

it("chrome: click(selector) waits for actionability, clicks center", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
      <script>
        window.__ev = [];
        document.addEventListener("click", e => __ev.push({
          trusted: e.isTrusted, x: e.clientX, y: e.clientY, target: e.target.id,
        }), true);
      </script>
      <button id=btn style="position:fixed;left:40px;top:60px;width:100px;height:80px">btn</button>
    `),
  );
  // Same rAF-polled actionability predicate as WKWebView. IIFE with
  // JSON-escaped selector — no injection. Two-phase: Runtime.evaluate →
  // [cx, cy] → Input.dispatchMouseEvent down+up.
  await view.click("#btn");
  const events = await view.evaluate<string>("JSON.stringify(__ev)");
  expect(JSON.parse(events)).toEqual([{ trusted: true, x: 90, y: 100, target: "btn" }]);
});

it("chrome: click(selector) waits for element to appear", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
      <script>
        window.__clicked = 0;
        let n = 0;
        requestAnimationFrame(function tick() {
          if (++n < 3) return requestAnimationFrame(tick);
          const b = document.createElement("button");
          b.id = "late";
          b.onclick = () => __clicked++;
          b.style.cssText = "position:fixed;left:0;top:0;width:50px;height:50px";
          document.body.appendChild(b);
        });
      </script>
    `),
  );
  await view.click("#late");
  expect(await view.evaluate("String(__clicked)")).toBe("1");
});

it("chrome: click(selector) rejects on timeout when obscured", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
      <button id=under style="position:fixed;left:0;top:0;width:100px;height:100px">under</button>
      <div style="position:fixed;left:0;top:0;width:100px;height:100px;background:red">overlay</div>
    `),
  );
  // elementFromPoint returns the overlay — actionability never passes,
  // the IIFE throws, exceptionDetails carries the message.
  await expect(view.click("#under", { timeout: 200 })).rejects.toThrow(/timeout.*actionable/);
});

it("chrome: scrollTo(selector) scrolls element into view", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
      <div style="height:2000px"></div>
      <div id=target style="height:100px;background:red">target</div>
    `),
  );
  // scrollIntoView runs page-side — the IIFE waits for the element then
  // calls scrollIntoView atomically. No second CDP roundtrip.
  await view.scrollTo("#target");
  const y = await view.evaluate("window.scrollY");
  expect(y).toBeGreaterThan(1000);
});

it("chrome: type inserts text at focused element", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(html("<input id=i>"));
  // Input.insertText inserts at the caret — need focus first. autofocus
  // only applies on user-initiated loads; for CDP-driven navigation the
  // input may not have focus. Explicit focus via evaluate.
  await view.evaluate("document.getElementById('i').focus()");
  await view.type("hello");
  const val = await view.evaluate("document.getElementById('i').value");
  expect(val).toBe("hello");
});

it("chrome: scroll dispatches wheel event", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(html("<body style='height:2000px'></body>"));
  await view.scroll(0, 100);
  // Input.dispatchMouseEvent's reply means the event was QUEUED — the
  // compositor applies the scroll asynchronously. Playwright's own wheel
  // tests do page.waitForFunction('window.scrollY === 100') for exactly
  // this reason (wheel.spec.ts:56). Our evaluate() awaits a page-side
  // promise; rAF-polling until scrollY > 0 is the same mechanism.
  //
  // Not checking exact value — Chromium on macOS scales deltaY by device
  // pixel ratio (crbug/1324819; Playwright skips delta assertions on
  // mac+chromium for this reason, wheel.spec.ts:26). scrollY > 0 proves
  // the trusted wheel reached the compositor and scrolled.
  const y = await view.evaluate(`
    new Promise((resolve, reject) => {
      const deadline = performance.now() + 2000;
      requestAnimationFrame(function tick() {
        if (window.scrollY > 0) return resolve(window.scrollY);
        if (performance.now() > deadline) return reject("scrollY never moved");
        requestAnimationFrame(tick);
      });
    })
  `);
  expect(y).toBeGreaterThan(0);
});

it("chrome: url getter reflects committed URL", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const url = html("<body>test</body>");
  await view.navigate(url);
  // m_url updated from Page.frameNavigated's params.frame.url.
  expect(view.url).toContain("data:text/html");
});

it("chrome: close() rejects pending promises", async () => {
  const view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // Kick off an eval that awaits forever.
  const p = view.evaluate("new Promise(() => {})");
  view.close();
  await expect(p).rejects.toThrow(/closed/);
});

it("chrome: two views have independent sessions", async () => {
  const a = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const b = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  try {
    // Each view has its own Target → its own sessionId → its own page.
    await Promise.all([a.navigate(html("<body>A</body>")), b.navigate(html("<body>B</body>"))]);
    const [ra, rb] = await Promise.all([
      a.evaluate("document.body.textContent"),
      b.evaluate("document.body.textContent"),
    ]);
    expect(ra).toBe("A");
    expect(rb).toBe("B");
  } finally {
    a.close();
    b.close();
  }
});

test("WebView.closeAll is a static function", () => {
  expect(typeof Bun.WebView.closeAll).toBe("function");
  // No-op when no subprocesses are alive — verifies the idempotent fast path.
  Bun.WebView.closeAll();
});

it("chrome: closeAll() kills the subprocess and pending promises reject", async () => {
  // Subprocess-isolated — closeAll() SIGKILLs the one shared Chrome, which
  // would break subsequent tests in this file. ensureSpawned respawns on
  // the next WebView construction, but only after EVFILT_PROC has cleared
  // the Zig instance global — race prone in-process.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const view = new Bun.WebView({ backend: {type:"chrome", url:false}, width: 200, height: 200 });
        await view.navigate("data:text/html,<body>test</body>");
        const p = view.evaluate("new Promise(() => {})"); // never resolves
        Bun.WebView.closeAll();
        // SIGKILL → socket EOF or EVFILT_PROC (whichever the event loop sees
        // first) → rejectAllAndMarkDead on next tick. Both race outcomes
        // reject; the message differs ("closed the pipe" vs "killed by signal").
        await p.then(
          () => { throw new Error("should have rejected"); },
          e => { if (!/closed the pipe|signal|killed/i.test(e.message)) throw e; },
        );
        console.log("rejected");
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim()).toBe("rejected");
  expect(exitCode).toBe(0);
});

it("chrome: a new WebView respawns Chrome after the previous one died", async () => {
  // Subprocess-isolated like the closeAll() test above. The dead Chrome's
  // remaining close/exit notifications drain after the respawn and must not
  // be taken for the new one. Construction fails until the old process has
  // been reaped (see the comment on the closeAll() test), hence the retry.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const backend = {type:"chrome", url:false};
        const first = new Bun.WebView({ backend, width: 200, height: 200 });
        await first.navigate("data:text/html,<body>first</body>");
        const pending = first.evaluate("new Promise(() => {})");
        Bun.WebView.closeAll();
        await pending.catch(() => {});
        let second;
        for (;;) {
          try {
            second = new Bun.WebView({ backend, width: 200, height: 200 });
            break;
          } catch (e) {
            if (!/Failed to spawn Chrome/.test(e.message)) throw e;
            await Bun.sleep(1);
          }
        }
        await second.navigate("data:text/html,<body>second</body>");
        console.log(await second.evaluate("document.body.textContent"));
        second.close();
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("second\n");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

it("chrome: views orphaned by a Chrome death are closed, even after a new view respawns Chrome", async () => {
  // Subprocess-isolated for the same reason as the closeAll() test above.
  // Three views die with Chrome: one with an op in flight, one idle (so
  // it has no pending entry in the transport), one never navigated (no
  // target yet). All three must end up closed. Without that, once a new
  // view respawns Chrome, an op on an old view is sent to the new Chrome
  // with a stale session and its reply is dropped, so the promise never
  // settles and the slot it occupies is never freed.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        // Spawn args come from whichever construction spawns Chrome, so every
        // view passes them: the one constructed after closeAll() spawns the
        // second Chrome. --no-sandbox: Chrome refuses to start as root
        // (containers) otherwise.
        const backend = { type: "chrome", url: false, argv: ["--no-sandbox"] };
        const open = () => new Bun.WebView({ backend, width: 200, height: 200 });
        // An op on a dead view must throw synchronously, not hand back a
        // promise. The catch handler keeps an unfixed build's promise from
        // surfacing as an unhandled rejection, so its exit code stays 0
        // and the comparison below is what fails.
        const probe = fn => {
          try {
            fn().catch(() => {});
            return "returned a promise";
          } catch (e) {
            return e.code;
          }
        };

        const busy = open();
        const idle = open();
        const blank = open();
        await busy.navigate("data:text/html,<body>busy</body>");
        await idle.navigate("data:text/html,<body>idle</body>");
        const inFlight = busy.evaluate("new Promise(() => {})");
        Bun.WebView.closeAll();
        const death = await inFlight.then(() => "resolved", e => e.message);

        const whileDead = {
          busy: probe(() => busy.evaluate("1")),
          idle: probe(() => idle.evaluate("1")),
          blank: probe(() => blank.navigate("data:text/html,<body>blank</body>")),
        };

        // Construction fails until the dead Chrome has been reaped (see the
        // respawn test above), hence the retry.
        let fresh;
        for (;;) {
          try {
            fresh = open();
            break;
          } catch (e) {
            if (!/Failed to spawn Chrome/.test(e.message)) throw e;
            await Bun.sleep(1);
          }
        }
        await fresh.navigate("data:text/html,<body>fresh</body>");
        const freshBody = await fresh.evaluate("document.body.textContent");

        const afterRespawn = {
          evaluate: probe(() => busy.evaluate("1")),
          navigate: probe(() => busy.navigate("data:text/html,<body>again</body>")),
          screenshot: probe(() => busy.screenshot()),
          click: probe(() => busy.click(1, 1)),
          cdp: probe(() => busy.cdp("Runtime.evaluate", { expression: "1" })),
          idle: probe(() => idle.evaluate("1")),
          blank: probe(() => blank.navigate("data:text/html,<body>blank</body>")),
        };
        // close() must still be safe to call on the views that died.
        busy.close();
        idle.close();
        blank.close();
        fresh.close();
        console.log(JSON.stringify({ death, whileDead, freshBody, afterRespawn }));
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout, stderr).toEndWith("}\n");
  expect(JSON.parse(stdout)).toEqual({
    // Pipe EOF and the exit notification race; the wording follows the winner.
    death: expect.stringMatching(/^Chrome (killed by signal \d+|process closed the pipe|exited)$/),
    whileDead: {
      busy: "ERR_INVALID_STATE",
      idle: "ERR_INVALID_STATE",
      blank: "ERR_INVALID_STATE",
    },
    freshBody: "fresh",
    afterRespawn: {
      evaluate: "ERR_INVALID_STATE",
      navigate: "ERR_INVALID_STATE",
      screenshot: "ERR_INVALID_STATE",
      click: "ERR_INVALID_STATE",
      cdp: "ERR_INVALID_STATE",
      idle: "ERR_INVALID_STATE",
      blank: "ERR_INVALID_STATE",
    },
  });
  expect(exitCode, stderr).toBe(0);
});

it("chrome: backend.stderr defaults to ignore (Chrome noise hidden)", async () => {
  // Subprocess-isolated — first spawn's stdio config wins for the shared
  // Chrome. Chrome prints GCM/updater/policy noise to stderr on launch;
  // default "ignore" keeps our stderr empty.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const view = new Bun.WebView({ backend: {type:"chrome", url:false}, width: 200, height: 200 });
        await view.navigate("data:text/html,<body>test</body>");
        view.close();
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  // Chrome stderr contains "ERROR:" prefixed lines (chromium_log.cc format).
  // With .ignore, none of that reaches us.
  expect(stderr).not.toContain("ERROR:");
  expect(exitCode).toBe(0);
});

test("backend.stderr validates", () => {
  expect(() => new Bun.WebView({ backend: { type: "chrome", stderr: "pipe" as any } })).toThrow(
    /must be "inherit" or "ignore"/,
  );
  expect(() => new Bun.WebView({ backend: { type: "chrome", stderr: 123 as any } })).toThrow(
    /must be "inherit" or "ignore"/,
  );
  expect(() => new Bun.WebView({ backend: { type: "chrome", stdout: "foo" as any } })).toThrow(
    /must be "inherit" or "ignore"/,
  );
});

test("backend option validates", () => {
  expect(() => new Bun.WebView({ backend: "invalid" as any })).toThrow(/webkit.*chrome/i);
  expect(() => new Bun.WebView({ backend: { type: "invalid" } as any })).toThrow(/webkit.*chrome/i);
  expect(() => new Bun.WebView({ backend: { type: "chrome", path: 123 } as any })).toThrow(/path must be a string/);
  expect(() => new Bun.WebView({ backend: { type: "chrome", argv: [1] } as any })).toThrow(
    /argv entries must be strings/,
  );
});

it("backend: { type: 'chrome' } object form works", async () => {
  // path forces spawn-mode — without it, the bare object form would
  // auto-detect DevToolsActivePort and connect to the dev's Chrome,
  // locking the singleton into WS mode for subsequent tests.
  await using view = new Bun.WebView({ backend: { type: "chrome", path: chromePath }, width: 200, height: 200 });
  await view.navigate(html("<body>obj</body>"));
  expect(await view.evaluate("document.body.textContent")).toBe("obj");
});

it("backend.argv appends after core flags", async () => {
  // Spawn args apply on the FIRST Chrome launch only — subsequent views
  // reuse the already-running process. This test needs a fresh Chrome, so
  // it runs in a subprocess. --user-agent proves the flag reached Chrome.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const view = new Bun.WebView({
        backend: { type: "chrome", argv: ["--user-agent=BunWebViewTest/1.0"] },
        width: 200, height: 200,
      });
      await view.navigate("data:text/html,<body></body>");
      const ua = await view.evaluate("navigator.userAgent");
      if (ua !== "BunWebViewTest/1.0") throw new Error("got UA: " + ua);
      view.close();
      console.log("ok");
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, , exit] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exit }).toEqual({ stdout: "ok", exit: 0 });
});

// --- Error handling --------------------------------------------------------

it("chrome: evaluate() throwing Error carries page-side stack", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // CDP exceptionDetails.exception.description is V8's formatted stack.
  // errorFromExceptionDetails splits at first \n for .message and stamps
  // the full description on .stack — the user sees page frames, not the
  // test callsite.
  // IIFE wrapper — our evaluate() wraps in await(expr), so statement
  // sequences need explicit IIFE.
  const err = await view
    .evaluate<never>(
      `(() => {
          function inner() { throw new Error("page boom"); }
          function outer() { inner(); }
          outer();
        })()`,
    )
    .catch(e => e);
  expect(err).toBeInstanceOf(Error);
  expect(err.message).toContain("page boom");
  // The stack should name the page functions.
  expect(err.stack).toContain("inner");
  expect(err.stack).toContain("outer");
});

it("chrome: evaluate() rejected Promise carries rejection reason", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  await expect(view.evaluate("Promise.reject(new TypeError('bad'))")).rejects.toThrow(/bad/);
});

it("chrome: evaluate() with circular reference throws", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // returnByValue can't serialize circular — Chrome throws page-side.
  await expect(view.evaluate("const a = {}; a.self = a; a")).rejects.toThrow();
});

it("chrome: click(selector) rejects on invalid selector syntax", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // querySelector throws SyntaxError page-side; the IIFE rejects.
  await expect(view.click(":::invalid")).rejects.toThrow();
});

// --- Input variants --------------------------------------------------------

it("chrome: click with right button fires contextmenu", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });

  await view.navigate(
    html(`
        <script>
          window.__ev = new Promise(r =>
            document.addEventListener("contextmenu", e => { e.preventDefault(); r({button: e.button, trusted: e.isTrusted}); }, {once: true}));
        </script>
        <div style="position:fixed;left:0;top:0;width:200px;height:200px"></div>
      `),
  );
  // button: "right" → cdpButton(1) = "right" → Chrome fires contextmenu.
  await view.click(100, 100, { button: "right" });
  const ev = await view.evaluate("__ev");
  expect(ev).toEqual({ button: 2, trusted: true });
});

it("chrome: click with modifiers sets MouseEvent flags", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
        <script>
          window.__ev = new Promise(r =>
            document.addEventListener("click", e => r({shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey}), {once: true}));
        </script>
        <div style="position:fixed;left:0;top:0;width:200px;height:200px"></div>
      `),
  );
  await view.click(100, 100, { modifiers: ["Shift", "Meta"] });
  const ev = await view.evaluate("__ev");
  expect(ev).toEqual({ shift: true, ctrl: false, alt: false, meta: true });
});

it("chrome: click(selector) is injection-safe", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  // Selector string contains double-quote + close-paren + close-brace —
  // characters that would break naive `")(sel,${timeout})` interpolation
  // into the IIFE call-site. appendQuotedJSONString escapes the quote;
  // the parens/braces are inert inside a JSON string.
  await view.navigate(
    html(
      `<button data-k='x")}' onclick="window.__hit=1" style="position:fixed;left:0;top:0;width:50px;height:50px"></button>`,
    ),
  );
  await view.click(`[data-k='x")}']`);
  expect(await view.evaluate("String(window.__hit)")).toBe("1");
});

it("chrome: click(selector) waits for animation to stop", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
        <style>
          @keyframes slide { from { left: 0; } to { left: 100px; } }
          #mover { position: fixed; top: 50px; width: 60px; height: 60px;
                   animation: slide 80ms linear forwards; }
        </style>
        <button id=mover onclick="window.__hit=this.getBoundingClientRect().left">mv</button>
      `),
  );
  // Stable-for-2-frames check — the click lands after the animation stops.
  await view.click("#mover");
  const left = Number(await view.evaluate("String(__hit)"));
  expect(left).toBe(100);
});

// A frame comes due while the check looks for the first time. The check used to look at that frame a second time, and clicked the moving button.
it("chrome: click(selector) looks once at each frame of an animation", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
        <style>
          @keyframes slide { from { left: 0; } to { left: 100px; } }
          #mover { position: fixed; top: 50px; width: 60px; height: 60px;
                   animation: slide 400ms linear forwards; }
        </style>
        <button id=mover onclick="window.__hit=this.getBoundingClientRect().left">mv</button>
        <script>
          const look = document.querySelector;
          document.querySelector = function (selector) {
            document.querySelector = look;
            const until = performance.now() + 50;
            while (performance.now() < until);
            return look.call(this, selector);
          };
        </script>
      `),
  );
  await view.click("#mover");
  expect(await view.evaluate("String(window.__hit)")).toBe("100");
});

// An animation is pending until the browser has started it. The button stands still that long, on a busy machine for several frames.
it("chrome: click(selector) waits for an animation that has not started", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
        <style>
          @keyframes slide { to { transform: translateX(100px); } }
          #mover { position: fixed; left: 0; top: 50px; width: 60px; height: 60px; }
          .sliding { animation: slide 80ms linear forwards; }
        </style>
        <button id=mover onclick="window.__hit=this.getBoundingClientRect().left">mv</button>
        <script>
          const look = document.querySelector;
          document.querySelector = function (selector) {
            document.querySelector = look;
            mover.className = "sliding";
            return look.call(this, selector);
          };
        </script>
      `),
  );
  await view.click("#mover");
  expect(await view.evaluate("String(window.__hit)")).toBe("100");
});

// --- scrollTo variants -----------------------------------------------------

it("chrome: scrollTo with block: start aligns top", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(
    html(`
        <div style="height:1000px"></div>
        <div id=t style="height:100px;background:red">target</div>
        <div style="height:1000px"></div>
      `),
  );
  await view.scrollTo("#t", { block: "start" });
  // block: start → target's top aligns with viewport top.
  const top = await view.evaluate<number>("document.getElementById('t').getBoundingClientRect().top");
  expect(Math.abs(top)).toBeLessThan(2);
});

// --- Lifecycle -------------------------------------------------------------

it("chrome: resize changes viewport dimensions", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 300, height: 300 });
  await view.navigate(html("<body></body>"));
  await view.resize(500, 400);
  // Emulation.setDeviceMetricsOverride — the reply means the metrics are
  // applied. innerWidth/innerHeight reflect them on the next layout.
  const dims = await view.evaluate("({w: innerWidth, h: innerHeight})");
  expect(dims).toEqual({ w: 500, h: 400 });
});

it("chrome: reload resolves after Page.loadEventFired", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<script>window.__n = Date.now()</script>"));
  const before = await view.evaluate("__n");
  // reload uses PendingSlot::Navigate — Page.loadEventFired settles it.
  // Awaiting means the document re-ran; the timestamp differs.
  await view.reload();
  const after = await view.evaluate("__n");
  expect(after).not.toBe(before);
});

it("chrome: sequential navigates work", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });

  // First navigate does the attach chain; subsequent go direct.
  await view.navigate(html("<body>A</body>"));
  expect(await view.evaluate("document.body.textContent")).toBe("A");
  await view.navigate(html("<body>B</body>"));
  expect(await view.evaluate("document.body.textContent")).toBe("B");
  await view.navigate(html("<body>C</body>"));
  expect(await view.evaluate("document.body.textContent")).toBe("C");
});

it("chrome: close() during attach chain doesn't leak the tab", async () => {
  // close() settles all slots and prunes m_pending entries for the view.
  // If the attach chain (createTarget → attach → Page.enable → navigate)
  // is in-flight, the next chain reply drops on m_pending.find()==end().
  // Without the prune, the chain would continue: m_sessions.add would
  // re-register a closed view, PageEnable would send Page.navigate, the
  // tab would navigate and fire Page.frameNavigated → onNavigated on a
  // disposed view.
  const navigated: string[] = [];
  await using view = new Bun.WebView({ backend: chrome, width: 100, height: 100 });
  view.onNavigated = (u: string) => navigated.push(u);
  // navigate() kicks off the chain; don't await.
  const navP = view.navigate("data:text/html,<body>leaked</body>");
  view.close(); // close mid-chain
  // The navigate promise rejects with "WebView closed". It never resolves
  // because the chain was pruned at close(), not continued.
  await expect(navP).rejects.toThrow(/closed/i);
  // Give Chrome a moment — if the tab leaked, we'd see onNavigated fire.
  await new Promise(r => setTimeout(r, 200));
  expect(navigated).toEqual([]);
});

it("chrome: url/title getters populated after navigate", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<title>Page Title</title><body>hi</body>"));
  // Page.loadEventFired chains Runtime.evaluate("document.title") before
  // settling — navigate() resolves with m_title populated. Same guarantee
  // as WKWebView's NavDone packing url+title.
  expect(view.title).toBe("Page Title");
  expect(view.url).toContain("data:text/html");
  // Second navigate updates both.
  await view.navigate(html("<title>Second</title>"));
  expect(view.title).toBe("Second");
});

it("chrome: onNavigated fires with committed URL", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const urls: string[] = [];
  view.onNavigated = (url: string) => urls.push(url);
  const url = html("<body>test</body>");
  await view.navigate(url);
  // Page.frameNavigated fires before loadEventFired; the callback runs
  // inside onData before the promise microtask.
  expect(urls.length).toBeGreaterThanOrEqual(1);
  expect(urls[urls.length - 1]).toContain("data:text/html");
});

// A local server for the navigation-event tests below: http:// pages get
// real history entries, fragments, subframes and the back-forward cache,
// which data: URLs do not exercise the same way.
function navServer() {
  // Some tests register an unload handler to keep a page out of the
  // back-forward cache. Newer Chrome lets a page do that only with this header.
  const htmlHeaders = { "content-type": "text/html; charset=utf-8", "permissions-policy": "unload=(self)" };
  const page = (body: string) => new Response(body, { headers: htmlHeaders });
  // /late.gif answers once this resolves. holdImages() replaces it with a
  // promise the test releases, so a load event waits for the test.
  // holdDocuments() does the same for /slow-doc, so its commit waits, and
  // says when the server has the request.
  let imagesReleased: Promise<void> = Promise.resolve();
  let documentsReleased: Promise<void> = Promise.resolve();
  let documentRequested = () => {};
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/outer") return page('<title>outer</title><iframe src="/inner"></iframe>');
      if (path === "/inner") return page("<title>inner</title>inner");
      // An SPA router rewriting the URL while the document is still loading.
      if (path === "/spa") return page("<title>SPA</title><script>history.replaceState({}, '', '/app/home')</script>");
      // A document whose load event trails its commit: the image holds it back.
      if (path === "/slow-load") return page('<title>slow-load</title><img src="/late.gif">');
      // A page that adds an <iframe> once it has loaded. The main frame reports
      // a stop of its own when that iframe has finished.
      if (path === "/adds-iframe") {
        return page(
          "<title>adds-iframe</title><script>addEventListener('load', () => document.body.append(Object.assign(document.createElement('iframe'), { src: '/inner' })))</script>",
        );
      }
      // A document that cuts its own load short: no load event fires for it.
      if (path === "/stops-itself") {
        return page('<title>stops-itself</title><img src="/late.gif"><script>window.stop()</script>');
      }
      // The same, and it then goes to /target.
      if (path === "/stop-redirect") {
        return page("<title>stop-redirect</title><script>window.stop(); location.href = '/target'</script>");
      }
      // A page that reloads itself when it comes back from the back-forward cache.
      if (path === "/reloads-on-restore") {
        return page(
          "<title>reloads-on-restore</title><script>addEventListener('pageshow', e => { if (e.persisted) location.reload(); })</script>",
        );
      }
      // A hashchange handler that is busy for a moment, goes to /target, and stays busy.
      if (path === "/leaves-on-hash") {
        return page(
          "<title>leaves-on-hash</title><script>const busy = ms => { const end = performance.now() + ms; while (performance.now() < end); }; addEventListener('hashchange', () => { busy(5); location.href = '/target'; busy(50); })</script>",
        );
      }
      // A frameset: the renderer loads a document for a #fragment navigation.
      if (path === "/frameset") {
        return page('<title>frameset</title><frameset cols="100%"><frame src="/inner"></frameset>');
      }
      // A document that commits when the test lets the server answer.
      // no-store: a history traversal asks the server again, not the HTTP cache.
      if (path === "/slow-doc") {
        documentRequested();
        await documentsReleased;
        return new Response('<title>slow-doc</title><img src="/late.gif">', {
          headers: { ...htmlHeaders, "cache-control": "no-store" },
        });
      }
      if (path === "/late.gif") {
        await imagesReleased;
        return new Response("GIF89a", { headers: { "content-type": "image/gif", "cache-control": "no-store" } });
      }
      return page(`<title>T${path}</title><body>${path}</body>`);
    },
  });
  return {
    server,
    base: `http://127.0.0.1:${server.port}`,
    holdImages() {
      const { promise, resolve } = Promise.withResolvers<void>();
      imagesReleased = promise;
      return resolve;
    },
    holdDocuments() {
      const released = Promise.withResolvers<void>();
      const requested = Promise.withResolvers<void>();
      documentsReleased = released.promise;
      documentRequested = requested.resolve;
      return { requested: requested.promise, release: released.resolve };
    },
    [Symbol.dispose]: () => void server.stop(true),
  };
}

it("chrome: onNavigated fires once per main-frame commit; an iframe's navigation does not count", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const seen: string[] = [];
  view.onNavigated = (url: string) => seen.push(url.replace(srv.base, ""));
  await view.navigate(srv.base + "/outer");
  // The <iframe src=/inner> commits its own Page.frameNavigated, with
  // frame.parentId set. It must neither fire the callback nor replace view.url.
  expect(seen).toEqual(["/outer"]);
  expect(view.url).toBe(srv.base + "/outer");
  expect(view.title).toBe("outer");
  // An iframe added after the load commits before its own load event, so its
  // Page.frameNavigated has been handled by the time this evaluate resolves.
  const frameCount = await view.evaluate(`new Promise(resolve => {
    const frame = document.createElement("iframe");
    frame.onload = () => resolve(frames.length);
    frame.src = "/late";
    document.body.append(frame);
  })`);
  expect(frameCount).toBe(2);
  expect(seen).toEqual(["/outer"]);
  expect(view.url).toBe(srv.base + "/outer");
});

it("chrome: view.url keeps the #fragment", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/page#frag");
  // Chrome reports the fragment in frame.urlFragment, separate from frame.url.
  expect(view.url).toBe(srv.base + "/page#frag");
  expect(await view.evaluate("location.href")).toBe(srv.base + "/page#frag");
});

it("chrome: same-document navigations settle and update view.url", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/doc");
  const seen: string[] = [];
  view.onNavigated = (url: string) => seen.push(url.replace(srv.base, ""));

  // Only the fragment differs: Chrome answers Page.navigate and then sends
  // Page.navigatedWithinDocument, never Page.loadEventFired.
  await view.navigate(srv.base + "/doc#section");
  expect(view.url).toBe(srv.base + "/doc#section");
  expect(view.loading).toBe(false);

  // history.pushState from the page: view.url follows, and onNavigated does
  // not fire for a commit that the page made.
  await view.evaluate("history.pushState({}, '', '/pushed?x=1#h'), 0");
  expect(view.url).toBe(srv.base + "/pushed?x=1#h");
  expect(seen).toEqual(["/doc#section"]);

  // Back across the pushState entry is a same-document history traversal.
  await view.goBack();
  expect(view.url).toBe(srv.base + "/doc#section");
  expect(await view.evaluate("location.pathname + location.hash")).toBe("/doc#section");
  await view.goForward();
  expect(view.url).toBe(srv.base + "/pushed?x=1#h");
  expect(view.title).toBe("T/doc");

  expect(seen).toEqual(["/doc#section", "/doc#section", "/pushed?x=1#h"]);
});

it("chrome: a #fragment navigate() resolves while an iframe the page added finishes", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const failed: string[] = [];
  view.onNavigationFailed = (e: Error) => void failed.push(e.message);
  await view.navigate(srv.base + "/adds-iframe");
  // Each iframe finishes around the navigation behind it, and the main frame
  // then reports that it stopped loading. That stop can land between Chrome's
  // answer and the commit. It does not end the navigation: the commit does.
  for (let i = 0; i < 10; i++) {
    await view.evaluate("document.body.append(Object.assign(document.createElement('iframe'), { src: '/inner' })), 0");
    await view.navigate(srv.base + "/adds-iframe#n" + i);
    expect(view.url).toBe(srv.base + "/adds-iframe#n" + i);
  }
  expect({ failed, loading: view.loading }).toEqual({ failed: [], loading: false });
});

it("chrome: a #fragment navigate() on a frameset page loads the document and settles", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/frameset");
  // Chrome's reply says same-document, then the renderer loads the page again.
  await view.navigate(srv.base + "/frameset#x");
  expect({ url: view.url, title: view.title, loading: view.loading }).toEqual({
    url: srv.base + "/frameset#x",
    title: "frameset",
    loading: false,
  });
});

it("chrome: a replaceState while the document loads does not settle navigate() early", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/first");
  const seen: [string, boolean][] = [];
  view.onNavigated = (url: string) => seen.push([url.replace(srv.base, ""), view.loading]);
  // /spa's inline script calls history.replaceState before the load event.
  // That commit is the page's own: view.url follows it, and navigate() still
  // waits for the load, so the title is known and loading is false once it
  // resolves.
  await view.navigate(srv.base + "/spa");
  expect({ url: view.url, title: view.title, loading: view.loading, seen }).toEqual({
    url: srv.base + "/app/home",
    title: "SPA",
    loading: false,
    seen: [["/spa", true]],
  });
  // A later pushState by the loaded page is its own navigation again, and a
  // cross-document goBack() after it still waits for the old page.
  await view.evaluate("history.pushState({}, '', '/app/next'), 0");
  await view.goBack(); // same-document: /app/next -> /app/home
  expect({ url: view.url, title: view.title }).toEqual({ url: srv.base + "/app/home", title: "SPA" });
  await view.goBack(); // cross-document: back to /first
  expect({ url: view.url, title: view.title, seen: seen.slice(1).map(([url]) => url) }).toEqual({
    url: srv.base + "/first",
    title: "T/first",
    seen: ["/app/home", "/first"],
  });
});

it("chrome: a cross-document goBack() waits for the load when the page being left calls replaceState()", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/slow-load");
  // An unload handler keeps the page out of the back-forward cache, so the
  // traversal loads it again.
  await view.evaluate("addEventListener('unload', () => {}), 0");
  await view.navigate(srv.base + "/leaving");
  // A router that saves its scroll position as the page goes away. Chrome has
  // answered the traversal by then, so this commit lands behind the reply. It
  // is the page's own and must not end goBack() before the target has loaded.
  await view.evaluate("addEventListener('beforeunload', () => history.replaceState({ scroll: 1 }, '')), 0");
  const release = srv.holdImages();
  const committed = Promise.withResolvers<void>();
  const seen: string[] = [];
  view.onNavigated = (url: string) => {
    seen.push(url.replace(srv.base, ""));
    if (url === srv.base + "/slow-load") committed.resolve();
  };
  const started = view.goBack();
  // The target has committed and its image is held: goBack() is still pending.
  await committed.promise;
  const whileHeld = await Promise.race([started.then(() => "goBack() settled"), view.evaluate("document.readyState")]);
  expect(whileHeld).not.toBe("goBack() settled");
  release();
  await started;
  expect({
    url: view.url,
    title: view.title,
    readyState: await view.evaluate("document.readyState"),
    seen,
  }).toEqual({ url: srv.base + "/slow-load", title: "slow-load", readyState: "complete", seen: ["/slow-load"] });
  // The slot is free, and a navigation inside the loaded document ends on its commit.
  await view.navigate(srv.base + "/slow-load#done");
  expect(view.url).toBe(srv.base + "/slow-load#done");
});

it("chrome: a cross-document goBack() is not ended by a #fragment change of the page being left", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/slow-doc");
  // An unload handler keeps the page out of the back-forward cache, and
  // no-store keeps it out of the HTTP cache, so the traversal asks the server.
  await view.evaluate("addEventListener('unload', () => {}), 0");
  await view.navigate(srv.base + "/leaving");
  // A page that rewrites its fragment all the time (a scroll spy). Chrome
  // answers the traversal at once and commits it when the server has answered,
  // so these commits land in between. They are same-document commits, like a
  // traversal's own can be, but they do not land on the entry it asked for.
  await view.evaluate("setInterval(() => location.replace('#n' + performance.now()), 5), 0");
  const held = srv.holdDocuments();
  const fragments: string[] = [];
  let releaseAt = Infinity;
  view.addEventListener("Page.navigatedWithinDocument", () => {
    if (fragments.push(view.url.replace(srv.base, "")) === releaseAt) held.release();
  });
  const started = view.goBack();
  // The server has the request for /slow-doc, so Chrome has answered the
  // traversal. The server answers when three more of those commits have
  // arrived behind that. None ends goBack(): the final state is the target
  // document, loaded, not a /leaving#n fragment.
  await held.requested;
  releaseAt = fragments.length + 3;
  await started;
  expect({
    url: view.url,
    title: view.title,
    readyState: await view.evaluate("document.readyState"),
    sawFragment: fragments.some(u => u.startsWith("/leaving#n")),
  }).toEqual({ url: srv.base + "/slow-doc", title: "slow-doc", readyState: "complete", sawFragment: true });
});

// The script of #48010 with a data: URL in place of example.com.
it("chrome: navigate() to another #fragment of the current page resolves", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const page = html("<title>doc</title><p id=one>one</p><p id=two>two</p>");
  await view.navigate(page + "#one");
  await view.navigate(page + "#two");
  expect(view.url).toBe(page + "#two");
  expect(await view.evaluate("location.hash")).toBe("#two");
  // The slot is free again.
  await view.navigate(page + "#one");
  expect({ url: view.url, title: view.title, loading: view.loading }).toEqual({
    url: page + "#one",
    title: "doc",
    loading: false,
  });
});

// A new tab is at about:blank, so about:blank#x is a same-document navigation.
it("chrome: the first navigate() of a view to about:blank#x resolves", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate("about:blank#x");
  expect({ url: view.url, loading: view.loading }).toEqual({ url: "about:blank#x", loading: false });
});

it("chrome: a constructor url of about:blank#x settles", async () => {
  const navigated = Promise.withResolvers<string>();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200, url: "about:blank#x" });
  view.onNavigated = navigated.resolve;
  view.onNavigationFailed = navigated.reject;
  expect(await navigated.promise).toBe("about:blank#x");
  // Chrome answers in order, so the title fetch that ends the navigation has
  // its reply when this resolves, and the slot is free for the next one.
  expect(await view.evaluate("location.href")).toBe("about:blank#x");
  expect({ url: view.url, loading: view.loading }).toEqual({ url: "about:blank#x", loading: false });
  await view.navigate(html("<title>next</title>"));
  expect(view.title).toBe("next");
});

// Polls the page until the expression gives the value. False after 2000 round trips.
async function pageReaches(view: InstanceType<typeof Bun.WebView>, expression: string, value: unknown) {
  for (let i = 0; i < 2000; i++) if ((await view.evaluate(expression)) === value) return true;
  return false;
}

// Puts the view on /slow-load through a load that the page starts. The image
// of that document is held, so it has committed and has not fired its load
// event when this returns. Returns what releases the image.
async function pageStartsSlowLoad(view: InstanceType<typeof Bun.WebView>, srv: ReturnType<typeof navServer>) {
  await view.navigate(srv.base + "/first");
  const release = srv.holdImages();
  const committed = Promise.withResolvers<void>();
  view.onNavigated = (url: string) => {
    if (url === srv.base + "/slow-load") committed.resolve();
  };
  await view.evaluate("location.href = '/slow-load', 0");
  await committed.promise;
  // Chrome loads the document again for a #fragment navigation that comes
  // right behind the commit. One round trip later it stays in the document.
  await view.evaluate("1");
  return release;
}

it("chrome: a #fragment navigate() on a document that still loads waits for its load", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const release = await pageStartsSlowLoad(view, srv);
  const started = view.navigate(srv.base + "/slow-load#x");
  // The page is at #x, and navigate() is still pending.
  expect(await pageReaches(view, "location.hash", "#x")).toBe(true);
  const whileHeld = await Promise.race([
    started.then(() => "navigate() settled"),
    view.evaluate("document.readyState"),
  ]);
  expect(whileHeld).toBe("interactive");
  release();
  await started;
  expect({
    url: view.url,
    title: view.title,
    loading: view.loading,
    readyState: await view.evaluate("document.readyState"),
  }).toEqual({ url: srv.base + "/slow-load#x", title: "slow-load", loading: false, readyState: "complete" });
});

it("chrome: goBack() over a same-document entry of a document that still loads waits for its load", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const release = await pageStartsSlowLoad(view, srv);
  const seen: string[] = [];
  view.onNavigated = (url: string) => void seen.push(url.replace(srv.base, ""));
  await view.evaluate("history.pushState({}, '', '/slow-load#a'), 0");
  const started = view.goBack();
  // The page is back at /slow-load, and goBack() is still pending.
  expect(await pageReaches(view, "location.hash", "")).toBe(true);
  const whileHeld = await Promise.race([started.then(() => "goBack() settled"), view.evaluate("document.readyState")]);
  expect(whileHeld).toBe("interactive");
  release();
  await started;
  expect({ url: view.url, seen, readyState: await view.evaluate("document.readyState") }).toEqual({
    url: srv.base + "/slow-load",
    seen: ["/slow-load"],
    readyState: "complete",
  });
});

// Chrome loads "#a:~:text=b" with the directive and drops it from the
// document's URL. A history entry keeps it, and the commit of a traversal
// onto that entry does not have it.
it("chrome: view.url is location.href for a text directive, and goBack() onto its entry resolves", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const hrefs: [string, string][] = [];
  const record = async () => void hrefs.push([view.url, (await view.evaluate("location.href")) as string]);
  await view.navigate(srv.base + "/p#a:~:text=p");
  await record();
  await view.navigate(srv.base + "/p#b:~:text=p");
  await record();
  await view.navigate(srv.base + "/p#:~:text=p");
  await record();
  await view.navigate(srv.base + "/q#:~:text=q");
  await record();
  await view.navigate(srv.base + "/q#end");
  await view.goBack();
  await record();
  await view.goBack();
  await record();
  expect(hrefs.map(([url]) => url.replace(srv.base, ""))).toEqual(["/p#a", "/p#b", "/p", "/q", "/q", "/p"]);
  for (const [url, href] of hrefs) expect(url).toBe(href);
});

// Chrome escapes a backslash in the JSON of its events and replies.
it("chrome: view.url is location.href for a URL that Chrome has to escape", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/q#a\\b");
  const loaded = [view.url, await view.evaluate("location.href")];
  await view.navigate(srv.base + "/q#c\\d");
  const sameDocument = [view.url, await view.evaluate("location.href")];
  await view.goBack();
  expect({ loaded, sameDocument, back: view.url }).toEqual({
    loaded: [srv.base + "/q#a\\b", srv.base + "/q#a\\b"],
    sameDocument: [srv.base + "/q#c\\d", srv.base + "/q#c\\d"],
    back: srv.base + "/q#a\\b",
  });
});

// window.stop() cuts the load of the document short: it is complete and
// fires no load event. The main frame reports that it stopped loading.
it("chrome: navigate() to a document that stops its own load resolves", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const release = srv.holdImages();
  await view.navigate(srv.base + "/stops-itself");
  expect({ url: view.url, title: view.title, loading: view.loading }).toEqual({
    url: srv.base + "/stops-itself",
    title: "stops-itself",
    loading: false,
  });
  // A navigation inside that document ends on its commit.
  await view.navigate(srv.base + "/stops-itself#x");
  expect(view.url).toBe(srv.base + "/stops-itself#x");
  release();
});

// The page leaves the document of a navigation at the moment that ends it: a
// stop of the frame, or a restore from the back-forward cache. The document it
// goes to continues the navigation, and the load of that one ends it.
it("chrome: a navigation ends on a loaded document when the page leaves as it ends", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const state = () => view.evaluate("location.pathname + ' ' + document.readyState");
  await view.navigate(srv.base + "/stop-redirect");
  const afterStop = await state();
  await view.navigate(srv.base + "/reloads-on-restore");
  await view.navigate(srv.base + "/b");
  await view.goBack();
  const afterRestore = await state();
  expect({ afterStop, afterRestore }).toEqual({
    afterStop: "/target complete",
    afterRestore: "/reloads-on-restore complete",
  });
  // The slot is free, and a navigation inside the document ends on its commit.
  await view.navigate(srv.base + "/reloads-on-restore#done");
  expect(view.url).toBe(srv.base + "/reloads-on-restore#done");
});

// Chrome answers the title fetch behind the commit with an error when the
// document is gone by then. That does not reject the navigation.
it("chrome: a #fragment navigate() resolves when a hashchange handler leaves the document", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/leaves-on-hash");
  const seen: string[] = [];
  const failed: string[] = [];
  view.onNavigated = (url: string) => void seen.push(url.replace(srv.base, ""));
  view.onNavigationFailed = (e: Error) => void failed.push(e.message);
  await view.navigate(srv.base + "/leaves-on-hash#go");
  expect(await pageReaches(view, "location.pathname + ' ' + document.readyState", "/target complete")).toBe(true);
  expect({ first: seen[0], failed }).toEqual({ first: "/leaves-on-hash#go", failed: [] });
});

it("chrome: view.title is the text of the title, not its JSON", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html('<meta charset="utf-8"><title>Caf\u00e9 \u2014 "q" \\ z</title>'));
  expect(view.title).toBe('Caf\u00e9 \u2014 "q" \\ z');
});

it("chrome: goBack() to a page restored from the back-forward cache resolves", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(srv.base + "/a#top");
  await view.navigate(srv.base + "/b");
  const seen: string[] = [];
  view.onNavigated = (url: string) => seen.push(url.replace(srv.base, ""));
  // Chrome restores /a from its back-forward cache: Page.frameNavigated
  // arrives with type "BackForwardCacheRestore" and no load event follows.
  // (If this Chrome build decides not to cache the page, it is a regular
  // load and the expectations are the same.)
  await view.goBack();
  expect(view.url).toBe(srv.base + "/a#top");
  expect(view.title).toBe("T/a");
  expect(view.loading).toBe(false);
  expect(await view.evaluate("document.title")).toBe("T/a");
  await view.goForward();
  expect(view.url).toBe(srv.base + "/b");
  expect(view.title).toBe("T/b");
  expect(seen).toEqual(["/a#top", "/b"]);
});

// Chrome also keeps a page in its back-forward cache that has not loaded yet.
// Restored, it goes on loading, and goBack() ends with its load event. (A
// Chrome that does not cache the page loads it again, with the same result.)
it("chrome: goBack() onto a page that was cached before it had loaded waits for its load", async () => {
  using srv = navServer();
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  const release = await pageStartsSlowLoad(view, srv);
  await view.navigate(srv.base + "/other");
  const committed = Promise.withResolvers<void>();
  view.onNavigated = (url: string) => {
    if (url === srv.base + "/slow-load") committed.resolve();
  };
  const started = view.goBack();
  // The page is back and its image is held: goBack() is still pending.
  await committed.promise;
  const whileHeld = await Promise.race([started.then(() => "goBack() settled"), view.evaluate("document.readyState")]);
  expect(whileHeld).not.toBe("goBack() settled");
  release();
  await started;
  expect({ url: view.url, title: view.title, readyState: await view.evaluate("document.readyState") }).toEqual({
    url: srv.base + "/slow-load",
    title: "slow-load",
    readyState: "complete",
  });
});

it("chrome: press() dispatches keydown/keyup pair", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  // Listeners in the HTML so they're live before any press. evaluate() wraps
  // as `await (${script})` — statement sequences need IIFE, but putting the
  // setup in the navigate body sidesteps that entirely.
  await view.navigate(
    html(`
    <body><script>
      window.__keys = [];
      addEventListener('keydown', e => __keys.push('d:' + e.key));
      addEventListener('keyup', e => __keys.push('u:' + e.key));
    </script></body>
  `),
  );
  // Named key (rawKeyDown — no text, just keydown/keyup).
  await view.press("Escape");
  // Text-producing key (keyDown — fires keydown + input).
  await view.press("Enter");
  const keys = await view.evaluate("__keys.join(',')");
  expect(keys).toBe("d:Escape,u:Escape,d:Enter,u:Enter");
});

it("chrome: press() with modifiers", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(
    html(`
    <body><script>
      window.__ev = new Promise(r =>
        addEventListener('keydown', e => r({key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey}), {once: true}));
    </script></body>
  `),
  );
  await view.press("ArrowLeft", { modifiers: ["Shift", "Control"] });
  expect(await view.evaluate("__ev")).toEqual({ key: "ArrowLeft", shift: true, ctrl: true });
});

it("chrome: goBack/goForward navigates history", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body>A</body>"));
  await view.navigate(html("<body>B</body>"));
  await view.navigate(html("<body>C</body>"));
  // Page.getNavigationHistory → entries[currentIndex-1].id →
  // Page.navigateToHistoryEntry → loadEventFired settles.
  await view.goBack();
  expect(await view.evaluate("document.body.textContent")).toBe("B");
  await view.goBack();
  expect(await view.evaluate("document.body.textContent")).toBe("A");
  await view.goForward();
  expect(await view.evaluate("document.body.textContent")).toBe("B");
});

it("chrome: goBack at history start resolves undefined (no-op)", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body>only</body>"));
  // Target.createTarget({url:"about:blank"}) means history[0]=about:blank,
  // history[1]=our page after navigate. goBack once → about:blank.
  await view.goBack();
  expect(await view.evaluate("document.body.textContent")).toBe("");
  // Now at index 0. Second goBack hits the boundary — target=-1 → out of
  // range → resolve undefined. Same semantics as WKWebView's goBack no-op.
  const r = await view.goBack();
  expect(r).toBeUndefined();
  expect(await view.evaluate("document.body.textContent")).toBe("");
});

// --- Console capture -------------------------------------------------------

it("chrome: console callback receives (type, ...args)", async () => {
  const calls: [string, ...unknown[]][] = [];
  await using view = new Bun.WebView({
    backend: chrome,
    width: 200,
    height: 200,
    console: (type: string, ...args: unknown[]) => calls.push([type, ...args]),
  });
  await view.navigate(html("<body></body>"));
  // Runtime.consoleAPICalled fires for each console.* call. Primitives
  // unwrap to raw values; objects come as JSONParsed RemoteObject wrappers.
  await view.evaluate("console.log('hello', 42, true)");
  await view.evaluate("console.warn('warning', {a: 1})");
  await view.evaluate("console.error('boom')");

  expect(calls[0]).toEqual(["log", "hello", 42, true]);
  expect(calls[1][0]).toBe("warning");
  expect(calls[1][1]).toBe("warning");
  // Object arg is the RemoteObject — preview.properties has the structure.
  expect(calls[1][2]).toHaveProperty("type", "object");
  expect(calls[2]).toEqual(["error", "boom"]);
});

it("chrome: console: globalThis.console forwards to parent's stdout", async () => {
  // Subprocess so stdout capture is clean and the globalThis.console
  // identity check hits the subprocess's own console.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const view = new Bun.WebView({
        backend: {type:"chrome", url:false}, width: 200, height: 200,
        console: globalThis.console,
      });
      await view.navigate("data:text/html,<body></body>");
      await view.evaluate("console.log('from page', 1, 2)");
      await view.evaluate("console.error('page error')");
      view.close();
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exit] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // ConsoleClient::logWithLevel — Bun's formatter applies. Log → stdout,
  // Error → stderr. The args forward with Bun's util.inspect formatting.
  expect(stdout).toContain("from page");
  expect(stdout).toContain("1");
  expect(stdout).toContain("2");
  expect(stderr).toContain("page error");
  expect(exit).toBe(0);
});

it("chrome: console option validates", () => {
  expect(() => new Bun.WebView({ backend: chrome, console: 42 } as any)).toThrow(
    /console must be globalThis.console or a function/,
  );
  expect(() => new Bun.WebView({ backend: chrome, console: {} } as any)).toThrow(
    /console must be globalThis.console or a function/,
  );
});

it("chrome: large evaluate payload crosses the pipe", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // 100KB string. The socketpair buffer is ~256KB default; a single
  // write may EAGAIN partway through. The tx queue + onWritable drain
  // handles it; the response comes back intact.
  const big = "x".repeat(100_000);
  const result = await view.evaluate(`${JSON.stringify(big)}.length`);
  expect(result).toBe(100_000);
});

it("chrome: large evaluate result crosses the pipe", async () => {
  await using view = new Bun.WebView({ backend: chrome, width: 200, height: 200 });
  await view.navigate(html("<body></body>"));
  // The reply is larger than any single read the parent does (64KB on the
  // Windows pipe transport), so the NUL-delimited frame arrives in several
  // chunks and has to be reassembled before it's parsed.
  const result: string = await view.evaluate(`"y".repeat(300_000) + "!"`);
  expect(result.length).toBe(300_001);
  expect(result.at(-1)).toBe("!");
  expect(result.at(0)).toBe("y");
  expect(result.at(150_000)).toBe("y");
});

// Both BUN_CHROME_PATH tests are subprocess-isolated: the executable is
// resolved once per process, on the first spawn. The env var is consulted
// right after backend.path, before $PATH and the install locations.
const spawnWithEnv = `
  const view = new Bun.WebView({ backend: { type: "chrome", url: false }, width: 200, height: 200 });
  await view.navigate("data:text/html,<body>env</body>");
  console.log(await view.evaluate("document.body.textContent"));
  view.close();
`;

it("BUN_CHROME_PATH wins over auto-detection", async () => {
  // This machine has a browser that auto-detection would find (that's the
  // `it` gate), so the only way the constructor can fail here is by honoring
  // the env var.
  using dir = tempDir("bun-chrome-path", {});
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", spawnWithEnv],
    env: { ...bunEnv, BUN_CHROME_PATH: join(String(dir), "not-a-browser") },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toContain("Failed to spawn Chrome");
  expect(exitCode).toBe(1);
});

it("BUN_CHROME_PATH is used as the executable", async () => {
  // The value is handed to the spawner as-is (no $PATH lookup), so this
  // covers the absolute-path shape from the bug report on every platform,
  // including paths with spaces and backslashes on Windows.
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", spawnWithEnv],
    env: { ...bunEnv, BUN_CHROME_PATH: chromePath },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "env", stderr: "", exitCode: 0 });
});

// No browser involved: the constructor refuses before it would spawn one. The
// CDP transport is one per process, owned by the global that spawned it, so a
// Worker's views would be left pointing at a dead global once it terminates.
test("the chrome backend is refused off the main thread", async () => {
  using dir = tempDir("webview-chrome-worker", {
    "worker.ts": `
      try {
        new Bun.WebView({ backend: { type: "chrome", url: false } });
        postMessage({ constructed: true });
      } catch (e) {
        postMessage({ code: e.code, message: e.message });
      }
    `,
  });
  const worker = new Worker(join(String(dir), "worker.ts"));
  try {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    worker.onmessage = e => resolve(e.data);
    worker.onerror = e => reject(e);
    expect(await promise).toEqual({
      code: "ERR_INVALID_STATE",
      message: 'Bun.WebView with backend "chrome" is only available on the main thread',
    });
  } finally {
    worker.terminate();
  }
});

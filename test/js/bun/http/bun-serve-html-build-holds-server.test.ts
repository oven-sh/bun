import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir, tls } from "harness";
import { join } from "node:path";

// An HTML route served without the DevServer bundles on its first request. The
// plugin load and the build finish on later event-loop turns and call back into
// the server through the route's raw back-pointer, while the clients waiting on
// the build only count as connections. Once they disconnected, nothing kept the
// server alive: stop(true) settled, the wrapper became collectable, the server
// was freed, and the build's completion then used it (heap-use-after-free in
// Route::on_complete or Route::on_plugins_resolved under ASAN). A building route
// now holds a pending request on the server, so stop() cannot settle before the
// build has finished and the server is still there when it does.
//
// The fixture parks the route inside the plugin (argv[2] picks where), drops
// the only client, calls stop(true), drops the server, and reports whether
// stop() settled while the route was still parked.
const fixture = {
  "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]\n`,
  "index.html": `<!DOCTYPE html><html><head></head><body><script type="module" src="./entry.ts"></script></body></html>`,
  "entry.ts": `console.log("entry");`,
  "plugin.ts": /* ts */ `
    const { __mode: mode, __parked: parked, __release: release } = globalThis as any;
    export default {
      name: "park-the-route",
      async setup(build: any) {
        if (mode.startsWith("plugin setup")) {
          parked();
          await release;
          if (mode === "plugin setup rejection") throw new Error("plugin setup rejected on purpose");
        }
        build.onLoad({ filter: /entry\\.ts$/ }, async () => {
          if (mode === "build") {
            parked();
            await release;
          }
          return { loader: "ts", contents: "console.log('built')" };
        });
      },
    };
  `,
  "run.ts": /* ts */ `
    import { Lifetimes } from ${JSON.stringify(join(import.meta.dir, "..", "module-graph", "module-graph-lifetimes.ts"))};
    import html from "./index.html";

    // Read by plugin.ts, which Bun.serve loads into this same global on the
    // first request.
    const parked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    Object.assign(globalThis, { __mode: process.argv[2], __parked: parked.resolve, __release: release.promise });

    // On Windows every callback runs under uv_run(), whose frame has an array of 4 KB that only the kernel writes, so a
    // word that an earlier call left there can keep the server from being finalized. Lifetimes asks the heap instead.
    const lifetimes = new Lifetimes();
    const turn = () => new Promise<void>(r => setTimeout(r, 0));

    // Its own frame, so that nothing on the stack still refers to the server
    // once it returns.
    async function stopWhileParked() {
      const server = Bun.serve({
        port: 0,
        development: false,
        routes: { "/": html },
        fetch: () => new Response("fallback"),
      });
      lifetimes.track("server", server);
      const controller = new AbortController();
      const request = fetch(server.url, { signal: controller.signal }).then(
        response => "status " + response.status,
        error => error.name,
      );
      await parked.promise;
      const pendingRequestsWhileParked = server.pendingRequests;
      controller.abort();
      return { fetch: await request, pendingRequestsWhileParked, stopped: server.stop(true) };
    }

    const { fetch: fetchResult, pendingRequestsWhileParked, stopped } = await stopWhileParked();
    let settled = false;
    stopped.then(() => void (settled = true));
    for (let i = 0; i < 10; i++) await turn();
    const stopBeforeRelease = settled ? "settled" : "pending";
    if (settled) {
      // Nothing holds the server for the parked route: let it be freed before
      // the route resumes, which is the use-after-free.
      await lifetimes.stillAlive("server");
      await turn();
    }

    release.resolve();
    await stopped;
    console.log(
      JSON.stringify({
        fetch: fetchResult,
        pendingRequestsWhileParked,
        stopBeforeRelease,
        heldAfterwardsBy: await lifetimes.stillAlive("server"),
      }),
    );
  `,
};

test.concurrent.each(["build", "plugin setup", "plugin setup rejection"])(
  "a server whose HTML route is parked in its %s outlives stop(true) until the route is done",
  async mode => {
    using dir = tempDir("serve-html-build-holds-server", fixture);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.ts", mode],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // A crash (the ASAN report) replaces the fixture's report in the assertion.
    expect(stdout.trim() === "" ? stderr : JSON.parse(stdout)).toEqual({
      fetch: "AbortError",
      pendingRequestsWhileParked: 1,
      stopBeforeRelease: "pending",
      heldAfterwardsBy: [],
    });
    if (mode === "plugin setup rejection") {
      expect(stderr).toContain("plugin setup rejected on purpose");
    } else {
      expect(stderr).toBe("");
    }
    expect(exitCode).toBe(0);
  },
  // Passes in about a second; the ceiling is for the failure path, where ASAN
  // symbolizes the report against the debug binary before the child exits.
  30_000,
);

test("a request that waits for its HTML route's build isn't closed at idleTimeout", async () => {
  using dir = tempDir("serve-html-build-idle-timeout", {
    ...fixture,
    "run.ts": /* ts */ `
      import { sweepSocketTimers } from "bun:internal-for-testing";
      import html from "./index.html";

      const parked = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      Object.assign(globalThis, { __mode: "build", __parked: parked.resolve, __release: release.promise });

      using server = Bun.serve({
        port: 0,
        development: false,
        idleTimeout: 1,
        routes: { "/": html },
        fetch: () => new Response("fallback"),
      });
      const request = fetch(server.url).then(
        response => "status " + response.status,
        error => error.code,
      );
      await parked.promise;
      await new Promise(setImmediate);
      sweepSocketTimers(4);
      release.resolve();
      console.log(await request);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "status 200", stderr: "" });
  expect(exitCode).toBe(0);
}, 30_000);

test("a request that waits for its HTML route's build isn't reset at idleTimeout over HTTP/3", async () => {
  using dir = tempDir("serve-html-build-idle-timeout-h3", {
    ...fixture,
    "run.ts": /* ts */ `
      import { sweepSocketTimers } from "bun:internal-for-testing";
      import { connect, QuicEndpoint } from "node:quic";
      import html from "./index.html";

      const parked = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      Object.assign(globalThis, { __mode: "build", __parked: parked.resolve, __release: release.promise });

      using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        development: false,
        // The server pings a client that waits, from 2 seconds on. The build can take any time.
        idleTimeout: 4,
        tls: ${JSON.stringify(tls)},
        http3: true,
        routes: { "/": html },
        fetch: () => new Promise<Response>(() => {}),
      });
      // Not fetch(), which sends a GET again when its stream is reset.
      const client = await connect("127.0.0.1:" + server.port, {
        endpoint: new QuicEndpoint(),
        servername: "localhost",
        verifyPeer: "manual",
        onerror() {},
      });
      client.closed.catch(() => {});
      await client.opened;
      async function get(path: string) {
        const result = Promise.withResolvers<string>();
        const stream = await client.createBidirectionalStream({
          headers: { ":method": "GET", ":path": path, ":scheme": "https", ":authority": "localhost" },
          onheaders: headers => result.resolve("status " + headers[":status"]),
        });
        stream.closed.then(
          () => result.resolve("closed"),
          error => result.resolve("reset " + error.errorCode),
        );
        return result.promise;
      }
      const built = get("/");
      await parked.promise;
      // The timeout runs for a request that waits for its handler.
      const unanswered = get("/unanswered");
      while (server.pendingRequests < 2) await new Promise(setImmediate);
      sweepSocketTimers(4);
      console.log("unanswered:", await unanswered);
      release.resolve();
      console.log("built:", await built);
      client.destroy();
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.ts"],
    env: { ...bunEnv, NODE_NO_WARNINGS: "1" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "unanswered: reset 258\nbuilt: status 200\n", stderr: "" });
  expect(exitCode).toBe(0);
}, 30_000);

test.concurrent.each([
  ["HTTP/1.1", "at once"],
  ["HTTP/1.1", "later"],
  ["HTTP/2", "at once"],
  ["HTTP/2", "later"],
])("an HTML route finishes its build when its connection is already closed (%s, %s)", async (protocol, returns) => {
  using dir = tempDir("serve-html-closed", {
    "bunfig.toml": fixture["bunfig.toml"],
    "index.html": `<!DOCTYPE html><p>page</p>`,
    "plugin.ts": `export default { name: "stop", setup: () => (globalThis as any).__setup() };`,
    "run.ts": /* ts */ `
      import http2 from "node:http2";
      import html from "./index.html";
      // Loaded here, so that setup() runs while the first request is dispatched.
      import "./plugin.ts";

      const server = Bun.serve({ port: 0, development: false, http2: true, routes: { "/": html } });
      const closed = Promise.withResolvers<void>();
      const answered = (status: unknown) => closed.reject(new Error("status " + status));
      (globalThis as any).__setup = () => {
        server.stop(true);
        if (${returns === "later"}) return closed.promise;
      };

      if (${protocol === "HTTP/2"}) {
        const session = http2.connect(server.url.origin).on("error", () => {});
        const request = session.on("close", closed.resolve).request({ ":path": "/" });
        request.on("error", () => {}).on("response", headers => answered(headers[":status"])).end();
      } else {
        fetch(server.url).then(res => answered(res.status), () => closed.resolve());
      }
      await closed.promise;
      console.log("closed");
      while (server.pendingRequests > 0) await new Promise(setImmediate);
      console.log("built");
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "closed\nbuilt\n", stderr: "", exitCode: 0 });
});

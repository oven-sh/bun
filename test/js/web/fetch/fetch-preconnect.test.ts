import { describe, expect, it } from "bun:test";
import "harness";
import { bunEnv, bunExe, isASAN, isWindows } from "harness";
import { join } from "node:path";

// TODO: on Windows, these tests fail.
// This feature is mostly meant for serverless JS environments, so we can no-op it on Windows.
describe.concurrent.todoIf(isWindows)("fetch.preconnect", () => {
  it("fetch.preconnect works", async () => {
    let connections = 0;
    const opened = Promise.withResolvers<void>();
    using listener = Bun.listen({
      port: 0,
      hostname: "localhost",
      socket: {
        open() {
          connections++;
          opened.resolve();
        },
        data(socket) {
          socket.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
        },
      },
    });
    using other = Bun.serve({ port: 0, fetch: () => new Response() });
    fetch.preconnect(`http://localhost:${listener.port}`);
    await opened.promise;
    // A request that is sent before the client has seen its end of the connection open dials for itself. The thread
    // that carries this one has seen it by the time it has the answer.
    await fetch(other.url);
    const response = await fetch(`http://localhost:${listener.port}`);
    expect(response.status).toBe(200);
    expect(connections).toBe(1);
  });

  describe.concurrent("doesn't break the request when", () => {
    for (let endOrTerminate of ["end", "terminate", "shutdown"]) {
      describe(endOrTerminate, () => {
        for (let at of ["before", "middle", "after"]) {
          it(at, async () => {
            let { promise, resolve } = Promise.withResolvers<Bun.Socket>();
            using listener = Bun.listen({
              port: 0,
              hostname: "localhost",
              socket: {
                open(socket) {
                  resolve(socket);
                },
                data() {},
                close() {},
              },
            });
            fetch.preconnect(`http://localhost:${listener.port}`);
            let socket = await promise;
            ({ promise, resolve } = Promise.withResolvers<Bun.Socket>());
            if (at === "before") {
              await Bun.sleep(16);
              socket[endOrTerminate]();
              if (endOrTerminate === "shutdown") {
                await Bun.sleep(0);
                socket.end();
              }
            }
            const fetchPromise = fetch(`http://localhost:${listener.port}`);
            if (at === "middle") {
              socket[endOrTerminate]();
              if (endOrTerminate === "shutdown") {
                socket.end();
              }
              await Bun.sleep(16);
            }

            if (at === "after") {
              await Bun.sleep(16);
              socket[endOrTerminate]();
              if (endOrTerminate === "shutdown") {
                socket.end();
              }
            }
            socket = await promise;
            socket.write("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
            socket.end();

            const response = await fetchPromise;
            expect(response.status).toBe(200);
          });
        }
      });
    }
  });

  it("--fetch-preconnect works", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    using listener = Bun.listen({
      port: 0,
      hostname: "localhost",
      socket: {
        open(socket) {
          socket.write("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
          socket.end();
          resolve();
        },
        data() {},
        close() {},
      },
    });

    // Do --fetch-preconnect, but don't actually send a request.
    await using proc = Bun.spawn({
      cmd: [bunExe(), `--fetch-preconnect=http://localhost:${listener.port}`, "--eval", "await Bun.stdin.text()"],
      stdio: ["pipe", "inherit", "inherit"],
      env: bunEnv,
    });

    await promise;
    proc.stdin.end();
    expect(await proc.exited).toBe(0);
  });

  it("--fetch-preconnect accepts a URL without a port", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--fetch-preconnect=http://127.0.0.1", "--eval", "console.log('ok')"],
      env: bunEnv,
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  });

  // Through the flag: leaksan.supp hides what a module's top level allocates.
  it.skipIf(!isASAN)("exiting during the handshake frees the preconnects", async () => {
    let left = 16;
    using listener = Bun.listen({
      port: 0,
      hostname: "127.0.0.1",
      socket: { data: () => void (--left || proc.stdin.end()) },
    });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        ...Array(left).fill(`--fetch-preconnect=https://127.0.0.1:${listener.port}`),
        "--eval",
        "await Bun.stdin.text()",
      ],
      stdin: "pipe",
      env: {
        ...bunEnv,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  // A preconnect that finds a pooled keep-alive socket for its origin used to
  // complete (and free the HTTP-thread request clone) synchronously inside the
  // connect call, whose caller then kept using the freed memory. Only the
  // second and later preconnects to the same origin hit that path, and only
  // ASAN can observe the use-after-free, so this runs in a child process.
  it.skipIf(!isASAN)("repeated fetch.preconnect to the same origin doesn't use freed memory", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const sockets = [];
        const listener = Bun.listen({
          port: 0,
          hostname: "127.0.0.1",
          socket: {
            open(socket) {
              sockets.push(socket);
            },
            data() {},
            close() {},
          },
        });
        const url = \`http://127.0.0.1:\${listener.port}\`;
        // The first preconnect parks a socket in the keep-alive pool; wait for
        // the server to observe its connection before continuing (the park on
        // the client side follows it by microseconds and has no JS signal).
        fetch.preconnect(url);
        const deadline = Date.now() + 5000;
        while (sockets.length === 0 && Date.now() < deadline) await Bun.sleep(5);
        // Later iterations reuse the parked socket; short sleeps keep each
        // preconnect's HTTP-thread turn ahead of the next call.
        for (let i = 0; i < 20; i++) {
          fetch.preconnect(url);
          await Bun.sleep(25);
        }
        listener.stop(true);
        console.log("connections:", sockets.length);
        console.log("OK");`,
      ],
      env: {
        ...bunEnv,
        // symbolize=0 so a sanitizer report aborts the child immediately
        // instead of stalling for minutes in llvm-symbolizer; leak checking
        // is irrelevant here and needs symbolized suppressions, so keep it off.
        ASAN_OPTIONS: "symbolize=0:detect_leaks=0:halt_on_error=1:allow_user_segv_handler=1:disable_coredump=0",
      },
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("AddressSanitizer");
    expect(stdout).toContain("OK");
    // Prove the pooled-reuse precondition was exercised: most iterations must
    // have reused the parked socket instead of opening a fresh connection,
    // otherwise this test passes without ever reaching the path it guards.
    const connections = Number(/connections: (\d+)/.exec(stdout)?.[1]);
    expect(connections).toBeGreaterThanOrEqual(1);
    expect(connections).toBeLessThan(10);
    expect(exitCode).toBe(0);
  });

  // Companion to the test above that runs on every build: each preconnect
  // holds one of BUN_CONFIG_MAX_HTTP_REQUESTS slots until its completion is
  // dispatched, so if the pooled-reuse path ever drops that dispatch, the
  // preconnect loop pins all 4 slots and the final fetch can never start.
  it("pooled preconnects release their request slots", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const sockets = [];
        const listener = Bun.listen({
          port: 0,
          hostname: "127.0.0.1",
          socket: {
            open(socket) {
              sockets.push(socket);
            },
            data(socket) {
              socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok");
            },
            close() {},
          },
        });
        const url = \`http://127.0.0.1:\${listener.port}\`;
        fetch.preconnect(url);
        const deadline = Date.now() + 5000;
        while (sockets.length === 0 && Date.now() < deadline) await Bun.sleep(5);
        for (let i = 0; i < 20; i++) {
          fetch.preconnect(url);
          await Bun.sleep(25);
        }
        const preconnectConnections = sockets.length;
        const response = await fetch(url);
        console.log("connections:", preconnectConnections);
        console.log("status:", response.status);
        listener.stop(true);`,
      ],
      env: { ...bunEnv, BUN_CONFIG_MAX_HTTP_REQUESTS: "4" },
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("AddressSanitizer");
    expect(stdout).toContain("status: 200");
    // Same precondition proof as the test above: the loop must have reused
    // the parked socket, or the deferred-dispatch path was never exercised.
    const connections = Number(/connections: (\d+)/.exec(stdout)?.[1]);
    expect(connections).toBeGreaterThanOrEqual(1);
    expect(connections).toBeLessThan(10);
    expect(exitCode).toBe(0);
  });

  // The URL parser drops a default port, so all four reach the port check without one.
  it.each(["http://127.0.0.1", "http://127.0.0.1:80", "https://127.0.0.1", "https://127.0.0.1:443"])(
    "fetch.preconnect accepts %s",
    url => {
      expect(fetch.preconnect(url)).toBeUndefined();
    },
  );

  // fetch() signs an s3:// URL into a request to the S3 endpoint. A preconnect would dial the bucket name.
  it.each(["s3://bucket/key", "s3://bucket:9000/key"])("fetch.preconnect rejects %s", url => {
    expect(() => fetch.preconnect(url)).toThrow("URL must be HTTP or HTTPS");
  });

  it("fetch.preconnect validates the URL", async () => {
    expect(() => fetch.preconnect("http://localhost:0")).toThrow();
    expect(() => fetch.preconnect("")).toThrow();
    expect(() => fetch.preconnect(" ")).toThrow();
    expect(() => fetch.preconnect("unix:///tmp/foo")).toThrow();
    expect(() => fetch.preconnect("http://:0")).toThrow();
  });
});

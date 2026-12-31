import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isASAN, isGlibc, isWindows, tempDir, tls } from "harness";
import { basename, delimiter, dirname, join } from "node:path";

// LeakSanitizer takes what a live VM owns for leaked.
const withoutLeakCheck = { ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":") };

const env = {
  ...Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !/_proxy$/i.test(name))),
  NODE_NO_WARNINGS: "1",
  TEST_BUN: bunExe(),
  TEST_TLS: JSON.stringify(tls),
};

const fixture = join(import.meta.dir, "io-fixture.ts");
const success = (result: unknown) => ({ stdout: JSON.stringify(result) + "\n", stderr: "", exitCode: 0 });
const perThread = <T>(result: (index: number) => T) => [0, 1, 2, 3].map(result);

describe.concurrent.each(["from source", "compiled"])("I/O on threads, %s", mode => {
  let command = [bunExe(), "--useJSThreads", fixture];

  if (mode === "compiled") {
    let dir: ReturnType<typeof tempDir>;
    afterAll(() => dir[Symbol.dispose]());
    beforeAll(async () => {
      dir = tempDir("threads-io-compiled", {});
      command = [join(String(dir), isWindows ? "io.exe" : "io")];
      const cmd = [bunExe(), "compile", fixture, "--outfile", command[0]];
      await using proc = Bun.spawn({ cmd, env: bunEnv, stdout: "ignore", stderr: "pipe" });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    }, 120_000);
  }

  function spawn(scenario: string, options?: object) {
    return Bun.spawn({
      cmd: [...command, scenario],
      env,
      stdin: "pipe",
      stderr: "pipe",
      ...options,
    });
  }

  async function run(scenario: string, options?: object) {
    using dir = tempDir("threads-io", {});
    await using proc = spawn(scenario, { cwd: String(dir), ...options });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  async function expectResult(scenario: string, result: unknown) {
    expect(await run(scenario)).toEqual(success(result));
  }

  async function runWithChannel(scenario: string, serialization = "json", options?: object) {
    const messages: unknown[] = [];
    const { promise: disconnected, resolve: onDisconnect } = Promise.withResolvers();
    const ipc = (it: unknown) => messages.push(it);
    const result = await run(scenario, { serialization, ipc, onDisconnect, ...options });
    await disconnected;
    return { messages, ...result };
  }

  test.each(
    Object.entries({
      "synchronous fs": perThread(i => `${i},xy ${i}xy 3 b,file ${i}/missing`),
      "asynchronous fs": perThread(i => `${i}${i}${i}${i}`),
      "fs.watch": perThread(i => `file${i}`),
      "path changes after it is validated": "whole",
      "readSync into WebAssembly memory": [0, 97, 98, 99, 0, 97, 98, 0],
      "collects during spawnSync": [7, 7],
      "compression and key derivation": perThread(() => "true,true,true,true,fdbabe1c"),
      "fetch": perThread(i => `${i}0,${i}1,${i}2`),
      "location of another thread's server": perThread(() => "http://127.0.0.1:PORT/ 127.0.0.1 PORT"),
      "a server on each thread, over shared state": [perThread(() => "true"), 40],
      "handler that another thread resumes": [true, "elsewhere", "thrown true store"],
      "handler that races with the thread that settles it": 100,
      "WebSocket": perThread(String),
      "TCP and UDP": perThread(i => `${i}${i}`),
      "node:http": perThread(String),
      "handles of another thread": [Array(4).fill("ConcurrentAccessError"), "still open"],
      "spawn and shell": perThread(i => `${i}\n0f${i}\n`),
      "dns": perThread(i => `127.0.0.1 10.0.0.${i}`),
      "TLS defaults": ["refused refused", "trusted trusted", "refused refused", "trusted trusted", "refused refused"],
      "proxy variables": ["direct direct", "proxied proxied", "direct direct"],
      "settings that a joined thread has changed": "proxied",
      "children get the proxy variables that another thread has changed": ["a", "none", "b"],
      "TLS over a duplex of another thread": "ConcurrentAccessError",
      "CSRF secret": perThread(() => true),
      "Postgres": [3, 3, 3, 3, 3],
    }),
  )("%s", expectResult);

  // These block on a FIFO.
  test.skipIf(isWindows).each(
    Object.entries({
      "buffer is transferred during readSync": [0, 0, 0],
      "collects during readFileSync": "abc",
    }),
  )("%s", expectResult);

  // In each of these callbacks, a thread joins another that calls fetch().
  const whole = { "more chunks": "whole", "the last chunk": "whole", "a flood": "whole" };
  const streamed = { ...whole, "a chunk for each call, one in each turn of the event loop": "whole" };
  describe.each(
    Object.entries({
      "the first pull": { ...whole, "a reset": "ECONNRESET", "an abort": "AbortError", "a redirect": "control" },
      "the first pull after checkServerIdentity": { "the last chunk": "whole" },
      "a microtask of the first pull": { ...whole, "a chunk and a reset": "ECONNRESET", "an abort": "AbortError" },
      "a handler of the body": { ...streamed, "a chunk and a reset": "0,1,ECONNRESET", "an abort": "0,AbortError" },
      "a handler of an S3 download": { ...streamed, "a reset": "0,ConnectionClosed" },
      "checkServerIdentity": {
        "the last chunk": "UnexpectedData",
        "a reset": "ECONNRESET",
        "a reset and a refusal": "RangeError",
        "a reset in a getter of the result": "ERR_INVALID_RETURN_VALUE",
        "an abort": "AbortError",
      },
    }),
  )("other requests go on during %s", (place, outcomes) => {
    test.each(Object.entries(outcomes))("with %s", (event, outcome) =>
      expectResult(`${event} during ${place}`, [outcome, outcome]),
    );

    test("with the last chunk, on one native thread", async () => {
      const options = { env: { ...env, BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" } };
      const outcome = outcomes["the last chunk"];
      expect(await run(`the last chunk during ${place}`, options)).toEqual(success([outcome, outcome]));
    });

    test("until the thread is terminated", async () => {
      const options = { env: { ...env, BUN_DESTRUCT_VM_ON_EXIT: "1" } };
      expect(await run(`the thread is terminated during ${place}`, options)).toEqual(success("exiting"));
    });
  });

  test.each(["an", "a half-closed"])("a flood waits for a handler of %s upgraded connection", kind =>
    expectResult(`a flood during a handler of ${kind} upgraded connection`, ["whole", "whole"]),
  );

  test("a body that is not read yet counts towards the next collection", async () => {
    const options = { env: { ...env, ...withoutLeakCheck, BUN_JSC_useGC: "0" } };
    expect(await run("unread body", options)).toEqual(success([true, "<p id=0><p id=1><p id=2><p id=3>"]));
  });

  const envWithoutMode = { ...env, NODE_ENV: undefined, BUN_ENV: undefined };

  test("a thread's server is in production by default", async () => {
    expect(await run("development mode", { env: envWithoutMode })).toEqual(success([false, false]));
  });

  if (mode === "from source") {
    test.each([
      [{}, [], true],
      [{ NODE_ENV: "production" }, [], false],
      [{ BUN_ENV: "production" }, [], false],
      [{}, ['--define=process.env.NODE_ENV="production"'], false],
    ])("under --hot a thread's server has the mode of the main thread with %j %j", async (variables, flags, it) => {
      const cmd = [bunExe(), "--hot", ...flags, ...command.slice(1), "development mode"];
      // On Windows, --hot warns about a file outside the working directory.
      const options = { cmd, cwd: import.meta.dir, env: { ...envWithoutMode, ...variables } };
      expect(await run("development mode", options)).toEqual(success([it, it]));
    });

    test.each(["the body", "an S3 download"])("between the lines of the REPL, the chunks of %s go on", async what => {
      using home = tempDir("threads-io-repl", {});
      const scenario = "download() for the REPL";
      const lines = [
        `process.argv[2] = "${scenario}"; await import(${JSON.stringify(fixture)}); 0`,
        `download("a handler of ${what}")`,
        ...Array(5).fill("0"),
        `console.log("got", ids.join()); process.exit(0)`,
      ];
      const options = {
        cmd: [bunExe(), "--useJSThreads", "repl"],
        env: { ...env, ...withoutLeakCheck, HOME: String(home), USERPROFILE: String(home) },
        stdin: Buffer.from(lines.join("\n") + "\n"),
      };
      const { stdout, ...rest } = await run(scenario, options);
      expect({ ids: stdout.match(/got ([\d,]+)/)?.[1], ...rest }).toEqual({ ids: "0,1,2", stderr: "", exitCode: 0 });
    });

    test("under --hot downloads go on after an uncaught error", async () => {
      const scenario = "downloads after an uncaught error";
      const options = {
        cmd: [bunExe(), "--hot", ...command.slice(1), scenario],
        cwd: import.meta.dir,
        env: { ...env, ...withoutLeakCheck },
      };
      const stderr = expect.stringContaining("uncaught");
      expect(await run(scenario, options)).toEqual({ stdout: "whole\nwhole\n", stderr, exitCode: 0 });
    });
  }

  test("a writer that another thread collects is flushed, then closed", () =>
    expectResult("dropped writers", { lost: [], open: [] }));

  // On Windows a write that is in flight keeps its writer until the event loop runs.
  test.skipIf(isWindows)("a drained writer is closed when it is collected on a thread that never yields", () =>
    expectResult("dropped writers of a thread that never yields", { lost: [], open: [] }),
  );

  test("a server stops though a thread that never yields has collected the promise of its last request", async () => {
    const onOneNativeThread = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const result = await run("dropped requests of a thread that never yields", {
      env: { ...env, ...onOneNativeThread },
    });
    expect(result).toEqual(success(Array(4).fill("AbortError")));
  });

  test.skipIf(isWindows)("collected writers of a pipe are flushed in order", () =>
    expectResult("dropped writers of a pipe", "0123456789"),
  );

  test("an error in the handler of a thread's server does not end the process", async () => {
    expect(await run("error in the handler of a thread's server")).toEqual({
      ...success([500, "still serving"]),
      stderr: expect.stringContaining("error: not handled"),
    });
  });

  test("Bun.Transpiler does not bring back the proxy variables that the process started with", async () => {
    const options = { env: { ...env, no_proxy: "*" } };
    const result = await run("Bun.Transpiler after the proxy variables have changed", options);
    expect(result).toEqual(success(["proxied", "proxied"]));
  });

  test("spawn keeps its PATH while the environment changes", async () => {
    const rest = Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() !== "PATH"));
    // Little else has this size, so if it is freed, a blob takes its place.
    const PATH = (dirname(bunExe()) + delimiter + process.env.PATH).padEnd(20_000, delimiter);
    const options = { env: { ...rest, PATH, TEST_COMMAND: basename(bunExe()) } };
    expect(await run("spawn while the environment changes", options)).toEqual(success([0, 0, 0]));
  });

  test.each(["json", "advanced"])("process.send with %s serialization", async serialization => {
    expect(await runWithChannel("process.send", serialization)).toEqual({
      messages: [{ connected: true }, "after join", "with callback", "last"],
      ...success([null, "ConcurrentAccessError", false, false]),
    });
  });

  test("the callback of process.send runs on the main thread", async () => {
    expect(await runWithChannel("callback of process.send")).toEqual({ messages: ["sent"], ...success(0) });
  });

  test("process.channel.unref lets the process end", async () => {
    const result = await runWithChannel("process.channel.unref");
    expect(result).toEqual({ messages: [], stdout: "", stderr: "", exitCode: 0 });
  });

  test("process.send is the last thing that the process does", async () => {
    const result = await runWithChannel("process.send is the last thing that the process does");
    expect(result).toEqual({ messages: ["last"], stdout: "", stderr: "", exitCode: 0 });
  });

  describe.each(["0", "1"])("BUN_DESTRUCT_VM_ON_EXIT=%s", BUN_DESTRUCT_VM_ON_EXIT => {
    test.each([
      ["process.send, then the main thread exits", ["last"]],
      ["process.send, then the sender exits", ["last"]],
      ["process.send while the main thread exits", expect.arrayContaining(["more"])],
    ])("%s", async (scenario, messages) => {
      const result = await runWithChannel(scenario, "json", {
        env: { ...env, BUN_DESTRUCT_VM_ON_EXIT, ...(BUN_DESTRUCT_VM_ON_EXIT === "0" && withoutLeakCheck) },
      });
      expect(result).toEqual({ messages, stdout: "", stderr: "", exitCode: 0 });
    });
  });

  test("Bun.redis has a connection for each thread", async () => {
    using server = Bun.listen<string>({
      hostname: "127.0.0.1",
      port: 0,
      data: "",
      socket: {
        data(socket, data) {
          socket.data = (socket.data + data).replace(/\*2\r\n\$\d\r\n(\w+)\r\n(.*\r\n.*\r\n)/g, (_, name, argument) => {
            socket.write(name === "HELLO" ? "%1\r\n+proto\r\n:3\r\n" : argument);
            return "";
          });
        },
      },
    });
    const result = await run("Redis", { env: { ...env, REDIS_URL: `redis://127.0.0.1:${server.port}` } });
    expect(result).toEqual(success(["first,second,main,0,1,2,3", 1, "ConcurrentAccessError"]));
  });

  test("collects during calls that do not end", async () => {
    // Destroying the VM would wait for them.
    const options = { env: { ...env, BUN_DESTRUCT_VM_ON_EXIT: undefined, ...withoutLeakCheck } };
    expect(await run("collects during calls that do not end", options)).toEqual(success(true));
  });

  test("collects during prompt", async () => {
    await using proc = spawn("collects during prompt");
    await proc.stderr.getReader().read();
    proc.stdin.write("answer\n");
    await proc.stdin.end();
    expect((await proc.stdout.text()).trim()).toBe('"answer"');
    expect(await proc.exited).toBe(0);
  });

  test("alert, confirm and prompt show one question at a time", async () => {
    const answers = new Map([
      ["A [y/N] ", "y"],
      ["B [Enter] ", ""],
      ["C [y/N] ", "n"],
      ["D ", "d"],
      ["E [d] ", "e"],
    ]);
    await using proc = spawn("one question at a time");
    const stderr = proc.stderr.text();
    let shown = "";
    let isReady = false;
    for await (const text of proc.stdout.pipeThrough(new TextDecoderStream())) {
      shown += text;
      isReady ||= shown.includes("ready\n");
      shown = shown.replace("ready\n", "");
      const isPartial = answers.keys().some(question => question !== shown && question.startsWith(shown));
      if (!isReady || isPartial || !answers.size) continue;
      expect([...answers.keys()]).toContain(shown);
      proc.stdin.write(answers.get(shown) + "\n");
      await proc.stdin.flush();
      answers.delete(shown);
      shown = "";
    }
    expect({ stdout: shown, stderr: await stderr, exitCode: await proc.exited }).toEqual(
      success([true, null, false, "e"]),
    );
  });

  // Only a question that has waited for another one also waits for queued output. Nothing is ever queued on Windows.
  test.skipIf(isWindows).each([
    ["a question behind a long write", "", "y\ny\n", "...Q [y/N] [true,true]\n"],
    ["a question ahead of a long write", "y\n", "y\n", "...Q [y/N] ...[true,true]\n"],
  ])("%s", async (scenario, answersBefore, answersAfter, expected) => {
    await using proc = spawn(scenario, { lazy: true });
    proc.stdin.write(answersBefore);
    await proc.stdin.flush();
    let output: Promise<string> | undefined;
    let stderr = "";
    for await (const text of proc.stderr.pipeThrough(new TextDecoderStream())) {
      stderr += text;
      if (!stderr.endsWith("queued\n")) continue;
      output = proc.stdout.text();
      proc.stdin.write(answersAfter);
      await proc.stdin.end();
    }
    const withoutFirstQuestion = (await output)?.replace("Q [y/N] ", "").replace(/\.+/g, "...");
    expect({ stdout: withoutFirstQuestion, stderr, exitCode: await proc.exited }).toEqual({
      stdout: expected,
      stderr: "queued\n",
      exitCode: 0,
    });
  });

  test("console messages do not interleave", async () => {
    const { stdout, ...rest } = await run("console lines");
    const messages = stdout.replace(/(\d)\1{4999}/g, "<$1>").replace(/\s/g, "");
    expect(messages.split(/(?<=\])/).sort()).toEqual(perThread(i => Array(25).fill(`${i}<${i}>["<${i}>"]`)).flat());
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
  });

  test("console counters, timers and groups are the realm's", async () => {
    expect(await run("console state")).toEqual({
      stdout: "c: 1\nc: 2\n  indented\nc: 3\n",
      stderr: expect.stringMatching(/^\[[\d.]+m?s\] t 1\n\[[\d.]+m?s\] t\n$/),
      exitCode: 0,
    });
  });

  test("formatting a message can wait for a thread that prints", async () => {
    expect(await run("console waits for a thread that prints")).toEqual({
      stdout: "inner\nouter end\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

test.concurrent.each(
  Object.entries({
    "a Worker": `await new Promise((onmessage, onerror) => Object.assign(new Worker("./worker.js"), { onmessage, onerror })).then(it => it.data)`,
    "a ShadowRealm": `new ShadowRealm().evaluate("process.env.HTTP_PROXY")`,
    "Bun.build()": `await (await Bun.build({ entrypoints: ["./worker.js"], env: "inline" })).outputs[0].text()`,
    "auto-install": `require("from-registry")`,
  }),
)("%s gets the proxy variables that a joined thread has changed", async (_, expression) => {
  const serve = (fetch: (request: Request) => Response) => Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
  using registry = serve(() => new Response(null, { status: 404 }));
  const manifest = { name: "from-registry", version: "1.0.0", dist: { tarball: `${registry.url}package.tgz` } };
  using proxy = serve(({ url }) =>
    url.endsWith(".tgz")
      ? new Response(tarball)
      : Response.json({ name: manifest.name, "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": manifest } }),
  );
  const files = {
    "package/package.json": JSON.stringify(manifest),
    "package/index.js": `module.exports = "${proxy.url}";`,
  };
  const tarball: Uint8Array<ArrayBuffer> = Bun.gzipSync(await new Bun.Archive(files).bytes());
  using dir = tempDir("threads-proxy", {
    "worker.js": `postMessage(process.env.HTTP_PROXY);`,
    "index.js": `new Thread(() => (process.env.HTTP_PROXY = "${proxy.url}")).join(); console.log(${expression});`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "--install=fallback", "index.js"],
    env: { ...env, BUN_CONFIG_REGISTRY: registry.url.href, BUN_INSTALL_CACHE_DIR: join(String(dir), "cache") },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: expect.stringContaining(proxy.url.href),
    stderr: "",
    exitCode: 0,
  });
});

test("a TLS upgrade on another thread does not let pskCallback run for buffered data", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "tls-upgrade-fixture.mjs")],
    env,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ alone: "alpn", first: "alpn", second: "alpn" }),
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("a connection made with the handle of a closed one reports its reset", async () => {
  const code = /* js */ `
    const net = require("node:net");
    new Thread(async () => {
      const server = net.createServer(socket => socket.once("data", () => socket.resetAndDestroy()));
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      function connect(previous) {
        return new Promise(resolve => {
          const socket = new net.Socket();
          if (previous) socket._handle = previous;
          let handle;
          socket.on("connect", () => {
            handle = socket._handle;
            socket.write("hello");
          });
          socket.on("error", error => console.log(error.code));
          socket.on("close", () => resolve(handle));
          socket.connect(server.address().port, "127.0.0.1");
        });
      }
      await connect(await connect());
      server.close();
    });
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "--useJSThreads", "-e", code], env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ECONNRESET\nECONNRESET\n", stderr: "", exitCode: 0 });
});

// No library can replace memset() where it is part of the executable, as in a static one or with ASAN.
const canPreload = isGlibc && !isASAN && Bun.which("cc");

test.concurrent.skipIf(!canPreload)("collects while the copy of a password is wiped", async () => {
  const size = 100_003;
  using dir = tempDir("threads-wipe", {
    "shim.c": /* c */ `
      #include <unistd.h>
      static _Atomic int wiping;
      int isWiping(void) { return wiping; }
      void *memset(void *destination, int byte, size_t size) {
        volatile char *to = destination;
        if (size == ${size} && !byte && *to == 'p') {
          wiping = 1;
          for (;;) pause();
        }
        while (size--) *to++ = byte;
        return destination;
      }`,
  });
  const shim = compileFixture(join(String(dir), "shim.c"), { flags: ["-fno-builtin"] });
  const code = /* js */ `
    import { dlopen } from "bun:ffi";
    import { pbkdf2Sync } from "node:crypto";
    const { isWiping } = dlopen(${JSON.stringify(shim)}, { isWiping: { returns: "int" } }).symbols;
    new Thread(pbkdf2Sync, Buffer.alloc(${size}, "p"), "", 1, 8, "sha256")
      .asyncJoin()
      .then(() => (console.log("not wiped"), process.exit(1)));
    for (const deadline = Date.now() + 20_000; !isWiping(); await Bun.sleep(1))
      if (Date.now() > deadline) throw new Error("the wipe has not begun");
    const refs = Array.from({ length: 100 }, () => new WeakRef({}));
    await new Promise(setImmediate);
    // It gives up on a thread that does not stop.
    Bun.gc(true);
    console.log(refs.some(ref => !ref.deref()) ? "collected" : "gave up");
    process.exit(0);
  `;
  const LD_PRELOAD = [shim, bunEnv.LD_PRELOAD].filter(Boolean).join(":");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "-e", code],
    // Destroying the VM would wait for the thread.
    env: { ...env, LD_PRELOAD, BUN_DESTRUCT_VM_ON_EXIT: undefined },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "collected\n", stderr: "", exitCode: 0 });
});

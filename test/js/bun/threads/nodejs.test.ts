import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isLinux, isWindows, tempDir, tls } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compiled, interpreted } from "./schedules";

const fixture = join(import.meta.dir, "nodejs-fixture.cjs");
const cases = Array.from(readFileSync(fixture, "utf8").matchAll(/^  async "(.+)"\(\) \{/gm), ([, name]) => name);
const silent = { stdout: "", stderr: "", exitCode: 0 };

async function run(cmd: string[], files: Record<string, string> = {}) {
  using dir = tempDir("threads-nodejs", files);
  await using proc = Bun.spawn({
    cmd,
    env: { ...bunEnv, TLS_OPTIONS: JSON.stringify(tls), DATABASE_URL: ":memory:", BUN_EXE: bunExe() },
    cwd: String(dir),
    stdin: Buffer.from("input"),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// With threads, flagOfField() repeats by hand what matchKnownFields() decides. This program adds twice each header that either names.
function repeatedHeaders(directory: string) {
  const text = readFileSync(join(import.meta.dir, "../../../../src/js", directory, "_http_incoming.ts"), "utf8");
  const names = ["matchKnownFields", "flagOfField"].flatMap(name => {
    const [body] = text.match(new RegExp(`^function ${name}\\(.*?^}`, "ms"))!;
    const names = Array.from(body.matchAll(/"([\w-]+)"/g), ([, name]) => name);
    expect(names).toContain("set-cookie");
    return names;
  });
  return `
    import { IncomingMessage } from "node:http";
    for (const name of ${JSON.stringify([...new Set(names), "X-Unknown"])}) {
      const message = new IncomingMessage(), headers = {};
      for (const value of "ab") message._addHeaderLine(name, value, headers);
      console.log(name, JSON.stringify(headers));
    }`;
}

async function expectAllOfFullStdout(cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe", lazy: true });
  const stderr = proc.stderr.getReader();
  expect(Buffer.from((await stderr.read()).value!).toString()).toBe("queued");
  const [stdout, rest, exitCode] = await Promise.all([proc.stdout.bytes(), stderr.read(), proc.exited]);
  expect({ length: stdout.length, stderr: Buffer.from(rest.value ?? []).toString(), exitCode }).toEqual({
    length: 8_000_000,
    stderr: "",
    exitCode: 0,
  });
}

function testCases(command: () => string[]) {
  test.concurrent.each(cases.filter(name => !/stdout|stderr|^open stdin/.test(name)))("%s", async name => {
    expect(await run([...command(), name])).toEqual(silent);
  });

  test.concurrent.each(cases.filter(name => name.startsWith("open stdin")))("%s", async name => {
    await using proc = Bun.spawn({ cmd: [...command(), name], env: bunEnv, stdin: "pipe", stderr: "pipe" });
    try {
      await proc.stdin.write("x");
      await proc.stdin.flush();
    } catch (error) {
      // A case that does not wait for the input can have exited already.
      expect(error).toMatchObject({ code: "EPIPE" });
    }
    expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual(["", "", 0]);
  });

  test.concurrent("a thread's web stream writes to stdout while the main thread is blocked", async () => {
    expect(await run([...command(), "writes to stdout through a web stream"])).toEqual({
      ...silent,
      stdout: "b" + Buffer.alloc(100_000, "a"),
    });
  });

  test.concurrent("stdout outlives the thread that made it", async () => {
    expect(await run([...command(), "stdout outlives the thread that made it"])).toEqual({
      ...silent,
      stdout: "abcde",
    });
  });

  test.concurrent("a thread can pipe to a stream whose write() works on any thread", async () => {
    expect(await run([...command(), "pipes to stdout through streams of the main thread"])).toEqual({
      ...silent,
      stdout: "abcdefg",
    });
  });

  test.concurrent.each(["calls", "uncaughtException", "exit"])("a refused Console warns once: %s", async where => {
    expect(await run([...command(), "a Console whose stream refuses a thread warns on stderr", where])).toEqual({
      ...silent,
      stderr: "Warning: A Console dropped a message because its stream belongs to another thread\n",
    });
  });

  // On Windows a write to a pipe is synchronous, also without threads.
  test.concurrent.skipIf(isWindows).each([
    ["socket", 'exec "$@"'],
    ["pipe", '"$@" | cat'],
  ])("a write to a full %s is queued", async (_, script) => {
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", script, "sh", ...command(), "writes to a full stdout"],
      env: bunEnv,
      stderr: "pipe",
      lazy: true,
    });
    const stderr = proc.stderr.getReader();
    expect(Buffer.from((await stderr.read()).value!).toString()).toBe("queued");
    const [stdout, rest, exitCode] = await Promise.all([proc.stdout.text(), stderr.read(), proc.exited]);
    expect(Buffer.from(rest.value ?? []).toString()).toBe("");
    const lines = stdout.split("\n");
    for (const id of "012") {
      const long = Buffer.alloc(2_000_000, id).toString();
      expect(lines.filter(line => line[0] === id).map(line => (line === long ? "long" : line.slice(0, 20)))).toEqual([
        "long",
        ...Array(99).fill(id),
      ]);
    }
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(isWindows).each(["pipe", "generator", "legacy", "duplex"])(
    "what waits for stdout to drain goes on in its own thread: %s",
    kind => expectAllOfFullStdout([...command(), "pipes into a full stdout", kind]),
  );

  test.concurrent.skipIf(isWindows)("a 'drain' listener runs while the thread that added it is blocked", () =>
    expectAllOfFullStdout([...command(), "a queue for stdout goes on from the listener of a blocked main thread"]),
  );

  // It needs a shell for a pipe whose reader has gone.
  test.concurrent
    .skipIf(isWindows)
    .each(["exits from finished() of a blocked main thread", "is handled by once() although a Thread has a pipe"])(
    "EPIPE %s",
    async kind => {
      const script = '{ "$@"; echo " $?" >&2; } | true';
      expect(await run(["sh", "-c", script, "sh", ...command(), "writes to a stdout that is closed", kind])).toEqual({
        ...silent,
        stderr: "EPIPE 0\n",
      });
    },
  );

  test.concurrent.each(["stdout", "stderr"] as const)("no write to %s is lost or torn", async name => {
    const result = await run([...command(), `writes to ${name}`]);
    expect(result[name === "stdout" ? "stderr" : "stdout"]).toBe("");
    const lines = result[name].split("\n");
    for (const id of "0123") {
      const long = Buffer.alloc(300_000, id).toString();
      expect(lines.filter(line => line[0] === id).map(line => (line === long ? "long" : line.slice(0, 20)))).toEqual([
        ...Array(4).fill("long"),
        ...Array.from({ length: 200 }, (_, i) => `${id}:${i}`),
        `${id}:end`,
      ]);
    }
    expect(result.exitCode).toBe(0);
  });
}

describe.each([
  ["from source", interpreted],
  ["compiled", compiled],
])("another thread's calls leave the owner's objects as they were, %s", (_, prepare) => {
  const command = prepare("nodejs-owners-fixture.cjs");
  const source = readFileSync(join(import.meta.dir, "nodejs-owners-fixture.cjs"), "utf8");
  const scenes = Array.from(source.matchAll(/^  async (\w+)\(\) \{/gm), ([, name]) => name);

  describe.each(["the main thread", "a Thread"])("owned by %s", owner => {
    test.concurrent.each(scenes)("%s", async scene => {
      expect(await run([...command(), scene, owner])).toEqual({ ...silent, stdout: "finished\n" });
    });
  });
});

describe("bun --useJSThreads", () => {
  testCases(() => [bunExe(), "--useJSThreads", fixture]);

  async function expectWritersToFail(declaration: string, output: string, code: string) {
    const program = `
      async function write() {
        try {
          ${declaration} writer = require("node:stream/iter").fromWritable(process.stdout, { backpressure: "block" });
          for (;;) await writer.write("a");
        } catch (error) { return error.code; }
      }
      console.error(await new Thread(write).asyncJoin(), await new Thread(write).asyncJoin());`;
    const bun = [bunExe(), "--useJSThreads", "--experimental-stream-iter", "--no-warnings", "-e", program];
    const result = await run(["sh", "-c", `{ "$@"; echo $? >&2; } ${output}`, "sh", ...bun]);
    expect(result).toEqual({ ...silent, stderr: `${code} ${code}\n0\n` });
  }

  test.concurrent.skipIf(isWindows).each(["const", "await using"])(
    "each Thread's Writer of stdout hears of a closed pipe, with %s",
    declaration => expectWritersToFail(declaration, "| true", "EPIPE"),
  );

  test.concurrent.skipIf(!isLinux)("each Thread's Writer of stdout hears of a full disk", () =>
    expectWritersToFail("await using", "> /dev/full", "ENOSPC"),
  );

  test.concurrent.each(["answer(error)", "setImmediate(answer, error)"])(
    "a deadlock is reported after a Thread's lookup has called %s",
    async call => {
      const code = `
      const error = new Error("unknown"), lookup = (host, options, answer) => ${call};
      new Thread(async () => {
        await new Promise(resolve => require("node:net").connect({ host: "a.test", port: 1, lookup }).on("error", resolve));
        await new Promise(resolve => (globalThis.resolve = resolve));
      }).join();`;
      const result = await run([bunExe(), "--useJSThreads", "-e", code]);
      expect(result).toMatchObject({ stderr: expect.stringContaining("Deadlock"), exitCode: 1 });
    },
  );

  test.concurrent("a thread is the first to load node:worker_threads, and a thread of its Worker prints", async () => {
    const files = {
      "main.js": `
        new Thread(() => {
          const { Worker, isMainThread, threadId } = require("node:worker_threads");
          console.log(isMainThread, threadId);
          new Worker("./worker.js");
        });`,
      "worker.js": `
        console.log("before");
        new Thread(() => {
          console.log("joined");
          process.stdout.write(new TextEncoder().encode("bytes\\n"), () => console.log("callback"));
        }).join();
        console.log("after");
        new Thread(() => console.log("not joined"));`,
    };
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual({
      ...silent,
      stdout: "true 0\nbefore\njoined\nbytes\ncallback\nafter\nnot joined\n",
    });
  });

  // A compiled program cannot replace Promise.withResolvers.
  test.concurrent.each([
    ["event", 'using _ = setInterval(() => fs.appendFileSync("watched/file", "a"), 1); await queued.promise;', "file"],
    ["abort", "controller.abort();", "AbortError"],
    ["return()", "changes.return();", "done"],
  ])("a thread that is about to wait for another thread's watcher gets its %s", async (_, meanwhile, result) => {
    const source = `
      const fs = require("node:fs");
      const [arrived, queued] = [Promise.withResolvers(), Promise.withResolvers()];
      const gate = { isOpen: false };
      fs.mkdirSync("watched");
      const ignore = name => name !== "file" || gate.isOpen || (queued.resolve(), false);
      const controller = new AbortController();
      const changes = fs.promises.watch("watched", { ignore, signal: controller.signal })[Symbol.asyncIterator]();
      // next() calls this between finding no event and waiting for one.
      const { withResolvers } = Promise;
      Promise.withResolvers = function () {
        arrived.resolve();
        Atomics.wait(gate, "isOpen", false);
        return withResolvers.call(this);
      };
      const next = new Thread(() => changes.next()).asyncJoin();
      await arrived.promise;
      Promise.withResolvers = withResolvers;
      { ${meanwhile} }
      await new Promise(setImmediate);
      Atomics.store(gate, "isOpen", true);
      Atomics.notify(gate, "isOpen");
      console.log(await next.then(({ done, value }) => (done ? "done" : value.filename), error => error.name));
      changes.return();`;
    expect(await run([bunExe(), "--useJSThreads", "main.mjs"], { "main.mjs": source })).toEqual({
      ...silent,
      stdout: result + "\n",
    });
  });

  test.concurrent("a thread's Writable.toWeb() writes to the stdout that its Worker has filled", async () => {
    const files = {
      "main.js": `new (require("node:worker_threads").Worker)("./worker.js");`,
      "worker.js": `
        process.stdout.write(Buffer.alloc(process.stdout.writableHighWaterMark, " "));
        new Thread(() => void require("node:stream").Writable.toWeb(process.stdout).getWriter().write("a")).join();`,
    };
    const result = await run([bunExe(), "--useJSThreads", "main.js"], files);
    expect({ ...result, stdout: result.stdout.trim() }).toEqual({ ...silent, stdout: "a" });
  });

  test.concurrent.skipIf(isWindows)("each thread has its own Writer for stdout", () => {
    const flags = ["--useJSThreads", "--experimental-stream-iter", "--no-warnings"];
    const name = "each thread writes to a full stdout with its own Writer";
    return expectAllOfFullStdout([bunExe(), ...flags, fixture, name]);
  });

  test.concurrent.each(["stdout", "stderr"])("a thread writes to the %s of its blocked Worker", async name => {
    const files = {
      "main.js": `new (require("node:worker_threads").Worker)("./worker.js");`,
      "worker.js": `
        process.${name}.write(Buffer.alloc(100_000, "a"));
        new Thread(() => require("node:stream").Writable.toWeb(process.${name}).getWriter().write("b")).join();
        new Thread(() => require("node:stream/promises").pipeline(["c"], process.${name}, { end: false })).join();
        process.${name}.write(String(new Thread(() => process.${name}.writableLength).join()));`,
    };
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual({
      ...silent,
      [name]: Buffer.alloc(100_000, "a") + "bc0",
    });
  });

  test.concurrent("a thread can pipe to the stdout of its Worker", async () => {
    const files = {
      "main.js": `new (require("node:worker_threads").Worker)("./worker.js");`,
      "worker.js": `
        const { Readable, promises: { pipeline } } = require("node:stream");
        new Thread(async () => {
          await pipeline(Readable.from(["a"]), process.stdout, { end: false });
          Readable.from(["b"]).pipe(process.stdout);
        });`,
    };
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual({
      ...silent,
      stdout: "ab",
    });
  });

  test.concurrent("--trace-env prints a read while another thread is printing one", async () => {
    const files = {
      "main.js": `
        Error.prepareStackTrace = () => {
          process.env.KEY_NESTED;
          if (Thread.current.id === 0) new Thread(() => process.env.KEY_OF_THREAD).join();
          return "";
        };
        process.env.KEY_OF_MAIN;`,
    };
    const { stderr, exitCode } = await run(
      [bunExe(), "--useJSThreads", "--trace-env", "--trace-env-js-stack", "main.js"],
      files,
    );
    expect(stderr.match(/KEY_\w+/g)).toEqual(["KEY_OF_THREAD", "KEY_OF_MAIN"]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("--trace-env-js-stack prints the same frames with threads", async () => {
    const files = {
      "main.js": `
        function read(depth) { return [depth ? read(depth - 1) : process.env.KEY]; }
        async function inner() { await 0; read(20); }
        async function outer() { await inner(); }
        async function withLimits() {
          for (const value of [10, 0, 2, Infinity]) {
            Error.stackTraceLimit = value;
            await outer();
          }
        }
        function check() {
          const { Error } = globalThis;
          globalThis.Error = function () { return new Error(); };
          Error.stackTraceLimit = 10;
          Error.prepareStackTrace = error => (console.log(Error.stackTraceLimit), error.stack);
          read(20);
        }
        withLimits().then(() => globalThis.Thread && new Thread(check).join());`,
    };
    const [plain, threaded] = await Promise.all(
      [[], ["--useJSThreads"]].map(async flags => {
        const { stderr, ...rest } = await run(
          [bunExe(), ...flags, "--trace-env", "--trace-env-js-stack", "main.js"],
          files,
        );
        const traces = stderr.split("[--trace-env] ").filter(trace => trace.startsWith('get "KEY"'));
        return { ...rest, traces: traces.map(trace => trace.replace(/\(.*main\.js/g, "(").match(/ at .*/g) ?? []) };
      }),
    );
    const counts = threaded.traces.map(frames => frames.filter(frame => frame.startsWith(" at read ")).length);
    expect(counts).toEqual([11, 1, 3, 21, 11]);
    expect(plain).toEqual({ traces: threaded.traces.slice(0, 4), stdout: "", exitCode: 0 });
    expect(threaded).toMatchObject({ stdout: "10\n", exitCode: 0 });
  });

  test.concurrent.each(["main.cjs", "main.mjs"])("a late first tick of %s waits for the microtasks", async name => {
    const source = `
      new Thread(() => process.nextTick(() => {})).join();
      const { Readable } = require("node:stream");
      await new Promise(setImmediate);
      const open = async () => new Readable().destroy(new Error("x"));
      (await open()).on("error", () => console.log("handled"));`;
    const files = { "main.cjs": `(async () => { ${source} })();`, "main.mjs": source };
    expect(await run([bunExe(), "--useJSThreads", name], files)).toEqual({ ...silent, stdout: "handled\n" });
  });

  test.concurrent("a Proxy of an emitter is asked the same as without threads", async () => {
    const files = {
      "main.js": `
        const traced = name => (...args) => (console.log(name, String(args[1])), Reflect[name](...args));
        const emitter = new Proxy(new (require("node:events"))(), { get: traced("get"), set: traced("set") });
        const a = () => {}, b = () => {};
        for (const heard of [[], ["newListener", "removeListener"]]) {
          for (const type of heard) emitter.on(type, a);
          emitter.on("x", a).prependListener("x", b).once("y", a).emit("y");
          emitter.off("x", a).off("x", a).off("x", b).on("x", a).on("y", a).removeAllListeners("x").removeAllListeners();
        }`,
    };
    const without = await run([bunExe(), "main.js"], files);
    expect(without).toEqual({ ...silent, stdout: expect.stringContaining("get _events") });
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual(without);
  });

  test.concurrent("a repeated HTTP header is combined as without threads", async () => {
    const files = { "main.js": repeatedHeaders("node") };
    const without = await run([bunExe(), "main.js"], files);
    expect(without).toEqual({ ...silent, stdout: expect.stringContaining('Cookie {"cookie":"a; b"}') });
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual(without);
  });

  // A debug build has one text of each module.
  test.concurrent.skipIf(isDebug)("without threads a built-in module has none of their code", async () => {
    const source = `console.log(String(/checkOwner/.test(require("node:stream").Readable.prototype.push)))`;
    expect(await run([bunExe(), "-e", source])).toEqual({ ...silent, stdout: "false\n" });
    expect(await run([bunExe(), "--useJSThreads", "-e", source])).toEqual({ ...silent, stdout: "true\n" });
  });

  test.concurrent.skipIf(isWindows)("queued output waits for the event loop of its only writer", async () => {
    const source = `
      const fs = require("node:fs");
      process.stdout.write(Buffer.alloc(4_000_000, "q"));
      fs.writeSync(2, "queued");
      fs.writeSync(1, "<");
      fs.readSync(0, Buffer.alloc(1));
      fs.writeSync(1, ">");`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "-e", source],
      env: bunEnv,
      stdin: "pipe",
      stderr: "pipe",
      lazy: true,
    });
    expect(Buffer.from((await proc.stderr.getReader().read()).value!).toString()).toBe("queued");
    let stdout = "";
    for await (const chunk of proc.stdout) {
      stdout += Buffer.from(chunk).toString();
      if (chunk.includes("<".charCodeAt(0))) proc.stdin.end();
    }
    expect([stdout.replace(/q+/g, "q"), stdout.length, await proc.exited]).toEqual(["q<>q", 4_000_002, 0]);
  });

  test.concurrent.skipIf(isWindows).each([
    ["has ended", "", "close"],
    ["ends without a turn", "postMessage(0); require('node:fs').readSync(0, Buffer.alloc(1));", "message"],
  ])("queued output does not wait for a Worker that %s", async (_, beforeExit, event) => {
    const source = `
      const fs = require("node:fs");
      const code = "process.stdout.write(Buffer.alloc(4_000_000, 'abcdefg')); ${beforeExit} process.exit()";
      await require("node:events").once(new Worker(URL.createObjectURL(new Blob([code]))), "${event}");
      setInterval(() => {}, 1e6);
      fs.writeSync(2, "queued");`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "-e", source],
      env: bunEnv,
      stdin: "pipe",
      stderr: "pipe",
      lazy: true,
    });
    expect(Buffer.from((await proc.stderr.getReader().read()).value!).toString()).toBe("queued");
    let stdout = "";
    for await (const chunk of proc.stdout) {
      if (!stdout) proc.stdin.end();
      if ((stdout += Buffer.from(chunk).toString()).length >= 4_000_000) break;
    }
    expect([stdout.replaceAll("abcdefg", ""), stdout.length]).toEqual(["abcd", 4_000_000]);
  });

  test.concurrent("a refused unref() of stdin leaves its reader alive", async () => {
    const source = `
      process.stdin.on("data", data => console.log(String(data)));
      new Thread(() => require("node:assert").throws(() => process.stdin.unref(), ConcurrentAccessError)).join();
      process.stdin.resume();
      process.on("beforeExit", () => console.log("ended:", process.stdin.readableEnded));
      setImmediate(() => console.error("ready"));`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "-e", source],
      env: bunEnv,
      stdin: "pipe",
      stderr: "pipe",
    });
    expect(Buffer.from((await proc.stderr.getReader().read()).value!).toString()).toBe("ready\n");
    proc.stdin.write("input");
    await proc.stdin.end();
    expect([await proc.stdout.text(), await proc.exited]).toEqual(["input\nended: true\n", 0]);
  });

  test.concurrent("node:cluster is the main thread's", async () => {
    const files = {
      "main.js": `
        const assert = require("node:assert");
        const refused = call => new Thread(() => assert.throws(call, ConcurrentAccessError)).join();
        if (process.env.NODE_UNIQUE_ID) refused(() => require("node:cluster"));
        const cluster = require("node:cluster");
        if (cluster.isPrimary) {
          refused(() => cluster.fork());
          cluster.fork().on("exit", code => console.log("exit", String(code)));
        } else {
          for (const name of ["node:net", "node:http"]) {
            new Thread(async () => {
              const listen = async options => {
                const server = require(name).createServer().listen(options);
                await require("node:events").once(server, "listening");
                server.close();
              };
              await assert.rejects(listen({ port: 0 }), ConcurrentAccessError);
              await listen({ port: 0, exclusive: true });
              console.log(name);
            }).join().then(() => {});
          }
          cluster.worker.disconnect();
        }`,
    };
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual({
      ...silent,
      stdout: "node:net\nnode:http\nexit 0\n",
    });
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-nodejs", {});
    executable = join(String(dir), isWindows ? "nodejs.exe" : "nodejs");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 240_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable]);

  /** For the paths that a module only takes where the compiler knows the members of its classes. */
  async function compileAndRun(source: string) {
    using dir = tempDir("threads-nodejs", { "main.mjs": source });
    const outfile = join(String(dir), isWindows ? "main.exe" : "main");
    expect(await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", outfile])).toMatchObject({
      exitCode: 0,
    });
    return await run([outfile]);
  }

  test("a `for await` that another thread resumes goes on reading its Readable", async () => {
    const source = `
      import { createReadStream } from "node:fs";
      import { Readable } from "node:stream";
      const rows = new Readable({ objectMode: true, read() {} });
      for (const row of [1, 2, null]) rows.push(row);
      async function consume(stream) {
        let count = 0;
        for await (const _ of stream) {
          if (++count === 1) await new Promise(resolve => setImmediate(() => new Thread(resolve)));
        }
        return count;
      }
      const streams = [rows, createReadStream(process.execPath, { highWaterMark: 1, end: 9 })];
      Promise.all(streams.map(consume)).then(results => console.log(results.join()));`;
    expect(await compileAndRun(source)).toEqual({ ...silent, stdout: "2,10\n" });
  }, 240_000);

  test("a repeated HTTP header is combined as without threads", async () => {
    const source = repeatedHeaders("ahead-of-time/node");
    const without = await run([bunExe(), "main.js"], { "main.js": source });
    expect(without).toEqual({ ...silent, stdout: expect.stringContaining('Cookie {"cookie":"a; b"}') });
    expect(await compileAndRun(`${source} new Thread(() => {}).join();`)).toEqual(without);
  }, 240_000);

  test("the short paths of a request without a body refuse other threads", async () => {
    const source = `
      import { createServer } from "node:http";
      const server = createServer((request, response) => {
        new Thread(() => {
          try {
            request.url === "/dump" ? request._dump() : request._read(1);
          } catch (error) {
            console.log(request.url, error.name);
          }
        }).join();
        response.end();
      }).listen(0, "127.0.0.1", async () => {
        for (const path of ["/dump", "/read"]) await fetch("http://127.0.0.1:" + server.address().port + path);
        server.close();
      });`;
    expect(await compileAndRun(source)).toEqual({
      ...silent,
      stdout: "/dump ConcurrentAccessError\n/read ConcurrentAccessError\n",
    });
  }, 240_000);
});

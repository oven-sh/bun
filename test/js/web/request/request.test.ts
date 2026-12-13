import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import fs from "node:fs";
import net from "node:net";
import { join } from "node:path";

test("undefined args don't throw", () => {
  const request = new Request("https://example.com/", {
    body: undefined,
    "credentials": undefined,
    "redirect": undefined,
    "method": undefined,
    "mode": undefined,
  });

  expect(request.method).toBe("GET");
});

test("request can receive undefined signal", async () => {
  const request = new Request("http://example.com/", {
    method: "POST",
    headers: {
      "Content-Type": "text/bun;charset=utf-8",
    },
    body: "bun",
    signal: undefined,
  });
  expect(request.method).toBe("POST");
  // @ts-ignore
  const clone = new Request(request);
  expect(clone.method).toBe("POST");
  expect(clone.headers.get("content-type")).toBe("text/bun;charset=utf-8");
  expect(await request.text()).toBe("bun");
  expect(await clone.text()).toBe("bun");
});

test("request can receive null signal", async () => {
  const request = new Request("http://example.com/", {
    method: "POST",
    headers: {
      "Content-Type": "text/bun;charset=utf-8",
    },
    body: "bun",
    signal: null,
  });
  expect(request.method).toBe("POST");
  // @ts-ignore
  const clone = new Request(request);
  expect(clone.method).toBe("POST");
  expect(clone.headers.get("content-type")).toBe("text/bun;charset=utf-8");
  expect(await request.text()).toBe("bun");
  expect(await clone.text()).toBe("bun");
});

test("clone() does not lock original body when body was accessed before clone", async () => {
  const readableStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("Hello, world!"));
      controller.close();
    },
  });

  const request = new Request("http://example.com", { method: "POST", body: readableStream });

  // Access body before clone (this triggers the bug in the unfixed version)
  const bodyBeforeClone = request.body;
  expect(bodyBeforeClone?.locked).toBe(false);

  const cloned = request.clone();

  // Both should be unlocked after clone
  expect(request.body?.locked).toBe(false);
  expect(cloned.body?.locked).toBe(false);

  // Both should be readable
  const [originalText, clonedText] = await Promise.all([request.text(), cloned.text()]);

  expect(originalText).toBe("Hello, world!");
  expect(clonedText).toBe("Hello, world!");
});

test.each([
  ["no arguments", [], "expected non-empty string or object, got undefined"],
  ["undefined", [undefined], "expected non-empty string or object, got undefined"],
  ["null", [null], "expected non-empty string or object, got null"],
  ["a number", [5], "expected non-empty string or object, got number"],
  ["a boolean", [true], "expected non-empty string or object, got boolean"],
  ["a symbol", [Symbol()], "expected non-empty string or object"],
  ["an empty string", [""], "url is required."],
  ["an object without a url", [{}], "url is required."],
])("new Request() throws a TypeError for %s", (_, args, message) => {
  let error: unknown;
  try {
    // @ts-expect-error
    new Request(...args);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(TypeError);
  expect((error as TypeError).message).toBe(`Failed to construct 'Request': ${message}`);
});

// https://github.com/oven-sh/bun/issues/42497
describe("a method outside the method table", () => {
  test.each([
    ["LIST", "LIST"],
    ["custom", "custom"],
    ["PatCh", "PatCh"],
    ["Put", "PUT"],
    ["pOsT", "POST"],
    ["patch", "PATCH"],
    ["GET POST", "GET"],
    [false, "GET"],
  ])("new Request(url, { method: %j }).method is %j", (method, expected) => {
    expect(new Request("http://h.example/", { method } as RequestInit).method).toBe(expected);
  });

  test("survives clone(), new Request(request) and Bun.inspect()", async () => {
    const request = new Request("http://h.example/", { method: "LIST", body: "a" });
    expect(request.clone().method).toBe("LIST");
    expect(new Request(request.clone()).method).toBe("LIST");
    expect(new Request(request.clone(), { headers: { "x-k": "1" } }).method).toBe("LIST");
    expect(new Request(request.clone(), { method: "BREW" }).method).toBe("BREW");
    expect(new Request(request.clone(), { method: "PUT" }).method).toBe("PUT");
    expect(Bun.inspect(request)).toContain('method: "LIST"');
    expect(await request.text()).toBe("a");
  });
});

describe("RequestInit signal presence", () => {
  // Fetch spec step 27: "If init['signal'] exists, then set signal to it."
  // A present `signal: null` must replace (detach from) the input Request's signal.
  test("new Request(request, { signal: null }) detaches from input's signal", () => {
    const ctl = new AbortController();
    const orig = new Request("http://example.com/", { signal: ctl.signal });
    const bare = new Request(orig, { signal: null });
    expect(bare.signal).not.toBe(ctl.signal);
    ctl.abort(new Error("orig aborted"));
    expect(bare.signal.aborted).toBe(false);
  });

  test("new Request(request, { signal: undefined }) inherits input's signal", () => {
    const ctl = new AbortController();
    const orig = new Request("http://example.com/", { signal: ctl.signal });
    const derived = new Request(orig, { signal: undefined });
    ctl.abort(new Error("orig aborted"));
    expect(derived.signal.aborted).toBe(true);
  });

  test("new Request(request, {}) inherits input's signal", () => {
    const ctl = new AbortController();
    const orig = new Request("http://example.com/", { signal: ctl.signal });
    const derived = new Request(orig, {});
    ctl.abort(new Error("orig aborted"));
    expect(derived.signal.aborted).toBe(true);
  });

  test.each(["", {}, 0, false, true])("signal: %p throws TypeError", signal => {
    expect(() => new Request("http://example.com/", { signal } as any)).toThrow(TypeError);
  });

  test.each([null, undefined])("signal: %p does not throw", signal => {
    expect(() => new Request("http://example.com/", { signal } as any)).not.toThrow();
  });

  async function withServer(fn: (url: string) => Promise<void>) {
    const srv = net.createServer(s => {
      s.on("error", () => {});
      s.on("data", () => s.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"));
    });
    try {
      await new Promise<void>(r => srv.listen(0, "127.0.0.1", () => r()));
      await fn(`http://127.0.0.1:${(srv.address() as net.AddressInfo).port}/`);
    } finally {
      srv.close();
    }
  }

  test("fetch(new Request(request, { signal: null })) is not aborted by input's controller", async () => {
    await withServer(async url => {
      const ctl = new AbortController();
      const orig = new Request(url, { signal: ctl.signal });
      const bare = new Request(orig, { signal: null });
      ctl.abort(new Error("orig aborted"));
      const res = await fetch(bare);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });
  });

  test("fetch(request, { signal: null }) detaches from request's pre-aborted signal", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      const res = await fetch(pre, { signal: null });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });
  });

  test("fetch(request, { signal: undefined }) inherits request's signal", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      const result = await fetch(pre, { signal: undefined }).then(
        r => ({ ok: true, status: r.status }),
        e => ({ ok: false, message: String(e) }),
      );
      expect(result).toEqual({ ok: false, message: "Error: pre" });
    });
  });

  test("fetch(request, { signal: other }) overrides request's signal", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      const other = new AbortController();
      const res = await fetch(pre, { signal: other.signal });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });
  });

  test("fetch(request, { signal: <invalid> }) rejects with TypeError", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      await expect(fetch(pre, { signal: {} as any })).rejects.toThrow(TypeError);
      await expect(fetch(url, { signal: "" as any })).rejects.toThrow(TypeError);
    });
  });
});

// https://fetch.spec.whatwg.org/#dom-request and https://fetch.spec.whatwg.org/#dom-request-clone
// A Request has a signal of its own. The signal it was made with, or that of the Request it is a copy of, aborts it.
describe("Request signal", () => {
  const url = "http://localhost/";
  class SubRequest extends Request {}
  // The ways to make a Request that `signal` aborts. A child process runs their text too.
  const producers: Record<string, (signal: AbortSignal) => Request> = {
    "new Request(url, { signal })": signal => new Request(url, { signal }),
    "new Request({ url, signal })": signal => new Request({ url, signal } as any),
    "new SubRequest(url, { signal })": signal => new SubRequest(url, { signal }),
    "new Request(request)": signal => new Request(new Request(url, { signal })),
    "new Request(request, init)": signal => new Request(new Request(url, { signal }), { method: "POST" }),
    "new Request(url, request)": signal => new Request(url, new Request(url, { signal })),
    "new Request(subRequest)": signal => new Request(new SubRequest(url, { signal })),
    "request.clone()": signal => new Request(url, { signal }).clone(),
  };

  describe.each(Object.entries(producers))("%s", (_, make) => {
    test("is not the signal it was made with, which aborts it", () => {
      const controller = new AbortController();
      const source = Object.assign(controller.signal, { tag: "source" });
      const request = make(source);
      const signal = request.signal;
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal).not.toBe(source);
      expect(request.signal).toBe(signal);
      expect({ tag: (signal as any).tag, aborted: signal.aborted }).toEqual({ tag: undefined, aborted: false });

      const order: string[] = [];
      source.addEventListener("abort", () => order.push("source"));
      signal.addEventListener("abort", () => order.push("request"));
      const reason = new Error("stop");
      controller.abort(reason);
      expect({ aborted: signal.aborted, order }).toEqual({ aborted: true, order: ["source", "request"] });
      expect(signal.reason).toBe(reason);
    });

    test("is aborted from the start if the signal it was made with is", () => {
      const reason = new Error("stop");
      const signal = make(AbortSignal.abort(reason)).signal;
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe(reason);

      const source = AbortSignal.abort();
      expect(make(source).signal.reason).toBe(source.reason);
    });
  });

  test("has its own listeners and handler", () => {
    const controller = new AbortController();
    const request = new Request(url, { signal: controller.signal });
    const calls: string[] = [];
    controller.signal.onabort = () => calls.push("source");
    request.signal.onabort = null;
    request.signal.dispatchEvent(new Event("abort"));
    expect(calls).toEqual([]);
    controller.abort();
    expect(calls).toEqual(["source"]);
  });

  // https://dom.spec.whatwg.org/#abortsignal-signal-abort: the steps of a dependent signal run after the listeners
  // of its source. fetch(url, init) has no Request: it follows `init.signal`, and is told before those listeners.
  test("tells fetch(request) after the listeners of the signal that aborts it", async () => {
    await using server = net.createServer(socket => void socket.on("error", () => {}).resume());
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const to = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`;
    async function order(start: (init: RequestInit) => Promise<Response>) {
      const controller = new AbortController();
      const order: string[] = [];
      controller.signal.addEventListener("abort", () => order.push("listener"));
      const sending = Promise.withResolvers<void>();
      const body = new ReadableStream({
        pull(stream) {
          stream.enqueue(new Uint8Array(1));
          sending.resolve();
          return new Promise<void>(() => {});
        },
        cancel: () => void order.push("fetch"),
      });
      const init = { method: "POST", signal: controller.signal, body, duplex: "half" } as RequestInit;
      const failed = start(init).then(
        () => "resolved",
        error => error.name,
      );
      await sending.promise;
      controller.abort();
      return { order, failed: await failed };
    }
    expect(await order(init => fetch(new Request(to, init)))).toEqual({
      order: ["listener", "fetch"],
      failed: "AbortError",
    });
    expect(await order(init => fetch(to, init))).toEqual({ order: ["fetch", "listener"], failed: "AbortError" });
  });

  // The members that are read after `signal` run script.
  test("has the reason of a signal that only `init` made", () => {
    const messages = Array.from({ length: 20 }, (_, index) => {
      const init = {
        get signal() {
          return AbortSignal.abort(new Error("stop " + index));
        },
        get method() {
          Bun.gc(true);
          return "POST";
        },
      };
      return new Request(url, init).signal.reason?.message;
    });
    expect(messages).toEqual(Array.from({ length: 20 }, (_, index) => "stop " + index));
  });

  // The read asks for the reason when it ends. Nothing but the read has the Request's signal then.
  // Windows has no mkfifo.
  test.skipIf(isWindows)("gives node:fs the reason of the timeout that aborted it", async () => {
    using dir = tempDir("request-signal-timeout", {});
    const fifo = join(String(dir), "fifo");
    mkfifo(fifo);
    const read = (() => {
      const request = new Request(url, { signal: AbortSignal.timeout(1) });
      return fs.promises.readFile(fifo, { signal: request.clone().signal });
    })();
    const failed = read.then(
      () => "resolved",
      error => error.cause?.name,
    );
    await new Promise(resolve => AbortSignal.timeout(20).addEventListener("abort", resolve));
    Bun.gc(true);
    await new Promise(resolve => setImmediate(resolve));
    Bun.gc(true);
    // A writer that is a reader too: its open does not wait, and its write does not fail if the read has ended.
    const writer = fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    fs.writeSync(writer, "x");
    fs.closeSync(writer);
    expect(await failed).toBe("TimeoutError");
  });

  // No timer fires while spawnSync waits: it reads the deadline of what aborts the signal.
  test.each([
    ["a Request", () => new Request(url, { signal: AbortSignal.timeout(10) }).signal],
    ["a copy", () => new Request(url, { signal: AbortSignal.timeout(10) }).clone().signal],
  ])("gives Bun.spawnSync the timeout that aborts it: %s", (_, signal) => {
    const start = performance.now();
    const { signalCode } = Bun.spawnSync({
      cmd: [bunExe(), "--eval", "await Bun.sleep(3000)"],
      env: bunEnv,
      signal: signal(),
    });
    expect(signalCode).toBe("SIGTERM");
    expect(performance.now() - start).toBeLessThan(2000);
  });

  test("is another signal in a copy, whether `signal` was read before the copy or not", () => {
    const controller = new AbortController();
    for (const original of [new Request(url, { signal: controller.signal }), new Request(url)]) {
      const before = original.clone();
      const signal = original.signal;
      const after = original.clone();
      expect(before.signal).not.toBe(signal);
      expect(after.signal).not.toBe(signal);
      expect(after.signal).not.toBe(before.signal);
    }
  });

  // Runs `script` in a process of its own, which prints one JSON value.
  async function run(script: string, env: Record<string, string> = {}) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          import { estimateShallowMemoryUsageOf, heapStats } from "bun:jsc";
          const url = ${JSON.stringify(url)};
          const turn = () => new Promise(resolve => setImmediate(resolve));
          const count = name => heapStats().objectTypeCounts[name] ?? 0;
          async function collect() {
            for (let i = 0; i < 4; i++) {
              Bun.gc(true);
              await turn();
            }
          }
          ${script}
        `,
      ],
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return JSON.parse(stdout);
  }

  // The controller is gone when the Request is read, and so is the object of the signal it was made with.
  test.concurrent("is the same, with the reason of its abort, after a collection", async () => {
    const kept = await run(`
      class SubRequest extends Request {}
      const producers = { ${Object.entries(producers).map(([name, make]) => `${JSON.stringify(name)}: ${make}`)} };
      const kept = {};
      for (const [name, make] of Object.entries(producers)) {
        const requests = Array.from({ length: 20 }, (_, index) => {
          const controller = new AbortController();
          controller.signal.tag = "source";
          const request = make(controller.signal);
          controller.abort(new Error("stop " + index));
          return request;
        });
        await collect();
        const rejections = await Promise.all(requests.map(it => fetch(it).then(() => "resolved", error => error)));
        kept[name] = requests.filter(({ signal }, index) => {
          const { tag, aborted, reason } = signal;
          return tag === undefined && aborted && reason?.message === "stop " + index && rejections[index] === reason;
        }).length;
      }
      console.log(JSON.stringify(kept));
    `);
    expect(kept).toEqual(Object.fromEntries(Object.keys(producers).map(name => [name, 20])));
  });

  test.concurrent("calls its listeners when only the controller is left", async () => {
    const calls = await run(`
      const controllers = [];
      let calls = 0;
      (() => {
        for (let i = 0; i < 20; i++) {
          const controller = new AbortController();
          controllers.push(controller);
          const request = new Request(url, { signal: controller.signal });
          request.signal.addEventListener("abort", () => calls++);
          request.clone().signal.onabort = () => calls++;
        }
      })();
      await collect();
      for (const controller of controllers) controller.abort();
      console.log(calls);
    `);
    expect(calls).toBe(40);
  });

  test.concurrent("is collected once its last listener is removed, though its controller is left", async () => {
    const left = await run(`
      const controller = new AbortController();
      await collect();
      const before = count("AbortSignal");
      (() => {
        for (let i = 0; i < 200; i++) {
          const listener = () => {};
          const request = new Request(url, { signal: controller.signal });
          request.signal.addEventListener("abort", listener);
          request.signal.removeEventListener("abort", listener);
          const copy = request.clone();
          copy.signal.onabort = listener;
          copy.signal.onabort = null;
        }
      })();
      await collect();
      console.log(count("AbortSignal") - before);
    `);
    expect(left).toBeLessThan(20);
  });

  test.concurrent("is let go by every signal that could abort it, once one of them did", async () => {
    const result = await run(`
      const first = new AbortController();
      const second = new AbortController();
      await collect();
      const before = count("AbortSignal");
      let calls = 0;
      (() => {
        for (let i = 0; i < 100; i++) {
          const request = new Request(url, { signal: AbortSignal.any([first.signal, second.signal]) });
          request.signal.addEventListener("abort", () => calls++);
        }
      })();
      await collect();
      const kept = count("AbortSignal") - before;
      second.abort();
      await collect();
      console.log(JSON.stringify({ calls, kept: kept >= 100, left: count("AbortSignal") - before < 20 }));
    `);
    expect(result).toEqual({ calls: 100, kept: true, left: true });
  });

  test.concurrent("leaves nothing on a signal that outlives it", async () => {
    const grew = await run(`
      const controller = new AbortController();
      const request = new Request(url, { signal: controller.signal });
      const before = estimateShallowMemoryUsageOf(controller.signal);
      (() => {
        for (let i = 0; i < 5_000; i++) new Request(url, { signal: controller.signal }).clone();
      })();
      await collect();
      console.log(estimateShallowMemoryUsageOf(controller.signal) - before);
    `);
    // Each Request that is still on it takes 16 bytes.
    expect(grew).toBeLessThan(16 * 1024);
  });

  // The getter of a subclass is called, and makes the signal of a Request that was given none. Nothing aborts it.
  test.concurrent("is not made for a copy of a Request subclass that was given no signal", async () => {
    const result = await run(`
      class SubRequest extends Request {}
      const given = new SubRequest(url);
      const signal = given.signal;
      await collect();
      const before = count("AbortSignal");
      const copies = [];
      for (let i = 0; i < 100; i++) {
        copies.push(new Request(given), new SubRequest(given, { method: "POST" }), new Request(url, given));
      }
      const made = count("AbortSignal") - before;
      const own = new Set(copies.map(it => it.signal));
      console.log(JSON.stringify({
        made,
        own: own.size,
        given: own.has(signal),
        aborted: [...own].filter(it => it.aborted).length,
        grew: estimateShallowMemoryUsageOf(signal) - estimateShallowMemoryUsageOf(new Request(url).signal),
      }));
    `);
    expect(result).toEqual({ made: 0, own: 300, given: false, aborted: 0, grew: 0 });
  });

  // With BUN_JSC_slowPathAllocsBetweenGCs a collection runs inside the steps that make the signal and inside those
  // that abort it. A debug or ASAN build takes longer for that than a test has.
  const cannotStress = isDebug || isASAN;

  test.skipIf(cannotStress).each(["2", "3"])(
    "is made and aborted with a collection every %s allocations",
    async period => {
      const result = await run(
        `
      let calls = 0;
      let reasons = 0;
      for (let i = 0; i < 100; i++) {
        const controller = new AbortController();
        const request = new Request(url, { signal: controller.signal });
        const copy = i % 2 ? request.clone() : new Request(request);
        copy.signal.addEventListener("abort", () => calls++);
        (() => new Request(url, { signal: controller.signal }).signal.addEventListener("abort", () => calls++))();
        controller.abort(new Error("stop " + i));
        if (request.signal.reason?.message === "stop " + i && copy.signal.reason === request.signal.reason) reasons++;
      }
      console.log(JSON.stringify({ calls, reasons }));
    `,
        { BUN_JSC_slowPathAllocsBetweenGCs: period },
      );
      expect(result).toEqual({ calls: 200, reasons: 100 });
    },
  );

  // A getter of `init` makes the timeout, so only the Request's signal keeps it, from before its own object is made.
  test.skipIf(cannotStress)("times out with a timeout that only a getter of `init` made", async () => {
    const timedOut = await run(
      `
      const requests = [];
      for (let i = 0; i < 200; i++) {
        requests.push(new Request(url, { get signal() { return AbortSignal.timeout(100); } }));
      }
      await new Promise(resolve => AbortSignal.timeout(600).addEventListener("abort", resolve));
      console.log(requests.filter(it => it.signal.reason?.name === "TimeoutError").length);
    `,
      { BUN_JSC_slowPathAllocsBetweenGCs: "1" },
    );
    expect(timedOut).toBe(200);
  });

  test("follows the signal of `init`, not that of the Request it copies", () => {
    const [input, init] = [new AbortController(), new AbortController()];
    const request = new Request(new Request(url, { signal: input.signal }), { signal: init.signal });
    input.abort();
    expect(request.signal.aborted).toBe(false);
    init.abort();
    expect(request.signal.aborted).toBe(true);
  });

  // The server takes the connection and never answers.
  test.concurrent("aborts the fetch of a Request that was collected", async () => {
    const result = await run(`
      import { createServer } from "node:net";
      const server = createServer(() => {}).listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const to = "http://127.0.0.1:" + server.address().port + "/";
      const controller = new AbortController();
      await collect();
      const before = count("Request");
      const pending = (() => {
        const timeout = AbortSignal.timeout(3_600_000);
        const requests = [
          new Request(to, { signal: controller.signal }),
          new Request(to, { signal: controller.signal }).clone(),
          new Request(new Request(to, { signal: AbortSignal.any([timeout, controller.signal]) })),
        ];
        return requests.map(it => fetch(it).then(() => "resolved", error => error.message));
      })();
      await collect();
      const left = count("Request") - before;
      controller.abort(new Error("stop"));
      console.log(JSON.stringify({ left, outcomes: await Promise.all(pending) }));
      process.exit();
    `);
    expect(result).toEqual({ left: 0, outcomes: ["stop", "stop", "stop"] });
  });

  // The maker of a Request owns its signal, as it owns a signal of AbortSignal.any().
  test.concurrent("belongs to the Bun.ModuleGraph that made the Request", async () => {
    const calls = await run(`
      const graph = new Bun.ModuleGraph();
      const controller = new AbortController();
      const calls = [];
      const made = {
        host: new Request(url, { signal: controller.signal }),
        graph: graph.run(() => new Request(url, { signal: controller.signal })),
        copy: graph.run(() => new Request(url, { signal: controller.signal })).clone(),
      };
      for (const [name, request] of Object.entries(made)) request.signal.addEventListener("abort", () => calls.push(name));
      graph.dispose();
      await turn();
      controller.abort();
      console.log(JSON.stringify(calls));
    `);
    expect(calls).toEqual(["host", "copy"]);
  });

  // The server makes the handler's Request, so its signal is the server's, whatever called server.fetch().
  test.concurrent("of the Request that server.fetch() makes belongs to the server", async () => {
    const calls = await run(`
      const graph = new Bun.ModuleGraph();
      const calls = [];
      using server = Bun.serve({
        port: 0,
        fetch(request) {
          request.signal.addEventListener("abort", () => calls.push("handler"));
          return new Response();
        },
      });
      const controller = new AbortController();
      await graph.run(() => server.fetch(new Request(server.url, { signal: controller.signal })));
      graph.dispose();
      await turn();
      controller.abort();
      console.log(JSON.stringify(calls));
    `);
    expect(calls).toEqual(["handler"]);
  });

  test.concurrent("removes the listeners and aborts the pipes it was given to after its Request is gone", async () => {
    const result = await run(`
      const controller = new AbortController();
      const target = new EventTarget();
      const reasons = [];
      let calls = 0;
      (() => {
        for (let i = 0; i < 20; i++) {
          const request = new Request(url, { signal: controller.signal });
          target.addEventListener("x", () => calls++, { signal: request.signal });
          new ReadableStream({ cancel: reason => void reasons.push(reason) })
            .pipeTo(new WritableStream(), { signal: request.clone().signal })
            .catch(() => {});
        }
      })();
      await collect();
      target.dispatchEvent(new Event("x"));
      controller.abort("stop");
      target.dispatchEvent(new Event("x"));
      await turn();
      console.log(JSON.stringify({ calls, canceled: reasons.filter(it => it === "stop").length }));
    `);
    expect(result).toEqual({ calls: 20, canceled: 20 });
  });

  test.concurrent("is collected with its Request and its controller, which a listener reaches", async () => {
    const left = await run(`
      await collect();
      const before = { controllers: count("AbortController"), requests: count("Request"), signals: count("AbortSignal") };
      (() => {
        for (let i = 0; i < 200; i++) {
          const controller = new AbortController();
          const request = new Request(url, { signal: controller.signal });
          request.signal.addEventListener("abort", () => [controller, request]);
          const copy = request.clone();
          copy.signal.onabort = () => copy;
        }
      })();
      await collect();
      console.log(JSON.stringify({
        controllers: count("AbortController") - before.controllers,
        requests: count("Request") - before.requests,
        signals: count("AbortSignal") - before.signals,
      }));
    `);
    expect(left.controllers).toBeLessThan(20);
    expect(left.requests).toBeLessThan(20);
    expect(left.signals).toBeLessThan(20);
  });

  test.concurrent("does not keep the signal of a timeout that only it had", async () => {
    const left = await run(`
      await collect();
      const before = count("AbortSignal");
      (() => {
        for (let i = 0; i < 200; i++) new Request(url, { signal: AbortSignal.timeout(3_600_000) });
      })();
      await collect();
      console.log(count("AbortSignal") - before);
    `);
    expect(left).toBeLessThan(20);
  });

  test.concurrent("calls its listeners for a timeout when nothing else is left", async () => {
    const result = await run(`
      const deadline = 1000;
      const started = performance.now();
      let calls = 0;
      (() => {
        for (let i = 0; i < 20; i++) {
          const request = new Request(url, { signal: AbortSignal.timeout(deadline) });
          request.signal.addEventListener("abort", event => (calls += event.target.reason.name === "TimeoutError"));
        }
      })();
      await collect();
      const collectedBeforeDeadline = performance.now() - started < deadline;
      await new Promise(resolve => AbortSignal.timeout(deadline + 100).addEventListener("abort", resolve));
      console.log(JSON.stringify({ collectedBeforeDeadline, calls }));
    `);
    expect(result).toEqual({ collectedBeforeDeadline: true, calls: 20 });
  });

  // The object of the timeout signal is gone when the listener is added. It is made again, and it stays.
  test.concurrent("calls a listener that is added after the timeout signal was collected", async () => {
    const result = await run(`
      const deadline = 1000;
      const started = performance.now();
      const requests = Array.from({ length: 20 }, () => new Request(url, { signal: AbortSignal.timeout(deadline) }));
      await collect();
      const before = count("AbortSignal");
      let calls = 0;
      for (const request of requests.splice(0)) {
        request.signal.addEventListener("abort", event => (calls += event.target.reason.name === "TimeoutError"));
      }
      const made = count("AbortSignal") - before;
      await collect();
      const addedBeforeDeadline = performance.now() - started < deadline;
      await new Promise(resolve => AbortSignal.timeout(deadline + 100).addEventListener("abort", resolve));
      console.log(JSON.stringify({ addedBeforeDeadline, made, calls }));
    `);
    expect(result).toEqual({ addedBeforeDeadline: true, made: 20, calls: 20 });
  });

  describe("of a copy of a request that Bun.serve received", () => {
    // What the handler saw of the signals of three copies, which the client aborts by going away.
    async function abortedCopies(routes: boolean) {
      const arrived = Promise.withResolvers<void>();
      const seen = Promise.withResolvers<unknown>();
      async function handle(request: Request) {
        const copies = [request.clone(), new Request(request), new Request(request, { method: "POST" })];
        const order: string[] = [];
        // The signal of the request has no JS object until these listen.
        const reasons = copies.map((copy, index) => {
          const { promise, resolve } = Promise.withResolvers<string>();
          copy.signal.addEventListener("abort", () => resolve(copy.signal.reason.name, order.push("copy " + index)));
          return promise;
        });
        request.signal.addEventListener("abort", () => order.push("request"));
        arrived.resolve();
        seen.resolve({
          reasons: await Promise.all(reasons),
          own: copies.map(copy => copy.signal !== request.signal),
          order,
        });
        return new Response();
      }
      await using server = Bun.serve({
        port: 0,
        ...(routes ? { routes: { "/:id": handle } } : { fetch: handle }),
      });
      const client = new AbortController();
      const response = fetch(new URL("/1", server.url), { signal: client.signal }).catch(() => {});
      await arrived.promise;
      client.abort();
      await response;
      return seen.promise;
    }

    test.each([
      ["fetch", false],
      ["a route", true],
    ])("in %s", async (_, routes) => {
      expect(await abortedCopies(routes)).toEqual({
        reasons: ["AbortError", "AbortError", "AbortError"],
        own: [true, true, true],
        order: ["request", "copy 0", "copy 1", "copy 2"],
      });
    });

    test("that server.fetch() made", async () => {
      const seen = Promise.withResolvers<Request>();
      await using server = Bun.serve({
        port: 0,
        fetch(request) {
          seen.resolve(request);
          return new Response();
        },
      });
      const controller = new AbortController();
      const given = new Request(server.url, { signal: controller.signal });
      await server.fetch(given);
      const request = await seen.promise;
      expect(request).not.toBe(given);
      expect(request.signal).not.toBe(given.signal);
      expect(request.signal).not.toBe(controller.signal);
      const reason = new Error("stop");
      controller.abort(reason);
      expect(request.signal.reason).toBe(reason);
    });

    // The request's own signal has no JS object here: nothing read `request.signal`.
    test.concurrent("calls its listener and aborts its pipe after the copy was collected", async () => {
      const seen = await run(`
        const arrived = Promise.withResolvers();
        const gone = Promise.withResolvers();
        const seen = [];
        using server = Bun.serve({
          port: 0,
          fetch(request) {
            request.clone().signal.addEventListener("abort", event => seen.push("listener " + event.target.reason.name));
            new ReadableStream({ cancel: reason => void seen.push("pipe " + reason.name) })
              .pipeTo(new WritableStream(), { signal: new Request(request).signal })
              .catch(() => {});
            arrived.resolve();
            // The body hears that the client is gone, whether the signals do or not.
            return new Response(new ReadableStream({ cancel: () => gone.resolve() }));
          },
        });
        const client = new AbortController();
        fetch(server.url, { signal: client.signal }).catch(() => {});
        await arrived.promise;
        await collect();
        client.abort();
        await gone.promise;
        for (let turns = 0; turns < 50 && seen.length < 2; turns++) await turn();
        console.log(JSON.stringify(seen));
      `);
      expect(seen).toEqual(["listener AbortError", "pipe AbortError"]);
    });

    // The signal of the request has no JS object that keeps the reason of its abort. Each copy gets it again.
    test.concurrent("has the reason of an abort that is over, whenever the copy is made", async () => {
      const names = await run(`
        const arrived = Promise.withResolvers();
        const gone = Promise.withResolvers();
        using server = Bun.serve({
          port: 0,
          fetch(request) {
            arrived.resolve(request);
            return new Response(new ReadableStream({ cancel: () => gone.resolve() }));
          },
        });
        const client = new AbortController();
        fetch(server.url, { signal: client.signal }).catch(() => {});
        const request = await arrived.promise;
        client.abort();
        await gone.promise;
        const names = [];
        for (let i = 0; i < 3; i++) {
          for (let turns = 0; turns < 50 && !request.clone().signal.aborted; turns++) await turn();
          names.push((() => request.clone().signal.reason?.name)());
          await collect();
        }
        console.log(JSON.stringify(names));
      `);
      expect(names).toEqual(["AbortError", "AbortError", "AbortError"]);
    });

    // Nothing holds the Request that the handler makes, and nothing listens: only the fetch has its signal.
    test.concurrent("aborts the fetch of a copy when the client is gone", async () => {
      const result = await run(`
        import { createServer } from "node:net";
        const reached = Promise.withResolvers();
        const closed = Promise.withResolvers();
        const upstream = createServer(socket => {
          socket.on("error", () => {}).on("close", () => closed.resolve("closed")).resume();
          reached.resolve();
        }).listen(0, "127.0.0.1");
        await new Promise(resolve => upstream.once("listening", resolve));
        const to = "http://127.0.0.1:" + upstream.address().port + "/";
        const outcome = Promise.withResolvers();
        using server = Bun.serve({
          port: 0,
          fetch(request) {
            fetch(new Request(to, request)).then(() => outcome.resolve("resolved"), error => outcome.resolve(error.name));
            return new Promise(() => {});
          },
        });
        const client = new AbortController();
        fetch(server.url, { signal: client.signal }).catch(() => {});
        await reached.promise;
        await collect();
        client.abort();
        console.log(JSON.stringify([await outcome.promise, await closed.promise]));
        process.exit();
      `);
      expect(result).toEqual(["AbortError", "closed"]);
    });

    test.concurrent("is collected after the response, with a listener that reaches the request", async () => {
      const left = await run(`
        await collect();
        const before = count("Request");
        using server = Bun.serve({
          port: 0,
          fetch(request) {
            new Request(request).signal.addEventListener("abort", () => request);
            return new Response("ok");
          },
        });
        for (let i = 0; i < 50; i++) await (await fetch(server.url)).text();
        await collect();
        console.log(count("Request") - before);
      `);
      expect(left).toBeLessThan(10);
    });
  });
});

// https://github.com/oven-sh/bun/issues/49395
// Fetch spec, Request constructor: "If init['headers'] exists, then set headers to init['headers']."
// The member exists when it is not undefined. An empty HeadersInit exists.
describe("RequestInit headers presence", () => {
  const input = () => new Request("http://h.example/x", { method: "POST", headers: { "x-a": "1" } });
  const names = (r: Request) => [...r.headers.keys()];
  const emptied = () => {
    const headers = new Headers({ "x-e": "1" });
    headers.delete("x-e");
    return headers;
  };
  class SubRequest extends Request {}

  describe.each([
    ["{}", () => ({})],
    ["[]", () => []],
    ["new Headers()", () => new Headers()],
    ["a Headers emptied with delete()", emptied],
    ["a null-prototype object", () => Object.create(null)],
  ])("headers: %s", (_, makeHeaders) => {
    test.each([
      ["a plain object", (headers: HeadersInit) => ({ headers })],
      ["an object that inherits the member", (headers: HeadersInit) => Object.create({ headers })],
      [
        "a class instance with a getter",
        (headers: HeadersInit) =>
          new (class {
            get headers() {
              return headers;
            }
          })(),
      ],
      ["a Proxy", (headers: HeadersInit) => new Proxy({ headers }, {})],
      ["an array", (headers: HeadersInit) => Object.assign([], { headers })],
      ["a function", (headers: HeadersInit) => Object.assign(function init() {}, { headers })],
    ])("in %s replaces the headers of the input", (_, makeInit) => {
      const derived = new Request(input(), makeInit(makeHeaders()) as RequestInit);
      expect({ method: derived.method, headers: names(derived) }).toEqual({ method: "POST", headers: [] });
    });
  });

  test.each([
    ["a Request with no headers", () => new Request("http://h.example/y")],
    ["a Request subclass with no headers", () => new SubRequest("http://h.example/y")],
    ["a Response with no headers", () => new Response(null)],
    ["a Response with no headers, after a read of its headers", () => (r => (r.headers, r))(new Response(null))],
  ])("%s as init replaces the headers of the input", (_, makeInit) => {
    expect(names(new Request(input(), makeInit() as RequestInit))).toEqual([]);
  });

  test("a Request subclass takes empty headers from init, as constructor and as input", () => {
    expect(names(new SubRequest(input(), { headers: {} }))).toEqual([]);
    expect(names(new Request(new SubRequest(input()), { headers: {} }))).toEqual([]);
    expect(names(new Request(new SubRequest(input())))).toEqual(["x-a"]);
  });

  // Bun accepts a plain object and a Response as `input`.
  test("empty headers in init replace the headers of a non-Request input", () => {
    const object = { url: "http://h.example/x", headers: { "x-a": "1" } } as unknown as Request;
    expect(names(new Request(object, { headers: {} }))).toEqual([]);
    expect(names(new Request(object, {}))).toEqual(["x-a"]);
    const response = () => new Response(null, { headers: { "x-a": "1" } }) as unknown as Request;
    // @ts-expect-error
    expect(names(new Request(response(), { url: "http://h.example/x", headers: {} }))).toEqual([]);
    // @ts-expect-error
    expect(names(new Request(response(), { url: "http://h.example/x" }))).toEqual(["x-a"]);
  });

  test.each([
    ["no init", () => undefined],
    ["{}", () => ({})],
    ["{ method }", () => ({ method: "POST" })],
    ["{ headers: undefined }", () => ({ headers: undefined })],
    ["a Map with a headers entry", () => new Map([["headers", {}]])],
  ])("init with no headers member keeps the headers of the input: %s", (_, makeInit) => {
    const derived = new Request(input(), makeInit() as RequestInit);
    expect({ method: derived.method, headers: [...derived.headers] }).toEqual({
      method: "POST",
      headers: [["x-a", "1"]],
    });
  });

  test("non-empty headers in init replace the headers of the input", () => {
    expect([...new Request(input(), { headers: { "x-b": "2" } }).headers]).toEqual([["x-b", "2"]]);
    expect([...new Request(input(), { headers: new Headers({ "x-b": "2" }) }).headers]).toEqual([["x-b", "2"]]);
  });

  test("headers that are not a HeadersInit throw", () => {
    for (const headers of [null, 0, "", [[]]]) {
      expect(() => new Request(input(), { headers } as unknown as RequestInit)).toThrow(TypeError);
    }
    const init = {
      get headers(): HeadersInit {
        throw new RangeError("from the getter");
      },
    };
    expect(() => new Request(input(), init)).toThrow(new RangeError("from the getter"));
  });

  test("a request with emptied headers stays empty through clone() and a copy", () => {
    const derived = () => new Request(input(), { headers: {} });
    expect(names(derived().clone())).toEqual([]);
    expect(names(new Request(derived()))).toEqual([]);
    expect(names(new Request(derived(), { method: "PUT" }))).toEqual([]);
  });

  test("the new request does not share headers with the input or with init", () => {
    const original = input();
    const headers = new Headers();
    const derived = new Request(original, { headers });
    expect(derived.headers).toBe(derived.headers);
    derived.headers.set("x-d", "1");
    headers.set("x-h", "1");
    expect([names(original), names(derived), [...headers.keys()]]).toEqual([["x-a"], ["x-d"], ["x-h"]]);
  });

  test("fetch() and Bun.serve() do not see the replaced headers", async () => {
    const seen = (req: Request) => ["x-a", "x-forwarded-for"].filter(name => req.headers.has(name));
    using server = Bun.serve({
      port: 0,
      routes: {
        // A route handler gets a BunRequest, not a plain Request.
        "/route": req => Response.json(seen(new Request(req, { headers: {} }))),
      },
      fetch: req =>
        Response.json(new URL(req.url).pathname === "/echo" ? seen(req) : seen(new Request(req, { headers: {} }))),
    });
    const request = (path: string) =>
      new Request(new URL(path, server.url), { headers: { "x-a": "1", "x-forwarded-for": "10.0.0.1" } });

    expect(await (await fetch(request("/echo"))).json()).toEqual(["x-a", "x-forwarded-for"]);
    expect(await (await fetch(new Request(request("/echo"), { headers: {} }))).json()).toEqual([]);
    expect(await (await fetch(request("/handler"))).json()).toEqual([]);
    expect(await (await fetch(request("/route"))).json()).toEqual([]);
  });
});

// `RequestInit` is a WebIDL dictionary: a member is present only when the init object has that
// property (and it is not undefined). An init without a `method` keeps the method of the input.
describe("RequestInit method presence", () => {
  const put = () =>
    new Request("http://h.example/x", { method: "PUT", body: "a", headers: { "x-k": "1" }, redirect: "manual" });

  // The kind of object does not matter, only which properties it has.
  test.each([
    ["Proxy", () => new Proxy({ headers: { "x-o": "3" } }, {})],
    ["array", () => Object.assign([], { headers: { "x-o": "3" } })],
    ["function", () => Object.assign(function init() {}, { headers: { "x-o": "3" } })],
    [
      "class instance",
      () =>
        new (class Init {
          headers = { "x-o": "3" };
        })(),
    ],
    ["null-prototype object", () => Object.assign(Object.create(null), { headers: { "x-o": "3" } })],
  ])("%s init without a method keeps the method of the input", async (_, makeInit) => {
    const r = new Request(put(), makeInit() as RequestInit);
    expect({ method: r.method, redirect: r.redirect, headers: [...r.headers], body: await r.text() }).toEqual({
      method: "PUT",
      redirect: "manual",
      headers: [["x-o", "3"]],
      body: "a",
    });
  });

  test.each([
    ["Headers", () => new Headers({ "x-o": "3" })],
    ["URL", () => new URL("http://other.example/")],
    ["Blob", () => new Blob(["zz"])],
    ["Map", () => new Map([["method", "DELETE"]])],
  ])("%s as init has no RequestInit members at all", async (_, makeInit) => {
    const r = new Request(put(), makeInit() as unknown as RequestInit);
    expect({ method: r.method, url: r.url, xk: r.headers.get("x-k"), body: await r.text() }).toEqual({
      method: "PUT",
      url: "http://h.example/x",
      xk: "1",
      body: "a",
    });
  });

  test("a Response passed as init sets headers and body, not a method", async () => {
    // A Response is not a RequestInit, but it is an object with `headers` and `body`.
    const r = new Request(put(), new Response("b", { headers: { "x-r": "2" } }));
    expect({
      method: r.method,
      url: r.url,
      redirect: r.redirect,
      xr: r.headers.get("x-r"),
      xk: r.headers.get("x-k"),
    }).toEqual({
      method: "PUT",
      url: "http://h.example/x",
      redirect: "manual",
      xr: "2",
      xk: null,
    });
    expect(await r.text()).toBe("b");
    expect(new Request(put(), new Response(null, { status: 204 })).method).toBe("PUT");

    // Bun lets ResponseInit carry a `method`. It is internal state, not a property, so only a
    // Response passed as `input` gives it to the Request.
    const withMethod = () => new Response(null, { method: "DELETE" } as ResponseInit);
    expect(new Request(put(), withMethod() as RequestInit).method).toBe("PUT");
    expect(new Request("http://h.example/y", withMethod() as RequestInit).method).toBe("GET");
    // @ts-expect-error
    expect(new Request(withMethod(), { url: "http://h.example/y" }).method).toBe("DELETE");
  });

  test("a method on init overrides the method of the input", () => {
    expect(new Request(put(), { method: "POST" }).method).toBe("POST");
    expect(new Request(put(), new Proxy({ method: "POST" }, {})).method).toBe("POST");
    expect(new Request(put(), Object.assign([], { method: "DELETE" })).method).toBe("DELETE");
  });

  // https://github.com/oven-sh/bun/issues/42759
  // An object that is not a native Request is accepted as `input` (a Bun extension). Its members
  // are read as properties, and `init` overrides only the members it has.
  describe("a non-native input", () => {
    // Not a native Request, but every getter and method forwards to one, and it passes
    // `instanceof Request`. srvx hands Node.js requests to fetch handlers in this form.
    function requestLike() {
      const backing = put();
      class RequestLike {}
      for (const [key, desc] of Object.entries(Object.getOwnPropertyDescriptors(Request.prototype))) {
        if (key === "constructor") continue;
        Object.defineProperty(
          RequestLike.prototype,
          key,
          desc.get
            ? { get: () => Reflect.get(backing, key) }
            : { value: (...args: unknown[]) => Reflect.apply(Reflect.get(backing, key), backing, args) },
        );
      }
      Object.setPrototypeOf(RequestLike.prototype, Request.prototype);
      return new RequestLike() as unknown as Request;
    }

    test("a Request look-alike keeps its method when init has none", async () => {
      expect(requestLike()).toBeInstanceOf(Request);
      // A fresh look-alike each time: a copy consumes the body of its input.
      expect(new Request(requestLike()).method).toBe("PUT");
      expect(new Request(requestLike(), { method: "POST" }).method).toBe("POST");

      const kept = new Request(requestLike(), {});
      expect({ method: kept.method, xk: kept.headers.get("x-k"), body: await kept.text() }).toEqual({
        method: "PUT",
        xk: "1",
        body: "a",
      });

      const replaced = new Request(requestLike(), { headers: {} });
      expect({ method: replaced.method, xk: replaced.headers.get("x-k"), body: await replaced.text() }).toEqual({
        method: "PUT",
        xk: null,
        body: "a",
      });
    });

    test("a plain object keeps its method when init has none", async () => {
      const object = () =>
        ({ url: "http://h.example/x", method: "PUT", body: "a", headers: { "x-k": "1" } }) as unknown as Request;
      expect(new Request(object()).method).toBe("PUT");
      expect(new Request(object(), { method: "POST" }).method).toBe("POST");

      const kept = new Request(object(), {});
      expect({ method: kept.method, xk: kept.headers.get("x-k"), body: await kept.text() }).toEqual({
        method: "PUT",
        xk: "1",
        body: "a",
      });
    });
  });

  test("each of headers and method is read once, and no ResponseInit member is read", () => {
    const reads = (input: () => Request | string) => {
      const counts: Record<string, number> = { headers: 0, method: 0, status: 0, statusText: 0 };
      const init = new Proxy(
        {},
        {
          get(_, key) {
            if (typeof key === "string" && key in counts) counts[key]++;
            return undefined;
          },
        },
      );
      new Request(input(), init);
      return counts;
    };
    expect(reads(() => "http://h.example/x")).toEqual({ headers: 1, method: 1, status: 0, statusText: 0 });
    expect(reads(put)).toEqual({ headers: 1, method: 1, status: 0, statusText: 0 });

    let plainReads = 0;
    const plain = {
      get headers() {
        return (plainReads++, {});
      },
    };
    new Request(put(), plain);
    expect(plainReads).toBe(1);

    // `status` belongs to ResponseInit. Its range check does not apply to a Request.
    // @ts-expect-error
    expect(new Request("http://h.example/x", { status: 999 }).method).toBe("GET");
  });

  describe("a member that init has is not read from the input", () => {
    // A subclass instance is read through its getters.
    class Counting extends Request {
      static reads = { headers: 0, method: 0 };
      get headers() {
        Counting.reads.headers++;
        return super.headers;
      }
      get method() {
        Counting.reads.method++;
        return super.method;
      }
    }
    const reads = (init: RequestInit) => {
      const input = new Counting("http://h.example/x", { method: "PUT", headers: { "x-k": "1" } });
      Counting.reads = { headers: 0, method: 0 };
      new Request(input, init);
      return Counting.reads;
    };

    test.each([
      ["{ headers }", () => ({ headers: { "x-o": "3" } }), { headers: 0 }],
      ["{ headers: {} }", () => ({ headers: {} }), { headers: 0 }],
      ["{ method }", () => ({ method: "POST" }), { method: 0 }],
      ["{ headers: {}, method }", () => ({ headers: {}, method: "POST" }), { headers: 0, method: 0 }],
      ["a Request with no headers", () => new Request("http://h.example/y"), { headers: 0, method: 0 }],
    ])("init is %s", (_, makeInit, expected) => {
      expect(reads(makeInit())).toMatchObject(expected);
    });

    test("a throwing headers getter on the input is reached only when init has no headers", () => {
      const input = {
        url: "http://h.example/x",
        get headers(): HeadersInit {
          throw new RangeError("from the input");
        },
      } as unknown as Request;
      expect([...new Request(input, { headers: {} }).headers]).toEqual([]);
      expect(() => new Request(input, {})).toThrow(new RangeError("from the input"));
    });
  });
});

import {
  callerSourceOrigin,
  // @ts-expect-error deprecated alias
  describeArray,
  deserialize,
  drainMicrotasks,
  edenGC,
  fullGC,
  gcAndSweep,
  getProtectedObjects,
  getRandomSeed,
  heapSize,
  heapStats,
  isRope,
  // @ts-expect-error deprecated alias
  describe as jscDescribe,
  memoryUsage,
  numberOfDFGCompiles,
  optimizeNextInvocation,
  profile,
  releaseWeakRefs,
  reoptimizationRetryCount,
  serialize,
  setRandomSeed,
  setTimeZone,
  totalCompileTime,
} from "bun:jsc";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isBuildKite, isWindows, tempDir } from "harness";
import { createHash, type webcrypto } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

describe("bun:jsc", () => {
  function count() {
    var j = 0;
    for (var i = 0; i < 999999; i++) {
      j += i + 2;
    }

    return j;
  }

  it("describe", () => {
    expect(jscDescribe([])).toBeDefined();
  });
  it("describeArray", () => {
    expect(describeArray([1, 2, 3])).toBeDefined();
  });
  it("gcAndSweep", () => {
    expect(gcAndSweep()).toBeGreaterThan(0);
  });
  it("fullGC", () => {
    expect(fullGC()).toBeGreaterThan(0);
  });
  it("edenGC", () => {
    expect(edenGC()).toBeGreaterThan(0);
  });
  it("heapSize", () => {
    expect(heapSize()).toBeGreaterThan(0);
  });
  it("heapStats", () => {
    const stats = heapStats();
    expect(stats.heapCapacity).toBeGreaterThan(0);
    expect(stats.heapSize).toBeGreaterThan(0);
    expect(stats.objectCount).toBeGreaterThan(0);
  });
  it("memoryUsage", () => {
    const usage = memoryUsage();
    expect(usage.current).toBeGreaterThan(0);
    expect(usage.peak).toBeGreaterThan(0);
  });
  it("getRandomSeed", () => {
    expect(getRandomSeed()).toBeDefined();
  });
  it("setRandomSeed", () => {
    expect(setRandomSeed(2)).toBeUndefined();
  });
  it("isRope", () => {
    // https://twitter.com/bunjavascript/status/1806921203644571685
    let y;
    y = 123;
    expect(isRope("a" + y + "b")).toBe(true);
    expect(isRope("abcdefgh")).toBe(false);
  });
  it("callerSourceOrigin", () => {
    expect(callerSourceOrigin()).toBe(import.meta.url);
  });
  it("noFTL", () => {});
  it("noOSRExitFuzzing", () => {});
  it("optimizeNextInvocation", () => {
    count();
    expect(optimizeNextInvocation(count)).toBeUndefined();
    count();
  });
  it("numberOfDFGCompiles", async () => {
    await Bun.sleep(5); // this failed once and i suspect it is because the query was done too fast
    expect(numberOfDFGCompiles(count)).toBeGreaterThanOrEqual(0);
  });
  it("releaseWeakRefs", () => {
    expect(releaseWeakRefs()).toBeUndefined();
  });
  it("totalCompileTime", () => {
    expect((totalCompileTime as any)(count)).toBeGreaterThanOrEqual(0);
  });
  it("reoptimizationRetryCount", () => {
    expect(reoptimizationRetryCount(count)).toBeGreaterThanOrEqual(0);
  });
  describe("drainMicrotasks", () => {
    it("returns undefined", () => {
      expect(drainMicrotasks()).toBeUndefined();
    });

    it("runs promise reactions, queueMicrotask() and process.nextTick() callbacks", () => {
      const ran: string[] = [];
      Promise.resolve().then(() => ran.push("promise"));
      queueMicrotask(() => ran.push("queueMicrotask"));
      process.nextTick(() => ran.push("nextTick"));
      drainMicrotasks();
      expect(ran.sort()).toEqual(["nextTick", "promise", "queueMicrotask"]);
    });
  });
  it("startRemoteDebugger", () => {
    // try {
    //   startRemoteDebugger("");
    // } catch (e) {
    //   if (process.platform !== "darwin") {
    //     throw e;
    //   }
    // }
  });
  it("getProtectedObjects", () => {
    expect(getProtectedObjects().length).toBeGreaterThan(0);
  });

  it("setTimeZone", () => {
    var origTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const realOrigTimezone = origTimezone;
    if (origTimezone === "America/Anchorage") {
      origTimezone = "America/New_York";
    }
    const origDate = new Date();
    origDate.setSeconds(0);
    origDate.setMilliseconds(0);
    origDate.setMinutes(0);
    const origDateString = origDate.toString();
    expect(origTimezone).toBeDefined();
    expect(origTimezone).not.toBe("America/Anchorage");
    expect(setTimeZone("America/Anchorage")).toBe("America/Anchorage");
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("America/Anchorage");
    if (realOrigTimezone === origTimezone) {
      const newDate = new Date();
      newDate.setSeconds(0);
      newDate.setMilliseconds(0);
      newDate.setMinutes(0);
      const newDateString = newDate.toString();
      expect(newDateString).not.toBe(origDateString);
    }

    setTimeZone(realOrigTimezone);

    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(origTimezone);
  });

  it("serialize", () => {
    const serialized = serialize({ a: 1 });
    expect(serialized).toBeInstanceOf(SharedArrayBuffer);
    expect(deserialize(serialized)).toStrictEqual({ a: 1 });
    const nested = serialize(serialized);
    expect(deserialize(deserialize(nested))).toStrictEqual({ a: 1 });
  });

  it("serialize (binaryType: 'nodebuffer')", () => {
    const serialized = serialize({ a: 1 }, { binaryType: "nodebuffer" });
    expect(serialized).toBeInstanceOf(Buffer);
    expect(serialized.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(deserialize(serialized)).toStrictEqual({ a: 1 });
    const nested = serialize(serialized);
    expect(deserialize(deserialize(nested))).toStrictEqual({ a: 1 });
  });

  it.each([40, 256, 257, 5000])("serialize writes a 16-bit string of %d Latin-1 characters as Latin-1", length => {
    const wide = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");
    const start = Buffer.alloc(length - 1, "w").toString("latin1");

    const latin1 = start + "\u00ff";
    expect(jscDescribe(wide(latin1))).toContain("8Bit:(0)");
    expect(Buffer.from(serialize(wide(latin1))).includes(latin1, "latin1")).toBe(true);
    expect(deserialize(serialize(wide(latin1)))).toBe(latin1);

    const notLatin1 = start + "\u0100";
    expect(deserialize(serialize(wide(notLatin1)))).toBe(notLatin1);
  });

  it("serialize GC test", () => {
    for (let i = 0; i < 1000; i++) {
      serialize({ a: 1 });
    }
    Bun.gc(true);
  });

  it.todoIf(isBuildKite && isWindows)("profile async", async () => {
    const { promise, resolve } = Promise.withResolvers<object>();
    const result = await profile(
      async function hey(arg1: number) {
        await Bun.sleep(10).then(() => resolve(arguments));
        return arg1;
      },
      1,
      2,
    );
    const input = await promise;
    expect({ ...input }).toStrictEqual({ "0": 2 });
  });

  it.todoIf(isBuildKite && isWindows)("profile can be called multiple times", () => {
    // Fibonacci generates deep stacks and is CPU-intensive
    function fib(n: number): number {
      if (n <= 1) return n;
      return fib(n - 1) + fib(n - 2);
    }

    // After the JIT warms up fib() can finish within the default 1ms sample
    // interval, yielding zero traces. Use a short interval so every call is
    // sampled regardless of how fast the optimized code runs.
    const sampleInterval = 50;

    // Keep the JS thread busy for a fixed wall-clock window so the sampler
    // thread is guaranteed time to fire regardless of how fast the JIT makes
    // fib() or how slowly the sampler thread wakes after start(). A
    // single fib(n) call has no such lower bound: once JIT-compiled, fib(26)
    // can complete inside one 50us sample interval on fast release hardware.
    const work = () => {
      const start = performance.now();
      let acc = 0;
      do {
        acc += fib(18);
      } while (performance.now() - start < 10);
      return acc;
    };

    // On a busy machine the sampler thread may still not get to run in that
    // window, so profile again until it has. A profiler that no longer samples
    // uses up the time limit, which has to be here: this never yields.
    const deadline = performance.now() + 5000;
    const profileUntilSampled = () => {
      let result;
      do {
        result = profile(work, sampleInterval);
      } while (result.stackTraces.traces.length === 0 && performance.now() < deadline);
      return result;
    };

    // First profile call
    const result1 = profileUntilSampled();
    expect(result1).toBeDefined();
    expect(result1.functions).toBeDefined();
    expect(result1.stackTraces).toBeDefined();
    expect(result1.stackTraces.traces.length).toBeGreaterThan(0);

    // Second profile call - should work after first one completed
    const result2 = profileUntilSampled();
    expect(result2).toBeDefined();
    expect(result2.functions).toBeDefined();
    expect(result2.stackTraces).toBeDefined();
    expect(result2.stackTraces.traces.length).toBeGreaterThan(0);

    // Third profile call - verify profiler can be reused multiple times
    const result3 = profileUntilSampled();
    expect(result3).toBeDefined();
    expect(result3.functions).toBeDefined();
    expect(result3.stackTraces).toBeDefined();
    expect(result3.stackTraces.traces.length).toBeGreaterThan(0);
  });

  it("profile leaves other profiles alone", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { noInline, profile, samplingProfilerStackTraces, startSamplingProfiler } = require("bun:jsc");
         // At the default interval a debug build takes seconds to write the reports.
         const interval = 5000;
         const busy = ms => { for (const end = performance.now() + ms; performance.now() < end; ); };
         const functions = [function before(ms) { busy(ms); }, function inside(ms) { busy(ms); }, function after(ms) { busy(ms); }];
         functions.forEach(noInline);
         const [before, inside, after] = functions;
         const names = ({ traces }) => functions.map(f => f.name).filter(name => traces.some(trace => trace.frames.some(frame => frame.name === name)));
         startSamplingProfiler(undefined, interval);
         let result;
         // On a busy machine the sampler may not run once in the shorter times.
         for (let ms = 30; ms < 500 && result?.flat().length !== 7; ms *= 4) {
           let inner;
           const outer = profile(() => (before(ms), (inner = profile(inside, interval, ms)), after(ms)), interval);
           result = [inner.stackTraces, outer.stackTraces, samplingProfilerStackTraces()].map(names);
         }
         console.log(JSON.stringify(result));`,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(JSON.parse(stdout)).toEqual([["inside"], ["before", "inside", "after"], ["before", "inside", "after"]]);
    expect(exitCode).toBe(0);
  });

  it.concurrent.each(["", "async "])("the results of profile(%sfunction) describe the same samples", async kind => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { profile } = require("bun:jsc");
         const total = report => Number(report.match(/Total samples: (\\d+)/)[1]);
         let samples = 0;
         const different = [];
         // Many times: there are only microseconds between two reports.
         for (let ms = 0.1, start = performance.now(); performance.now() - start < (samples ? 500 : 2000); ) {
           const { functions, bytecodes, stackTraces } = await profile(${kind}function () {
             for (const end = performance.now() + ms; performance.now() < end; );
           }, 1);
           const counts = [total(functions), total(bytecodes), stackTraces.traces.length];
           samples += counts[0];
           ms = counts[0] ? 0.1 : ms * 2;
           if (new Set(counts).size > 1) different.push(counts);
         }
         console.log(JSON.stringify({ isSampled: samples > 0, different: different.slice(0, 3) }));`,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(JSON.parse(stdout)).toEqual({ isSampled: true, different: [] });
    expect(exitCode).toBe(0);
  });

  it.concurrent("profile has the whole of a deep stack in every sample of every call", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `import { noInline, profile } from "bun:jsc";
         function busy(ms) { for (const end = performance.now() + ms; performance.now() < end; ); return 0; }
         function recurse(depth, ms) { return (depth ? recurse(depth - 1, ms) : busy(ms)) + 1; }
         noInline(busy);
         noInline(recurse);
         const depths = new Set();
         for (let calls = 0, ms = 8; calls < 3; ) {
           if (ms > 1024) throw new Error("too few samples");
           const names = profile(recurse, 5000, 300, ms).stackTraces.traces.map(trace => trace.frames.map(frame => frame.name));
           const atBottom = names.filter(trace => trace.includes("busy"));
           for (const trace of atBottom) depths.add(trace.filter(name => name === "recurse").length);
           if (atBottom.length) calls++;
           else ms *= 2;
         }
         console.log([...depths].join());`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "301\n", stderr: "", exitCode: 0 });
  });

  it.concurrent("profile takes no more samples once it is full", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `import { profile } from "bun:jsc";
         function busy(ms) { for (const end = performance.now() + ms; performance.now() < end; ); }
         let result;
         for (let ms = 20; ms <= 1024 && !result?.functions.includes("no room"); ms *= 2) result = profile(busy, 100, ms);
         console.log(result.stackTraces.traces.length);
         for (const report of [result.functions, result.bytecodes]) console.log(report.match(/Total samples: .*/)[0]);`,
      ],
      env: { ...bunEnv, BUN_JSC_forceSamplingProfilerToBeFullAtSize: "5" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const total = "Total samples: 5 (there was no room for more)\n";
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "5\n" + total + total, stderr: "", exitCode: 0 });
  });

  it("profile accepts a callable Proxy", async () => {
    // functionRunProfiler used to uncheckedDowncast<JSFunction> the callback after only
    // checking isCallable(), which aborts asserts builds when the callable is a ProxyObject.
    const script = `
      const { profile } = require("bun:jsc");
      const result = profile(new Proxy(function () { return 1; }, {}));
      if (!result || typeof result.functions !== "string" || !("stackTraces" in result)) {
        throw new Error("unexpected profile() result keys: " + JSON.stringify(result && Object.keys(result)));
      }
      console.log("ok");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("ok\n");
    expect(exitCode).toBe(0);
  });

  it.concurrent.each([
    ["profile", `jsc.profile(() => recurse(200, ms), 100).stackTraces`],
    [
      "samplingProfilerStackTraces",
      `(jsc.startSamplingProfiler(undefined, 100), recurse(200, ms), jsc.samplingProfilerStackTraces())`,
    ],
  ])("%s returns stack traces whose JSON exceeds the maximum string length", async (_, collectStackTraces) => {
    // Every frame repeats the name of its function.
    const script = `
      const jsc = require("bun:jsc");
      function busyWait(ms) { for (const until = performance.now() + ms; performance.now() < until; ); return 0; }
      function recurse(depth, ms) { return (depth ? recurse(depth - 1, ms) : busyWait(ms)) + 1; }
      const nameLength = 1 << 20;
      recurse.displayName = Buffer.alloc(nameLength, "x").toString("latin1");
      jsc.noInline(recurse);
      let frameCounts = [];
      for (let ms = 2; frameCounts.reduce((sum, count) => sum + count, 0) * nameLength < 2 ** 31; ms *= 2) {
        if (ms > 4096) throw new Error("too few samples: " + frameCounts);
        frameCounts = ${collectStackTraces}.traces.map(
          trace => trace.frames.filter(frame => frame.name.length === nameLength).length,
        );
      }
      console.log(Math.max(...frameCounts));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "201\n", stderr: "", exitCode: 0 });
  });
});

it("deserialize returns a Date whose getTime() is NaN when the timestamp is a NaN with a payload", () => {
  const nan = Buffer.alloc(8);
  nan.writeDoubleLE(NaN, 0);
  const bytes = Buffer.from(serialize(new Date(NaN)));
  const at = bytes.indexOf(nan);
  expect(at).toBeGreaterThan(0);
  bytes.writeBigUInt64LE(0xfffe000000000007n, at);
  expect(deserialize(bytes).getTime()).toBeNaN();
});

it("deserialize rejects an object reference index outside the deserialized object pool", async () => {
  // A payload whose first value is ObjectReferenceTag must have its pool index
  // validated against the number of objects deserialized so far (zero here),
  // instead of indexing past the end of the pool.
  const script = `
    import { serialize, deserialize } from "bun:jsc";
    // serialize(undefined) is [version header][UndefinedTag]; keep just the header.
    const prefix = new Uint8Array(serialize(undefined));
    const header = prefix.subarray(0, prefix.length - 1);
    const payload = new Uint8Array([...header, 19 /* ObjectReferenceTag */, 200 /* index into the (empty) object pool */]);
    let outcome;
    try {
      const value = deserialize(payload);
      outcome = value === null ? "rejected" : "accepted " + String(value);
    } catch (error) {
      outcome = error instanceof Error ? "rejected" : "threw non-error";
    }
    console.log(outcome);
    // A legitimate payload still round-trips.
    console.log(JSON.stringify(deserialize(serialize({ a: 1 }))));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe('rejected\n{"a":1}\n');
  expect(exitCode).toBe(0);
});

describe.each([
  ["fixed-length", () => new ArrayBuffer(16)],
  ["resizable", () => new ArrayBuffer(16, { maxByteLength: 32 })],
])("deserialize() of a view of a %s buffer", (_, createBuffer) => {
  describe.each([Uint8Array, Int16Array, Float32Array, Float64Array, BigInt64Array])("%p", View => {
    function read(byteOffset: number, byteLength: number) {
      const bytes = Buffer.from(new Uint8Array(serialize(new View(createBuffer(), 8, 1))));
      bytes.writeBigUInt64LE(BigInt(byteOffset), 6);
      bytes.writeBigUInt64LE(BigInt(byteLength), 14);
      return deserialize(bytes);
    }

    it("is the view if it fits", () => {
      expect(read(8, 8)).toEqual(new View(8 / View.BYTES_PER_ELEMENT));
    });

    it.each([
      [8, 32],
      [40, 0],
    ])("is null at offset %d with %d bytes", (byteOffset, byteLength) => {
      expect(read(byteOffset, byteLength)).toBeNull();
    });
  });
});

it("deserialize rejects a typed array whose backing store is not an array buffer", async () => {
  // A serialized ArrayBufferView must be backed by an ArrayBuffer (or a
  // reference to one already in the object pool). A payload that nests
  // ArrayBufferViewTag inside ArrayBufferViewTag thousands of levels deep must
  // be rejected at the first level instead of being followed all the way down.
  const script = `
    import { serialize, deserialize } from "bun:jsc";
    // serialize(undefined) is [version header][UndefinedTag]; keep just the header.
    const prefix = new Uint8Array(serialize(undefined));
    const header = prefix.subarray(0, prefix.length - 1);
    const depth = 200000;
    // Each level is: ArrayBufferViewTag (22), Uint8Array subtag (2),
    // byteOffset:uint64 = 0, byteLength:uint64 = 0. The next level's tag sits
    // where the backing ArrayBuffer is supposed to be.
    const unit = new Uint8Array(18);
    unit[0] = 22;
    unit[1] = 2;
    const payload = new Uint8Array(header.length + unit.length * depth);
    payload.set(header, 0);
    for (let i = 0; i < depth; i++) {
      payload.set(unit, header.length + i * unit.length);
    }
    let outcome;
    try {
      const value = deserialize(payload);
      outcome = value === null ? "rejected" : "accepted " + String(value);
    } catch (error) {
      outcome = error instanceof Error ? "rejected" : "threw non-error";
    }
    console.log(outcome);
    // Real typed arrays still round-trip, including two views sharing one
    // buffer (the second view's backing store is serialized as a reference
    // into the object pool).
    const shared = new ArrayBuffer(4);
    const first = new Uint8Array(shared);
    first.set([1, 2, 3, 4]);
    const second = new Uint16Array(shared);
    const out = deserialize(serialize({ first, second }));
    console.log(out.first instanceof Uint8Array, Array.from(out.first).join(","));
    console.log(out.second instanceof Uint16Array, Array.from(out.second).join(","));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("rejected\ntrue 1,2,3,4\ntrue 513,1027\n");
  expect(exitCode).toBe(0);
});

it("deserialize rejects a RegExp record whose pattern does not parse", async () => {
  // A serialized RegExp whose pattern bytes are rewritten to an unparseable
  // expression must be rejected at deserialize time instead of producing a
  // RegExp object that throws SyntaxError on every use.
  const script = `
    import { serialize, deserialize } from "bun:jsc";
    import * as v8 from "node:v8";

    function patch(buf) {
      const bytes = buf instanceof Buffer ? buf : Buffer.from(buf);
      const idx = bytes.indexOf("abc");
      bytes.write("(((", idx, "latin1");
      return buf;
    }

    for (const [name, ser, deser] of [
      ["bun:jsc", serialize, deserialize],
      ["node:v8", v8.serialize, v8.deserialize],
    ]) {
      let outcome;
      try {
        const value = deser(patch(ser(/abc/g)));
        outcome = "accepted " + value.source + " " + value.flags;
      } catch (error) {
        outcome = error instanceof Error ? "rejected " + error.constructor.name : "threw non-error";
      }
      console.log(name, outcome);
      // A valid RegExp still round-trips.
      const roundTripped = deser(ser(/xyz/gi));
      console.log(name, roundTripped instanceof RegExp, roundTripped.source, roundTripped.flags, roundTripped.test("AXYZB"));
    }
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe(
    [
      "bun:jsc rejected TypeError",
      "bun:jsc true xyz gi true",
      "node:v8 rejected TypeError",
      "node:v8 true xyz gi true",
      "",
    ].join("\n"),
  );
  expect(exitCode).toBe(0);
});

it("getProtectedObjects returns only objects", async () => {
  const script = `
    import { getProtectedObjects } from "bun:jsc";
    const list = getProtectedObjects();
    for (const value of list) {
      if (Object(value) !== value) throw new Error("getProtectedObjects returned a non-object: " + typeof value);
      Object.prototype.toString.call(value);
    }
    console.log("ok", list.length > 0);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "ok true\n", exitCode: 0 });
});

it("serialize rejects a CryptoKey created with extractable set to false", async () => {
  // bun:jsc serialize() (and node:v8 serialize(), which wraps it) hands the raw
  // structured-clone buffer to the caller, so a key imported with
  // extractable: false must not be serializable through it. Keys marked
  // extractable still serialize, and the non-extractable key remains usable.
  const script = `
    import { serialize } from "bun:jsc";
    const secret = "THIS-IS-SECRET-KEY-MATERIAL-32B!";
    const secretBytes = new TextEncoder().encode(secret);
    const nonExtractable = await crypto.subtle.importKey(
      "raw",
      secretBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    let outcome;
    try {
      const bytes = new Uint8Array(serialize(nonExtractable));
      const text = Array.from(bytes, b => String.fromCharCode(b)).join("");
      outcome = text.includes(secret) ? "serialized with key material" : "serialized without key material";
    } catch {
      outcome = "rejected";
    }
    console.log(outcome);
    // A key the caller marked extractable still serializes.
    const extractable = await crypto.subtle.importKey(
      "raw",
      secretBytes,
      { name: "HMAC", hash: "SHA-256" },
      true,
      ["sign"],
    );
    console.log(serialize(extractable).byteLength > 0);
    // The non-extractable key is still usable for its intended purpose.
    const signature = await crypto.subtle.sign("HMAC", nonExtractable, secretBytes);
    console.log(signature.byteLength);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("rejected\ntrue\n32\n");
  expect(exitCode).toBe(0);
});

it("deserialize rejects a CryptoKey whose named curve does not match its algorithm", async () => {
  const script = `
    import { serialize, deserialize } from "bun:jsc";
    const { publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const bytes = new Uint8Array(serialize(publicKey));
    const pattern = [5, 22, 1, 32, 0, 0, 0];
    const offsets = [];
    for (let i = 0; i + pattern.length <= bytes.length; i++) {
      if (pattern.every((byte, j) => bytes[i + j] === byte)) offsets.push(i);
    }
    console.log(offsets.length);
    const mutated = bytes.slice();
    mutated[offsets[0] + 2] = 0;
    let outcome;
    try {
      outcome = deserialize(mutated) instanceof CryptoKey ? "accepted" : "rejected";
    } catch {
      outcome = "rejected";
    }
    console.log(outcome);
    const roundTripped = deserialize(bytes);
    console.log(roundTripped instanceof CryptoKey, roundTripped.algorithm.name);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "1\nrejected\ntrue Ed25519\n", exitCode: 0 });
});

it("deserialize rejects a CryptoKey whose algorithm does not belong to its key class", async () => {
  const script = `
    import { serialize, deserialize } from "bun:jsc";
    const { publicKey } = await crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["encrypt", "decrypt"],
    );
    const bytes = new Uint8Array(serialize(publicKey));
    const pattern = [2, 3, 1, 0, 0, 0, 16];
    const offsets = [];
    for (let i = 0; i + pattern.length <= bytes.length; i++) {
      if (pattern.every((byte, j) => bytes[i + j] === byte)) offsets.push(i);
    }
    console.log(offsets.length);
    const mutated = bytes.slice();
    mutated[offsets[0] + 1] = 20;
    let outcome;
    try {
      outcome = deserialize(mutated) instanceof CryptoKey ? "accepted" : "rejected";
    } catch {
      outcome = "rejected";
    }
    console.log(outcome);
    const roundTripped = deserialize(bytes);
    console.log(roundTripped instanceof CryptoKey, roundTripped.algorithm.name);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "1\nrejected\ntrue RSA-OAEP\n", exitCode: 0 });
});

it("deserialize rejects a CryptoKey record with no key bytes", async () => {
  const script = `
    import { serialize, deserialize } from "bun:jsc";
    const prefix = new Uint8Array(serialize(undefined));
    const header = prefix.subarray(0, prefix.length - 1);
    const payload = new Uint8Array([...header, 33, 0, 0, 0, 0]);
    let outcome;
    try {
      outcome = deserialize(payload) instanceof CryptoKey ? "accepted" : "rejected";
    } catch {
      outcome = "rejected";
    }
    console.log(outcome);
    const { publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const roundTripped = deserialize(serialize(publicKey));
    console.log(roundTripped instanceof CryptoKey, roundTripped.algorithm.name);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "rejected\ntrue Ed25519\n", exitCode: 0 });
});

describe("deserialize rejects a CryptoKey whose hash tag is not a digest", () => {
  const digests = {
    14: "SHA-1",
    15: "SHA-224",
    16: "SHA-256",
    17: "SHA-384",
    18: "SHA-512",
    24: "SHA3-256",
    25: "SHA3-384",
    26: "SHA3-512",
  };

  function acceptedHashes(bytes: Uint8Array, offset: number) {
    expect(bytes[offset]).toBe(16);
    const accepted: Record<number, string> = {};
    for (let tag = 0; tag < 256; tag++) {
      bytes[offset] = tag;
      let key: CryptoKey;
      try {
        key = deserialize(bytes);
      } catch (e) {
        expect((e as Error).message).toBe("Unable to deserialize data.");
        continue;
      }
      accepted[tag] = (key.algorithm as HmacKeyAlgorithm).hash.name;
    }
    return accepted;
  }

  it("HMAC", async () => {
    const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
    const bytes = new Uint8Array(serialize(key));
    // The hash tag is the last byte of an HMAC record.
    expect(acceptedHashes(bytes, bytes.length - 1)).toEqual(digests);
  });

  it("RSA", async () => {
    const { publicKey } = await crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["encrypt", "decrypt"],
    );
    const bytes = new Uint8Array(serialize(publicKey));
    // key class, algorithm tag, isRestrictedToHash, hash tag
    const offset = Buffer.from(bytes).indexOf(Buffer.from([2, 3, 1, 0, 0, 0, 16]));
    expect(offset).toBeGreaterThan(0);
    expect(acceptedHashes(bytes, offset + 6)).toEqual(digests);
  });

  // Cloning a key whose hash is no algorithm aborts, so this one runs in its own process.
  it.concurrent("HMAC with a tag that names no algorithm", async () => {
    const script = `
      import { deserialize } from "bun:jsc";
      const record = Uint8Array.fromHex("0e00000021570000000e00000002000000017f000001000000020040000000af585e45c2b062325fdd84c81a0febee9000000000000020008c8e3e4aff4f4f4081b6f22e031d9b1b3883a0a7d6bee7a7a5d870f9100de4aafd5cd0209bfd9008");
      for (const tag of [8, 13, 19, 16]) {
        record[95] = tag;
        let key;
        try {
          key = deserialize(record);
        } catch {
          console.log(tag, "rejected");
          continue;
        }
        console.log(tag, structuredClone(key).algorithm.hash.name);
      }
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, exitCode }).toEqual({ stdout: "8 rejected\n13 rejected\n19 rejected\n16 SHA-256\n", exitCode: 0 });
  });
});

// Joins the parts of a patched CryptoKey value and fixes its size: <version:uint32_t> CryptoKeyTag <recordSize:uint32_t> <record>
function cryptoKeyRecord(...parts: (Uint8Array | number[])[]) {
  const bytes = Buffer.concat(parts.map(part => Buffer.from(part)));
  bytes.writeUInt32LE(bytes.length - 9, 5);
  return bytes;
}

it("deserialize rejects a CryptoKey record whose key bytes its key class refuses", async () => {
  // Empties the record's last length-prefixed byte vector, which `trailing` bytes follow.
  function withoutKeyBytes(bytes: Uint8Array, trailing: number) {
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const end = bytes.length - trailing;
    let size = 1;
    while (view.getUint32(end - size - 4, true) !== size) size++;
    return cryptoKeyRecord(bytes.subarray(0, end - size - 4), [0, 0, 0, 0], bytes.subarray(end));
  }

  const keys: Record<string, CryptoKey> = {
    "HMAC": await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]),
    "AES-GCM": await crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, true, ["encrypt"]),
  };
  const pairs: [{ name: string; [parameter: string]: unknown }, string[]][] = [
    [{ name: "RSA-PSS", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, ["sign"]],
    [{ name: "ECDSA", namedCurve: "P-256" }, ["sign"]],
    [{ name: "ECDH", namedCurve: "P-384" }, ["deriveBits"]],
    [{ name: "Ed25519" }, ["sign"]],
    [{ name: "X25519" }, ["deriveBits"]],
    [{ name: "ML-DSA-44" }, ["sign"]],
    [{ name: "ML-KEM-768" }, ["decapsulateBits"]],
  ];
  for (const [algorithm, usages] of pairs) {
    const pair = (await crypto.subtle.generateKey(algorithm, true, usages as KeyUsage[])) as CryptoKeyPair;
    keys[algorithm.name + " public"] = pair.publicKey;
    keys[algorithm.name + " private"] = pair.privateKey;
  }

  const read = (bytes: Uint8Array) => {
    try {
      return Bun.inspect(deserialize(bytes)).split(" ")[0];
    } catch (e) {
      return (e as Error).message;
    }
  };
  // createHash only gets to its own message when the BoringSSL error queue is empty.
  const unknownDigest = () => {
    try {
      createHash("not a digest");
    } catch (e) {
      return (e as Error).message;
    }
  };
  const outcomes: Record<string, (string | undefined)[]> = {};
  const expected: typeof outcomes = {};
  for (const [label, key] of Object.entries(keys)) {
    const bytes = new Uint8Array(serialize(key));
    // An HMAC record's hash tag comes after its key bytes.
    outcomes[label] = [read(bytes), read(withoutKeyBytes(bytes, label === "HMAC" ? 1 : 0)), unknownDigest()];
    expected[label] = ["CryptoKey", "Unable to deserialize data.", "Digest method not supported"];
  }
  expect(outcomes).toEqual(expected);
});

it("deserialize rejects an RSA CryptoKey with no hash", async () => {
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: Buffer.alloc(256, 0xff).toString("base64url"), e: "AQAB" },
    { name: "RSA-PSS", hash: "SHA-256" },
    true,
    ["verify"],
  );
  const bytes = Buffer.from(serialize(publicKey));
  // key class, algorithm tag, isRestrictedToHash, hash tag
  const offset = bytes.indexOf(Buffer.from([2, 2, 1, 0, 0, 0, 16]));
  expect(offset).toBeGreaterThan(0);

  const accepted: [string, string | undefined][] = [];
  // RSAES-PKCS1-v1_5, which no key can have, then RSASSA-PKCS1-v1_5, RSA-PSS and RSA-OAEP
  for (const algorithmTag of [0, 1, 2, 3]) {
    for (const hash of [
      [0, 0, 0, 0],
      [0, 0, 0, 0, 16],
      [1, 0, 0, 0, 16],
    ]) {
      let key: CryptoKey;
      try {
        key = deserialize(
          cryptoKeyRecord(bytes.subarray(0, offset), [2, algorithmTag, ...hash], bytes.subarray(offset + 7)),
        );
      } catch (e) {
        expect((e as Error).message).toBe("Unable to deserialize data.");
        continue;
      }
      accepted.push([key.algorithm.name, (key.algorithm as webcrypto.RsaHashedKeyAlgorithm).hash?.name]);
    }
  }
  expect(accepted).toEqual([
    ["RSASSA-PKCS1-v1_5", "SHA-256"],
    ["RSA-PSS", "SHA-256"],
    ["RSA-OAEP", "SHA-256"],
  ]);
});

it("deserialize rejects a ChaCha20-Poly1305 CryptoKey that is not 32 bytes", async () => {
  const key = (await crypto.subtle.generateKey("ChaCha20-Poly1305", true, ["encrypt"])) as CryptoKey;
  const bytes = Buffer.from(serialize(key));
  // The record ends with <keySize:uint32_t> <keyData>.
  expect(bytes.readUInt32LE(bytes.length - 36)).toBe(32);

  const accepted: number[] = [];
  for (const size of [0, 16, 31, 32, 33, 64]) {
    try {
      deserialize(cryptoKeyRecord(bytes.subarray(0, -36), [size, 0, 0, 0], new Uint8Array(size)));
    } catch (e) {
      expect((e as Error).message).toBe("Unable to deserialize data.");
      continue;
    }
    accepted.push(size);
  }
  expect(accepted).toEqual([32]);

  // The other algorithms of its key class take a key of any length. They are never extractable, so serialize() refuses them.
  for (const name of ["HKDF", "PBKDF2"]) {
    for (const size of [0, 31, 33]) {
      const secret = await crypto.subtle.importKey("raw", new Uint8Array(size), name, false, ["deriveBits"]);
      expect(structuredClone(secret).algorithm).toEqual({ name });
    }
  }
});

it("deserialize applies the same nesting depth limit to arrays as to objects", async () => {
  const script = `
    import { serialize, deserialize } from "bun:jsc";
    const prefix = new Uint8Array(serialize(undefined));
    const header = prefix.subarray(0, prefix.length - 1);
    const undefinedTag = prefix[prefix.length - 1];
    const depth = 40005;
    const open = new Uint8Array([1, 1, 0, 0, 0, 0, 0, 0, 0]);
    const close = new Uint8Array([255, 255, 255, 255]);
    const payload = new Uint8Array(header.length + open.length * depth + 1 + close.length * depth);
    payload.set(header, 0);
    let offset = header.length;
    for (let i = 0; i < depth; i++) {
      payload.set(open, offset);
      offset += open.length;
    }
    payload[offset++] = undefinedTag;
    for (let i = 0; i < depth; i++) {
      payload.set(close, offset);
      offset += close.length;
    }
    let outcome;
    try {
      outcome = Array.isArray(deserialize(payload)) ? "accepted" : "rejected";
    } catch {
      outcome = "rejected";
    }
    console.log(outcome);
    const shallow = [];
    let cursor = shallow;
    for (let i = 0; i < 64; i++) {
      const next = [];
      cursor.push(next);
      cursor = next;
    }
    let depthSeen = 0;
    for (let value = deserialize(serialize(shallow)); Array.isArray(value); value = value[0]) depthSeen++;
    console.log(depthSeen);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "rejected\n65\n", exitCode: 0 });
});

describe("weak JsRef liveness", () => {
  // collectSyncWithoutSweep leaves dead cells allocated until the incremental sweeper reaches them.
  it("dead-but-unswept cells read as not live, kept cells read as live", () => {
    const { jscInternals } = require("bun:internal-for-testing");
    let objects: object[] = [];
    const dropped: bigint[] = [];
    for (let i = 0; i < 2000; i++) {
      const o = { i, pad: [i] };
      objects.push(o);
      dropped.push(jscInternals.rawCellAddress(o));
    }
    const kept = { keep: true };
    const keptAddr = jscInternals.rawCellAddress(kept);
    expect(dropped.every(a => jscInternals.isLiveCellAtRawAddress(a))).toBe(true);
    expect(jscInternals.isLiveCellAtRawAddress(keptAddr)).toBe(true);

    objects = [];
    jscInternals.collectSyncWithoutSweep();

    // A few may survive via the conservative stack scan; the bulk must read as dead.
    const stillLive = dropped.filter(a => jscInternals.isLiveCellAtRawAddress(a)).length;
    expect(stillLive).toBeLessThan(dropped.length / 2);
    expect(jscInternals.isLiveCellAtRawAddress(keptAddr)).toBe(true);
    expect(kept.keep).toBe(true);
  });
});

describe.concurrent("sampling profiler report at exit", () => {
  const work = `let x = 0; for (let i = 0; i < 2e6; i++) x += Math.sqrt(i); console.log("done", x > 0);`;

  async function run(script: string, env: Record<string, string> = {}) {
    using dir = tempDir("sampling-profiler", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, ...env },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const profiles = join(String(dir), "missing", "profiles");
    const reports = existsSync(profiles) ? readdirSync(profiles) : [];
    return {
      stdout,
      stderr,
      reports: reports.map(name => readFileSync(join(profiles, name), "utf8").includes("Top functions as")),
      exitCode,
    };
  }
  const expected = { stdout: "done true\n", stderr: "", reports: [true], exitCode: 0 };

  it("is written when startSamplingProfiler is given a missing directory", async () => {
    expect(await run(`require("bun:jsc").startSamplingProfiler("missing/profiles"); ${work}`)).toEqual(expected);
  });

  it("is written on process.exit() when BUN_JSC_samplingProfilerPath is a missing directory", async () => {
    const env = { BUN_JSC_useSamplingProfiler: "1", BUN_JSC_samplingProfilerPath: "missing/profiles" };
    expect(await run(`${work} process.exit(0);`, env)).toEqual(expected);
  });

  it.skipIf(isWindows)("does not stop the profiler when a signal turns out not to end the process", async () => {
    const script = `const { samplingProfilerStackTraces, startSamplingProfiler } = require("bun:jsc");
      startSamplingProfiler("missing/profiles");
      process.kill(process.pid, "SIGWINCH");
      samplingProfilerStackTraces();
      let samples = 0;
      for (const end = performance.now() + 2000; !samples && performance.now() < end; ) {
        for (const end = performance.now() + 5; performance.now() < end; );
        samples = samplingProfilerStackTraces().traces.length;
      }
      console.log("done", samples > 0);`;
    expect(await run(script, { BUN_OPTIONS: "--cpu-prof" })).toEqual(expected);
  });

  // Builds with assertions aborted.
  it("is written for a Worker that is terminated", async () => {
    const worker = `require("bun:jsc").startSamplingProfiler("missing/profiles"); ${work} postMessage(0); for (;;);`;
    const script = `const worker = new Worker("data:text/javascript," + encodeURIComponent(${JSON.stringify(worker)}));
      worker.onmessage = () => worker.terminate();`;
    expect(await run(script)).toEqual(expected);
  });
});

it("Bun.gc(true) collects the arguments of a call that started the optimizing compiler", async () => {
  using dir = tempDir("gc-with-a-compilation", {
    "index.cjs": `const { optimizeNextInvocation, noInline } = require("bun:jsc");
      function read(object) { return object.x + 1; }
      noInline(read);
      function pass() { const object = { x: 1 }; read(object); return new WeakRef(object); }
      for (let i = 0; i < 5; i++) read({ x: i });
      optimizeNextInvocation(read);
      const ref = pass();
      setImmediate(() => { Bun.gc(true); console.log(ref.deref()); });`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.cjs"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_JSC_useLLInt: "0", BUN_JSC_maximumOptimizationDelay: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "undefined\n", stderr: "", exitCode: 0 });
});

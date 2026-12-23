// Runs alone: it compares what a timer samples with a clock.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";
import inspector from "node:inspector";
import inspectorPromises from "node:inspector/promises";
import { join } from "node:path";

// Mirrors how vitest's @vitest/coverage-v8 provider drives the inspector: a
// promise Session, Profiler.enable, startPreciseCoverage, evaluating modules
// through node:vm, then takePreciseCoverage.
const coverageVmFixture = `
import { Session } from "node:inspector/promises";
import vm from "node:vm";

const callCount = process.argv[2] === "true";
const detailed = process.argv[3] === "true";

const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount, detailed });

const code = [
  "function add(a, b) {",
  "  return a + b;",
  "}",
  "function classify(n) {",
  "  if (n < 0) {",
  "    return 'negative';",
  "  }",
  "  return 'positive';",
  "}",
  "function neverCalled(x) {",
  "  return x * 2;",
  "}",
  "({ add, classify, neverCalled });",
].join("\\n");
const url = "file:///inspector-coverage-fixture/virtual.js";
const exported = vm.runInThisContext(code, { filename: url });
exported.add(1, 2);
exported.add(3, 4);
exported.add(5, 6);
exported.classify(1);
exported.classify(2);

const coverage = await session.post("Profiler.takePreciseCoverage");
await session.post("Profiler.stopPreciseCoverage");
await session.post("Profiler.disable");
session.disconnect();

const entry = coverage.result.find(script => script.url === url);
console.log(
  JSON.stringify({
    codeLength: code.length,
    timestampType: typeof coverage.timestamp,
    offsets: {
      addBody: code.indexOf("return a + b"),
      negativeReturn: code.indexOf("'negative'"),
      positiveReturn: code.indexOf("'positive'"),
      neverCalledBody: code.indexOf("x * 2"),
    },
    entry,
  }),
);
`;

const coverageImportFixture = `
import { Session } from "node:inspector/promises";

const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });

const { double } = await import("./covered-module.mjs");
double(2);
double(3);

const coverage = await session.post("Profiler.takePreciseCoverage");
await session.post("Profiler.stopPreciseCoverage");
session.disconnect();

const entry = coverage.result.find(script => script.url.endsWith("covered-module.mjs"));
console.log(
  JSON.stringify({
    url: entry?.url ?? null,
    functionCounts: entry ? entry.functions.map(f => f.ranges[0].count) : null,
  }),
);
`;

const coveredModuleFixture = `
export function double(x) {
  return x * 2;
}

export function neverCalled(x) {
  return x + 1;
}
`;

// The exported-declaration form makes JSC emit a zero-width basic block past
// the end of the function, and an empty vm script would get a zero-width
// whole-script range (issue #39821).
const zeroWidthRangeFixture = `
import { Session } from "node:inspector/promises";
import vm from "node:vm";

const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });

const { f } = await import("./exported-fn.mjs");
f(1);
vm.runInThisContext("", { filename: "file:///empty-script.js" });

const coverage = await session.post("Profiler.takePreciseCoverage");
await session.post("Profiler.stopPreciseCoverage");
session.disconnect();

const zeroWidth = [];
let rangeCount = 0;
for (const script of coverage.result) {
  for (const fn of script.functions) {
    for (const range of fn.ranges) {
      rangeCount++;
      if (range.startOffset >= range.endOffset) {
        zeroWidth.push({ url: script.url, ...range });
      }
    }
  }
}
const entry = coverage.result.find(script => script.url.endsWith("exported-fn.mjs"));
console.log(JSON.stringify({ rangeCount, zeroWidth, fixtureRanges: entry?.functions.length ?? 0 }));
`;

// Picks the entry whose primary range most tightly encloses the offset, the
// same way a coverage consumer attributes an AST node to a function.
function entryCoveringOffset(functions: any[], offset: number) {
  let best: any;
  for (const fn of functions) {
    const range = fn.ranges[0];
    if (range.startOffset <= offset && offset < range.endOffset) {
      if (
        !best ||
        range.startOffset > best.ranges[0].startOffset ||
        (range.startOffset === best.ranges[0].startOffset && range.endOffset < best.ranges[0].endOffset)
      ) {
        best = fn;
      }
    }
  }
  return best;
}

describe("node:inspector", () => {
  describe("Session", () => {
    let session: inspector.Session;

    beforeEach(() => {
      session = new inspector.Session();
    });

    afterEach(() => {
      try {
        session.disconnect();
      } catch {
        // Ignore if already disconnected
      }
    });

    test("Session is a constructor", () => {
      expect(inspector.Session).toBeInstanceOf(Function);
      expect(session).toBeInstanceOf(inspector.Session);
    });

    test("Session extends EventEmitter", () => {
      expect(typeof session.on).toBe("function");
      expect(typeof session.emit).toBe("function");
      expect(typeof session.removeListener).toBe("function");
    });

    test("connect() establishes connection", () => {
      expect(() => session.connect()).not.toThrow();
    });

    test("connect() throws if already connected", () => {
      session.connect();
      expect(() => session.connect()).toThrow("already connected");
    });

    test("connectToMainThread() throws ERR_INSPECTOR_NOT_WORKER on the main thread", () => {
      expect(() => session.connectToMainThread()).toThrow(
        expect.objectContaining({ code: "ERR_INSPECTOR_NOT_WORKER" }),
      );
    });

    test("disconnect() closes connection cleanly", () => {
      session.connect();
      expect(() => session.disconnect()).not.toThrow();
    });

    test("disconnect() is a no-op if not connected", () => {
      expect(() => session.disconnect()).not.toThrow();
    });

    test("post() throws if not connected", () => {
      expect(() => session.post("Profiler.enable")).toThrow("not connected");
    });

    test("post() with callback calls callback with error if not connected", async () => {
      const { promise, resolve, reject } = Promise.withResolvers<Error>();
      session.post("Profiler.enable", err => {
        if (err) resolve(err);
        else reject(new Error("Expected error"));
      });
      const error = await promise;
      expect(error.message).toContain("not connected");
    });
  });

  describe("Profiler", () => {
    let session: inspector.Session;

    beforeEach(() => {
      session = new inspector.Session();
      session.connect();
    });

    afterEach(() => {
      try {
        session.disconnect();
      } catch {
        // Ignore
      }
    });

    test("Profiler.enable succeeds", () => {
      const result: any = session.post("Profiler.enable");
      expect(result).toEqual({});
    });

    test("Profiler.disable succeeds", () => {
      session.post("Profiler.enable");
      const result: any = session.post("Profiler.disable");
      expect(result).toEqual({});
    });

    test("Profiler.start without enable throws", () => {
      expect(() => session.post("Profiler.start")).toThrow("not enabled");
    });

    test("Profiler.start after enable succeeds", () => {
      session.post("Profiler.enable");
      const result: any = session.post("Profiler.start");
      expect(result).toEqual({});
    });

    test("Profiler.stop without start throws", () => {
      session.post("Profiler.enable");
      expect(() => session.post("Profiler.stop")).toThrow("not started");
    });

    test("Profiler.stop returns valid profile", () => {
      session.post("Profiler.enable");
      session.post("Profiler.start");

      // Do some work to generate profile data
      let sum = 0;
      for (let i = 0; i < 10000; i++) {
        sum += Math.sqrt(i);
      }

      const result: any = session.post("Profiler.stop");

      expect(result).toHaveProperty("profile");
      const profile = result.profile;

      // Validate profile structure
      expect(profile).toHaveProperty("nodes");
      expect(profile).toHaveProperty("startTime");
      expect(profile).toHaveProperty("endTime");
      expect(profile).toHaveProperty("samples");
      expect(profile).toHaveProperty("timeDeltas");

      expect(profile.nodes).toBeArray();
      expect(profile.nodes.length).toBeGreaterThanOrEqual(1);

      // First node should be (root)
      const rootNode = profile.nodes[0];
      expect(rootNode).toHaveProperty("id", 1);
      expect(rootNode).toHaveProperty("callFrame");
      expect(rootNode.callFrame).toHaveProperty("functionName", "(root)");
      expect(rootNode.callFrame).toHaveProperty("scriptId", "0");
      expect(rootNode.callFrame).toHaveProperty("url", "");
      expect(rootNode.callFrame).toHaveProperty("lineNumber", -1);
      expect(rootNode.callFrame).toHaveProperty("columnNumber", -1);
    });

    test("complete enable->start->stop workflow", () => {
      // Enable profiler
      const enableResult: any = session.post("Profiler.enable");
      expect(enableResult).toEqual({});

      // Start profiling
      const startResult: any = session.post("Profiler.start");
      expect(startResult).toEqual({});

      // Do some work
      function fibonacci(n: number): number {
        if (n <= 1) return n;
        return fibonacci(n - 1) + fibonacci(n - 2);
      }
      fibonacci(20);

      // Stop profiling
      const stopResult = session.post("Profiler.stop");
      expect(stopResult).toHaveProperty("profile");

      // Disable profiler
      const disableResult: any = session.post("Profiler.disable");
      expect(disableResult).toEqual({});
    });

    test("samples and timeDeltas have same length", () => {
      session.post("Profiler.enable");
      session.post("Profiler.start");

      // Do some work
      let sum = 0;
      for (let i = 0; i < 5000; i++) {
        sum += Math.sqrt(i);
      }

      const result: any = session.post("Profiler.stop");
      const profile = result.profile;

      expect(profile.samples.length).toBe(profile.timeDeltas.length);
    });

    test("samples reference valid node IDs", () => {
      session.post("Profiler.enable");
      session.post("Profiler.start");

      // Do some work
      let sum = 0;
      for (let i = 0; i < 5000; i++) {
        sum += Math.sqrt(i);
      }

      const result: any = session.post("Profiler.stop");
      const profile = result.profile;

      const nodeIds = new Set(profile.nodes.map((n: any) => n.id));
      for (const sample of profile.samples) {
        expect(nodeIds.has(sample)).toBe(true);
      }
    });

    test("Profiler.setSamplingInterval works", () => {
      session.post("Profiler.enable");
      const result: any = session.post("Profiler.setSamplingInterval", { interval: 500 });
      expect(result).toEqual({});
    });

    test("Profiler.setSamplingInterval throws if profiler is running", () => {
      session.post("Profiler.enable");
      session.post("Profiler.start");
      expect(() => session.post("Profiler.setSamplingInterval", { interval: 500 })).toThrow(
        "Cannot change sampling interval while profiler is running",
      );
      session.post("Profiler.stop");
    });

    test("Profiler.setSamplingInterval requires positive interval", () => {
      session.post("Profiler.enable");
      expect(() => session.post("Profiler.setSamplingInterval", { interval: 0 })).toThrow();
      expect(() => session.post("Profiler.setSamplingInterval", { interval: -1 })).toThrow();
    });

    test.each([1.5, 2 ** 31, NaN])("Profiler.setSamplingInterval rejects %p", async interval => {
      const { promise, resolve } = Promise.withResolvers<any>();
      session.post("Profiler.setSamplingInterval", { interval }, resolve);
      expect(await promise).toMatchObject({
        code: "ERR_INSPECTOR_COMMAND",
        message: "Inspector error -32602: Invalid parameters",
      });
    });

    test("double Profiler.start is a no-op", () => {
      session.post("Profiler.enable");
      session.post("Profiler.start");
      const result: any = session.post("Profiler.start");
      expect(result).toEqual({});
      session.post("Profiler.stop");
    });

    test("profiler can be restarted after stop", () => {
      // First run
      session.post("Profiler.enable");
      session.post("Profiler.start");
      let sum = 0;
      for (let i = 0; i < 1000; i++) sum += i;
      const result1: any = session.post("Profiler.stop");
      expect(result1).toHaveProperty("profile");

      // Second run
      session.post("Profiler.start");
      for (let i = 0; i < 1000; i++) sum += i;
      const result2: any = session.post("Profiler.stop");
      expect(result2).toHaveProperty("profile");

      // Both profiles should be valid
      expect(result1.profile.nodes.length).toBeGreaterThanOrEqual(1);
      expect(result2.profile.nodes.length).toBeGreaterThanOrEqual(1);
    });

    test("disconnect() stops running profiler", () => {
      session.post("Profiler.enable");
      session.post("Profiler.start");
      session.disconnect();

      // Create new session and verify profiler was stopped
      const session2 = new inspector.Session();
      session2.connect();
      session2.post("Profiler.enable");

      // This should work without error (profiler is not running)
      const result: any = session2.post("Profiler.setSamplingInterval", { interval: 500 });
      expect(result).toEqual({});
      session2.disconnect();
    });
  });

  // https://github.com/oven-sh/bun/issues/44077
  // The timers in these fixtures are the waits being profiled.
  describe.concurrent("(idle)", () => {
    async function run(script: string, env = bunEnv, expectedStderr: unknown = expect.any(String)) {
      const fixture = `
        import { Session } from "node:inspector";

        const session = new Session();
        session.connect();
        session.post("Profiler.enable");
        // On Windows, starting the collector's threads blocks until they have run, which is long on a busy machine.
        Bun.gc(true);

        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

        function busy(ms) {
          const end = performance.now() + ms;
          while (performance.now() < end);
        }

        async function profileWait() {
          let result;
          for (let ms = 20; ms < 2000 && !result?.idleSamples; ms *= 2) {
            session.post("Profiler.start");
            await sleep(ms);
            result = await stop();
          }
          return result;
        }

        function stop() {
          const { promise, resolve, reject } = Promise.withResolvers();
          session.post("Profiler.stop", (error, result) => (error ? reject(error) : resolve(summarize(result.profile))));
          return promise;
        }

        function summarize({ nodes, samples, timeDeltas, startTime, endTime }) {
          const idleNode = nodes.find(node => node.callFrame.functionName === "(idle)");
          const untilEnd = endTime - startTime - timeDeltas.reduce((sum, delta) => sum + delta, 0);
          let idle = 0;
          samples.forEach((id, i) => {
            if (id === idleNode?.id) idle += (timeDeltas[i + 1] ?? untilEnd) / 1000;
          });
          const programNode = nodes.find(node => node.callFrame.functionName === "(program)" && !node.callFrame.url);
          return {
            callFrame: idleNode?.callFrame,
            isChildOfRoot: !!nodes[0].children?.includes(idleNode?.id),
            idleSamples: samples.filter(id => id === idleNode?.id).length,
            programSamples: samples.filter(id => id === programNode?.id).length,
            idle,
            sampleCount: samples.length,
            duration: (endTime - startTime) / 1000,
          };
        }

        ${script}
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toEqual({ stderr: expectedStderr, exitCode: 0 });
      return JSON.parse(stdout);
    }

    test("a wait between two calls", async () => {
      const { waited, idle, callFrame, isChildOfRoot } = await run(`
        session.post("Profiler.start");
        busy(100);
        const start = performance.now();
        await sleep(400);
        const waited = performance.now() - start;
        busy(300);
        console.log(JSON.stringify({ waited, ...(await stop()) }));
      `);
      expect({ callFrame, isChildOfRoot }).toEqual({
        callFrame: { functionName: "(idle)", scriptId: "0", url: "", lineNumber: -1, columnNumber: -1 },
        isChildOfRoot: true,
      });
      expect(idle).toBeWithin(waited / 2, waited + 150);
    });

    test("native code between two calls is (program)", async () => {
      using dir = tempDir("inspector-profiler-program", {
        "strings.json": JSON.stringify(Array.from({ length: 30_000 }, (_, i) => `string ${i}`)),
      });
      const { programSamples, idleSamples, sampleCount } = await run(`
        const file = Bun.file(${JSON.stringify(join(String(dir), "strings.json"))});
        let result;
        // A thread that is kept from running collects samples wherever it happens to be.
        for (let ms = 100; ms < 2000; ms *= 2) {
          session.post("Profiler.start");
          // It is parsed once it has been read.
          for (const end = performance.now() + ms; performance.now() < end; ) await file.json();
          busy(5);
          result = await stop();
          if (result.programSamples > Math.max(5, (result.sampleCount - result.idleSamples) / 2)) break;
        }
        console.log(JSON.stringify(result));
      `);
      expect(programSamples).toBeGreaterThan(Math.max(5, (sampleCount - idleSamples) / 2));
    });

    test("is not sampled more often than the sampling interval", async () => {
      const { waited, idleSamples } = await run(`
        session.post("Profiler.setSamplingInterval", { interval: 50_000 });
        session.post("Profiler.start");
        const start = performance.now();
        await sleep(400);
        const waited = performance.now() - start;
        console.log(JSON.stringify({ waited, ...(await stop()) }));
      `);
      // Each interval varies by up to a fifth.
      expect(idleSamples).toBeWithin(1, waited / 40 + 2);
    });

    test("a profile has none of the waits from before it started", async () => {
      const { first, second } = await run(`
        const first = await profileWait();
        await sleep(100);
        session.post("Profiler.start");
        busy(50);
        console.log(JSON.stringify({ first, second: await stop() }));
      `);
      expect(first.idleSamples).toBeGreaterThan(0);
      expect(second.idleSamples).toBe(0);
    });

    test("a profile has none of the calls from before it started", async () => {
      const names = await run(`
        require("bun:jsc").startSamplingProfiler();
        (function before() {
          busy(200);
        })();
        session.post("Profiler.start");
        busy(50);
        session.post("Profiler.stop", (error, { profile }) => {
          console.log(JSON.stringify(profile.nodes.map(node => node.callFrame.functionName)));
        });
      `);
      expect(names).not.toContain("before");
    });

    test("a profile ends when it is stopped, not with its last sample", async () => {
      const { elapsed, duration } = await run(`
        session.post("Profiler.setSamplingInterval", { interval: 60_000_000 });
        session.post("Profiler.start");
        const start = performance.now();
        busy(100);
        const elapsed = performance.now() - start;
        console.log(JSON.stringify({ elapsed, ...(await stop()) }));
      `);
      expect(duration).toBeGreaterThan(elapsed - 1);
    });

    test("a profile that is full ends there", async () => {
      const result = await run(
        `let result;
         for (let ms = 20; ms < 1000; ms *= 2) {
           session.post("Profiler.start");
           busy(ms);
           await sleep(ms);
           const { sampleCount, duration } = await stop();
           result = { sampleCount, endsBeforeTheWait: duration < ms };
           if (sampleCount === 5 && result.endsBeforeTheWait) break;
         }
         console.log(JSON.stringify(result));`,
        { ...bunEnv, BUN_JSC_forceSamplingProfilerToBeFullAtSize: "5" },
        expect.stringContaining("there was no room for more samples"),
      );
      expect(result).toEqual({ sampleCount: 5, endsBeforeTheWait: true });
    });

    test("sessions do not share a profile or an interval", async () => {
      const result = await run(`
        import { noInline } from "bun:jsc";
        const post = (session, method, params) => new Promise(resolve => session.post(method, params, (error, result) => resolve(error?.code ?? result)));
        const names = ({ profile }) => ["first", "second", "third"].filter(name => profile.nodes.some(node => node.callFrame.functionName === name));
        const [first, second, third] = [function first(ms) { busy(ms); }, function second(ms) { busy(ms); }, function third(ms) { busy(ms); }];
        [first, second, third].forEach(noInline);

        let result;
        // On a busy machine the sampler may not run once in the shorter times.
        for (let ms = 30; ms < 500 && !(result?.inner.length && result.outer.length === 3 && !result.isSlow[2]); ms *= 4) {
          const [other, slow] = [new Session(), new Session()];
          for (const session of [other, slow]) session.connect(), session.post("Profiler.enable");

          session.post("Profiler.start");
          first(ms);
          const stopBeforeStart = await post(other, "Profiler.stop");
          const intervalOfRunning = await post(session, "Profiler.setSamplingInterval", { interval: 500 });
          const intervalOfAnother = await post(slow, "Profiler.setSamplingInterval", { interval: 60_000_000 });
          slow.post("Profiler.start");
          other.post("Profiler.start");
          second(ms);
          const inner = await post(other, "Profiler.stop");
          other.disconnect();
          third(ms);
          const outer = await post(session, "Profiler.stop");
          const slowSamples = (await post(slow, "Profiler.stop")).profile.samples.length;

          slow.post("Profiler.disable");
          slow.post("Profiler.enable");
          slow.post("Profiler.start");
          first(ms);
          const afterDisable = (await post(slow, "Profiler.stop")).profile.samples.length;
          slow.disconnect();
          slow.connect();
          slow.post("Profiler.enable");
          slow.post("Profiler.start");
          first(ms);
          const afterDisconnect = (await post(slow, "Profiler.stop")).profile.samples.length;
          slow.disconnect();

          result = {
            stopBeforeStart, intervalOfRunning, intervalOfAnother, inner: names(inner), outer: names(outer),
            isSlow: [slowSamples, afterDisable, afterDisconnect].map(count => count <= 1),
          };
        }
        console.log(JSON.stringify(result));
      `);
      expect(result).toEqual({
        stopBeforeStart: "ERR_INSPECTOR_COMMAND",
        intervalOfRunning: "ERR_INSPECTOR_COMMAND",
        intervalOfAnother: {},
        inner: ["second"],
        outer: ["first", "second", "third"],
        isSlow: [true, true, false],
      });
    });

    test("a profile does not wait for the interval of the one before it", async () => {
      const { sampleCount } = await run(`
        let result;
        for (let ms = 30; ms < 2000 && !(result?.sampleCount > 1); ms *= 4) {
          session.post("Profiler.setSamplingInterval", { interval: 60_000_000 });
          session.post("Profiler.start");
          await sleep(ms);
          await stop();
          session.post("Profiler.setSamplingInterval", { interval: 1000 });
          session.post("Profiler.start");
          await sleep(ms);
          result = await stop();
        }
        console.log(JSON.stringify(result));
      `);
      expect(sampleCount).toBeGreaterThan(1);
    });

    test("a profile leaves bun:jsc's profile() without a limit on the depth", async () => {
      const depth = await run(`
        import { noInline, profile } from "bun:jsc";
        session.post("Profiler.start");
        await stop();
        function recurse(depth) {
          return depth ? recurse(depth - 1) + 1 : busy(100);
        }
        noInline(recurse);
        let depth = 0;
        for (const end = performance.now() + 3000; depth <= 260 && performance.now() < end; ) {
          const { traces } = profile(recurse, 30_000, 270).stackTraces;
          depth = Math.max(depth, ...traces.map(trace => trace.frames.length));
        }
        console.log(depth);
      `);
      expect(depth).toBeGreaterThan(260);
    });

    test("a profile keeps the functions that only its samples refer to", async () => {
      const names = await run(`
        import { edenGC, fullGC } from "bun:jsc";
        const call = (name, ms) => new Function("busy", \`(function \${name}() { busy(\${ms}); })();\`)(busy);
        function collectAndReuse() {
          for (const collect of [edenGC, fullGC, edenGC, () => Bun.gc(true)]) collect();
          for (let i = 0; i < 100; i++) call("other" + i, 0);
        }
        let names = [];
        for (let ms = 10; ms < 2000 && names.length < 2; ms *= 2) {
          session.post("Profiler.start");
          call("first", ms);
          collectAndReuse();
          call("last", ms);
          collectAndReuse();
          const { nodes } = session.post("Profiler.stop").profile;
          names = ["first", "last"].filter(name => nodes.some(node => node.callFrame.functionName === name));
        }
        console.log(JSON.stringify(names));
      `);
      expect(names).toEqual(["first", "last"]);
    });

    test.each(["discard", "stop"])("what a session keeps its profile in takes any calls, %s() first", async first => {
      const result = await run(`
        const other = new Session();
        other.connect();
        other.post("Profiler.enable");
        for (const each of [session, other]) each.post("Profiler.start");
        // Bun.deepMatch() compares private fields too.
        const found = new Set();
        Object.defineProperty(Function.prototype, "getter", { enumerable: true, get() { found.add(this); } });
        Bun.deepMatch(session, other);
        for (const each of found) if (each.name === "${first}") each();
        const running = [...found].filter(each => each.name === "isRunning").map(each => each());
        for (const operands of [[], [3], ["text"], [{}]]) for (const each of found) each(...operands);
        const errors = [session, other].map(each => {
          try { each.post("Profiler.stop"); } catch (error) { return error.message; }
        });
        console.log(JSON.stringify({ found: [...new Set([...found].map(each => each.name))].sort(), running, errors }));
      `);
      const error = "Inspector error -32000: Profiler is not started";
      expect(result).toEqual({
        found: ["discard", "isRunning", "stop"],
        running: [false, false],
        errors: [error, error],
      });
    });

    test("the other functions in it may outlive stop()", async () => {
      const result = await run(`
        function take() {
          const sessions = [new Session(), new Session()];
          for (const each of sessions) each.connect(), each.post("Profiler.enable"), each.post("Profiler.start");
          const found = new Set();
          Object.defineProperty(Function.prototype, "getter", { enumerable: true, configurable: true, get() { found.add(this); } });
          Bun.deepMatch(...sessions);
          delete Function.prototype.getter;
          new Function("busy", "(function sampled() { busy(3); })()")(busy);
          const { stop, isRunning, discard } = Object.groupBy(found, each => each.name);
          return { stops: stop.map(each => new WeakRef(each)), others: [...isRunning, ...discard] };
        }
        const taken = Array.from({ length: 10 }, take);
        const alive = () => taken.flatMap(each => each.stops).filter(each => each.deref()).length;
        const before = alive();
        for (const end = performance.now() + 3000; alive() && performance.now() < end; Bun.gc(true)) await sleep(1);
        const after = alive();
        // These take the cells of the dead ones.
        for (let i = 0; i < 5; i++) take(), Bun.gc(true);
        for (const { others } of taken) for (const each of others) each();
        console.log(JSON.stringify({ before, after }));
      `);
      expect(result).toEqual({ before: 20, after: 0 });
    });

    const endedByTheSession = [
      ["Profiler.stop", `session.post("Profiler.start"); during(); await stop();`],
      ["Profiler.disable", `session.post("Profiler.start"); during(); session.post("Profiler.disable");`],
      ["disconnect()", `session.post("Profiler.start"); during(); session.disconnect();`],
    ];
    // More than get an allocation of their own.
    const manySessions = `
      for (let i = 0; i < 25; i++) {
        startedSession().post("Profiler.stop");
        startedSession().post("Profiler.disable");
        startedSession().disconnect();
        startedSession(during);
      }`;
    test.if(isLinux).each([
      ...endedByTheSession,
      // A collection would end it too.
      ...endedByTheSession.map(([name, code]) => [name + " alone", code, { ...bunEnv, BUN_JSC_useGC: "0" }]),
      ["a session that is collected", `startedSession(during);`],
      ["sessions that are collected, whatever became of their profiles", manySessions],
      ["these, while the collector never rests", manySessions, { ...bunEnv, BUN_JSC_collectContinuously: "1" }],
      [
        "a session that only a function in its samples leads to",
        `(() => {
           const session = startedSession();
           sampleTwice(function work() {
             return busy(5), session;
           });
         })();`,
      ],
      ["profile()", `profile(during);`],
      ["profile() of a function that throws", `try { profile(() => { during(); throw 0; }); } catch {}`],
      ["profile() of an async function", `await profile(async () => during());`],
      ["profile() of a function that rejects", `await profile(async () => { during(); throw 0; }).catch(() => {});`],
      [
        "a promise that profile() waits for in vain",
        // The second call overwrites what the first one left on the stack, which a collection takes for references.
        `for (const settles of [false, true]) profile(() => (during(), new Promise(resolve => settles && resolve())));`,
      ],
      [
        "a promise that only a function in its samples could resolve",
        `profile(() => {
           const { promise, resolve } = Promise.withResolvers();
           sampleTwice(function work() {
             return busy(5), resolve;
           });
           return promise;
         });`,
      ],
    ] as [string, string, typeof bunEnv?][])(
      "the sampler's thread ends with %s",
      async (_, statements, env = bunEnv) => {
        const samplers = await run(
          `
        import { profile } from "bun:jsc";
        import { readdirSync, readFileSync } from "node:fs";
        // What is left of "jsc.sampling-profiler.thread".
        const count = () =>
          readdirSync("/proc/self/task").filter(thread => {
            try {
              return readFileSync("/proc/self/task/" + thread + "/comm", "utf8").trim() === "thread";
            } catch {}
          }).length;
        function during() {
          for (const end = performance.now() + 3000; !count(); ) if (performance.now() > end) process.exit(1);
        }
        function startedSession(meanwhile) {
          const session = new Session();
          session.connect();
          session.post("Profiler.enable");
          session.post("Profiler.start");
          meanwhile?.();
          return session;
        }
        // With the same interval, a profile shares all its samples but the first.
        function sampleTwice(work) {
          const samples = () =>
            profile(work).stackTraces.traces.filter(trace => trace.frames.some(frame => frame.name === "work"));
          for (const end = performance.now() + 3000; samples().length < 2; ) if (performance.now() > end) process.exit(1);
        }
        ${statements}
        for (const end = performance.now() + 3000; count() && performance.now() < end; Bun.gc(true)) await sleep(1);
        console.log(count());
      `,
          env,
        );
        expect(samplers).toBe(0);
      },
    );

    // Node reports most of this as (idle), like all native code after a callback:
    // https://github.com/nodejs/node/blob/v26.12.1/src/api/callback.cc#L156
    test("is not the time of a poll that cannot block", async () => {
      const { polling, waiting } = await run(`
        session.post("Profiler.start");
        const end = performance.now() + 300;
        while (performance.now() < end) await new Promise(setImmediate);
        const polling = await stop();
        console.log(JSON.stringify({ polling, waiting: await profileWait() }));
      `);
      expect(polling.idleSamples).toBe(0);
      expect(waiting.idleSamples).toBeGreaterThan(0);
    });

    test("ends where an I/O callback begins, also if that callback stops the profile", async () => {
      using peer = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket, delay) {
            setTimeout(() => socket.write("."), Number(delay.toString()));
          },
        },
      });
      const { waited, idle } = await run(`
        const delays = [50, 400];
        let start;
        let waited = 0;
        function next(socket) {
          socket.write(String(delays.shift()));
          start = performance.now();
        }
        await Bun.connect({
          hostname: "127.0.0.1",
          port: ${peer.port},
          socket: {
            open(socket) {
              session.post("Profiler.setSamplingInterval", { interval: 5000 });
              session.post("Profiler.start");
              next(socket);
            },
            async data(socket) {
              waited += performance.now() - start;
              busy(500);
              if (delays.length) return next(socket);
              const profile = stop();
              socket.end();
              console.log(JSON.stringify({ waited, ...(await profile) }));
            },
          },
        });
      `);
      expect(waited).toBeGreaterThan(400);
      expect(idle).toBeWithin(waited / 2, waited + 250);
    });
  });

  describe("callback API", () => {
    test("post() with callback receives result", async () => {
      const session = new inspector.Session();
      session.connect();

      const { promise, resolve } = Promise.withResolvers<any>();
      session.post("Profiler.enable", (err, result) => {
        resolve({ err, result });
      });

      const { err, result } = await promise;
      expect(err).toBeNull();
      expect(result).toEqual({});
      session.disconnect();
    });

    test("post() with callback receives error", async () => {
      const session = new inspector.Session();
      session.connect();

      const { promise, resolve } = Promise.withResolvers<any>();
      session.post("Profiler.start", (err, result) => {
        resolve({ err, result });
      });

      const { err, result } = await promise;
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toContain("not enabled");
      session.disconnect();
    });
  });

  describe("unsupported methods", () => {
    test("unsupported method throws ERR_INSPECTOR_COMMAND", () => {
      const session = new inspector.Session();
      session.connect();
      expect(() => session.post("Runtime.evaluate")).toThrow(
        expect.objectContaining({ code: "ERR_INSPECTOR_COMMAND" }),
      );
      session.disconnect();
    });
  });

  describe("precise coverage", () => {
    test("startPreciseCoverage requires Profiler.enable", () => {
      const session = new inspector.Session();
      session.connect();
      expect(() => session.post("Profiler.startPreciseCoverage")).toThrow("Profiler is not enabled");
      expect(() => session.post("Profiler.stopPreciseCoverage")).toThrow("Profiler is not enabled");
      session.disconnect();
    });

    test("takePreciseCoverage before startPreciseCoverage throws", () => {
      const session = new inspector.Session();
      session.connect();
      session.post("Profiler.enable");
      expect(() => session.post("Profiler.takePreciseCoverage")).toThrow("Precise coverage has not been started.");
      session.disconnect();
    });

    test("Profiler.disable stops precise coverage, like V8", () => {
      const session = new inspector.Session();
      session.connect();
      session.post("Profiler.enable");
      session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
      session.post("Profiler.disable");
      session.post("Profiler.enable");
      expect(() => session.post("Profiler.takePreciseCoverage")).toThrow("Precise coverage has not been started.");
      session.disconnect();
    });

    // Unlike V8 (which has always-on invocation counters), JSC has none, so
    // best-effort coverage is empty until startPreciseCoverage has run in the
    // process (once started, the profiler stays for the VM's lifetime).
    test("getBestEffortCoverage returns [] without a prior startPreciseCoverage", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const { Session } = require("node:inspector");
           const session = new Session();
           session.connect();
           console.log(JSON.stringify(session.post("Profiler.getBestEffortCoverage").result));`,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("[]\n");
      expect(exitCode).toBe(0);
    });

    // CDP contract: takePreciseCoverage resets execution counters, so a second
    // take reports the delta rather than the cumulative count.
    test.concurrent("takePreciseCoverage reports counts since the previous take", async () => {
      using dir = tempDir("inspector-coverage-delta", {
        "fixture.mjs": `
import { Session } from "node:inspector/promises";
import vm from "node:vm";
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const url = "file:///delta-fixture/virtual.js";
const f = vm.runInThisContext("function f(){return 1}; f", { filename: url });
f(); f(); f();
const first = await session.post("Profiler.takePreciseCoverage");
f();
const second = await session.post("Profiler.takePreciseCoverage");
await session.post("Profiler.stopPreciseCoverage");
session.disconnect();
const bodyOffset = "function f(){".length;
const countFor = c => {
  const entry = c.result.find(s => s.url === url);
  // Innermost function entry that covers the body of f().
  const fn = entry?.functions
    .filter(f => f.ranges[0].startOffset <= bodyOffset && bodyOffset < f.ranges[0].endOffset)
    .sort((a, b) => a.ranges[0].endOffset - b.ranges[0].endOffset)[0];
  return fn?.ranges[0].count;
};
console.log(JSON.stringify({ first: countFor(first), second: countFor(second) }));
`,
      });
      await using proc = Bun.spawn({ cmd: [bunExe(), "fixture.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      expect(JSON.parse(stdout.trim())).toEqual({ first: 3, second: 1 });
    });

    // The VM's profiler outlives a stop, so a later start must re-base its
    // counters: executions between stop and the next start are not reported.
    test.concurrent("startPreciseCoverage after a stop counts from zero", async () => {
      using dir = tempDir("inspector-coverage-restart", {
        "fixture.mjs": `
import { Session } from "node:inspector/promises";
import vm from "node:vm";
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const url = "file:///restart-fixture/virtual.js";
const f = vm.runInThisContext("function f(){return 1}; f", { filename: url });
f();
await session.post("Profiler.takePreciseCoverage");
await session.post("Profiler.stopPreciseCoverage");
for (let i = 0; i < 100; i++) f();
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
f(); f();
const after = await session.post("Profiler.takePreciseCoverage");
session.disconnect();
const bodyOffset = "function f(){".length;
const entry = after.result.find(s => s.url === url);
const fn = entry?.functions
  .filter(f => f.ranges[0].startOffset <= bodyOffset && bodyOffset < f.ranges[0].endOffset)
  .sort((a, b) => a.ranges[0].endOffset - b.ranges[0].endOffset)[0];
console.log(JSON.stringify({ count: fn?.ranges[0].count }));
`,
      });
      await using proc = Bun.spawn({ cmd: [bunExe(), "fixture.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      expect(JSON.parse(stdout.trim())).toEqual({ count: 2 });
    });

    // What Node 26 lists for this script, less the "<instance_members_initializer>" of Fields and of Inner.
    test.concurrent("lists a function once, and nothing that is not in the text", async () => {
      using dir = tempDir("inspector-coverage-functions", {
        "fixture.mjs": `
import { Session } from "node:inspector/promises";
import vm from "node:vm";
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const code = [
  "class Fields { a = 1; ['b'] = 2; }",
  "class Derived extends Fields { }",
  "class Empty { }",
  "function around() { class Inner { c = 7; } new Inner; }",
  "new Fields; new Derived; new Empty; around();",
  "function* generator() { yield 3; }",
  "function* notResumed() { yield 4; }",
  "function* notCalled() { yield 5; }",
  "async function asynchronous() { await 6; }",
  "class Static { static { generator; } }",
  "[...generator()]; notResumed(); asynchronous();",
].join("\\n");
const url = "file:///functions-fixture/virtual.js";
vm.runInThisContext(code, { filename: url });
const { result } = await session.post("Profiler.takePreciseCoverage");
session.disconnect();
const functions = result.find(script => script.url === url).functions.map(({ ranges: [range] }) => [
  range.count,
  range.startOffset === 0 && range.endOffset === code.length ? "the script" : code.slice(range.startOffset, range.endOffset),
]);
console.log(JSON.stringify(functions));
`,
      });
      await using proc = Bun.spawn({ cmd: [bunExe(), "fixture.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      expect(JSON.parse(stdout.trim())).toEqual([
        [1, "the script"],
        [1, "function around() { class Inner { c = 7; } new Inner; }"],
        [1, "function* generator() { yield 3; }"],
        [1, "function* notResumed() { yield 4; }"],
        [0, "function* notCalled() { yield 5; }"],
        [1, "async function asynchronous() { await 6; }"],
        [1, "static { generator; }"],
      ]);
    });

    test.concurrent("lists a function that is the whole script", async () => {
      using dir = tempDir("inspector-coverage-whole-script", {
        "fixture.mjs": `
import { Session } from "node:inspector/promises";
import vm from "node:vm";
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const url = "file:///whole-script-fixture/virtual.js";
vm.runInThisContext("function whole() { }", { filename: url });
whole();
whole();
const notCalled = "file:///whole-script-fixture/not-called.js";
vm.runInThisContext("function never() { }", { filename: notCalled });
const { result } = await session.post("Profiler.takePreciseCoverage");
session.disconnect();
console.log(
  JSON.stringify([url, notCalled].map(url => result.find(script => script.url === url).functions.map(({ ranges }) => ranges))),
);
`,
      });
      await using proc = Bun.spawn({ cmd: [bunExe(), "fixture.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      expect(JSON.parse(stdout.trim())).toEqual([
        [[{ startOffset: 0, endOffset: 20, count: 1 }], [{ startOffset: 0, endOffset: 20, count: 2 }]],
        // The script ran, and only declared the function.
        [[{ startOffset: 0, endOffset: 20, count: 1 }], [{ startOffset: 0, endOffset: 20, count: 0 }]],
      ]);
    });

    test.concurrent("collects block coverage with call counts for vm scripts", async () => {
      using dir = tempDir("inspector-coverage-vm", {
        "fixture.mjs": coverageVmFixture,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.mjs", "true", "true"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      const { codeLength, timestampType, offsets, entry } = JSON.parse(stdout);

      expect(timestampType).toBe("number");
      expect(entry).toBeDefined();
      expect(entry.scriptId).toBeString();

      // Whole-script entry spans the entire source and ran once.
      expect(entry.functions[0].isBlockCoverage).toBe(true);
      expect(entry.functions[0].ranges[0]).toEqual({ startOffset: 0, endOffset: codeLength, count: 1 });

      // add() was called 3 times.
      const addEntry = entryCoveringOffset(entry.functions, offsets.addBody);
      expect(addEntry.isBlockCoverage).toBe(true);
      expect(addEntry.ranges[0].count).toBe(3);

      // classify() was called twice and never took the negative branch, so a
      // block range with count 0 covers the untaken branch.
      const classifyEntry = entryCoveringOffset(entry.functions, offsets.positiveReturn);
      expect(classifyEntry.ranges[0].count).toBe(2);
      expect(
        classifyEntry.ranges.some(
          (range: any) =>
            range.count === 0 &&
            range.startOffset <= offsets.negativeReturn &&
            offsets.negativeReturn < range.endOffset,
        ),
      ).toBe(true);

      // neverCalled() reports a single function-granularity range with count 0.
      const neverCalledEntry = entryCoveringOffset(entry.functions, offsets.neverCalledBody);
      expect(neverCalledEntry).toEqual({
        functionName: "",
        isBlockCoverage: false,
        ranges: [{ startOffset: expect.any(Number), endOffset: expect.any(Number), count: 0 }],
      });
    });

    test.concurrent("a function's range is its text, and the script is reported once", async () => {
      using dir = tempDir("inspector-coverage-ranges", {
        "fixture.cjs": `
          const inspector = require("node:inspector");
          const vm = require("node:vm");
          const code = [
            "function called(x) { if (x) { return 1; } return 2; }",
            "function neverCalled() { return 3; }",
            "const arrow = y => y;",
            "called(true); arrow(1);",
            "",
          ].join("\\n");
          const session = new inspector.Session();
          session.connect();
          session.post("Profiler.enable");
          session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
          vm.runInThisContext(code, { filename: "/virtual/ranges.js" });
          session.post("Profiler.takePreciseCoverage", (err, { result }) => {
            const { functions } = result.find(script => script.url.endsWith("/virtual/ranges.js"));
            console.log(JSON.stringify(functions.map(f => code.slice(f.ranges[0].startOffset, f.ranges[0].endOffset))));
          });
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      const [script, ...functions] = JSON.parse(stdout);
      expect(script).toStartWith("function called(x)");
      expect(script).toEndWith("arrow(1);\n");
      expect(functions).toEqual([
        "function called(x) { if (x) { return 1; } return 2; }",
        "function neverCalled() { return 3; }",
        "y => y",
      ]);
    });

    test.concurrent("what is skipped, or after a yield or an await that is not resumed, is a range", async () => {
      using dir = tempDir("inspector-coverage-skipped", {
        "fixture.cjs": `
          const inspector = require("node:inspector");
          const vm = require("node:vm");
          const code = [
            "function one() { return 1; }",
            "function parameter(v = one()) { return v; }",
            "function chain(o) { return o?.a(one()); }",
            "function assign(o) { o.a ||= one(); return o; }",
            "function* generator() { yield 1; one(); }",
            "async function stuck() { await new Promise(() => {}); one(); }",
            "parameter(1); parameter(); chain(); assign({ a: 1 }); generator().next(); stuck();",
            "",
          ].join("\\n");
          const session = new inspector.Session();
          session.connect();
          session.post("Profiler.enable");
          session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
          vm.runInThisContext(code, { filename: "/virtual/skipped.js" });
          session.post("Profiler.takePreciseCoverage", (err, { result }) => {
            const [script, ...functions] = result.find(script => script.url.endsWith("/virtual/skipped.js")).functions;
            console.log(
              JSON.stringify(functions.map(f => f.ranges.map(r => [r.count, code.slice(r.startOffset, r.endOffset)]))),
            );
          });
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      expect(JSON.parse(stdout)).toEqual([
        [[1, "function one() { return 1; }"]],
        [
          [2, "function parameter(v = one()) { return v; }"],
          [1, " one()"],
        ],
        [
          [1, "function chain(o) { return o?.a(one()); }"],
          [0, "?.a(one())"],
        ],
        [
          [1, "function assign(o) { o.a ||= one(); return o; }"],
          [0, " one()"],
        ],
        [
          [1, "function* generator() { yield 1; one(); }"],
          [0, " one(); "],
        ],
        [
          [1, "async function stuck() { await new Promise(() => {}); one(); }"],
          [0, " one(); "],
        ],
        [[1, "() => {}"]],
      ]);
    });

    test.concurrent("respects callCount: false and detailed: false", async () => {
      using dir = tempDir("inspector-coverage-flags", {
        "fixture.mjs": coverageVmFixture,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.mjs", "false", "false"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      const { offsets, entry } = JSON.parse(stdout);

      expect(entry).toBeDefined();
      for (const fn of entry.functions) {
        expect(fn.isBlockCoverage).toBe(false);
        expect(fn.ranges).toHaveLength(1);
        expect([0, 1]).toContain(fn.ranges[0].count);
      }
      // Counts are clamped to 0/1 when callCount is false.
      expect(entryCoveringOffset(entry.functions, offsets.addBody).ranges[0].count).toBe(1);
      expect(entryCoveringOffset(entry.functions, offsets.neverCalledBody).ranges[0].count).toBe(0);
    });

    test.concurrent("collects coverage for modules imported after start", async () => {
      using dir = tempDir("inspector-coverage-import", {
        "fixture.mjs": coverageImportFixture,
        "covered-module.mjs": coveredModuleFixture,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.mjs"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      const { url, functionCounts } = JSON.parse(stdout);

      // Filesystem-backed scripts are reported with file:// URLs, like V8.
      expect(url).toStartWith("file://");
      expect(url).toEndWith("covered-module.mjs");
      // double() ran twice, neverCalled() never ran.
      expect(functionCounts).toContain(2);
      expect(functionCounts).toContain(0);
    });

    // V8 never emits startOffset === endOffset; @bcoe/v8-coverage (vitest/c8
    // --coverage) recurses forever on a zero-width range (issue #39821).
    test.concurrent("never emits zero-width ranges", async () => {
      using dir = tempDir("inspector-coverage-zero-width", {
        "fixture.mjs": zeroWidthRangeFixture,
        "exported-fn.mjs": "export function f(x){return x}\n",
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.mjs"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      const { rangeCount, zeroWidth, fixtureRanges } = JSON.parse(stdout);

      // The fixture module was reported and coverage was non-trivial.
      expect(fixtureRanges).toBeGreaterThan(0);
      expect(rangeCount).toBeGreaterThan(0);
      // Every range across every script satisfies startOffset < endOffset.
      expect(zeroWidth).toEqual([]);
    });

    test.concurrent("lists a range only where its count is not that of the range it is in", async () => {
      using dir = tempDir("inspector-coverage-nested", {
        "fixture.cjs": `
          const inspector = require("node:inspector");
          const vm = require("node:vm");
          const code = [
            "function called(x) {",
            "  if (x) {",
            "    return 1;",
            "  }",
            "  return 2;",
            "}",
            "function neverCalled() {}",
            "called(0);",
          ].join("\\n");
          const session = new inspector.Session();
          session.connect();
          session.post("Profiler.enable");
          session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
          vm.runInThisContext(code, { filename: "/virtual/nested.js" });
          session.post("Profiler.takePreciseCoverage", (error, { result }) => {
            const { functions } = result.find(script => script.url.endsWith("/virtual/nested.js"));
            console.log(JSON.stringify(functions.map(f => f.ranges.map(r => [code.slice(r.startOffset, r.endOffset), r.count]))));
          });
        `,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.cjs"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      const [script, called, neverCalled] = JSON.parse(stdout);
      // The text between the two functions ran as often as the script: it is not a range,
      // and so nothing but the function's own range is next to "function neverCalled".
      expect(script).toHaveLength(1);
      expect(called).toEqual([
        ["function called(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}", 1],
        ["{\n    return 1;\n  }", 0],
      ]);
      expect(neverCalled).toEqual([["function neverCalled() {}", 0]]);
    });

    // A range is between « and », after its count. As in Node 26, but where it says otherwise.
    const rangesInFunctions: Record<string, string> = {
      "a return that is last": `
function f() {
  return 2;
}
f();
`,
      "a throw that is last": `
function f() {
  throw 1;
}
try { f() } catch {}
`,
      "after a return": `
function f() {
  return 2;«0:
  f();
»}
f();
`,
      "a function declaration after a return": `
function f() {
  return g();
  function g() {}
}
f();
`,
      "after an if that returns": `
function f(x) {
  if (x) {
    return 1;
  }«0:
  return 2;
»}
f(1);
`,
      "an if that is not taken": `
function f(x) {
  if (x) «0:{
    return 1;
  }»
  return 2;
}
f(0);
`,
      "an if that is last": `
function f(x) {
  g();
  if (x) «0:{
    g();
  }»
}
function g() {}
f(0);
`,
      "else": `
function f(x) {
  if (x) {
    g();
  }«0: else {
    g();
  }»
  g();
}
function g() {}
f(1);
`,
      "else if": `
function f(x) {
  if (x === 1) «0:{
    g();
  }» else if (x === 2) {
    g();
  }«0: else {
    g();
  }»
}
function g() {}
f(2);
`,
      "an if without braces": `
function f(x) {
  if (x)
    return 1;«0:
  return 2;
»}
f(1);
`,
      "an if in an if that is not taken": `
function f(x, y) {
  if (x) «0:{
    if (y) {
      g();
    }
    g();
  }»
  g();
}
function g() {}
f(0, 0);
`,
      "an if that is last in an if that is last": `
function f(x, y) {
  if (x) {
    g();
    if (y) «0:{
      g();
    }»
  }
}
function g() {}
f(1, 0);
`,
      // Node has the two as one range.
      "after an if that returns, in an if": `
function f(x, y) {
  if (x) {
    if (y) {
      return;
    }«0:
    g();
  }»«0:
  g();
»}
function g() {}
f(1, 1);
`,
      "two ifs that return": `
function f(x, y) {
  if (x) «0:{
    return 1;
  }»
  g();
  if (y) {
    return 2;
  }«0:
  g();
»}
function g() {}
f(0, 1);
`,
      // Node ends the range before `|| g()` and has what is after it as run.
      "a part of an expression after an if that returns": `
function f(x) {
  if (x) {
    return 1;
  }«0:
  let a = x || g();
  g();
»}
function g() {}
f(1);
`,
      "a break that is last": `
function f() {
  for (;;) {
    break;
  }
  g();
}
function g() {}
f();
`,
      "a continue that is last": `
function f() {
  for (let i = 0; i < 2; i++) «2:{
    continue;
  }»
  g();
}
function g() {}
f();
`,
      "a loop that is not entered": `
function f() {
  for (let i = 0; i < 0; i++) «0:{
    g();
  }»
}
function g() {}
f();
`,
      // Node has the last two as one range.
      "after an if that continues": `
function f() {
  for (let i = 0; i < 2; i++) «2:{
    if (i) «1:{
      continue;
    }»«1:
    g();
  }»»
}
function g() {}
f();
`,
      // Node has no count for the condition.
      "do while": `
function f() {
  let n = 0;
  do «3:{
    n++;
  }»«3: while (n < 3);»
  g();
}
function g() {}
f();
`,
      "for in": `
function f() {
  for (const x in {}) «0:{
    g();
  }»
  g();
}
function g() {}
f();
`,
      "a switch that returns": `
function f(x) {
  switch (x) {
    case 1:
      return 1;
    «0:default:
      return 2;»
  }
}
f(1);
`,
      "a switch that breaks": `
function f(x) {
  switch (x) {
    case 1:
      g();
      break;
    «0:case 2:
      g();
      break;»
  }
  g();
}
function g() {}
f(1);
`,
      "a switch that falls through": `
function f(x) {
  switch (x) {
    «0:case 1:
      g();»
    case 2:
      g();
  }
}
function g() {}
f(2);
`,
      "a try that returns": `
function f() {
  try {
    return 1;
  } finally {
  }
}
f();
`,
      // Node starts the range at `catch`.
      "try, catch and finally": `
function f() {
  try {
    g();
  }«0: catch (e) {
    g();
  }» finally {
    g();
  }
  g();
}
function g() {}
f();
`,
      "after a catch that throws": `
function f() {
  try {
    throw 1;
  } catch (e) {
    throw e;
  }«0:
  g();
»}
function g() {}
try { f() } catch {}
`,
      "after a block that returns": `
function f() {
  {
    return 1;
  }«0:
  g();
»}
function g() {}
f();
`,
      "a break with a label": `
function f() {
  a: for (;;) {
    for (;;) {
      break a;
    }«0:
    g();
  }»
  g();
}
function g() {}
f();
`,
      "an arrow function": `
const f = x => {
  if (x) {
    return 1;
  }«0:
  return 2;
»};
f(1);
`,
      "a generator": `
function* f(x) {
  if (x) {
    return 1;
  }«0:
  yield 2;
»}
[...f(1)];
`,
      "the script": `
var x = 1;
if (x) {
  x++;
}«0: else {
  x--;
}»
for (;;) {
  break;
}
`,
    };

    test.concurrent("the ranges in a function are the statements that do not have its count", async () => {
      const scripts = Object.fromEntries(
        Object.entries(rangesInFunctions).map(([name, marked]) => [name, marked.trim().replace(/«\d+:|»/g, "")]),
      );
      using dir = tempDir("inspector-coverage-ranges", {
        "scripts.json": JSON.stringify(scripts),
        "fixture.mjs": `
import { readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import vm from "node:vm";
const scripts = JSON.parse(readFileSync(new URL("./scripts.json", import.meta.url), "utf8"));
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const url = name => "file:///ranges/" + encodeURIComponent(name);
for (const name in scripts) vm.runInContext(scripts[name], vm.createContext({}), { filename: url(name) });
const { result } = await session.post("Profiler.takePreciseCoverage");
for (const name in scripts) {
  const ranges = result.find(script => script.url === url(name)).functions.flatMap(({ ranges }) => ranges.slice(1));
  let marked = "";
  for (let offset = 0; offset <= scripts[name].length; offset++) {
    marked += "»".repeat(ranges.filter(range => range.endOffset === offset).length);
    for (const range of ranges.filter(range => range.startOffset === offset).sort((a, b) => b.endOffset - a.endOffset))
      marked += "«" + range.count + ":";
    marked += scripts[name][offset] ?? "";
  }
  scripts[name] = marked;
}
console.log(JSON.stringify(scripts));
`,
      });
      await using proc = Bun.spawn({ cmd: [bunExe(), "fixture.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderrIfFailed: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderrIfFailed: "", exitCode: 0 });
      expect(JSON.parse(stdout)).toEqual(
        Object.fromEntries(Object.entries(rangesInFunctions).map(([name, marked]) => [name, marked.trim()])),
      );
    });
  });

  describe("exports", () => {
    test("url() returns undefined", () => {
      expect(inspector.url()).toBeUndefined();
    });

    test("console is exported", () => {
      expect(inspector.console).toBeObject();
      expect(inspector.console.log).toBe(globalThis.console.log);
    });

    // open()/close()/waitForDebugger() behavior is covered in inspector.test.ts;
    // opening a server is process-global state, so it is not exercised here.
    test("open(), close() and waitForDebugger() are functions", () => {
      expect(inspector.open).toBeInstanceOf(Function);
      expect(inspector.close).toBeInstanceOf(Function);
      expect(inspector.waitForDebugger).toBeInstanceOf(Function);
    });

    test("waitForDebugger() throws when the inspector is not active", () => {
      expect(() => inspector.waitForDebugger()).toThrow("Inspector is not active");
    });
  });
});

describe("node:inspector/promises", () => {
  test("Session is exported", () => {
    expect(inspectorPromises.Session).toBeInstanceOf(Function);
  });

  test("post() returns a Promise", async () => {
    const session = new inspectorPromises.Session();
    session.connect();

    const result: Promise<unknown> = session.post("Profiler.enable");
    expect(result).toBeInstanceOf(Promise);

    await expect(result).resolves.toEqual({});
    session.disconnect();
  });

  test("post() rejects on error", async () => {
    const session = new inspectorPromises.Session();
    session.connect();

    await expect(session.post("Profiler.start")).rejects.toThrow("not enabled");
    session.disconnect();
  });

  test("complete profiling workflow with promises", async () => {
    const session = new inspectorPromises.Session();
    session.connect();

    await session.post("Profiler.enable");
    await session.post("Profiler.start");

    // Do some work
    function work(n: number): number {
      if (n <= 1) return n;
      return work(n - 1) + work(n - 2);
    }
    work(15);

    const result = await session.post("Profiler.stop");
    expect(result).toHaveProperty("profile");
    expect(result.profile.nodes).toBeArray();

    await session.post("Profiler.disable");
    session.disconnect();
  });

  test("other exports are the same as node:inspector", () => {
    expect(inspectorPromises.url).toBe(inspector.url);
    expect(inspectorPromises.console).toBe(inspector.console);
    expect(inspectorPromises.open).toBe(inspector.open);
    expect(inspectorPromises.close).toBe(inspector.close);
    expect(inspectorPromises.waitForDebugger).toBe(inspector.waitForDebugger);
  });
});

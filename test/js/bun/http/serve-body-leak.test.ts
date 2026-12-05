import type { Subprocess } from "bun";
import { afterAll, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isMacOS, tls } from "harness";
import { join } from "path";

const payload = Buffer.alloc(512 * 1024, "1").toString("utf-8"); // decent size payload to test memory leak
const zeroCopyPayload = new Blob([payload]);
const zeroCopyJSONPayload = new Blob([JSON.stringify({ bun: payload })]);

const concurrency = 40;
// Each scenario samples the fixture's RSS at `checkpoints` evenly spaced points and measures growth
// from the first one, so growth covers the last 3/4 of the requests. The count decides how small a
// leak shows: over HTTP/1, 4 KB per request on release and 15 KB on ASAN.
const requestCount = isASAN || isDebug ? 3_000 : 10_000;
// 40% keeps the file inside its CI budget.
const http2RequestCount = requestCount * 0.4;
const checkpoints = 4;
// Per route. Enough to JIT the handlers and grow the heap to its steady state.
const warmupCount = 80;
// Leak-free samples stay within a few MB. A debug build without ASAN links JSC against libpas, so
// Bun.shrink() can't purge mimalloc's freed pages and a sample can include a batch of freed bodies.
const maxGrowthMB = isDebug && !isASAN ? 64 : 32;
// The release fixture sits near 50 MB, the debug one near 110 MB, the ASAN one near 400 MB
// and the debug ASAN one near 550 MB.
const maxRssMB = isASAN ? (isDebug ? 640 : 512) : 256;

type Scenario = { name: string; path: string; body: Blob; expected: string };
const scenarios: Scenario[] = [
  { name: "#10265 should not leak memory when ignoring the body", path: "/", body: zeroCopyPayload, expected: "Ok" },
  { name: "should not leak memory when buffering the body", path: "/buffering", body: zeroCopyPayload, expected: "Ok" },
  {
    name: "should not leak memory when buffering a JSON body",
    path: "/json-buffering",
    body: zeroCopyJSONPayload,
    expected: "Ok",
  },
  {
    name: "should not leak memory when buffering the body and accessing req.body",
    path: "/buffering+body-getter",
    body: zeroCopyPayload,
    expected: "Ok",
  },
  { name: "should not leak memory when streaming the body", path: "/streaming", body: zeroCopyPayload, expected: "Ok" },
  {
    name: "should not leak memory when streaming the body incompletely",
    path: "/incomplete-streaming",
    body: zeroCopyPayload,
    expected: "Ok",
  },
  {
    name: "should not leak memory when streaming the body and echoing it back",
    path: "/streaming-echo",
    body: zeroCopyPayload,
    expected: payload,
  },
];
// Positive control. The fixture keeps every body that this route gets.
const retained: Scenario = { name: "detects a retained body", path: "/retain", body: zeroCopyPayload, expected: "Ok" };
const retainedCount = 1280;

type Target = { url: URL; fetchInit: BunFetchRequestInit };

async function getMemoryUsage({ url, fetchInit }: Target): Promise<number> {
  const res = await fetch(new URL("/report", url), fetchInit);
  expect(res.status).toBe(200);
  const rss = (await res.json()) as number;
  // Anything but a byte count would read as no growth.
  expect(rss).toBeGreaterThan(0);
  return rss;
}

async function sendRequests({ url, fetchInit }: Target, { path, body, expected }: Scenario, count: number) {
  for (let remaining = count; remaining > 0; remaining -= concurrency) {
    const batch = new Array(Math.min(concurrency, remaining));
    for (let i = 0; i < batch.length; i++) {
      batch[i] = fetch(new URL(path, url), { ...fetchInit, method: "POST", body }).then(async res => {
        const text = await res.text();
        expect(res.status).toBe(200);
        expect(text.length).toBe(expected.length);
        expect(text).toBe(expected);
      });
    }
    await Promise.all(batch);
  }
}

const toMB = (bytes: number) => Math.round(bytes / 1024 / 1024);

async function measureMemoryGrowth(target: Target, scenario: Scenario, count: number) {
  const startedAt = performance.now();
  const startMB = toMB(await getMemoryUsage(target));
  const samplesMB: number[] = [];
  for (let i = 0; i < checkpoints; i++) {
    await sendRequests(target, scenario, count / checkpoints);
    samplesMB.push(toMB(await getMemoryUsage(target)));
  }
  // Using the first checkpoint as the baseline ignores one-time growth while the scenario ramps up.
  const growthMB = Math.max(...samplesMB.slice(1)) - samplesMB[0];
  const seconds = Math.round((performance.now() - startedAt) / 100) / 10;
  return { growthMB, startMB, endMB: samplesMB[samplesMB.length - 1], samplesMB, seconds };
}
type Report = Awaited<ReturnType<typeof measureMemoryGrowth>>;

// One fixture subprocess per protocol serves every scenario: a real body leak compounds across them
// instead of being hidden by a restart, and the warmup runs once.
function createFixture(http2: boolean) {
  let fixture: Subprocess | undefined;
  let started: Promise<Target> | undefined;
  let last: Promise<unknown> = Promise.resolve();
  // Measurements that started before the test that awaits them.
  const early = new Map<Scenario, Promise<Report>>();

  async function start(): Promise<Target> {
    const defer = Promise.withResolvers<string>();
    fixture = Bun.spawn(
      [bunExe(), "--smol", join(import.meta.dirname, "body-leak-test-fixture.ts"), ...(http2 ? ["--http2"] : [])],
      {
        env: {
          ...bunEnv,
          // ASAN keeps up to 256 MB of freed blocks in quarantine and returns free pages to the OS at
          // most every 5 s. Free eagerly so RSS tracks live memory.
          ASAN_OPTIONS: [
            bunEnv.ASAN_OPTIONS,
            "quarantine_size_mb=0",
            "thread_local_quarantine_size_kb=0",
            "allocator_release_to_os_interval_ms=0",
          ]
            .filter(Boolean)
            .join(":"),
        },
        stdout: "inherit",
        stderr: "inherit",
        stdin: "ignore",
        ipc(message) {
          defer.resolve(message);
        },
      },
    );
    fixture.exited.then(code => defer.reject(new Error(`body-leak fixture exited (${code}) before sending its URL`)));
    const target: Target = {
      url: new URL(await defer.promise),
      fetchInit: http2 ? { protocol: "http2", tls: { ca: tls.cert } } : {},
    };
    for (const scenario of scenarios) {
      await sendRequests(target, scenario, warmupCount);
    }
    return target;
  }

  // Two measurements would show in each other's samples, so one starts when the ones before it are done.
  function begin(scenario: Scenario, count: number): Promise<Report> {
    const report = last.then(async () => {
      // The first measurement starts the fixture. A beforeAll in the HTTP/2 block would run too late:
      // the HTTP/1.1 tests start measurements of the HTTP/2 fixture.
      const target = await (started ??= start());
      // fail fast with the exit code instead of a ConnectionRefused cascade if a prior scenario crashed the fixture.
      // bun test also ends every subprocess of the file when a test times out.
      expect(fixture!.exitCode ?? fixture!.signalCode, "the fixture exited").toBeNull();
      return measureMemoryGrowth(target, scenario, count);
    });
    last = report.catch(() => {});
    return report;
  }

  return {
    // Starts the measurement that a later test of this protocol awaits, unless one waits for it already.
    measureEarly(scenario: Scenario, count: number) {
      if (!early.has(scenario)) early.set(scenario, begin(scenario, count));
    },
    // A test gets the measurement that started early, once. A retry of the test measures again.
    measure(scenario: Scenario, count: number): Promise<Report> {
      const report = early.get(scenario) ?? begin(scenario, count);
      early.delete(scenario);
      return report;
    },
    async stop() {
      fixture?.kill();
      await fixture?.exited;
    },
  };
}

// Indexed by Number(http2).
const fixtures = [createFixture(false), createFixture(true)];

// For the HTTP/2 fixture of a run that selects only HTTP/1.1 tests.
afterAll(async () => {
  await Promise.all(fixtures.map(fixture => fixture.stop()));
});

// Both fixtures measure a scenario at the same time. They are separate processes, so the requests to one do
// not show in the RSS of the other. The HTTP/1.1 tests run first: each also starts its scenario on the HTTP/2
// fixture, and the HTTP/2 test of that scenario awaits the report. With a filter that selects only HTTP/1.1
// tests, no test awaits those HTTP/2 measurements.
function measure(http2: boolean, scenario: Scenario): Promise<Report> {
  if (!http2) fixtures[1].measureEarly(scenario, http2RequestCount);
  return fixtures[Number(http2)].measure(scenario, http2 ? http2RequestCount : requestCount);
}

describe.each([false, true])("request body leak (http2: %p)", http2 => {
  const protocol = http2 ? "HTTP/2" : "HTTP/1.1";

  // Ends the HTTP/1.1 fixture before the HTTP/2 one keeps the bodies of /retain too.
  afterAll(() => fixtures[Number(http2)].stop());

  for (const scenario of scenarios) {
    it(
      scenario.name,
      async () => {
        const report = await measure(http2, scenario);
        console.log(protocol, scenario.path, report);
        expect(report.growthMB).toBeLessThanOrEqual(maxGrowthMB);
        expect(report.endMB).toBeLessThanOrEqual(maxRssMB);
      },
      isDebug || isASAN ? 60_000 : 40_000,
    );
  }

  // /retain keeps every body, so the same measurement has to flag it. macOS doesn't count pages that the
  // allocator gave back and took again, so this keeps more (640 MB) than the scenarios above peak at (450 MB).
  // Runs last because the bodies stay resident until the fixture exits. It does not start early on the HTTP/2
  // fixture for the same reason: a retry of an HTTP/2 test above would measure behind it.
  it(
    retained.name,
    async () => {
      const report = await fixtures[Number(http2)].measure(retained, retainedCount);
      console.log(protocol, retained.path, report);
      // The first checkpoint is the baseline, and the bodies kept after it are all resident. On macOS some of
      // them are in those pages that it doesn't count.
      const keptMB = toMB(retainedCount * (1 - 1 / checkpoints) * payload.length);
      expect(report.growthMB).toBeGreaterThan(isMacOS ? maxGrowthMB : keptMB * 0.8);
    },
    isDebug || isASAN ? 60_000 : 30_000,
  );
});

// A client disconnecting while a direct response stream is suspended inside pull() must not
// leak the native response sink (nothing else can ever free it once the request context is
// recycled). On ASAN builds LeakSanitizer reports it as a direct leak at exit; the assertion
// compares leaked bytes between a small and a large run so unrelated one-time at-exit
// allocations cannot mask or fake the signal. https://github.com/oven-sh/bun/pull/33193
it("aborting direct-stream responses parked in pull() does not leak the native sink", async () => {
  const runAborts = async (count: number) => {
    const script = `
      const parked = [];
      const server = Bun.serve({
        port: 0,
        idleTimeout: 0,
        async fetch() {
          return new Response(
            new ReadableStream({
              type: "direct",
              async pull(c) {
                c.write("part1");
                await c.flush();
                await new Promise(resolve => parked.push(resolve));
              },
            }),
            { headers: { "Content-Length": "100000" } },
          );
        },
      });
      for (let i = 0; i < ${count}; i++) {
        const ac = new AbortController();
        const res = await fetch(server.url, { signal: ac.signal });
        const reader = res.body.getReader();
        await reader.read();
        ac.abort();
        await reader.closed.catch(() => {});
      }
      // The aborted requests' pull() calls stay suspended: nothing may rely on them resuming.
      server.stop(true);
      Bun.gc(true);
      await Bun.sleep(20);
      Bun.gc(true);
      console.log("done");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: {
        ...bunEnv,
        // On ASAN builds, make the subprocess report leaks at exit (inert elsewhere). After a report it exits
        // with 1. abort_on_error=0 is for macOS, where it aborts by default.
        ASAN_OPTIONS: "detect_leaks=1:abort_on_error=0",
        LSAN_OPTIONS: `suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const leaked = /SUMMARY: AddressSanitizer: (\d+) byte\(s\) leaked/.exec(stderr);
    // The subprocess can crash after it printed "done".
    expect({ stdout: stdout.trim(), exitCode }, stderr).toEqual({ stdout: "done", exitCode: leaked ? 1 : 0 });
    return leaked ? Number(leaked[1]) : 0;
  };
  const [small, large] = await Promise.all([runAborts(2), runAborts(22)]);
  // 20 extra aborted requests leaked ~176 bytes each before the fix.
  expect(large - small).toBeLessThan(1000);
}, 30_000);

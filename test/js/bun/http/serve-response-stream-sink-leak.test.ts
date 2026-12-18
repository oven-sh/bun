import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "serve-response-stream-sink-leak-fixture.ts");
const leaksanSupp = join(import.meta.dir, "..", "..", "..", "leaksan.supp");

// Regression: doRenderStream allocates a ResponseStream.JSSink on the heap
// and stores it in RequestContext.sink. A direct stream whose pull() returns
// synchronously without ending the sink keeps the request alive until
// controller.end(); the resolve path must destroy the sink and release the
// request context (neither finalizeWithoutDeinit() nor deinit() touch
// RequestContext.sink), otherwise the allocation plus its pooled buffer
// leaks on every such request.
test.skipIf(!isASAN)(
  "HTTPResponseSink is destroyed after a sync pull() that ends later",
  async () => {
    // LeakSanitizer reports the unfreed Box<ResponseStream> directly. Comparing two run sizes
    // cancels one-time leaks at exit.
    async function run(iterations: number) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), fixture],
        env: {
          ...bunEnv,
          SINK_LEAK_ITERATIONS: String(iterations),
          ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
          // One-time leaks that aren't suppressed would make LSan exit 1 without exitcode=0.
          LSAN_OPTIONS: `suppressions=${leaksanSupp}:exitcode=0`,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, exitCode }, stderr).toEqual({
        stdout: JSON.stringify({ ok: iterations, iterations }),
        exitCode: 0,
      });
      const m = /SUMMARY: AddressSanitizer: (\d+) byte\(s\) leaked/.exec(stderr);
      return { bytes: m ? Number(m[1]) : 0, stderr };
    }
    const [small, large] = await Promise.all([run(10), run(100)]);
    const perRequestLeak = large.bytes - small.bytes;
    console.log({ small: small.bytes, large: large.bytes, perRequestLeak });
    // A leaked ResponseStream is 208 B, so 90 extra requests would leak 18720 B.
    expect(perRequestLeak, large.stderr).toBeLessThan(2000);
  },
  60_000,
);

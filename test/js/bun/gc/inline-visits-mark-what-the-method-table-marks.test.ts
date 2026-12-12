import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { withoutCoreDump } from "../../../aot/harness/without-core-dump";

const program = /* js */ `
  class Node { #hidden = {}; constructor(next) { this.next = next; } }
  function* count(n) { while (n--) yield { n }; }
  const kept = [];
  for (let i = 0; i < 300; i++) {
    const generator = count(3);
    generator.next();
    const key = { i };
    kept.push(
      new Node(kept.at(-1)), [1.5, i], [key, , i], new Map([[key, [i]]]), new Set([key]), new WeakMap([[key, { i }]]),
      new WeakRef(key), generator, () => key, (async () => { await null; return key; })(), "a" + i + "b", Symbol("s" + i),
      new Proxy(key, {}), new Uint8Array(8), new Date(i), /a(b)/g.exec("ab"), 2n ** 70n, Object.create(key), new Error("e"),
      function () { return arguments; }(key, i), key.toString.bind(key), { ["p" + i]: key, [i]: key },
    );
    if (i % 100 === 99) Bun.gc(true);
  }
  console.log(kept.length);
`;

async function collect(options: Record<string, string>, command = [bunExe(), "-e", program]) {
  await using proc = Bun.spawn({
    cmd: command,
    // Only the thread that conducts the collection compares the visits.
    env: {
      ...bunEnv,
      BUN_JSC_verifyGC: "1",
      BUN_JSC_numberOfGCMarkers: "1",
      // On by default on some Macs, where it turns useFastMarkAppender off.
      BUN_JSC_dumpZappedCellCrashData: "0",
      ...options,
    },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test.concurrent.each(["1", "0"])("verifyGC accepts the visits with useFastMarkAppender=%s", async useFastMarkAppender => {
  expect(await collect({ BUN_JSC_useFastMarkAppender: useFastMarkAppender })).toEqual({
    stdout: "6600\n",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("verifyGC finds an inline visit that misses a reference", async () => {
  const { stdout, stderr, exitCode } = await collect(
    {
      BUN_JSC_dropLastFastVisitReferenceForTesting: "1",
      BUN_ENABLE_CRASH_REPORTING: "0",
      BUN_CRASH_REPORT_URL: "",
    },
    withoutCoreDump([bunExe(), "-e", program]),
  );
  expect(stderr).toContain("the inline visit and the method table visit of");
  expect(stdout).toBe("");
  expect(exitCode).not.toBe(0);
});

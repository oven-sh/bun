import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux } from "harness";
import { run } from "../aot/harness/run";

// AddressSanitizer sees WTF's fastMalloc only if bmalloc hands it to the system's allocator in place of libpas. On Linux bmalloc
// does so if the executable exports __asan_init (src/linker-asan.lds). `Malloc` in the environment forces it, so it is unset here.
test.skipIf(!isASAN)("AddressSanitizer reports a read of a freed WTF::StringImpl", async () => {
  const { stdout, stderr, exitCode } = await run(
    [bunExe(), "-e", `console.log("read", require("bun:internal-for-testing").readFreedStringUnderASAN());`],
    undefined,
    // Symbolizing the report of a debug build outlasts the test's time limit.
    { ...bunEnv, Malloc: undefined, ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS}:symbolize=0` },
  );
  expect(stderr).toContain("AddressSanitizer: heap-use-after-free");
  expect(stderr).toMatch(/^freed by thread T0.* here:\r?\n +#0 /m);
  expect(stdout).toBe("");
  expect(exitCode).not.toBe(0);
});

// A VM that is not destroyed holds memory through packed pointers, BitVectors and the Structure heap.
test.skipIf(!isASAN || !isLinux)("LeakSanitizer does not report what a live VM holds", async () => {
  const script = `
    globalThis.objects = Array.from({ length: 20_000 }, (_, i) => ({ ["key" + i]: i }));
    console.log(objects.length);
  `;
  const { stdout, stderr, exitCode } = await run([bunExe(), "-e", script], undefined, {
    ...bunEnv,
    BUN_DESTRUCT_VM_ON_EXIT: undefined,
    ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS}:detect_leaks=1`,
    LSAN_OPTIONS: undefined,
  });
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "20000\n", stderr: "", exitCode: 0 });
});

test.skipIf(isASAN)("the hook does nothing in a build without AddressSanitizer", () => {
  expect(require("bun:internal-for-testing").readFreedStringUnderASAN()).toBeUndefined();
});

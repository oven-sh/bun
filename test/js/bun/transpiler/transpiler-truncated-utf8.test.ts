import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, libcPathForDlopen } from "harness";
import path from "node:path";

// The fixture uses mmap/mprotect via bun:ffi to place source bytes immediately
// before a PROT_NONE guard page, so any read past the end of the input faults
// deterministically. The fixture only knows the mmap flags for Linux (glibc +
// musl) and macOS; libcPathForDlopen() supplies the right shared-object path.
describe.skipIf(!(isLinux || isMacOS))("Bun.Transpiler.transformSync with truncated UTF-8 at end of buffer", () => {
  test("does not read past the end of the input buffer", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(import.meta.dir, "transpiler-truncated-utf8-fixture.ts")],
      env: { ...bunEnv, BUN_TEST_LIBC_PATH: libcPathForDlopen() },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    // On failure the subprocess segfaults before printing DONE and exits
    // with a non-zero code / SIGSEGV signal.
    expect({
      stdout: stdout.trim().split("\n"),
      stderr,
      exitCode,
      signalCode: proc.signalCode,
    }).toEqual({
      stdout: [
        expect.stringContaining("ok: 1@ + 4-byte lead"),
        expect.stringContaining("ok: 1@ + 3-byte lead"),
        expect.stringContaining("ok: 1@ + 2-byte lead"),
        expect.stringContaining("ok: 4-byte lead + 1 continuation"),
        expect.stringContaining("ok: 4-byte lead + 2 continuations"),
        expect.stringContaining("ok: sourceMappingURL pragma + 4-byte lead"),
        expect.stringContaining("ok: block comment terminated at buffer end"),
        expect.stringContaining("ok: unterminated block comment at buffer end"),
        expect.stringContaining("ok: unterminated block comment + 4-byte lead"),
        expect.stringContaining("ok: unterminated block comment + '*'"),
        "DONE",
      ],
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});

test("a statement after a truncated sequence in the last comment is kept", () => {
  expect(new Bun.Transpiler().transformSync(Buffer.from("f()//\xF0\na", "latin1"))).toBe("f();\na;\n");
});

test("a truncated UTF-8 sequence at the end of the code is a syntax error", () => {
  expect(() => new Bun.Transpiler().transformSync(Buffer.from("f();\xC2", "latin1"))).toThrow("Unexpected");
});

import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

test.each([
  { name: "default", forceColor: undefined, noColor: undefined, term: "xterm-256color", colored: true },
  { name: "FORCE_COLOR=0", forceColor: "0", noColor: undefined, term: "xterm-256color", colored: undefined },
  { name: "FORCE_COLOR=2", forceColor: "2", noColor: undefined, term: "xterm-256color", colored: true },
  { name: "TERM=dumb", forceColor: undefined, noColor: undefined, term: "dumb", colored: undefined },
  { name: "NO_COLOR=1", forceColor: undefined, noColor: "1", term: "xterm-256color", colored: false },
])("--parallel in a terminal preserves color environment: $name", async ({ forceColor, noColor, term, colored }) => {
  const expected = JSON.stringify(forceColor ?? null);
  const fixture = `
    import { test, expect } from "bun:test";
    test("piped child stderr", () => {
      const child = Bun.spawnSync([
        process.execPath, "-e",
        'process.stdout.write(JSON.stringify(process.env.FORCE_COLOR ?? null)); console.error(JSON.stringify({ok:true}));',
      ], { stdout: "pipe", stderr: "pipe" });
      expect(JSON.parse(child.stdout.toString())).toBe(${expected});
      const stderr = child.stderr.toString();
      ${forceColor === "2" ? 'expect(stderr).toContain("\\x1b["); expect(JSON.parse(Bun.stripANSI(stderr))).toEqual({ok:true});' : "expect(JSON.parse(stderr)).toEqual({ok:true});"}
      expect(process.env.FORCE_COLOR ?? null).toBe(${expected});
      expect(child.exitCode).toBe(0);
    });
  `;
  using dir = tempDir("parallel-color", { "a.test.ts": fixture, "b.test.ts": fixture });
  let output = "";
  const decoder = new TextDecoder();
  const eof = Promise.withResolvers<void>();
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--parallel=2", "--parallel-delay=0"],
    env: { ...bunEnv, FORCE_COLOR: forceColor, NO_COLOR: noColor, TERM: term },
    cwd: String(dir),
    terminal: {
      data(_terminal, bytes) {
        output += decoder.decode(bytes, { stream: true });
      },
      exit() {
        output += decoder.decode();
        eof.resolve();
      },
    },
  });
  try {
    const exitCode = await proc.exited;
    await eof.promise;
    expect(output).toContain("2 pass");
    if (colored !== undefined) expect(output).toContain(colored ? "✓" : "(pass)");
    expect(exitCode).toBe(0);
  } finally {
    proc.terminal?.close();
  }
});

import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const makes = ["{ n, next: this.head }", "[n, n + 1]", "() => n", "new Box(n)"];
const bodies = [
  "this.busy = true; this.seq = n; this.head = M; this.done = n; this.busy = false;",
  "this.busy = true; const m = M; this.seq = n; this.head = m; this.done = n; this.busy = false;",
  "this.busy = 1; this.seq++; this.head = M; this.done++; this.busy = 0;",
];
const programs: Record<string, string> = {};
for (const make of makes) {
  let program = `import vm from "node:vm";\nclass Box { constructor(n) { this.n = n; } }\n`,
    index = 0;
  for (const body of bodies) {
    program += `class Q${index} { busy = false; seq = 0; done = 0; head = null; add(n) { ${body.replace("M;", make + ";")} } }\n{ const q = new Q${index}(); let bad = 0; const context = vm.createContext({ run() { for (let n = 1; n < 1e9; n++) { q.add(n); if (!(n & 63)) q.head = null; } } }); const script = new vm.Script("run()"); for (let i = 0; i < 15; i++) { try { script.runInContext(context, { timeout: 3 }); } catch {} if (!q.busy && q.seq !== q.done) bad++; q.busy = false; q.seq = q.done = 0; q.head = null; } console.log(${index}, bad); }\n`;
    index++;
  }
  programs[make] = program;
}
const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("what the fields of an object hold behind a timeout: %s", async (_, file, program) => {
  using dir = tempDir("aot-fields-that-a-timeout-leaves", { [file]: program });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--format=esm", file, "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});

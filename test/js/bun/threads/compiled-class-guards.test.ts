import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

// The guards of a class end only once, so each attempt at a race needs a class of its own.
const times = (count: number, source: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => source(i)).join("\n");

const prelude = /* js */ `
  const spin = ms => { for (const end = performance.now() + ms; performance.now() < end; ); };
  function race(...functions) {
    const gate = { arrived: 0 };
    const start = f => new Thread(() => {
      for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < functions.length; );
      return f();
    });
    return functions.map(start).map(thread => thread.join());
  }
  const wrong = [];`;

// The scan of a long chain leaves time for the override.
const overrideDuringScan = /* js */ `
  class Link { constructor() { this.field = 1; } }
  const put = (object, key, value) => { object[process.argv[9] ?? key] = value; };
  function attempt(i, top, instance, call) {
    for (let depth = 0; depth < 200; depth++) {
      top = Object.create(top);
      for (let key = 0; key < 20; key++) put(top, "k" + key, key);
    }
    const first = Object.setPrototypeOf(new Link(), top);
    put(first, "extra", 1);
    put(first, "k0", 1);
    Object.create(first);
    race(() => Object.setPrototypeOf(instance, first), () => (spin(0.005 * 1.25 ** i), put(first, "m", () => "override")));
    if (call() !== "override") wrong.push(i);
  }
  ${times(
    32,
    i => `class C${i} { m() { return "own"; } }
  const instance${i} = new C${i}();
  attempt(${i}, C${i}.prototype, instance${i}, () => instance${i}.m());`,
  )}`;

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: { ...bunEnv, BUN_JSC_validateCellLocks: "1" }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test("a prototype gets an override while the first instance is laid below it", async () => {
  using dir = tempDir("threads-class-guards", {
    "main.mjs": `${prelude}${overrideDuringScan}\nconsole.log("wrong:" + wrong);`,
  });
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  expect(await run([bunExe(), "compile", "main.mjs", "--outfile", executable], String(dir))).toMatchObject({
    exitCode: 0,
  });
  expect(await run([executable], String(dir))).toEqual({ stdout: "wrong:\n", stderr: "", exitCode: 0 });
}, 120_000);

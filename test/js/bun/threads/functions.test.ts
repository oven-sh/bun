import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { names } from "./functions-fixture";

async function run(args: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", ...args],
    env: { ...bunEnv, ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test.concurrent.each(names)("%s", async name => {
  expect(await run([join(import.meta.dir, "functions-fixture.ts"), name])).toEqual({
    stdout: "done\n",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("threads decode the functions of a bundle that was built with bytecode", async () => {
  const makers = Array.from(
    { length: 200 },
    (_, n) => `() => { let v${n} = ${n}; return function f${n}(read) { return read ? v${n}++ : [new Error()]; }; }`,
  );
  using dir = tempDir("threads-bytecode", {
    "entry.js": `
      const makers = [${makers.join(",\n")}];
      const uses = [
        (f, n) => f.name === "f" + n,
        (f, n) => String(f).startsWith("function f" + n),
        (f, n) => f(true) === n,
        (f, n) => f()[0].stack.includes("at f" + n),
      ];
      const check = thread => makers.every((make, n) => uses.every((_, i) => uses[(i + thread) % 4](make(), n)));
      console.log([0, 1, 2, 3].map(thread => new Thread(check, thread)).map(thread => thread.join()).join());
    `,
  });
  const outdir = join(String(dir), "out");
  await Bun.build({ entrypoints: [join(String(dir), "entry.js")], outdir, target: "bun", bytecode: true });
  expect(await run([join(outdir, "entry.js")], { BUN_JSC_verboseDiskCache: "1" })).toEqual({
    stdout: "true,true,true,true\n",
    stderr: expect.stringContaining("Cache hit"),
    exitCode: 0,
  });
});

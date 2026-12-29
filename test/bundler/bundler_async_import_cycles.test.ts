import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

async function run(cwd: string, file: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), file], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function build(cwd: string) {
  const { outputs } = await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun" });
  return await outputs[0].text();
}

// The function of a module in the bundle wasn't async if the bundler went through the cycle in an unlucky order, which
// depends on the order in which the files are parsed. The `await` in it was a syntax error then.
describe("an import cycle that reaches a top-level await", () => {
  // Each file is found by way of the one before it, so they are always parsed in the same order.
  test("makes each of its modules async", async () => {
    using dir = tempDir("async-import-cycle", {
      "main.mjs": `const { a } = await import("./a.mjs"); console.log(a());`,
      "a.mjs": `import { c } from "./c.mjs"; import { t } from "./t.mjs"; export const a = () => "a " + t + c();`,
      "c.mjs": `import { b } from "./b.mjs"; import { a } from "./a.mjs"; export const c = () => " c" + b() + typeof a;`,
      "b.mjs": `import { c } from "./c.mjs"; export const b = () => " b " + typeof c + " ";`,
      "t.mjs": `await 0; await 0; export const t = "t";`,
    });
    await Bun.write(join(String(dir), "out.js"), await build(String(dir)));
    const expected = { stdout: "a t c b function function\n", stderr: "", exitCode: 0 };
    expect(await run(String(dir), "main.mjs")).toEqual(expected);
    expect(await run(String(dir), "out.js")).toEqual(expected);
  });

  test("gives the same bundle each time", async () => {
    // Each module of the ring imports the next one, and a file of its own that imports the one behind it.
    const count = 16;
    const files: Record<string, string> = { "t.mjs": `await 0; await 0;` };
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      const before = (i + count - 1) % count;
      files[`m${i}.mjs`] = `import "./m${next}.mjs"; import "./s${i}.mjs"; ${i === 5 ? `import "./t.mjs";` : ""}`;
      // Of different sizes, so that they take different times to parse.
      files[`s${i}.mjs`] = `import "./m${before}.mjs";\n// ${Buffer.alloc(((i * 7) % count) * 4000, "x")}`;
    }
    files["main.mjs"] = `${Array.from({ length: count }, (_, i) => `import("./s${(i * 5) % count}.mjs");`).join("\n")}
      await import("./m0.mjs"); console.log("end");`;
    using dir = tempDir("async-import-cycles", files);
    const bundles = new Set<string>();
    for (let i = 0; i < 60; i++) bundles.add(await build(String(dir)));
    expect(bundles.size).toBe(1);
    await Bun.write(join(String(dir), "out.js"), [...bundles][0]);
    expect(await run(String(dir), "out.js")).toEqual({ stdout: "end\n", stderr: "", exitCode: 0 });
  });
});

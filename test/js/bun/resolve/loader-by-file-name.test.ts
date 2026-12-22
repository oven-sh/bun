import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

const files = {
  "entry.ts": `
    import known from "./a.b.c.text.of.the.program";
    import longer from "./a.b.c.d.data";
    import shorter from "./a.b.c.e.data";
    import script from "./a.b.test.d.ts";
    import json from "./a.b.c.json";
    console.log(JSON.stringify([known, longer, shorter, script, json]));
  `,
  "a.b.c.text.of.the.program": "the text",
  "a.b.c.d.data": `{"is":"data"}`,
  "a.b.c.e.data": `{"is":"text"}`,
  "a.b.test.d.ts": `export default "a script" as string;`,
  "a.b.c.json": `{"is":"json"}`,
};
const expected = `${JSON.stringify(["the text", { is: "data" }, '{"is":"text"}', "a script", { is: "json" }])}\n`;

async function run(cwd: string, file: string) {
  await using proc = Bun.spawn([bunExe(), file], { cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test("bun run: the longest extension in bunfig.toml chooses the loader", async () => {
  using dir = tempDir("loader-by-file-name-run", {
    ...files,
    "bunfig.toml": `[loader]\n".text.of.the.program" = "text"\n".d.data" = "json"\n".data" = "text"\n`,
  });
  expect(await run(String(dir), "entry.ts")).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
});

test("Bun.build(): the longest extension in `loader` chooses the loader", async () => {
  using dir = tempDir("loader-by-file-name-build", files);
  const built = await Bun.build({
    entrypoints: [join(String(dir), "entry.ts")],
    loader: { ".text.of.the.program": "text", ".d.data": "json", ".data": "text" },
    target: "bun",
    outdir: join(String(dir), "out"),
  });
  expect(built.success).toBe(true);
  expect(await run(String(dir), join("out", "entry.js"))).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
});

test("Bun.build(): .module.css is a longer extension than .css", async () => {
  using dir = tempDir("loader-by-file-name-css", {
    "entry.ts": `import styles from "./a.b.module.css"; import "./a.b.css"; console.log(Object.keys(styles).join());`,
    "a.b.module.css": ".local { color: red }",
    "a.b.css": ".global { color: blue }",
  });
  const built = await Bun.build({
    entrypoints: [join(String(dir), "entry.ts")],
    target: "bun",
    outdir: join(String(dir), "out"),
  });
  expect(built.success).toBe(true);
  expect(await run(String(dir), join("out", "entry.js"))).toEqual({ stdout: "local\n", stderr: "", exitCode: 0 });
  const css = await Bun.file(join(String(dir), "out", "entry.css")).text();
  expect(css).toContain(".global");
  expect(css).not.toContain(".local ");
});

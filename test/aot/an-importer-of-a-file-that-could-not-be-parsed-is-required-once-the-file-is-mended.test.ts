import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { test } from "./supported";

const importers: Record<string, string> = {
  "a name": `import { v } from "./dep.mjs";\nexport const w = "w:" + v;\n`,
  "a namespace": `import * as n from "./dep.mjs";\nexport const w = "w:" + n.v;\n`,
  "nothing": `import "./dep.mjs";\nexport const w = "w";\n`,
  "a star": `export * from "./dep.mjs";\n`,
  "another name": `export { v as w } from "./dep.mjs";\n`,
};
const testFile = `import { test } from "bun:test";
import { writeFileSync } from "node:fs";
test("t", () => {
  writeFileSync(import.meta.dir + "/dep.mjs", "export const v = 'good';\\n");
  const it: any = require("./top.mjs");
  console.log("SAID", it.v, it.w, Object.keys(it).join());
});
`;

async function linesOf(flags: string[], top: string, middle: boolean) {
  using dir = tempDir("aot-required-above-a-mended-file", {
    "tsconfig.json": "{}",
    "dep.mjs": "export const = ;\n",
    ...(middle
      ? { "mid.mjs": top, "top.mjs": `import { w } from "./mid.mjs";\nexport const v = w;\nexport { w };\n` }
      : { "top.mjs": top }),
    "a.test.ts": testFile,
  });
  await using run = Bun.spawn({
    cmd: [bunExe(), "test", ...flags, "./a.test.ts"],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
  return { lines: (stdout + "\n" + stderr).split("\n").filter(line => line.startsWith("SAID")), exitCode };
}

const cases = Object.keys(importers).flatMap(name =>
  (name.startsWith("a star") ? [false] : [false, true]).map(middle => [name, middle] as const),
);

test.concurrent.each(cases)(
  "%s, below another file: %s",
  async (name, middle) => {
    const plain = await linesOf([], importers[name], middle);
    expect(plain.exitCode).toBe(0);
    expect(plain.lines).toHaveLength(1);
    expect(await linesOf(["--aot"], importers[name], middle)).toEqual(plain);
    expect(await linesOf(["--aot", "--isolate"], importers[name], middle)).toEqual(
      await linesOf(["--isolate"], importers[name], middle),
    );
  },
  240_000,
);

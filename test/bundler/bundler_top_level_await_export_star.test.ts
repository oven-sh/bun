import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

// Each of these waited for itself: the process ended with exit code 13 and printed nothing.
const cases: Record<string, { files: Record<string, string>; stdout: string }> = {
  "behind an import of a CommonJS module": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a, top.b(), top.x);`,
      "top.mjs": `export * from "./a.mjs"; import c from "./c.cjs"; export const x = c.x; export * from "./b.mjs";`,
      "a.mjs": `export const a = await Promise.resolve("a");`,
      "b.mjs": `import { a } from "./top.mjs"; export const b = () => a;`,
      "c.cjs": `const c = { x: 1 }; module.exports = c;`,
    },
    stdout: "a a 1\n",
  },
  "behind one from an external module and one from the file itself": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a, top.b(), typeof top.join);`,
      "top.mjs": `export * from "./a.mjs"; export * from "node:path"; export * from "./top.mjs"; export * from "./b.mjs";`,
      "a.mjs": `export const a = await Promise.resolve("a");`,
      "b.mjs": `import { a } from "./top.mjs"; export const b = () => a;`,
    },
    stdout: "a a function\n",
  },
  "through another module": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a, top.b(), top.x);`,
      "top.mjs": `export * from "./a.mjs"; import c from "./c.cjs"; export const x = c.x; export * from "./b.mjs";`,
      "a.mjs": `export const a = await Promise.resolve("a");`,
      "b.mjs": `import { d } from "./d.mjs"; export const b = () => d();`,
      "d.mjs": `import { a } from "./top.mjs"; export const d = () => a;`,
      "c.cjs": `const c = { x: 1 }; module.exports = c;`,
    },
    stdout: "a a 1\n",
  },
  "from a module that doesn't import this one, which runs after the CommonJS module": {
    files: {
      "main.mjs": `const top = await import("./top.mjs"); console.log(top.a, top.b);`,
      "top.mjs": `export * from "./a.mjs"; import "./c.cjs"; export * from "./b.mjs";`,
      "a.mjs": `export const a = await Promise.resolve("a");`,
      "b.mjs": `console.log("b sees", globalThis.c); export const b = await Promise.resolve("b");`,
      "c.cjs": `globalThis.c = "c"; module.exports = { x: 1 };`,
    },
    stdout: "b sees c\na b\n",
  },
};

for (const [name, { files, stdout }] of Object.entries(cases)) {
  test.concurrent.each(["", "--minify", "--splitting"])(`export * beside a top-level await, ${name} %s`, async flag => {
    using dir = tempDir("export-star-tla", files);
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "main.mjs", "--target=bun", "--outdir=out", ...(flag ? [flag] : [])],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    expect(await build.stderr.text()).toBe("");
    expect(await build.exited).toBe(0);

    await using run = Bun.spawn({
      cmd: [bunExe(), join("out", "main.js")],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [output, errors, exitCode] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
    expect(errors).toBe("");
    expect(output).toBe(stdout);
    expect(exitCode).toBe(0);
  });
}

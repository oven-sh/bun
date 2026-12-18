import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const modes = {
  "--hot": ["--hot", "main.ts"],
  "--watch": ["--watch", "main.ts"],
  "bun test --watch": ["test", "--watch", "main.test.ts"],
};

const loadsNumbers = (name: string) => `build.onLoad({ filter: /\\.number$/ }, async ({ path }) => {
      const text = (await Bun.file(path).text()).trim();
      if (text === "broken") throw new Error("broken number");
      return { contents: "export default " + JSON.stringify("${name} " + text), loader: "js" };
    });`;
const plugins = (...setups: string[]) =>
  `import { plugin } from "bun";\n${setups.map(it => `plugin({ name: "numbers", setup(build) { ${it} } });\n`).join("")}`;

/** Runs `main.ts` with the plugin, and returns what waits for a text in its output. */
async function start(mode: keyof typeof modes, files: Record<string, string>, first: string) {
  const dir = tempDir("plugin-files", {
    "bunfig.toml": `preload = ["./plugin.ts"]\n[test]\npreload = ["./plugin.ts"]\n`,
    "main.test.ts": `import { test } from "bun:test";\nimport "./main.ts";\ntest("runs", () => {});\n`,
    "main.ts": `import value from "./a.number";\nconsole.log("value", value);\n${mode === "bun test --watch" ? "" : "setInterval(() => {}, 100_000);\n"}`,
    "a.number": "1\n",
    ...files,
  });
  const child = Bun.spawn({
    cmd: [bunExe(), ...modes[mode]],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  let output = "";
  let changed = Promise.withResolvers<void>();
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      output += decoder.decode(chunk, { stream: true });
      changed.resolve();
      changed = Promise.withResolvers();
    }
  };
  const ended = Promise.all([read(child.stdout), read(child.stderr)]).then(() => {
    throw new Error(`The process has ended:\n${output}`);
  });
  ended.catch(() => {});
  const see = async (text: string) => {
    while (!output.includes(text)) await Promise.race([changed.promise, ended]);
    const seen = output;
    output = "";
    return seen;
  };
  /** Windows does not remove the working directory of a process. */
  const end = async () => {
    child.kill("SIGKILL");
    await child.exited;
    dir[Symbol.dispose]();
  };
  try {
    await see(first);
  } catch (error) {
    await end();
    throw error;
  }
  return { at: (path: string) => join(String(dir), path), see, [Symbol.asyncDispose]: end };
}

describe.each(Object.keys(modes) as (keyof typeof modes)[])("%s", mode => {
  test("notices a file that a plugin loads, however it is saved", async () => {
    await using run = await start(mode, { "plugin.ts": plugins(loadsNumbers("number")) }, "value number 1\n");
    const file = run.at("a.number");
    writeFileSync(file, "2\n");
    await run.see("value number 2\n");
    writeFileSync(run.at("a.number.tmp"), "3\n");
    renameSync(run.at("a.number.tmp"), file);
    await run.see("value number 3\n");
    unlinkSync(file);
    writeFileSync(file, "4\n");
    await run.see("value number 4\n");
    writeFileSync(file, "5\n");
    writeFileSync(file, "6\n");
    await run.see("value number 6\n");
  });

  test("runs again once a file that the plugin refused is mended", async () => {
    await using run = await start(mode, { "plugin.ts": plugins(loadsNumbers("number")) }, "value number 1\n");
    writeFileSync(run.at("a.number"), "broken\n");
    await run.see("broken number");
    writeFileSync(run.at("a.number"), "2\n");
    await run.see("value number 2\n");
  });

  test("notices a file that the first plugin passes on to the second", async () => {
    const declines = `build.onLoad({ filter: /\\.number$/ }, () => undefined);`;
    const files = { "plugin.ts": plugins(declines, loadsNumbers("second")) };
    await using run = await start(mode, files, "value second 1\n");
    for (const value of [2, 3]) {
      writeFileSync(run.at("a.number"), `${value}\n`);
      await run.see(`value second ${value}\n`);
    }
  });

  test("a module in a namespace of the plugin has no file", async () => {
    const setup = `build.onResolve({ filter: /\\.number$/ }, ({ path }) => ({ path, namespace: "numbers" }));
    build.onLoad({ filter: /.*/, namespace: "numbers" }, ({ path }) => ({ contents: "export default " + JSON.stringify("of " + path), loader: "js" }));`;
    await using run = await start(mode, { "plugin.ts": plugins(setup) }, "value of ./a.number\n");
    writeFileSync(run.at("main.ts"), `import value from "./b.number";\nconsole.log("changed", value);\n`);
    expect(await run.see("changed of ./b.number\n")).not.toContain("error");
  });
});

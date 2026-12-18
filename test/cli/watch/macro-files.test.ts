import { describe, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const modes = {
  "--hot": ["--hot", "main.ts"],
  "--watch": ["--watch", "main.ts"],
  "bun test --watch": ["test", "--watch", "main.test.ts"],
  "bun build --watch": ["build", "--watch", "main.ts"],
};

const callsMacro = `import { value } from "./macro.ts" with { type: "macro" };\nconsole.log("value", value());\n`;
const keepsRunning = `setInterval(() => {}, 100_000);\n`;
const importsValue = `import { current } from "./value.ts";\nexport const value = () => current;\n`;

/** Runs the files in a mode, and returns what saves one of them and waits for what the macro then returns. */
async function start(mode: keyof typeof modes, files: Record<string, string>) {
  const dir = tempDir("macro-files", {
    "main.test.ts": `import { test } from "bun:test";\nimport "./main.ts";\ntest("runs", () => {});\n`,
    "main.ts": callsMacro + (mode === "bun test --watch" ? "" : keepsRunning),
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
    output = "";
  };
  const seeValue = (value: number) => see(mode === "bun build --watch" ? `"value", ${value})` : `value ${value}\n`);
  /** Windows does not remove the working directory of a process. */
  const end = async () => {
    child.kill("SIGKILL");
    await child.exited;
    dir[Symbol.dispose]();
  };
  try {
    await seeValue(1);
  } catch (error) {
    await end();
    throw error;
  }
  return { at: (path: string) => join(String(dir), path), see, seeValue, [Symbol.asyncDispose]: end };
}

describe.each(Object.keys(modes) as (keyof typeof modes)[])("%s", mode => {
  test("notices the file of a macro and a file that it imports", async () => {
    await using run = await start(mode, { "macro.ts": importsValue, "value.ts": "export const current = 1;\n" });
    writeFileSync(run.at("value.ts"), "export const current = 2;\n");
    await run.seeValue(2);
    writeFileSync(run.at("macro.ts"), "export const value = () => 3;\n");
    await run.seeValue(3);
  });

  test("notices the file of a macro that an imported file calls, also when a save renames it", async () => {
    await using run = await start(mode, {
      "main.ts": `import "./imported.ts";\n${mode === "bun test --watch" ? "" : keepsRunning}`,
      "imported.ts": callsMacro,
      "macro.ts": "export const value = () => 1;\n",
    });
    for (const value of [2, 3]) {
      writeFileSync(run.at("macro.ts.tmp"), `export const value = () => ${value};\n`);
      renameSync(run.at("macro.ts.tmp"), run.at("macro.ts"));
      await run.seeValue(value);
    }
  });

  test("runs again once a broken macro is mended", async () => {
    await using run = await start(mode, { "macro.ts": "export const value = () => 1;\n" });
    writeFileSync(run.at("macro.ts"), `export const value = () => { throw new Error("broken macro"); };\n`);
    await run.see("broken macro");
    writeFileSync(run.at("macro.ts"), "export const value = () => 2;\n");
    await run.seeValue(2);
  });
});

test("--hot: a macro keeps its modules until the program is loaded again", async () => {
  await using run = await start("--hot", {
    "main.ts": `import { value } from "./macro.ts" with { type: "macro" };\nconsole.log("value", value());\nconsole.log("next", value());\n${keepsRunning}`,
    "macro.ts": "let calls = 0;\nexport const value = () => ++calls;\n",
  });
  writeFileSync(run.at("macro.ts"), "let calls = 10;\nexport const value = () => ++calls;\n");
  await run.see("value 11\nnext 12\n");
});

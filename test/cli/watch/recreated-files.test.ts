import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const modes = ["--hot", "--watch", "bun build --watch"] as const;

/** A program that prints `value is <n>` for `lib/value.mjs`, or a build or a test of it. */
async function start(
  mode: (typeof modes)[number] | "bun test --watch",
  path = "lib/value.mjs",
  specifier = path.startsWith(".") ? path : `./${path}`,
) {
  const dir = tempDir("recreated-files", {
    "app/main.mjs": `import { value } from "${specifier}";\nconsole.log("value is " + value);\nsetInterval(() => {}, 100_000);\n`,
  });
  const cwd = join(String(dir), "app");
  const at = (path: string) => join(cwd, path);
  const save = (path: string, value: number) => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), `export const value = ${value};\n`);
  };
  save(path, 1);

  const isBuild = mode === "bun build --watch";
  const isTest = mode === "bun test --watch";
  if (isTest) {
    const test = `import { test } from "bun:test";\nimport { value } from "${specifier}";\ntest("value", () => console.log("value is " + value));\n`;
    writeFileSync(at("main.test.mjs"), test);
  }
  const child = Bun.spawn({
    cmd: [
      bunExe(),
      ...(isBuild
        ? ["build", "--watch", "main.mjs"]
        : isTest
          ? ["test", "--watch", "./main.test.mjs"]
          : [mode, "main.mjs"]),
    ],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  let all = "";
  let output = "";
  let changed = Promise.withResolvers<void>();
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true });
      all += text;
      output += text;
      changed.resolve();
      changed = Promise.withResolvers();
    }
  };
  const ended = Promise.all([read(child.stdout), read(child.stderr)]).then(() => {
    throw new Error(`The process has ended:\n${output}`);
  });
  ended.catch(() => {});
  /** Only looks at what was printed after the last call. */
  const see = async (text: RegExp) => {
    while (true) {
      const match = output.match(text);
      if (match) {
        output = output.slice(match.index! + match[0].length);
        return;
      }
      await Promise.race([changed.promise, ended]);
    }
  };
  const seeValue = (value: number) =>
    see(isBuild ? new RegExp(`value = ${value};`) : new RegExp(`value is ${value}\\b`));
  const seeMissing = () => see(/Cannot find module|Could not resolve/);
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
  return { at, save, see, seeValue, seeMissing, all: () => all, [Symbol.asyncDispose]: end };
}

describe.each(modes)("%s", mode => {
  test("a file that was deleted", async () => {
    await using program = await start(mode);
    unlinkSync(program.at("lib/value.mjs"));
    await program.seeMissing();
    program.save("lib/value.mjs", 2);
    await program.seeValue(2);
    program.save("lib/value.mjs", 3);
    await program.seeValue(3);
  });

  test("a file that was moved away and is moved back", async () => {
    await using program = await start(mode);
    renameSync(program.at("lib/value.mjs"), program.at("../value.mjs"));
    await program.seeMissing();
    program.save("../value.mjs", 2);
    renameSync(program.at("../value.mjs"), program.at("lib/value.mjs"));
    await program.seeValue(2);
    program.save("lib/value.mjs", 3);
    await program.seeValue(3);
  });

  // Windows only watches the folder of the project.
  test.skipIf(isWindows)("a file outside of the working directory", async () => {
    await using program = await start(mode, "../shared/value.mjs");
    unlinkSync(program.at("../shared/value.mjs"));
    await program.seeMissing();
    program.save("../shared/value.mjs", 2);
    await program.seeValue(2);
    program.save("../shared/value.mjs", 3);
    await program.seeValue(3);
  });

  test("a file that is imported without its extension", async () => {
    await using program = await start(mode, "lib/value.ts", "./lib/value");
    unlinkSync(program.at("lib/value.ts"));
    await program.seeMissing();
    program.save("lib/value/index.js", 2);
    await program.seeValue(2);
  });

  test("a folder that was deleted", async () => {
    await using program = await start(mode, "generated/code/value.mjs");
    rmSync(program.at("generated"), { recursive: true });
    await program.seeMissing();
    program.save("generated/code/value.mjs", 2);
    await program.seeValue(2);
    program.save("generated/code/value.mjs", 3);
    await program.seeValue(3);
  });

  test("another folder in the place of the one that was deleted", async () => {
    await using program = await start(mode);
    program.save("new/value.mjs", 2);
    rmSync(program.at("lib"), { recursive: true });
    await program.seeMissing();
    renameSync(program.at("new"), program.at("lib"));
    await program.seeValue(2);
    program.save("lib/value.mjs", 3);
    await program.seeValue(3);
  });

  // Windows does not rename a folder in which another process has a folder open.
  test.skipIf(isWindows)("another folder in the place of the one that was moved away", async () => {
    await using program = await start(mode, "generated/code/value.mjs");
    program.save("new/code/value.mjs", 2);
    renameSync(program.at("generated"), program.at("old"));
    renameSync(program.at("new"), program.at("generated"));
    await program.seeValue(2);
    program.save("generated/code/value.mjs", 3);
    await program.seeValue(3);
  });

  // This is how Vim saves a file: https://github.com/oven-sh/bun/issues/8520
  test("a file that was renamed and written anew", async () => {
    await using program = await start(mode);
    renameSync(program.at("lib/value.mjs"), program.at("lib/value.mjs~"));
    await program.seeMissing();
    program.save("lib/value.mjs", 2);
    unlinkSync(program.at("lib/value.mjs~"));
    await program.seeValue(2);
    program.save("lib/value.mjs", 3);
    await program.seeValue(3);
  });

  // The program looks for a module, creates it, and deletes it at the next start.
  const creators = {
    "a catch": `await import("./created.mjs").catch(create);`,
    "an unhandledRejection listener": `await new Promise(resolve => {
      process.on("unhandledRejection", () => resolve(create()));
      import("./created.mjs");
    });`,
    "an uncaughtException listener": `await new Promise(resolve => {
      process.on("uncaughtException", () => resolve(create()));
      setImmediate(() => require("./created.mjs"));
    });`,
  };
  const creatorsOfMode = mode === "bun build --watch" ? [] : Object.entries(creators);
  for (const [place, creator] of creatorsOfMode) {
    test(`a program is not reloaded by a file that it creates in ${place}`, async () => {
      await using program = await start(mode);
      const main = readFileSync(program.at("main.mjs"), "utf8");
      const before = `import { rmSync, writeFileSync } from "node:fs";
const path = import.meta.dir + "/created.mjs";
const create = () => writeFileSync(path, "");
console.log("started");
rmSync(path, { force: true });
${creator}
// A reload for the created file would come before that, and not together with the one for the next save.
setTimeout(() => console.log("idle"), 200);
`;
      // One write each, without the truncation that can be a reload of its own.
      writeFileSync(program.at("main.mjs"), before + main.replace("value is", "now it is"), { flag: "r+" });
      await program.see(/now it is 1/);
      await program.see(/idle/);
      writeFileSync(program.at("lib/value.mjs"), "export const value = 2;\n", { flag: "r+" });
      await program.see(/now it is 2/);
      expect(program.all().match(/started/g)).toHaveLength(2);
    });
  }

  test("the entry file", async () => {
    await using program = await start(mode);
    const main = readFileSync(program.at("main.mjs"), "utf8");
    unlinkSync(program.at("main.mjs"));
    program.save("lib/value.mjs", 2);
    writeFileSync(program.at("main.mjs"), main);
    await program.seeValue(2);
    program.save("lib/value.mjs", 3);
    await program.seeValue(3);
  });
});

describe("bun test --watch", () => {
  test("a file that a test imports", async () => {
    await using program = await start("bun test --watch");
    unlinkSync(program.at("lib/value.mjs"));
    await program.seeMissing();
    program.save("lib/value.mjs", 2);
    await program.seeValue(2);
  });

  test("the test file that the command names", async () => {
    await using program = await start("bun test --watch");
    const test = readFileSync(program.at("main.test.mjs"), "utf8");
    for (const value of [2, 3]) {
      unlinkSync(program.at("main.test.mjs"));
      // A run without the file would end the process.
      await Bun.sleep(300);
      program.save("lib/value.mjs", value);
      writeFileSync(program.at("main.test.mjs"), test);
      await program.seeValue(value);
    }
  });
});

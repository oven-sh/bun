// A program may ask for a package that it can do without, again and again, and a user may install it meanwhile.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./harness/run";
import { describe, test } from "./supported";

const main = `
  const find = name => {
    try {
      return require.resolve(name).replaceAll("\\\\", "/").split("/node_modules/")[1];
    } catch (error) {
      return error.code;
    }
  };
  (async () => {
    for await (const _ of require("node:readline").createInterface({ input: process.stdin }))
      console.log(JSON.stringify(process.argv.slice(2).map(find)));
  })();
`;

const names = ["first/data.json", "@second/one/data.json", "never/data.json"];
const missing = names.map(() => "MODULE_NOT_FOUND");
const found = ["first/data.json", "@second/one/data.json", "MODULE_NOT_FOUND"];

function install(work: string) {
  for (const name of ["first", "@second/one"]) {
    const folder = join(work, "node_modules", name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name }));
    writeFileSync(join(folder, "data.json"), "{}");
  }
}

function start(cmd: string[], cwd: string) {
  const proc = Bun.spawn({
    cmd: [...cmd, ...names],
    cwd,
    env: bunEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = proc.stdout.getReader();
  let text = "";
  const ask = async () => {
    proc.stdin.write("\n");
    proc.stdin.flush();
    while (!text.includes("\n")) {
      const { done, value } = await reader.read();
      if (done) throw new Error("the program has ended");
      text += new TextDecoder().decode(value);
    }
    const line = text.slice(0, text.indexOf("\n"));
    text = text.slice(line.length + 1);
    return JSON.parse(line);
  };
  return { proc, ask };
}

const files = {
  "app/package.json": `{ "name": "app" }`,
  "app/main.cjs": main,
  "work/package.json": `{ "name": "work" }`,
  "work/source/deep/main.cjs": main,
};

const build = async (dir: string) => {
  const executable = join(dir, isWindows ? "x.exe" : "x");
  const cmd = [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable];
  const built = await run(cmd, join(dir, "app"), bunEnv);
  expect(built.exitCode, built.stderr).toBe(0);
  return [executable];
};
const runtimes = {
  "bun": async () => [bunExe(), "source/deep/main.cjs"],
  "an executable": build,
};

describe.concurrent.each(Object.entries(runtimes))("a package that is installed while %s runs", (_, command) => {
  test.each(["no node_modules", "other packages", "other packages above"])(
    "beside %s",
    async beside => {
      using dir = tempDir("aot-package-installed-later", files);
      const work = join(String(dir), "work");
      const above = beside === "other packages above";
      if (beside !== "no node_modules")
        mkdirSync(join(above ? String(dir) : work, "node_modules/other"), { recursive: true });
      const { proc, ask } = start(await command(String(dir)), work);
      await using _ = proc;
      expect(await ask()).toEqual(missing);
      expect(await ask()).toEqual(missing);
      install(work);
      expect(await ask()).toEqual(found);
      expect(await ask()).toEqual(found);
      proc.stdin.end();
      expect(await proc.exited).toBe(0);
    },
    120_000,
  );

  test("long after a folder has last changed", async () => {
    using dir = tempDir("aot-package-installed-later", files);
    const work = join(String(dir), "work");
    const { proc, ask } = start(await command(String(dir)), work);
    await using _ = proc;
    expect(await ask()).toEqual(missing);
    // For a while after a folder has changed, each failure reads it again.
    await Bun.sleep(4500);
    expect(await ask()).toEqual(missing);
    expect(await ask()).toEqual(missing);
    install(work);
    expect(await ask()).toEqual(found);
    proc.stdin.end();
    expect(await proc.exited).toBe(0);
  }, 120_000);
});

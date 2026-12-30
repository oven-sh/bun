// What the command says to a mistake.

import { describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";
import { plant } from "./plant";
import { hasTier } from "./tier";

const CLI = join(import.meta.dir, "../cli.ts");
const FILES = {
  "main.ts": "console.log(1);",
  "worker.ts": "console.log(2);",
  "broken.ts": "\nlet x = ;",
  "imports.ts": `import "./main.ts"; import data from "./data.json"; console.log(data, new Worker(new URL("./worker.ts", import.meta.url)));`,
  "bundle.js": `// @bun\nimport path from "./data.json" with { type: "file" };\nconsole.log(path);`,
  "data.json": "[1]",
  "notes": "",
};

async function run(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd: String(cwd), stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.skipIf(!hasTier)("the command", () => {
  test("--help", async () => {
    expect(await run(".", CLI, "--help")).toEqual({
      stdout: expect.stringMatching(/^usage: /),
      stderr: "",
      exitCode: 0,
    });
  });

  test("refuses a Bun from another checkout", async () => {
    using cwd = tempDir("bun-static-command", FILES);
    const [cli, sources] = [plant(`${cwd}`), `${cwd}/src`];
    rmSync(sources);
    for (const name of ["js", "jsc", "runtime"])
      cpSync(join(CLI, "../../../src", name), join(sources, name), { recursive: true, verbatimSymlinks: true });
    const build = () => run(cwd, cli, "main.ts", "-o", "main", "--image");
    for (const name of [
      "runtime/cli/static_tier_utilities.rs",
      "runtime/server/static_tier/exchange.rs",
      "jsc/webcore/dom_url_static_tier.rs",
      "jsc/bindings/static_tier/layout.h",
      "jsc/bindings/ErrorCode.ts",
    ]) {
      const before = readFileSync(join(sources, name));
      appendFileSync(join(sources, name), "\n");
      const stderr = expect.stringMatching(new RegExp(`^error: .* was not built from .* ${Bun.revision}\\b.*\n$`));
      expect([name, await build()]).toEqual([name, { stdout: "", stderr, exitCode: 1 }]);
      expect(await run(cwd, join(cli, "../build.ts"))).toEqual({ stdout: "", stderr, exitCode: 1 });
      writeFileSync(join(sources, name), before);
    }
    expect(await build()).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test("refuses a Bun without the tier", async () => {
    using cwd = tempDir("bun-static-command", FILES);
    const script = `process.env.BUN_STATIC_TARGET = "/bin/true"; await import(${JSON.stringify(CLI)});`;
    expect(await run(cwd, "-e", script)).toEqual({
      stdout: "",
      stderr: expect.stringMatching(/^error: \/bin\/true has no static tier.*glibc.*\n$/),
      exitCode: 1,
    });
  });

  test.each(["BUN_STATIC_PLANT_REMOVAL", "BUN_STATIC_LIES"])("warns of %s", async name => {
    using cwd = tempDir("bun-static-command", { ...FILES, ".env": `${name}=1` });
    expect(await run(cwd, CLI, "main.ts", "-o", "main", "--image")).toMatchObject({
      stderr: expect.stringMatching(new RegExp(`^warning: ${name} .* wrong on purpose\n$`)),
      exitCode: 0,
    });
  });

  test.each([
    ["a top-level statement", "--image"],
    ["endless", "--sealed --verify-prebuilt"],
  ])("says that %s has taken too long", async (subject, flags) => {
    using cwd = tempDir("bun-static-command", {
      "main.ts":
        "function spin(n) { while (n) n = -n; return n; } export const endless = spin(1); console.log(endless);",
    });
    expect(await run(cwd, CLI, "main.ts", "-o", "main", ...flags.split(" "))).toEqual({
      stdout: expect.stringContaining(`${subject} took too long during the build`),
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["--without inference --without stack", "compiled in parts"],
    ["--without closed --without parts", "some objects are dynamic"],
  ])("takes all of %s", async (flags, kind) => {
    using cwd = tempDir("bun-static-command", FILES);
    expect(await run(cwd, CLI, "main.ts", "-o", "main", ...flags.split(" "))).toMatchObject({
      stdout: expect.stringContaining(kind),
      exitCode: 0,
    });
  });

  test.each([
    ["main.ts -o main --with nothing --with floor", /^usage: /, 2],
    ["main.ts -o main --minify", /^error: Unknown option '--minify'\nusage: /, 2],
    ["main.ts -o main --verify-prebuilt", /^error: --verify-prebuilt needs --sealed/, 1],
    ["main.ts -o main --observe seen", /^error: --observe needs --sealed/, 1],
    ["main.ts -o main --save-profile saved", /^error: --save-profile needs a recording/, 1],
    ["main.ts -o main --record-coverage covered", /^error: a coverage needs --profile/, 1],
    ["main.ts -o main --profile notes --coverage a --record-coverage b", /^error: a build cannot both use and/, 1],
    ["main.ts -o main --profile notes --record-coverage notes", /^error: the coverage would overwrite "notes"/, 1],
    ["main.ts -o main --profile notes --record-coverage main.ts", /^error: the output would overwrite "main.ts"/, 1],
    ["main.ts -o main --record main.ts", /^error: the output would overwrite "main.ts"/, 1],
    ["main.ts worker.ts -o worker.ts", /^error: the output would overwrite "worker.ts"/, 1],
    ["imports.ts -o main.ts", /^error: the output would overwrite "main.ts"/, 1],
    ["imports.ts -o worker.ts", /^error: the output would overwrite "worker.ts"/, 1],
    ["imports.ts -o data.json --without bundler", /^error: the output would overwrite "data.json"/, 1],
    ["imports.ts -o main --record data.json", /^error: the output would overwrite "data.json"/, 1],
    ["bundle.js -o data.json --no-bundle", /^error: the output would overwrite "data.json"/, 1],
    ["main.ts -o data.json --asset data.json", /^error: the output would overwrite "data.json"/, 1],
    ["main.ts -o /proc/self/cwd/main.ts", /^error: the output would overwrite "main.ts"/, 1],
    ["main.ts -o notes --profile notes", /^error: the output would overwrite "notes"/, 1],
    ["main.ts -o notes --signatures notes", /^error: the output would overwrite "notes"/, 1],
    ["broken.ts -o main", /^error: Unexpected ;\n.*\/broken.ts:2:9/, 1],
  ])("refuses %s", async (args, message, exitCode) => {
    using cwd = tempDir("bun-static-command", FILES);
    expect(await run(cwd, CLI, ...args.split(" "))).toEqual({
      stdout: "",
      stderr: expect.stringMatching(message),
      exitCode,
    });
    const found = readdirSync(`${cwd}`).map(name => [name, readFileSync(`${cwd}/${name}`, "utf8")]);
    expect(Object.fromEntries(found)).toEqual(FILES);
  });
});

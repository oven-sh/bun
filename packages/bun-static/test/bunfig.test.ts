import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, cwd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const build = (cwd: string, ...args: string[]) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "-o", "program", ...args);

const FILES = {
  "bunfig.toml": `
    [define]
    VERSION = '"1=2"'
    "A.b" = '[1, { "x": 2 }]'
    PRINT = "console.log"
    NO_STRING = 4
    EMPTY = ""
    "process.env.API" = "'api'"
    "process.env.NODE_ENV" = '"staging"'
    "import.meta.env.X" = '"x"'
    "process.browser" = "true"
    [loader]
    ".sql" = "TEXT"
    ".conf" = "toml"
    ".js" = "jsx"
    ".view" = "jsx"
    ".es" = ".mts"`,
  "alone.js": `
    PRINT(VERSION, A.b, typeof NO_STRING, EMPTY, (VERSION => VERSION)(1));
    PRINT(process.env.API, process.env.NODE_ENV, import.meta.env.X, "API" in process.env);`,
  "several.ts": `
    import "./alone.js";
    import version from "package";
    import query from "./query.sql";
    import settings from "./settings.conf";
    import typed from "./typed.es";
    import "./untyped.js";
    import "./untyped.view";
    console.log(process.browser);
    console.log(version, query, settings, typed, import.meta.require("./settings.conf").a as number, VERSION);`,
  "threaded.js": `new Worker(new URL("./worker.js", import.meta.url));`,
  "worker.js": `import "./alone.js"; import query from "./query.sql"; console.log(query);`,
  "node_modules/package/index.js": `module.exports = VERSION;`,
  // TypeScript would drop the import, and take the comparison for a call.
  "untyped.js": `import unused from "./effect.js"; console.log(NaN < NaN > (-1), require("./settings.conf").a);`,
  "untyped.view": `console.log(NaN < NaN > (-1));`,
  "effect.js": `export default console.log("effect");`,
  "query.sql": `select 1`,
  "settings.conf": `a = 1`,
  "typed.es": `export default VERSION as string;`,
};

describe.concurrent.skipIf(!hasTier)("bunfig.toml", () => {
  test.each([
    ["alone.js", "parts"],
    ["alone.js", "inference"],
    ["several.ts", "parts"],
    ["several.ts", "inference,linker"],
    ["several.ts", "inference,bundler"],
    ["threaded.js", "inference"],
  ])("defines and loaders hold for %s, without %s", async (entry, without) => {
    using directory = tempDir("bun-static-bunfig", FILES);
    const cwd = `${directory}`;
    expect(await build(cwd, entry, "--without", without)).toMatchObject({ stderr: "", exitCode: 0 });
    const expected = await run(cwd, bunExe(), entry);
    expect(expected).toMatchObject({ stdout: expect.stringContaining("staging"), exitCode: 0 });
    expect(await run("/", `${cwd}/program`)).toEqual(expected);
  });

  const PRINT_ALERT = `
    import page from "./index.html";
    console.log(/alert.*/.exec(await Bun.file(page.files[0].path).text())[0]);`;

  test("a page only gets the defines of [serve.static]", async () => {
    using directory = tempDir("bun-static-bunfig", {
      ...FILES,
      "bunfig.toml": `${FILES["bunfig.toml"]}\n[serve.static.define]\nPUBLIC = '"3=4"'`,
      "index.html": `<script type="module" src="./client.js"></script>`,
      "client.js": `alert(VERSION, process.env.API, typeof import.meta.env.X, PUBLIC, process.env.NODE_ENV, import.meta.env.MODE);`,
      "worker.js": PRINT_ALERT,
    });
    for (const entry of ["worker.js", "threaded.js"]) {
      expect(await build(`${directory}`, entry, "--without=inference")).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await run("/", `${directory}/program`)).toEqual({
        stdout: `alert(VERSION, process.env.API, "undefined", "3=4", "production", "production");\n`,
        stderr: "",
        exitCode: 0,
      });
    }
  });

  test("a page is for production, whatever the program is for", async () => {
    using directory = tempDir("bun-static-bunfig", {
      ...FILES,
      "bunfig.toml": `[define]\n"process.env.NODE_ENV" = '"development"'`,
      "node_modules/react/jsx-runtime.js": "export function jsx() {}",
      "node_modules/react/jsx-dev-runtime.js": "export function jsxDEV() {}",
      "index.html": `<script type="module" src="./client.jsx"></script>`,
      "client.jsx": "alert(process.env.NODE_ENV, <a />);",
      "worker.js": PRINT_ALERT,
    });
    for (const entry of ["worker.js", "threaded.js"]) {
      expect(await build(`${directory}`, entry, "--without=inference")).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await run("/", `${directory}/program`)).toEqual({
        stdout: `alert("production", /* @__PURE__ */ jsx("a", {}));\n`,
        stderr: "",
        exitCode: 0,
      });
    }
  });

  test("the build says what it ignores", async () => {
    const settings = `jsxImportSource = "preact"\n[serve.static]\nplugins = ["a"]`;
    using directory = tempDir("bun-static-bunfig", { "bunfig.toml": settings, "main.js": "" });
    expect(await build(`${directory}`, "main.js")).toMatchObject({
      stderr: ["jsxImportSource", "serve.static.plugins"]
        .map(name => `warning: the build ignores "${name}" of bunfig.toml\n`)
        .join(""),
      exitCode: 0,
    });
  });
});

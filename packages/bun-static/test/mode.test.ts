import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";
import { flatten } from "../src/bundle";
import { hasTier } from "./tier";

const CHANGES = `
  const { NODE_ENV } = process.env;
  const seen = [process.env.NODE_ENV, process.env.BUN_ENV, process.env["NODE_ENV"], process.env?.NODE_ENV, NODE_ENV];
  seen.push("NODE_ENV" in process.env, (process => process.env.NODE_ENV)({ env: {} }));
  if (process.env.NODE_ENV !== "production") seen.push("only-for-developers");
  process.env.NODE_ENV = "assigned";
  seen.push(process.env.NODE_ENV, process.env["NODE_ENV"]);
  ({ a: process.env.NODE_ENV } = { a: "taken" });
  seen.push(process.env["NODE_ENV"]);
  delete process.env.NODE_ENV;
  seen.push("NODE_ENV" in process.env);`;
const PRINTS = `const meta = import.meta.env.NODE_ENV; ${CHANGES} console.log(meta, seen.join());`;
const FILES = {
  "alone.js": PRINTS,
  "dev.json": '{ "text": "only-for-developers" }',
  "library.cjs": `module.exports = process.env.NODE_ENV === "production" ? {} : require("./dev.json");`,
  "imports.js": `import settings from "./library.cjs"; import "./alone.js"; if (settings.text) console.log(settings);`,
  // It is transpiled before it is bundled.
  "computes.ts": `${PRINTS} if (process.argv[2]) import("./pages/" + process.argv[2] + ".js");`,
  "pages/a.js": "",
  "forks.js": `import { fork } from "node:child_process"; fork(new URL("./alone.js", import.meta.url).pathname);`,
  "short.js": "console.log(process.env.NODE_ENV);",
};

async function run(cwd: string, cmd: string[], NODE_ENV?: string) {
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: { ...bunEnv, NODE_ENV } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}
const build = (cwd: string, command: string) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), ...command.split(" "), "-o", "main"], "development");

test.concurrent
  .skipIf(!hasTier)
  .each([
    "alone.js",
    "imports.js",
    "imports.js --without closed",
    "imports.js --without bundler",
    "imports.js --without linker",
    "imports.js --sealed",
    "computes.ts --without linker",
    "forks.js alone.js",
  ])(
  "NODE_ENV is production, as in AOT: %s",
  async command => {
    using cwd = tempDir("bun-static-mode", FILES);
    await build(`${cwd}`, command);
    const isInAOT = command.startsWith("forks");
    const unset = isInAOT ? undefined : "production";
    for (const mode of [undefined, "staging"])
      expect(await run(`${cwd}`, ["./main"], mode)).toBe(
        `${mode ?? (command.startsWith("computes") ? unset : undefined)} production,production,${[mode ?? unset, mode ?? unset, mode, !!mode]},,production,assigned,taken,${isInAOT}\n`,
      );
    expect(readFileSync(`${cwd}/main`).includes("only-for-developers")).toBe(false);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each([
  ['"development"', "development\n"],
  ["process.env.NODE_ENV", "staging\n"],
])(
  "NODE_ENV can be defined as %s",
  async (value, expected) => {
    using cwd = tempDir("bun-static-mode", {
      ...FILES,
      "bunfig.toml": `[define]\n"process.env.NODE_ENV" = '${value}'`,
    });
    await build(`${cwd}`, "short.js");
    expect(await run(`${cwd}`, ["./main"], "staging")).toBe(expected);
  },
  600_000,
);

const TESTS_CONSTANT = `
  import { sep } from "node:path";
  console.log(sep);
  function early() { return isDev; }
  try { local(); } catch (error) { console.log(error.name); }
  try {
    switch (sep) {
      case "": const skipped = process.env.NODE_ENV === "test";
      default: console.log(skipped);
    }
  } catch (error) { console.log(error.name); }
  const mode = process.env.NODE_ENV || "development";
  export const isDev = mode !== "production", isProd = !isDev;
  if (isDev) console.log(require("./dev.json"));
  function local() {
    console.log(isProd ? 1 : "only-for-developers", isDev && "only-for-developers");
    if (!isProd) require("./dev.json");
    const debugs = process.env.BUN_ENV === "development";
    return debugs && import("./dev.json");
  }
  console.log(early(), mode + "!", mode + "?", { mode, isDev }, isDev.toString());
  let changed = isDev;
  const asked = isDev || process.argv.length > 0;
  changed = true;
  console.log(local(), changed, asked, (isDev => isDev)("inner"));`;

test.concurrent
  .skipIf(!hasTier)
  .each(["alone.js", "main.ts --without bundler", "main.ts --without linker", "main.ts --without inference"])(
  "a branch that tests a constant is left out: %s",
  async command => {
    using cwd = tempDir("bun-static-mode", {
      ...FILES,
      "alone.js": TESTS_CONSTANT,
      "named.json": '{ "unused": "only-for-developers", "used": 1 }',
      "list.json": '["only-for-developers"]',
      "main.ts": `import { unused, used } from "./named.json"; import list from "./list.json"; ${TESTS_CONSTANT}
        namespace Flags { console.log(); export const debugs = isDev, read = () => debugs; }
        Object.assign(Flags, { debugs: true });
        console.log(isDev ? [unused, list] : used, Flags.read());`,
    });
    await build(`${cwd}`, command);
    expect(await run(`${cwd}`, ["./main"])).toBe(await run(`${cwd}`, [bunExe(), command.split(" ")[0]], "production"));
    expect(readFileSync(`${cwd}/main`).includes("only-for-developers")).toBe(false);
  },
  600_000,
);

test.concurrent.skipIf(!hasTier).each(["package.js", "main.js --without bundler", "main.js --without linker"])(
  "a constant chooses the module that a function loads: %s",
  async command => {
    const flag = 'const isDev = process.env.NODE_ENV !== "production";';
    using cwd = tempDir("bun-static-mode", {
      "dev.js": 'console.log("only-for-developers");',
      "node_modules/logger/index.js": `${flag}
        function load() { return require(isDev ? "./verbose.js" : "./quiet.js"); }
        module.exports = load;`,
      "node_modules/logger/quiet.js": 'module.exports = "quiet";',
      "package.js": 'console.log(require("logger")());',
      "page.js": 'export const title = "page";',
      "main.js": `try { load(); } catch (error) { console.log(error.name); }
        ${flag}
        function load() { return require(isDev ? "./dev.js" : "logger"); }
        async function main() {
          console.log(load()(), require(process.argv[2] ? "path" : isDev ? "absent" : "logger").name);
          console.log(require(isDev && process.argv[2] ? "absent" : !isDev ? "logger" : "absent").name);
          console.log(require.resolve(isDev ? "./dev.js" : "./page.js").endsWith("/page.js"));
          const { title } = await import(isDev ? "./dev.js" : "./page.js");
          console.log(title, await import(isDev ? "./dev.js" : "absent").catch(error => error.code));
        }
        main();`,
    });
    await build(`${cwd}`, command);
    expect(await run(`${cwd}`, ["./main"])).toBe(
      command === "package.js" ? "quiet\n" : "ReferenceError\nquiet load\nload\ntrue\npage ERR_MODULE_NOT_FOUND\n",
    );
    expect(readFileSync(`${cwd}/main`).includes("only-for-developers")).toBe(false);
  },
  600_000,
);

test.skipIf(!hasTier).each(["bundler", "linker"])(
  "the build names the files for development that stay, without the %s",
  async without => {
    using cwd = tempDir("bun-static-mode", {
      ...FILES,
      "flag.js": 'export const isOff = false, isDev = process.env.NODE_ENV !== "production";',
      "tools.js": 'import settings from "./dev.json"; console.log(settings);',
      "main.js": `import { isDev, isOff } from "./flag.js";
      if (isDev) import("./tools.js");
      else import("./short.js");
      if (isOff) import("./alone.js");
      if (process.env.NODE_ENV !== "production") import("./pages/a.js");`,
    });
    const { warnings } = await flatten(`${cwd}/main.js`, true, { script: "main.js", without: [without] }, {});
    expect(warnings).toEqual([
      expect.stringContaining('/dev.json" is in the executable although the branch'),
      expect.stringContaining('/tools.js" is in the executable although the branch'),
    ]);
  },
);

test.concurrent.skipIf(!hasTier).each(["main.js --without bundler", "main.js --without linker", "0.js"])(
  "a branch for development still decides the format of its file: %s",
  async command => {
    const signs = ["module.exports = 1", "exports.a = 1", 'require("path")', "f(this)", "f(__dirname)", "return"];
    signs.push("exports.a = 1 /*\nimport a from 'a' */", 'await 0; require("path")');
    using cwd = tempDir("bun-static-mode", {
      "main.js": signs.map((_, n) => `import * as d${n} from "./${n}.js"; console.log(d${n}.default);`).join("\n"),
      ...Object.fromEntries(
        signs.map((sign, n) => [
          `${n}.js`,
          `if (process.env.NODE_ENV !== "production") ${sign};\nconsole.log((function () { return !this; })());`,
        ]),
      ),
    });
    await build(`${cwd}`, command);
    expect(await run(`${cwd}`, ["./main"])).toBe(await run(`${cwd}`, [bunExe(), command.split(" ")[0]], "production"));
  },
  600_000,
);

test.skipIf(!hasTier).each(["alone.js", "imports.js"])("reads of NODE_ENV move no position: %s", async entry => {
  const line = 'if (process.env.NODE_ENV !== "test") warn();\n';
  using cwd = tempDir("bun-static-mode", { "alone.js": line.repeat(3), "imports.js": 'import "./alone.js";' });
  const { source, origins } = await flatten(join(`${cwd}`, entry), true, { script: entry }, {});
  const find = origins.finder(source);
  expect(Array.from(source.matchAll(/warn/g), ({ index }) => find(index))).toMatchObject(
    [1, 2, 3].map(n => ({ line: n, column: line.indexOf("warn") + 1 })),
  );
});

test.skipIf(!hasTier).each(["bundler", "linker"])(
  "the build names the imported data for development that stays, without the %s",
  async without => {
    const uses = {
      "imported": "console.log(isDev ? { data } : (data => data)(1));",
      "key": "console.log(isDev ? data.development : data.production);",
      "returned": 'export function f() { if (process.env.NODE_ENV === "production") return; console.log(data); } f();',
      "variable":
        "import { Mode } from './flag.js'; @(() => {}) class A {} let mode: Mode = process.env.NODE_ENV; switch (mode) { case 'test': console.log(data as {}); }",
      "fine-direct": 'if (process.env.NODE_ENV !== "production") console.log(data);',
      "fine-exported": "if (isDev) console.log(data); export { data };",
      "fine-loaded": 'if (isDev) console.log(data); import("./fine-loaded.json").then(console.log);',
      "fine-off": "if (isOff) console.log(data);",
      "fine-read": "if (isDev) console.log(data.production.port); console.log(data.production);",
      "fine-unknown": "if (isDev || process.argv[2]) console.log(data);",
    };
    const files: Record<string, string> = {
      "flag.js": 'export const isOff = false, isDev = process.env.NODE_ENV !== "production";',
      "main.js": "",
    };
    for (const [name, use] of Object.entries(uses)) {
      files["main.js"] += `import "./${name}.ts";`;
      files[`${name}.json`] = '{ "development": { "port": 1 }, "production": { "port": 2 } }';
      files[`${name}.ts`] = `import { isDev, isOff } from "./flag.js"; import data from "./${name}.json"; ${use}`;
    }
    using cwd = tempDir("bun-static-mode", files);
    const { warnings } = await flatten(`${cwd}/main.js`, true, { script: "main.js", without: [without] }, {});
    expect(warnings).toEqual(
      ["imported", "key", ...(without === "linker" ? ["returned"] : []), "variable"].map(name =>
        expect.stringContaining(`/${name}.json" may be in the executable although the branch`),
      ),
    );
  },
);

test.skipIf(!hasTier).each(["bundler", "linker"])(
  "the build names the imported scripts for development that stay, without the %s",
  async without => {
    const uses = {
      "direct": 'if (process.env.NODE_ENV !== "production") console.log(data);',
      "function": "function f() { return isDev ? data.host : 1; } console.log(f());",
      "logical": "if (process.argv[2] && isDev) console.log({ data }); console.log(!isDev || data);",
      "namespace": 'import * as flags from "./flag.js"; console.log(flags.isDev && data);',
      "string": 'if (mode === "production") console.log(1); else console.log(data);',
      "fine-assigned": "if (changed) console.log(data);",
      "fine-function": "if (isDev) log();",
      "fine-loaded": 'if (isDev) console.log(data); import("./fine-loaded.data.js").then(console.log);',
      "fine-number": "if (isDev) console.log(port);",
      "fine-production": "if (!isDev) console.log(data);",
      "fine-read": 'if (process.env.NODE_ENV !== "production" || isDev) console.log(data); console.log(data);',
      "fine-shadowed": "process.argv.forEach(isDev => isDev && console.log(data));",
      "fine-unknown": "if (isDev || process.argv[2]) console.log(data);",
    };
    const files: Record<string, string> = {
      "flag.js": `export const mode = process.env.NODE_ENV, isDev = mode !== "production";
        export let changed = isDev; changed ||= process.argv[2];`,
      "main.js": "",
    };
    for (const [name, use] of Object.entries(uses)) {
      files["main.js"] += `import "./${name}.ts";`;
      files[`${name}.data.js`] = `export default { host: process.env.HOST ?? "localhost" };
        export const port = [1, "|"], log = () => console.log("text");`;
      files[`${name}.ts`] = `import { changed, isDev, mode } from "./flag.js";
        import data, { log, port } from "./${name}.data.js"; ${use}`;
    }
    using cwd = tempDir("bun-static-mode", files);
    const { warnings } = await flatten(`${cwd}/main.js`, true, { script: "main.js", without: [without] }, {});
    expect(warnings).toEqual(
      Object.keys(uses)
        .filter(name => !name.startsWith("fine"))
        .map(name => expect.stringContaining(`/${name}.data.js" may be in the executable although the branch`)),
    );
  },
);

test.concurrent.skipIf(!hasTier).each([
  ["main.js", ["fallback", "frozen", "wide"]],
  ["main.js --without closed,parts", ["fallback", "frozen", "literal", "wide"]],
  ["main.js --without inference", ["fallback", "frozen", "literal", "wide"]],
])("the build of %s only names the scripts whose strings stay for nothing", async (command, expected) => {
  using cwd = tempDir("bun-static-mode", {
    "flag.js": 'export const isDev = process.env.NODE_ENV !== "production";',
    "compared.js": 'export default process.env.VERBOSE === "true";',
    "fallback.js": 'export default { host: process.env.HOST ?? "host of fallback" };',
    "literal.js": 'export default { host: "host of literal" };',
    "wide.js": 'export default { host: process.env.HOST ?? "host of wide →" };',
    "frozen.js": 'export const frozen = { host: process.env.HOST ?? "host of frozen" }; Object.freeze(frozen);',
    "used.js": 'export const used = { host: "host of used" }; console.log(used);',
    "main.js": `import { isDev } from "./flag.js"; import literal from "./literal.js";
      import fallback from "./fallback.js"; import compared from "./compared.js"; import wide from "./wide.js";
      import { frozen } from "./frozen.js"; import { used } from "./used.js";
      if (isDev) console.log(compared, fallback, literal, wide);
      if (process.env.NODE_ENV !== "production") console.log(frozen, used);`,
  });
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), ...command.split(" "), "-o", "main"];
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stdout: "ignore", stderr: "pipe", env: bunEnv });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect<unknown>(stderr.match(/(?<=values of ")\w+/g)).toEqual(expected);
  expect(stderr).not.toContain("host of");
  expect(exitCode).toBe(0);
});

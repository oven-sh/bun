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

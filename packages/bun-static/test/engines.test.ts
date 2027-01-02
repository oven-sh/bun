// The executables that src/engines.ts copies, against those that a build compiles.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { isDebugVariable } from "../src/dist";
import { hasTier } from "./tier";

const env = Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !isDebugVariable(name)));
async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const SUCCESS = { stderr: "", exitCode: 0 };
const imported = (name: string) => `(await import(${JSON.stringify(join(import.meta.dir, "../src", name))}))`;

const CLOSED = `console.log(Bun.semver.order("1.0." + process.argv.length, "1.0.0"), Bun.main);`;
const ASKS_FOR_ITSELF = `
  import { existsSync, readdirSync } from "node:fs";
  import { runInThisContext } from "node:vm";
  console.log(runInThisContext("[Bun.main, process.argv, process.mainModule?.filename, Bun.embeddedFiles.length].join()"));
  console.log(import.meta.url, import.meta.resolve("./other.js"), readdirSync("/$bunfs/root"));
  for (const path of [import.meta.path, import.meta.path + "x", "/$bunfs/root/out", "/$bunfs/root/ou"]) {
    console.log(existsSync(path));
    try { console.log(import.meta.require.resolve(path)) } catch (error) { console.log(error.message) }
  }
  for (const name of ["./missing", "node:os", "zlib"])
    console.log(await import(name).then(module => typeof module.default, error => error.message));
  console.log(runInThisContext("new Map()") instanceof Map, runInThisContext("TypeError") === TypeError);
  console.log(runInThisContext("f => f()")(() => new Error().stack.includes("engine")));`;
const assignsMain = (bun: string) =>
  `try { const bun = ${bun}; bun.main = "/other.js"; console.log(bun.main) } catch (error) { console.log(error.message) }`;
/** The name of the entry, its text, what to build it without, and whether an engine can be copied for it. */
const PROGRAMS: [string, string, string[], boolean][] = [
  ["a.js", CLOSED, [], true],
  ["common.cjs", CLOSED, ["closed"], true],
  ["open.ts", ASKS_FOR_ITSELF, ["closed", "parts"], true],
  ["in-parts.test_1.mjs", ASKS_FOR_ITSELF, ["inference"], true],
  ["gifts.js", `console.log(JSON.stringify(Bun.YAML.parse("a: [1, " + process.argv.length + "]")))`, ["closed"], true],
  [
    "main-constant.js",
    assignsMain('globalThis["nuB".split("").reverse().join(process.argv[2] ?? "")]'),
    ["closed", "parts"],
    true,
  ],
  ["main-variable.js", assignsMain("Bun"), ["closed", "parts"], true],
  [
    "spaces.mjs",
    `import util from "util"; console.log(util.inspect([process.argv.slice(1)], { compact: false, sorted: () => 0 }))`,
    ["closed", "parts"],
    true,
  ],
  [
    "computed.js",
    `for (const name of atob("${btoa("inspector http")}").split(" ")) console.log(typeof process.getBuiltinModule(name))`,
    ["inference"],
    true,
  ],
  ["name with ü.js", CLOSED, [], false],
  ["x".repeat(100) + ".js", CLOSED, [], false],
  ["rare.js", `import("node:trace_events").then(module => console.log(typeof module.createTracing))`, [], false],
];

describe.skipIf(!hasTier)("an engine that build.ts has compiled", () => {
  let dist: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    dist = tempDir("bun-static-engines", {});
    const code = `await ${imported("engines")}.buildEngines(process.cwd(), ${imported("compile")}.compileWithRuntime)`;
    expect(await run(`${dist}`, bunExe(), "-e", code)).toMatchObject(SUCCESS);
  });
  afterAll(() => dist[Symbol.dispose]());

  test.concurrent.each(PROGRAMS)("%s", async (name, text, without, isCopied) => {
    using directory = tempDir("bun-static-engines", { [name]: text });
    async function outputOf(outfile: string, home = "") {
      const code = `${imported("home")}.HOME.dist = ${JSON.stringify(home)};
        await ${imported("compile")}.compile(...${JSON.stringify([name, { outfile, without }])});
        process.exit();`;
      // With -e, the built-in modules would be globals.
      await Bun.write(`${directory}/build.mjs`, code);
      expect(await run(`${directory}`, bunExe(), "build.mjs")).toMatchObject(SUCCESS);
      // Both are started by the same name, which is in process.argv.
      return run(`${directory}/${outfile.replace("/out", "")}`, "./out");
    }
    const expected = await outputOf("compiled/out");
    expect(await outputOf("copied/out", `${dist}`)).toEqual({ ...expected, ...SUCCESS });
    expect(readFileSync(`${directory}/compiled/out`).includes(`bun-static-engine/${name}`)).toBe(false);
    expect(readFileSync(`${directory}/copied/out`).includes(`bun-static-engine/${name}`)).toBe(isCopied);
  });
});

// Data that nothing reads stays out of the executable.

import { expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const UNREAD = "kept_out_0f_the_executable";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}
/** Gives what the executable prints where the sources are gone. */
async function ship(directory: string, flags: string) {
  const [app, cli] = [join(directory, "app"), join(import.meta.dir, "../cli.ts")];
  await run(app, [bunExe(), cli, "main.mjs", "-o", "../main", ...flags.split(" ")], { OF_BUILD: UNREAD });
  expect(readFileSync(join(directory, "main")).includes(UNREAD)).toBe(false);
  rmSync(app, { recursive: true });
  return run(directory, ["./main"]);
}

/** Each of these needs more of its file than the keys that it spells. */
const WHOLE = [
  "log(data)",
  "log({ data }, { ...data })",
  "log(data[['a', 'b'][process.argv.length - 1]])",
  "log(data.hasOwnProperty('b'), data.c.hasOwnProperty('e'))",
  "log(data.c.d, data.c)",
  "log(data.c?.valueOf())",
  "data.a = function () { return this.b; }; log(data.a())",
  "data.c.d = function () { return this.e; }; log(data.c.d``)",
  "Object.defineProperty(Object.prototype, 'itself', { get() { return this; } }); log(data.itself.b)",
  "const { c: { d, ...rest } } = data; log(rest)",
  "log(data.a, (data => data.b)({ b: 5 }))",
  "log(data.a); export { data as again }",
];

test.concurrent
  .skipIf(!hasTier)
  .each(["closed,parts,linker", "closed,parts,bundler", "inference,linker", "inference,bundler"])(
  "the keys of a default import, without %s",
  async without => {
    using directory = tempDir("bun-static-unread", {
      app: {
        "main.mjs": `import manifest from "./package.json"; import settings, { named } from "./settings.json";
          import toml from "./a.toml"; import yaml from "./a.yaml"; import unused from "./unused.json"; import "./other.mjs";
          ${WHOLE.map((_, n) => `import "./${n}.mjs";`).join("")} import { again } from "./${WHOLE.length - 1}.mjs";
          console.log(manifest.version, settings.db.port, settings["a-b"].length, settings?.é.trim(), named, toml.n, yaml.n, again);
          console.log((await import("./late.mjs")).n, new Error().stack.match(/main.mjs:\\d+/)[0]);`,
        "other.mjs": `import settings from "./settings.json"; console.log(settings.db.host);`,
        "late.mjs": `import data from "./late.json"; export const n = data.n;`,
        "late.json": JSON.stringify({ key: UNREAD, n: 3 }),
        "package.json": JSON.stringify({ version: "1.0.0", scripts: { deploy: UNREAD } }),
        "settings.json": JSON.stringify({
          [UNREAD]: "$& \u{1f44d}",
          "db": { host: "$& h", key: `a\n${UNREAD}\n`, port: 1 },
          "a-b": [1, 2],
          "é": " a ",
          "named": { a: 1 },
          "last": [UNREAD],
        }),
        "unused.json": JSON.stringify({ key: UNREAD }),
        "a.toml": `n = 1\nday = 2020-01-01\nkey = "${UNREAD}"`,
        "a.yaml": `n: 2\nodd: [-1, -.inf, .nan]\nkey: ${UNREAD}`,
        ...Object.fromEntries(
          WHOLE.flatMap((use, n) => [
            [`${n}.mjs`, `import data from "./d${n}.json"; const { log } = console; ${use};`],
            [`d${n}.json`, JSON.stringify({ a: 1, b: 2, c: { d: 3, e: 4 } })],
          ]),
        ),
      },
    });
    const expected = await run(`${directory}/app`, [bunExe(), "main.mjs"]);
    expect(await ship(`${directory}`, `--without ${without}`)).toBe(expected);
  },
);

test.concurrent.skipIf(!hasTier)("what only looks like data stays", async () => {
  const text = "\n// a.json\nvar b_default = { p: 1, q: 2 };\n";
  using directory = tempDir("bun-static-unread", {
    "app/main.mjs": `import data from "./a.json"; import other from "./other.mjs"; import code from "./code.json" with { type: "js" };
      import inline from "data:text/javascript,export default { a: 3, b: console.log(4) }//b.json";
      console.log(data.text, inline.a, other.a, code.a, \`\${process.argv[2]}${text}\`);`,
    "app/a.json": JSON.stringify({ text, key: UNREAD }),
    "app/other.mjs": `/*!\n// a.json\n*/\nexport default { a: 1, b: console.log("after a comment") };`,
    "app/code.json": `export default { a: 2, b: console.log("by an attribute") };`,
  });
  const expected = await run(`${directory}/app`, [bunExe(), "main.mjs"]);
  expect(await ship(`${directory}`, "--without inference,linker")).toBe(expected);
});

test.concurrent.skipIf(!hasTier)("an eval may read any key", async () => {
  using directory = tempDir("bun-static-unread", {
    "app/main.mjs": `import data from "./a.json"; console.log(data.a, eval("da" + "ta.b".repeat(process.argv.length - 1)));`,
    "app/a.json": JSON.stringify({ a: 1, b: 2 }),
  });
  expect(await ship(`${directory}`, "--without inference")).toBe("1 2\n");
});

test.concurrent.skipIf(!hasTier).each(["parts", "closed,parts --assume-env", "inference", "inference --sealed"])(
  "the environment and the files of the build, without %s",
  async flags => {
    using directory = tempDir("bun-static-unread", {
      "app/main.mjs": `import { readFileSync } from "node:fs";
        const found = [process.env.OF_BUILD, process.env.OF_FILE, import.meta.env.OF_FILE, Bun.env.OF_BUILD];
        try { found.push(readFileSync(".env", "utf8")); } catch {}
        try { found.push(readFileSync(new URL("./key.pem", import.meta.url), "utf8")); } catch {}
        console.log(found.join());`,
      "app/.env": `OF_FILE=${UNREAD}`,
      "app/key.pem": UNREAD,
    });
    expect(await ship(`${directory}`, `--without ${flags}`)).toBe(",,,\n");
  },
);

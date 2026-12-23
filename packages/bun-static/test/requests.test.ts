// Which file a request for a module leads to, and when that runs. It is what Bun does, or else the build or the program says so.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

type Files = Record<string, string>;
/** The first file is the entry. */
async function buildAndRun(files: Files, ...flags: string[]) {
  using directory = tempDir("bun-static-requests", files);
  const [cwd, [entry]] = [`${directory}`, Object.keys(files)];
  async function run(...cmd: string[]) {
    if (isASAN) cmd.unshift("setarch", "-R");
    await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const expected = await run(bunExe(), entry);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "program", "--check", ...flags);
  return { expected, built, actual: built.exitCode ? built : await run(`${cwd}/program`) };
}

const CODE_OF = `const attempt = f => { try { return f(); } catch (error) { return error.code ?? error.name; } };`;
const MADE = `const made = name => process.env.NO_SUCH_NAME ?? name;`;
const DUAL = {
  "node_modules/dual/package.json": `{ "name": "dual", "exports": { "import": "./esm.mjs", "require": "./cjs.cjs" } }`,
  "node_modules/dual/esm.mjs": `export const kind = "esm";`,
  "node_modules/dual/cjs.cjs": `exports.kind = "cjs";`,
};
const RINGS = Array.from({ length: 16 }, (_, n) => `ring${n}`);

const PROGRAMS: Record<string, Files> = {
  "sixteen files that export everything of each other": {
    "main.mjs": `import * as all from "rings/ring3.mjs"; console.log(Object.entries(all).sort().join());`,
    ...Object.fromEntries(
      RINGS.map((name, n) => [
        `node_modules/rings/${name}.mjs`,
        RINGS.map(other => `export * from "./${other}.mjs";`).join("") + `export const ${name} = ${n};`,
      ]),
    ),
  },
};

describe.concurrent.skipIf(!hasTier).each(Object.entries(PROGRAMS))("%s", (_, files) => {
  test.each(["parts", "closed,snapshot", "inference"])("without %p", async without => {
    const { expected, actual } = await buildAndRun(files, "--without", without);
    expect(actual).toEqual(expected);
  });
});

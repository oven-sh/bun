import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";
import { flatten } from "../src/bundle";
import { hasTier } from "./tier";

const CHANGES = `
  const seen = [process.env.NODE_ENV, process.env["NODE_ENV"].length, "NODE_ENV" in process.env];
  seen.push((process => process.env.NODE_ENV)({ env: {} }));
  process.env.NODE_ENV = "assigned";
  seen.push(process.env.NODE_ENV);
  ({ a: process.env.NODE_ENV } = { a: "taken" });
  seen.push(process.env.NODE_ENV);
  delete process.env.NODE_ENV;
  seen.push(process.env.NODE_ENV);`;
const FILES = {
  "alone.js": `${CHANGES} console.log(seen.join());`,
  "library.cjs": `${CHANGES} module.exports = seen;`,
  "imports.js": `import seen from "./library.cjs"; console.log(seen.join());`,
};

test.concurrent
  .skipIf(!hasTier)
  .each([
    "alone.js",
    "imports.js",
    "imports.js --without closed",
    "imports.js --without bundler",
    "imports.js --sealed",
  ])(
  "NODE_ENV is production unless it is set: %s",
  async command => {
    using cwd = tempDir("bun-static-mode", FILES);
    async function run(cmd: string[], NODE_ENV?: string) {
      await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, NODE_ENV } });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return stdout;
    }
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), ...command.split(" "), "-o", "main"], "development");
    expect(await run([`${cwd}/main`])).toBe("production,10,false,,assigned,taken,production\n");
    expect(await run([`${cwd}/main`], "staging")).toBe("staging,7,true,,assigned,taken,production\n");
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

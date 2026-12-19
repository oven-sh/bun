import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

test.skipIf(!hasTier)(
  "an array of the image has more fields than the marker has room for edges",
  async () => {
    const each = (length: number, text: (n: number) => string) => Array.from({ length }, (_, n) => text(n)).join("\n");
    using cwd = tempDir("bun-static-marker", {
      "main.mjs": `const before = [], table = [], after = [];
${each(45, k => `function set${k}(v) { ${each(100, n => `table.f${100 * k + n} = v;`)} }`)}
${each(45, k => `function get${k}() { let v = null; ${each(100, n => `v ??= table.f${100 * k + n};`)} return v; }`)}
${each(45, k => `set${k}(null);`)}
const n = +process.argv[2];
const node = i => { const o = { i, self: null, kid: { i, up: null } }; o.self = o.kid.up = o; return o; };
if (process.argv[3]) { ${each(45, k => `set${k}(node(${k}));`)} }
for (let i = 0; i < n; i++) before.push(node(i)), table.push(node(i)), after.push(node(i));
let sum = 0;
${each(45, k => `sum += get${k}()?.i ?? 0;`)}
for (let i = 0; i < n; i++) sum += before[i].self.kid.up.i + table[i].self.kid.i + after[i].kid.up.i;
console.log(sum);`,
    });
    async function run(...cmd: string[]) {
      await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: bunEnv });
      return { stdout: await proc.stdout.text(), exitCode: await proc.exited };
    }
    expect((await run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main")).exitCode).toBe(0);
    for (const args of [["100000"], ["100000", "filled"]])
      expect(await run("./main", ...args)).toEqual(await run(bunExe(), "main.mjs", ...args));
  },
  300_000,
);

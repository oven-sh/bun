// A program's strings are kept as they are, also those that are like the compiler's own keys.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { HIDDEN } from "../src/scope";
import { hasTier } from "./tier";

async function spawn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn(cmd, { cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const quote = JSON.stringify;
const unspelled = (text: string) => `${quote([...text])}.join("")`;
const KEYS = [HIDDEN + "mine", HIDDEN + "keys", HIDDEN + "error", `/*${HIDDEN}*/text`];
const forKeys = (code: (key: string) => string) => KEYS.map(key => `{${code(key)}}`).join("\n");
const SHOW = "const show = o => console.log(JSON.stringify(o), Object.keys(o).join(), String(o));";
const START = 'console.log("run time");';
const PROGRAMS: Record<string, string> = {
  values:
    START +
    forKeys(
      key => `
      console.log(process.argv.length && "${key}", (x => x[0] + x.raw[0])\`${key}\`, typeof new Map()["${key}"]);
      let start = "${key.slice(0, 5)}", whole = \`\${start}${key.slice(5)}\`;
      show({ [whole]: 1 });`,
    ),
  keys:
    START +
    forKeys(
      key => `
      const o = { a: 1, "${key}": 2 }, { "${key}": value, ...rest } = o;
      show({ ...o, b: 1 }), show(rest), show({ get "${key}"() { return 3; } });
      console.log(value, "${key}" in o, delete o["${key}"]);
      console.log({ a: 1, b: 2, c: 3, d: 4, "${key}": 5 }[${unspelled(key)}]);
      show(new (class { "${key}" = 1; #own = 2; })());`,
    ),
  methods: KEYS.map(
    (key, n) => `
      class C${n} { static "${key}"() { return 1; } get ["${key}"]() { return 2; } }
      console.log(C${n}["${key}"](), new C${n}()["${key}"], Object.getOwnPropertyNames(C${n}.prototype).join());`,
  ).join(""),
  "a key that the build makes": `const o = JSON.parse(${unspelled(quote({ [KEYS[0]]: 1, [KEYS[3]]: 2 }))}); show(o);`,
  "a string and a symbol that the build makes": `
    const key = ${unspelled(KEYS[1])}, symbol = Symbol(key), o = { [symbol]: 1 }; ${START}
    show({ [key]: o[symbol] }), console.log(typeof new Map()[key]);`,
  "an export of WebAssembly": `${START}
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0,
      7, ${KEYS[3].length + 4}, 1, ${KEYS[3].length}, ${[...Buffer.from(KEYS[3])]}, 0, 0, 10, 6, 1, 4, 0, 65, 7, 11]);
    console.log(...Object.keys(new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports));`,
};

describe.skipIf(!hasTier).each(["", "--without=closed", "--without=inference", "--sealed"])(
  "strings are kept %s",
  flag => {
    test.concurrent.each(Object.keys(PROGRAMS))(
      "%s",
      async name => {
        using directory = tempDir("static-strings", { "main.mjs": SHOW + PROGRAMS[name] });
        const [cwd, cli] = [String(directory), join(import.meta.dir, "../cli.ts")];
        const built = await spawn(cwd, bunExe(), cli, "main.mjs", "-o", "program", ...(flag ? [flag] : []));
        expect(built).toMatchObject({ stderr: "", exitCode: 0 });
        const expected = await spawn(cwd, bunExe(), "main.mjs");
        expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
        expect(await spawn(cwd, ...(isASAN ? ["setarch", "-R"] : []), "./program")).toEqual(expected);
      },
      600_000,
    );
  },
);

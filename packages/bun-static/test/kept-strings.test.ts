// A program's strings are kept as they are, also those that are like the compiler's own keys.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { IMPORTS_STREAMS } from "../src/bundle";
import { COMMON_JS_ENTRY } from "../src/loader";
import { UNCOUNTED } from "../src/modules/enums";
import { MODE } from "../src/modules/file";
import { HIDDEN, PRIVATE } from "../src/scope";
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
const SHOW = "function show(o) { console.log(JSON.stringify(o), Object.keys(o).join(), String(o)); }";
const START = 'console.log("run time");';
const ORDER = 'process.nextTick(() => console.log("tick")), queueMicrotask(() => console.log("job"));';
const FILE = "two\u2028lines.json";
const FILES = {
  [FILE]: "1",
  "enum.txt": "some words " + UNCOUNTED,
  "heading.txt": "first\nawait it\n// heading.txt\nlast",
  "quoted.mjs": 'import { "a b" as name } from "node-fetch"; name.length;',
  "count.cjs": "module.exports = Object.keys(require.cache).length && module.children.length;",
};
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
  "a key that the build makes with the name of a slot": `
    const o = { [${unspelled(KEYS[2])}]: 1 }, map = new Map([[1, 2]]);
    map[${unspelled(KEYS[1])}] = [3];
    show(o), show(map), console.log(...map.keys());`,
  "a key that the build reads": `const types = [typeof new Map().${HIDDEN}find, typeof new Map()[${unspelled(HIDDEN + "insert")}]]; show(types);`,
  "the keys that the build lists": `
    const listers = [Reflect.ownKeys, Object.getOwnPropertyNames, o => Object.keys(Object.getOwnPropertyDescriptors(o))];
    const lists = [Map.prototype, Set.prototype, new TextDecoder(), (() => {}).bind()].flatMap(o =>
      listers.map(list => list(o).map(String).sort().join()));
    const { name, length } = Reflect.ownKeys, isNative = String(Reflect.ownKeys).includes("[native code]");
    console.log(lists.join("; "), name, length, isNative);`,
  "a bound receiver": `const f = function () { show({ [this]: 1 }); }.bind("${KEYS[2]}"); ${START} f();`,
  "a registered symbol": `
    const key = Symbol.for("${PRIVATE}1_a"), o = { [key]: 1 };
    class C { #own() { return 2; } [key]() { return this.#own(); } }
    ${START} console.log(o[key], new C()[key]());`,
  "the word for the mode": `const o = { ${MODE}: "${MODE}" }; show(o), console.log(o.${MODE}, {}.${MODE});`,
  "the comment for streams": `console.log("${IMPORTS_STREAMS}"); ${ORDER}`,
  "the comment for CommonJS": `import { Readable } from "node:stream"; console.log(typeof Readable, "${COMMON_JS_ENTRY}"); ${ORDER}`,
  "the comment for a namespace": `const text = '__module("os")/*namespace*/;'; console.log(text);`,
  "the name of a file": `import data from ${quote("./" + FILE)}; import count from "./count.cjs"; console.log(data, count);`,
  "a text that is like an enum": `import text from "./enum.txt"; console.log(text);`,
  "a text with the heading of a file": `import text from "./heading.txt"; console.log(text);`,
  "a text with an annotation": `console.log('{ "use struct Point { x: unknown }"; }');`,
  "a quoted name of an import": `await import("./quoted.mjs").catch(() => console.log("missing"));`,
  "an export of WebAssembly": `${START}
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 3, 2, 1, 0,
      7, ${KEYS[3].length + 4}, 1, ${KEYS[3].length}, ${[...Buffer.from(KEYS[3])]}, 0, 0, 10, 6, 1, 4, 0, 65, 7, 11]);
    console.log(...Object.keys(new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports));`,
};

describe
  .skipIf(!hasTier)
  .each(["", "--without=closed", "--without=inference", "--without=inference,linker", "--sealed"])(
  "strings are kept %s",
  flag => {
    test.concurrent.each(Object.keys(PROGRAMS))(
      "%s",
      async name => {
        using directory = tempDir("static-strings", { ...FILES, "main.mjs": PROGRAMS[name] + SHOW });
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

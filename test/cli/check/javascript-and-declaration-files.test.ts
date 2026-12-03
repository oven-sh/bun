// JavaScript files and declaration files: signatures and casts made from JSDoc tags, properties assigned in constructors,
// CommonJS files that require themselves, globals of modules, and names in augmentations.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  checkJs: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, Record<string, unknown>, Record<string, string>, string[]]>([
  [
    "a module's global in declaration files",
    { skipLibCheck: false },
    {
      "lib.d.ts": `export as namespace Lib;
export class A {}
export class B extends Lib.A {}
export let c: typeof Lib;
export let d: Lib.A;
`,
      "other.d.ts": `export class C extends Lib.A {}
`,
      "main.js": `export {};
`,
    },
    ["lib.d.ts(3,24) TS2686", "lib.d.ts(4,22) TS2686", "other.d.ts(1,24) TS2686"],
  ],
  [
    "rest parameters of callbacks and overloads",
    {},
    {
      "main.js": `/**
 * @callback First
 * @param {...number[]} x
 * @param {number} y
 */
/**
 * @callback Optional
 * @param {...number[]} [y]
 */
/**
 * @callback Last
 * @param {number} x
 * @param {...number[]} y
 */
/**
 * @overload
 * @param {...number[]} x
 * @param {number} y
 * @returns {void}
 */
/** @param {...any} x */
export function f(...x) {}
`,
    },
    ["main.js(3,4) TS1014", "main.js(8,4) TS1047", "main.js(8,4) TS2370", "main.js(17,4) TS1014"],
  ],
  [
    "what a callback that is never used returns",
    {},
    {
      "main.js": `/**
 * @callback Unused
 * @returns {Missing=}
 */
/**
 * @callback AlsoUnused
 * @returns {...Missing}
 */
/**
 * @callback Checked
 * @returns {Missing}
 */
/**
 * @callback Used
 * @returns {Array=}
 */
/** @type {Used} */
export let used = () => 1;
`,
    },
    ["main.js(11,14) TS2304", "main.js(15,14) TS2314", "main.js(18,25) TS2322"],
  ],
  [
    "a parameter of a const assertion",
    {},
    {
      "main.js": `/** @param {number} n */
function take(n) {}
take(/** @type {const} */ ([1]));
/** @type {string[]} */
export const list = [/** @type {const} */ (["a"]), /** @type {const} */ ((["a"])), ((/** @type {const} */ ([])))];
/** @type {{ a: string }} */
export const object = { a: /** @type {const} */ ({ b: 1 }) };
`,
    },
    [
      "main.js(3,27) TS2345",
      "main.js(5,43) TS2322",
      "main.js(5,73) TS2322",
      "main.js(5,107) TS2322",
      "main.js(7,25) TS2322",
    ],
  ],
  [
    "properties of a class with an index signature",
    {},
    {
      "main.js": `import { Base } from "./base";
export class A extends Array { constructor() { super(); this.a = null; this.b = undefined; } }
export class B extends Base {
  constructor() { super(); this.a = null; this.b = "b"; this.c = 1; this[1] = "d"; this["e"] = "f"; }
  m() { this.g = "h"; }
}
export class C extends Uint8Array { constructor() { super(1); this.a = undefined; } }
`,
      "base.ts": `export class Base { [name: string]: number | (() => void); }
`,
    },
    [
      "main.js(2,57) TS7008",
      "main.js(2,72) TS7008",
      "main.js(4,28) TS7008",
      "main.js(4,43) TS2411",
      "main.js(4,69) TS2411",
      "main.js(4,84) TS2411",
      "main.js(5,9) TS2411",
      "main.js(7,63) TS7008",
    ],
  ],
  [
    "null and undefined assigned under exactOptionalPropertyTypes",
    { exactOptionalPropertyTypes: true },
    {
      "main.js": `import { Base } from "./base";
class A { constructor() { this.a = null; this.b = []; this.c = 1; } }
class B extends Base { constructor() { super(); this.a = null; } }
class C { constructor() { this.a = undefined; } }
`,
      "base.ts": `export class Base {}
interface Q { a?: number }
declare const q: Q;
declare const u: number | undefined;
q.a = u;
q.a = undefined;
q.a = 1;
`,
    },
    ["base.ts(5,1) TS2412", "base.ts(6,1) TS2412", "main.js(4,27) TS7008"],
  ],
])("%s", async (_, options, files, errors) => {
  using dir = tempDir("check-javascript-and-declaration-files", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options }, include: ["**/*"] }),
    ...files,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^([\w.]+\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`).sort(), exitCode }).toEqual({
    told: errors.sort(),
    exitCode: 1,
  });
});

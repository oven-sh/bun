import { spawn } from "bun";
import { expect, setDefaultTimeout } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "../../aot/supported";

setDefaultTimeout(60_000);

// Of each file about half runs.
const files = {
  "package.json": `{ "name": "covered", "type": "module" }`,
  "tsconfig.json": `{}`,
  "branches.js": `export function pick(n) {
  if (n > 10) {
    return "big";
  } else if (n > 5) {
    return "middle";
  } else {
    n += 1;
  }
  const label = n > 2
    ? "some"
    : "few";
  return label;
}

export function loops(n) {
  if (!n) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (i === 2) continue;
    if (i === 7) break;
    total += i;
  }
  while (total > 100) {
    total -= 100;
  }
  for (const key in { a: 1 }) {
    total += key.length;
  }
  return total;
}

export function chain(a, b) {
  const both = a &&
    b;
  const either = a ||
    b;
  const given = a
    ?.first
    ?.second;
  return [both, either, given];
}

export function byKind(kind) {
  switch (kind) {
    case "a":
    case "b":
      return 1;
    case "c":
      kind = "d";
    case "d":
      return 2;
    default:
      return 3;
  }
}

export function neverCalled() {
  function inside() {
    return 1;
  }
  return inside();
}

export function makers(flag, given = () => {
  return "given";
}) {
  const chosen = flag
    ? () => {
      return "yes";
    }
    : () => {
      return "no";
    };
  return [chosen, given];
}
`,
  "constants.js": `const STEP = 3;
const FIRST = 4;
const SECOND = 5;
const WORD = "w";
const THIRD = 6;
const BESIDE_A_LENGTH = 7;
const MISSING = undefined;
const SIZE = 8;
const LEFT_OF_AN_EQUALITY = 9;
const SHORT = 10;

export function steps(a, b) {
  return a
    ? STEP
    : b
      ? "second"
      : "third";
}

export function folded(given) {
  return [FIRST + SECOND, -FIRST, \`\${SECOND}\`, WORD + "x", given + WORD];
}

export function besideWhatIsFolded() {
  return [FIRST + SECOND + THIRD, BESIDE_A_LENGTH + "abc".length, MISSING === void 0];
}

export function foldedInOneBranch(flag) {
  return flag ? 2 * SIZE : SIZE;
}

export function printedBehindWhatFollows(given) {
  return [LEFT_OF_AN_EQUALITY === given, { SHORT }];
}
`,
  "throws.js": `function fails() {
  throw new Error("no");
}

export function callsWhatThrows() {
  let before = 1;
  fails();
  before = 2;
  return before;
}

export function catches(shouldThrow) {
  let seen = "";
  try {
    if (shouldThrow) fails();
    seen += "t";
  } catch (error) {
    seen += "c";
  } finally {
    seen += "f";
  }
  return seen;
}

export async function waits(promise) {
  const value = await promise;
  return value * 2;
}

export function* neverResumed() {
  yield 1;
}
`,
  "classes.ts": `export enum Color {
  Red,
  Green,
}

export namespace Geometry {
  export function area(size: number): number {
    return size ** 2;
  }
}

export class Point {
  x = 1;
  static origin = new Point();
  constructor(public label: string = "p") {
    if (label === "q") {
      this.x = 2;
    }
  }
  get length() {
    return this.x;
  }
  scale(by: number) {
    return this.x * by;
  }
}

export class NeverMade {
  field = 1;
  callback = () => {
    return 2;
  };
}

export const greeting = (名前: string) => 名前 ? "はい 😀 " + 名前 : "いいえ";
`,
  "common.cjs": `function used() {
  return 1;
}
function unused() {
  return 2;
}
module.exports = { used, unused };
`,
  "first.test.js": `import { expect, test } from "bun:test";
import { pick, loops, chain, byKind, makers } from "./branches.js";
import { callsWhatThrows, catches, waits, neverResumed } from "./throws.js";
import common from "./common.cjs";
import { besideWhatIsFolded, folded, foldedInOneBranch, printedBehindWhatFollows, steps } from "./constants.js";

test("branches", () => {
  expect(pick(20)).toBe("big");
  expect(pick(1)).toBe("few");
  expect(loops(0)).toBe(0);
  expect(loops(5)).toBe(9);
  expect(chain(0, 1)).toEqual([0, 1, undefined]);
  expect(byKind("b")).toBe(1);
  expect(byKind("c")).toBe(2);
  expect(common.used()).toBe(1);
  expect(makers(true).length).toBe(2);
  expect(steps(1, 0) + steps(1, 0)).toBe(6);
  expect(steps(0, 1)).toBe("second");
  expect(folded(1).length + folded(2).length).toBe(10);
  expect(besideWhatIsFolded()).toEqual(besideWhatIsFolded());
  expect(foldedInOneBranch(true) + foldedInOneBranch(true)).toBe(32);
  expect(printedBehindWhatFollows(9)).toEqual(printedBehindWhatFollows(9));
});

test("throws", async () => {
  expect(() => callsWhatThrows()).toThrow("no");
  expect(catches(false)).toBe("tf");
  await expect(waits(Promise.reject(new Error("rejected")))).rejects.toThrow("rejected");
  neverResumed();
});
`,
  "second.test.ts": `import { expect, test } from "bun:test";
import { pick } from "./branches.js";
import { Color, Point, greeting } from "./classes";

test("classes", () => {
  expect(Color.Green).toBe(1);
  expect(new Point().length).toBe(1);
  expect(greeting("a")).toContain("a");
  expect(pick(7)).toBe("middle");
});
`,
  "third.test.js": `import { pick } from "./branches.js";

describe(
  "the names of the runner are globals",
  () => {
    it("picks", () => {
      expect(
        pick(7),
      ).toBe("middle");
    });
  },
);
`,
};

// What the transpiler makes of a class hangs on the options of the project.
const classesUnder = (compilerOptions: string) => ({
  "package.json": `{ "name": "rewritten", "type": "module" }`,
  "tsconfig.json": `{ "compilerOptions": { ${compilerOptions} } }`,
  "entities.ts": `function column(target: any, key: string) {}
function inject(target: any, key: string | undefined, index: number) {}

export class Stored {
  @column
  name = "n";
  @column
  size?: number;
  takes(
    @inject value: number,
  ) {
    return value;
  }
}

export class NeverStored {
  @column
  name = "n";
  [column.name] = 1;
  @column.bind(null ?? 1)
  takes(@inject.bind(null ?? 1) value: number) {}
}

export class Filled {
  first = 1;
}

export class NeverFilled {
  first = 1;
}

export class Bare {
  first?: number;
}
`,
  "entities.test.ts": `import { expect, test } from "bun:test";
import { Bare, Filled, Stored } from "./entities";

for (const name of ["first", "second", "third", "fourth"]) {
  test(name, () => {
    expect(new Stored().name).toBe("n");
    expect(new Filled().first).toBe(1);
    expect(new Bare().first).toBe(undefined);
  });
}
`,
});

const standardDecorators = {
  "package.json": `{ "name": "marked", "type": "module" }`,
  "tsconfig.json": `{}`,
  "marked.ts": `function log(value: Function, context: unknown) {
  return value;
}

function plus(value: undefined, context: unknown) {
  return (initial: number) => initial + 1;
}

export class Marked {
  @log
  called() {
    return 1;
  }
  @log
  never() {
    return 2;
  }
  @plus
  counted = 1;
}

export class NeverMade {
  @log
  method() {
    return 1;
  }
  @log.bind(null ?? 1)
  [Symbol?.iterator!]() {}
  static read = [["a"?.length] as const];
}

export class Kept {
  accessor read = 1;
  accessor written = 2;
  accessor left;
  static accessor shared = 3;
}

export class Hidden {
  @log
  #method() {
    return 1;
  }
  never() {
    return this.#method();
  }
}

export class Sealed {
  @log
  #method() {
    return 1;
  }
}
`,
  "marked.test.ts": `import { expect, test } from "bun:test";
import { Kept, Marked } from "./marked";

for (const name of ["first", "second", "third", "fourth"]) {
  test(name, () => {
    const marked = new Marked();
    expect(marked.called() + marked.called()).toBe(2);
    const kept = new Kept();
    expect(kept.read).toBe(1);
    kept.written = 5;
    kept.written = 6;
  });
}
`,
};

const neverRead = {
  "package.json": `{ "name": "never-read", "type": "module" }`,
  "things.ts": `const flag = Date.now() > 0;

export const used = 1;

export const neverRead = flag
  ? "yes"
  : "no";

export class NeverUsed {
  static picked = flag
    ? "yes"
    : "no";
}

export function useless(first: boolean) {
  first
    ? "a"
    : "b";
  return 1;
}
`,
  "things.test.ts": `import { expect, test } from "bun:test";
import { used, useless } from "./things";

for (const name of ["first", "second", "third", "fourth"]) {
  test(name, () => {
    expect(used + useless(true)).toBe(2);
  });
}
`,
};

const fourTests = (imports: string, body: string) => `import { test } from "bun:test";
${imports}
for (const name of ["first", "second", "third", "fourth"]) test(name, () => { ${body} });
`;

const skipsTests = "[test]\ncoverageSkipTestFiles = true\n";

const withoutSideEffects = {
  "package.json": `{ "name": "pure", "type": "module", "sideEffects": false }`,
  "index.ts": `export { used } from "./used";\nexport { unused } from "./unused";\n`,
  "used.ts": `export const used = () => 1;\n`,
  "unused.ts": `export const unused = () => 2;\n`,
  "index.test.ts": fourTests(`import { used } from "./index";`, "used();"),
};

// A build has a shorter way for each.
const shortcuts = {
  "package.json": `{ "name": "shortcuts", "type": "module" }`,
  "other.js": `export const a = 1, b = () => 2, fail = () => null.a;\n`,
  "known.js": `import * as other from "./other.js";
const ON = true;
export const chains = () => [other?.a, other?.b(), other.b?.(), Math?.PI, Math.max?.(1), JSON?.parse("1")];
export const folded = v => [ON ? 1 : 2, ON && v, ON || v, ON ?? v, v?.[ON ? "a" : "b"]];
export const spreads = v => [{ ...(v && { v }) }, { ...(v ? { v } : {}) }, [...(v ? [v] : [])], { ...(v && (v > 1 ? { v } : {})), ...(v ? { v } : v) }];
export const again = (n, step = 1) => (n > 0 ? again(n - step) : 0);
export function steps(n) {
  let i = 0;
  while (
    ++i < n
  );
  const unmade = () => 1;
  return i;
}
export function unread() {
  other?.a;
  try {
    other?.fail();
  } catch {}
}
export const constants = v => [v?.[true ? "a" : "b"], !(true && 1), (v, 0) && v, 0 ? 1 : v ? 2 : 3];
export const inside = v => [(true && null)?.a, v && !(true && 1), !(true && !(true && 1))];
export const links = v => [v?.toFixed(true ? 1 : 2), v?.toFixed[true ? "a" : "b"]];
export const reads = v => [!"a"?.length, !{ a: null }?.a?.b, !"a"?.[null ?? 0], [["a"?.length]], ![{ a: "a"?.length }]?.[0]?.a, \`\${"a"?.length}\`, void v?.a];
export const unreached = (v, none) => [!null?.["a"?.length], !(0 && "a"?.length), ![/* @__PURE__ */ none?.a(), 1][1]];
export function readsInLoop(v) {
  const TEXT = "a";
  for (; v < 2; v += 1 * "a"?.length, v += 0 * TEXT?.length);
  return TEXT + "a"?.length;
}
export const keys = () => [class { [ON ? "a" : "b"]() {} }, { get [ON ? "a" : "b"]() {} }, ({ [ON ? "a" : "b"]: a }) => a];
export const symbols = (v, { [Symbol?.iterator]: a } = []) => [{ [Symbol?.iterator]: a }, v?.[Symbol?.iterator]];
export const dead = v => (v, 0) && import("./missing.js");
export function resolves(v, name = "os") {
  try {
    require.resolve(v ? "bun:os" : name);
    require.resolve(v ? name : (name, 1) ? "bun:os" : name);
  } catch {}
}
export function tests(v) {
  if (v) {
  }
  if (false) v++;
  if (v) for (const a of [v, !(true && 1)]);
  while (!1) break;
  console.log(v || 1);
}
export function reflects() {
  const unnamed = true && function () {};
  return unnamed.name || String(() => true && unnamed).includes("true") || 1;
}
export function returns() {
  const named = () => {};
  return named;
}
export const readsName = () => returns().name || 1;
export function bindsThis(v) {
  class Held {
    value;
    read = () => this.value;
    constructor(value) {
      this.value = value;
    }
  }
  return new Held(v).read();
}
export function countDown(v) {
  function down(n, step = 1) {
    if (n <= 0) return 0;
    return down(n - step, 1);
  }
  return down(v, 1);
}
export function firstStep(n) {
  let i = Symbol();
  try {
    while (++i < n && n);
  } catch {}
}
export function declarators() {
  const a = () => 1,
    b = () => a();
  const sum = b();
  return sum;
}
export async function suspends() {
  for (let i = 0; i < 2; i++) if (i === 1) await null;
}
export const data = () => [{ a: [true && 1] }, [1, ON ? 2 : 3].length, { a: ON || 1 }.a, { a: ON || 1 } ? 1 : 2];
export const results = () => [["a", false || "b"].join("-"), (true ? "a" : "b").charCodeAt(0), "a".charCodeAt(0 || 0)];
export const imports = async () => (await import(false || "./other.js")).a;
export function cases(v) {
  switch (v) {
    case 0:
    case ON && 2:
    default:
  }
}
export function appends(v) {
  let text = "";
  for (let i = 0; i < 2; i++) text += v ? "a" : "b";
  return text;
}
export const isObject = v => (typeof v === "object" && v !== null) || typeof v === "function";
export const testedLater = v => (v && typeof v === "object" ? 1 : 2);
export const builtin = async () => (await import(false || "bun")).version;
export const arms = v => (async () => require(v === 1 ? v : false || "bun:os"))().catch(Object);
export function byCase(v, list = [1]) {
  let sum = 0;
  for (const it of list) sum += v === 0 ? it : v === 2 ? -it : 0;
  return sum;
}
export async function repeatedTail(v) {
  for (let i = 0; i < 3; i++) { if (i === 1) await v; v || i; }
}
export function storedOver(v) {
  class Above { constructor() { return {}; } }
  class Below extends Above { a; b = 0; constructor() { super(); this.a = v; this.b = 1; } }
  return new Below();
}
function stepper(r) { var m = typeof Symbol !== "undefined" && r[Symbol.iterator] || r["@@iterator"]; if (m) return (m = m.call(r)).next.bind(m); throw new TypeError("no"); }
export function stepped() {
  for (var it = stepper([1]), step; !(step = it()).done;) { var v = step.value; }
}
export const deferred = async () => (await import.defer("./other.js")).a;
`,
  "own.js": `const own = {};\nexport default (own && 1) + 1;\n`,
  "wrapped.js": `// @bun @bun-cjs\n(function(exports, require, module, __filename, __dirname) {exports.a = 0 || 1;\n})\n`,
  "enums.ts": `enum Written { A = true ? 1 : 2, B = false || "b", C = (A || 1) + 1, D }
export const members = [Written.A, Written.B, Written.C, Written.D];
`,
  "emitted-enum.js": `var Emitted = /* @__PURE__ */ (it => { it[it["A"] = 0] = "A"; return it; })(Emitted || {});
export const member = Emitted.A;
`,
  "keys.cjs": `exports[false || "key"] = 1;
Object.defineProperty(exports, "flag", { enumerable: false || true, value: 1 });
`,
  "node_modules/helpers/index.js": `var __defProp = Object.defineProperty;
export var __export = (target, all) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true });
};
`,
  "namespace.js": `import { __export } from "helpers";
var ns = {};
__export(ns, { a: () => a, b: () => b });
var a = 1, b = 2;
export const twice = ns.a + ns.a;
`,
  "call.cjs": `exports.default = function () {};\nmodule.exports = exports.default;\n`,
  "loader.cjs": `exports.dead = false && (module || Object());
const make = n => class { get() { return n || 1; } };
const One = make(1), Two = make(0);
new One().get(), new Two().get();
`,
  "held.cjs": `const limit = 3;\nconst held = { limit };\nmodule.exports = held;\n`,
  "owner.cjs": `exports.read = 1;\n`,
  "alias.cjs": `var owner = require("./owner.cjs");
Object.defineProperty(exports, "read", { enumerable: true, get: function () { return owner.read; } });
`,
  "unlisted.cjs": `const own = 1;\nObject.defineProperty(exports, "read", { get() { return own; } });\n`,
  "reads.js": `export { read } from "./alias.cjs";
export { limit } from "./held.cjs";
export { key, flag } from "./keys.cjs";
export const unlisted = require("./unlisted.cjs").read;
`,
  "minified.cjs": `var a, call = (a = require("./call.cjs")) && a.__esModule ? a : { default: a };
(0, call.default)();
`,
  "webpack.cjs": `(() => {
  var modules = { 1: (module, exports) => { exports.a = 1; } }, cache = {};
  function load(id) {
    var cached = cache[id];
    if (void 0 !== cached) return cached.exports;
    var module = cache[id] = { exports: {} };
    return modules[id](module, module.exports, load), module.exports;
  }
  globalThis.loaded = load(1).a;
})();
`,
  "inner.cjs": `exports.shown = function () {};\nexports.hidden = function () {};\n`,
  "emitted.cjs": `"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
  if (k2 === undefined) k2 = k;
  Object.defineProperty(o, k2, { enumerable: true, get: function() { return m[k]; } });
}) : (function(o, m, k, k2) {
  if (k2 === undefined) k2 = k;
  o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
  for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
var inner = require("./inner.cjs");
Object.defineProperty(exports, "alias", { enumerable: true, get: function () { return inner.shown; } });
__exportStar(require("./inner.cjs"), exports);
`,
  "bundled.js": `var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
var require_a = __commonJS((exports) => { exports.a = 1; });
export const a = require_a().a + require_a().a;
`,
  "shortcuts.test.js": fourTests(
    `import * as known from "./known.js"; import { alias, shown } from "./emitted.cjs";
    import "./reads.js"; import "./bundled.js"; import "./loader.cjs"; import "./minified.cjs"; import "./webpack.cjs";
    import "./enums.ts"; import "./emitted-enum.js"; import "./namespace.js"; import "./own.js"; import "./wrapped.js";`,
    "return Promise.all([...Object.values(known), alias, shown].flatMap(f => [f(0), f(2), f(null)]));",
  ),
};

async function report(flags: string[], bunfig = "", project: Record<string, string> = files, folder = "app") {
  using dir = tempDir("test-aot-coverage", { app: { ...project, "bunfig.toml": bunfig } });
  symlinkSync(join(String(dir), "app"), join(String(dir), "link"), "junction");
  const cwd = join(String(dir), folder);
  await using proc = spawn({
    cmd: [bunExe(), "test", ...["text", "lcov", "json"].map(name => `--coverage-reporter=${name}`), ...flags],
    cwd,
    env: { ...bunEnv, NO_COLOR: "1", BUN_DEBUG_TEST_AOT_WORDS: "check=Validate", BUN_TEST_PARALLEL_SCALE_MS: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 4 pass");
  const lines = (stdout + stderr).split("\n");
  const rules = lines.flatMap((line, index) => (/^-+\|-+\|/.test(line) ? [index] : []));
  return {
    table: lines.slice(rules[0], rules[2] + 1).join("\n"),
    lcov: readFileSync(join(cwd, "coverage", "lcov.info"), "utf8"),
    json: readFileSync(join(cwd, "coverage", "coverage-final.json"), "utf8").replaceAll(basename(String(dir)), ""),
    warnings: lines.filter(line => /^warn: .*coverage|ran from source/i.test(line)),
    exitCode,
  };
}

test("bun test --aot --coverage reports what bun test --coverage reports", async () => {
  const [plain, compiled] = await Promise.all([report([]), report(["--aot"])]);
  expect(plain.table).toContain("branches.js");
  expect(plain.table).toContain("classes.ts");
  expect(compiled).toEqual(plain);
  expect(compiled.exitCode).toBe(0);
});

test("a coverage threshold that is not met fails a compiled run too", async () => {
  const bunfig = "[test]\ncoverageThreshold = 0.99\n";
  const [plain, compiled] = await Promise.all([report([], bunfig), report(["--aot"], bunfig)]);
  expect(plain.exitCode).toBe(1);
  expect(compiled).toEqual(plain);
});

test("the lines of the test files are counted where the report holds them", async () => {
  const bunfig = "[test]\ncoverageSkipTestFiles = false\n";
  const [plain, compiled] = await Promise.all([report([], bunfig), report(["--aot"], bunfig)]);
  expect(plain.table).toContain("third.test.js");
  expect(compiled).toEqual(plain);
});

test.each([`"experimentalDecorators": true`, `"experimentalDecorators": true, "useDefineForClassFields": false`])(
  "classes under %s",
  async compilerOptions => {
    const project = classesUnder(compilerOptions);
    const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
    expect(plain.table).toContain("entities.ts");
    expect(compiled).toEqual(plain);
  },
);

test("standard decorators and accessor fields", async () => {
  const project = standardDecorators;
  const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
  expect(plain.table).toContain("marked.ts");
  expect(compiled).toEqual(plain);
});

test("what nothing reads runs as it does in bun test --coverage", async () => {
  const project = neverRead;
  const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
  expect(plain.table).toContain("things.ts");
  expect(compiled).toEqual(plain);
});

test('a file that "sideEffects": false leaves out is a file that is not loaded', async () => {
  const [loaded, included] = await Promise.all(
    [[], ["--coverage-include=."]].map(flags => report(["--aot", ...flags], skipsTests, withoutSideEffects)),
  );
  expect(loaded.lcov).not.toContain("SF:unused.ts");
  expect(included.lcov.split("SF:unused.ts")[1].match(/^DA:.*/m)?.[0]).toBe("DA:1,0");
});

test("what a build knows is counted as it is written", async () => {
  const flags = ["--drop=console"];
  const [plain, compiled] = await Promise.all([
    report(flags, "", shortcuts),
    report(["--aot", ...flags], "", shortcuts),
  ]);
  expect(plain.lcov).toContain("FNDA:1,load");
  expect(compiled).toEqual(plain);
});

const getter = `Object.defineProperty(exports, "__esModule", { value: true });
const it = 1;
Object.defineProperty(exports, "it", { enumerable: true, get: function () { return it; } });
`;

test("an import runs the getters of the exports that nothing reads", async () => {
  const project = {
    "unread.cjs": getter,
    "behind.cjs": getter,
    "node_modules/between/index.cjs": `Object.defineProperty(exports, "__esModule", { value: true });
var behind = require("../../behind.cjs");
Object.defineProperty(exports, "it", { enumerable: true, get: function () { return behind.it; } });
`,
    "a.test.js": fourTests(`import "./unread.cjs"; import "between/index.cjs";`, ""),
  };
  const [plain, compiled] = await Promise.all([[], ["--aot"]].map(flags => report(flags, skipsTests, project)));
  expect(plain.lcov.match(/^FNDA:.*/gm)).toEqual(["FNDA:1,get", "FNDA:1,get"]);
  expect(compiled).toEqual(plain);
  expect(compiled.exitCode).toBe(0);
});

test("a getter that only a build lets a file import is counted", async () => {
  const project = {
    "hidden.cjs": getter.replace("enumerable: true, ", ""),
    "a.test.js": fourTests(`import { it as read } from "./hidden.cjs";`, "Object(read);"),
  };
  const { lcov, exitCode } = await report(["--aot"], skipsTests, project);
  expect(lcov.match(/^FNDA:.*/gm)).toEqual(["FNDA:1,get"]);
  expect(exitCode).toBe(0);
});

// https://github.com/oven-sh/bun/issues/49180
test("the objects of a conditional spread are counted", async () => {
  const project = {
    "m3.ts": `export function spreads(a: boolean) {
  const extra = { four: 4 };
  return {
    ...{
      one: 1,
    },
    ...(a
      ? {
          two: 2,
        }
      : {}),
    ...(a && {
      three: 3,
    }),
    ...extra,
  };
}
`,
    "a.test.js": fourTests(`import { spreads } from "./m3.ts"; spreads(true), spreads(false);`, ""),
  };
  const { lcov, exitCode } = await report(["--aot"], skipsTests, project);
  expect(lcov.match(/(?<=^(BR)?DA:).*/gm)).toEqual(["2,2", "3,2", "7,0,0,1", "7,0,1,1", "12,1,0,2", "12,1,1,1"]);
  expect(exitCode).toBe(0);
});

test("a file that is read as JavaScript and as TypeScript adds its counts up", async () => {
  const project = {
    "typed.js": `Object();\n`,
    "marked.ts": `// @bun\nObject();\n`,
    "a.test.js": fourTests(
      `await import("./typed.js", { with: { type: "ts" } }); await import("./typed.js");
      require("./marked.ts"); delete require.cache[require.resolve("./marked.ts")]; require("./marked.ts");`,
      "",
    ),
  };
  const { lcov, warnings, exitCode } = await report(["--aot"], skipsTests, project);
  expect(lcov.match(/^DA:.*/gm)).toEqual(["DA:2,2", "DA:1,2"]);
  expect(warnings.filter(it => it.startsWith("warn: "))).toEqual([]);
  expect(exitCode).toBe(0);
});

test("the code in a string is not counted", async () => {
  const project = {
    "strings.cjs": `new Function("a", "return a || 1")();\n`,
    "strings.test.js": fourTests(
      `import "./strings.cjs"; import { once } from "node:events"; import { Worker } from "node:worker_threads";
      await once(new Worker("Object(() => {})", { eval: true }), "exit");`,
      "",
    ),
  };
  // The build keeps the text of a worker below /$bun.
  const bunfig = `[test]\ncoverageInclude = ["*.cjs", "/$bun"]\n`;
  const [plain, compiled] = await Promise.all([report([], bunfig, project), report(["--aot"], bunfig, project)]);
  expect(plain.lcov).toContain("FNF:0");
  expect(compiled).toEqual(plain);
  expect(compiled.exitCode).toBe(0);
});

async function compile(dir: String, said: RegExp, ...flags: string[]) {
  await using proc = spawn({
    cmd: [bunExe(), "test", "--aot", ...flags],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1", BUN_JSC_logAOTPhaseTimes: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  return { said: stderr.match(said), exitCode };
}

test("each variable of a list is counted when its value is evaluated", async () => {
  const project = {
    "lists.ts": `// @ts-nocheck
    const fail = () => null.a;
    export const a = 1, b = a || 2, { c = 3 } = {}, d = () => {}, E = class {};
    export namespace N { export const f = 1, g = f; }
    export const all = [
      () => { let a, b = 1, c, d = fail(), e = 2; },
      () => { var a = 1, unread = () => {}, b = class {}; return b.name.length; },
      () => { outer: for (let i = 0, n = 2; i < n; i++) for (const j = 0, k = 1; ; ) continue outer; },
      () => { for (var i = fail(), j = 0; ; ); },
      () => { if (a) var i = 0, j = 1; },
      () => { using a = null, b = null; },
      async () => { const a = await 1, b = await fail(), c = 1; },
    ];
    export function marked(a: boolean) { let b = 1, c!: boolean = !a; }
    if (a) declare var erased = 1, too = 2;`,
    "sloppy.cjs": `const refuses = new Proxy({}, { has(_, name) { if (name === "b") throw name; } });
    exports.all = [
      () => { with (refuses) { var a = 1, b = 2; } },
      () => { with (refuses) for (var b = 1; ; ); },
      () => { with (refuses) { let a = 1, b = 2; } },
      () => { for (var a = 1 in { a }); },
    ];`,
    "mocked.js": `export default "own";`,
    "lists.test.js": fourTests(
      `import { expect, vi } from "bun:test"; import mocked from "./mocked.js";
      import { all, d, E, marked } from "./lists.ts"; import sloppy from "./sloppy.cjs";
      const a = "a", b = "b";
      vi.mock("./mocked.js", () => ({ default: a + b }));`,
      `expect([mocked, d.name, E.name]).toEqual(["ab", "d", "E"]);
      expect(String(marked)).toContain("c = !a");
      return Promise.allSettled([...all, ...sloppy.all].map(async it => it()));`,
    ),
  };
  const bunfig = "[test]\ncoverageSkipTestFiles = false\n";
  const [plain, compiled] = await Promise.all([report([], bunfig, project), report(["--aot"], bunfig, project)]);
  const counts = Object.values<any>(JSON.parse(plain.json)).map(it => Object.values(it.s).join(" "));
  expect(counts.slice(1)).toEqual([
    "1 12 1 1 1 1 1 1 1 1 4 4 0 4 4 4 4 4 4 4 4 8 8 8 8 4 4 0 4 4 4 4 4 4 4 0 0 0 1 1",
    "1 12 8 1 4 4 0 4 4 0 4 4 4 4 4",
  ]);
  expect(compiled).toEqual(plain);
  expect(compiled.exitCode).toBe(0);
});

test("a statement that the build leaves out is reached, and its branches do not run", async () => {
  const project = {
    "common.js": `module;\nif (module) {}\nexports.a = 1;\n`,
    "module.js": `using a = null;\nthis;\nthis ? 1 : 2;\nexport {};\n`,
    "a.test.js": fourTests(`import "./common.js"; import "./module.js";`, ""),
  };
  const [plain, compiled] = await Promise.all([[], ["--aot"]].map(flags => report(flags, skipsTests, project)));
  expect(compiled.lcov.match(/^DA:.*/gm)).toEqual(plain.lcov.match(/^DA:.*/gm));
  expect(compiled.lcov.match(/^BRH:.*/gm)).toEqual(["BRH:0", "BRH:0"]);
  expect(compiled.exitCode).toBe(0);
});

const components = {
  "bunfig.toml": "[test]\nreactCompiler = true\n",
  "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0" }`,
  "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = (_, props) => props;`,
  "node_modules/react/compiler-runtime.js": `export function c(size) {
    globalThis.state = "compiled";
    return Array(size).fill(Symbol.for("react.memo_cache_sentinel"));
  }`,
  "components.jsx": `function Component({ a }) {
    const named = () => { let name; for (let i = 0, f = () => a; i < 1; i++) name = f.name; return name; };
    const adds = () => { const make = () => ({ added: a.one }); return Object.assign(Object.prototype, make()).added; };
    const quoted = [() => (a ? a.b : a.c)(), () => (a.b || a.c)(), () => (a.b ?? (a.c || a.d))()];
    return <p all={[named, adds, ...quoted]} title={(a && a.b) || a || 1} />;
  }
  function useNothing() { "use memo"; }
  useNothing();
  const { all } = Component({ a: { one: 1 } });
  export default [globalThis.state, ...all.map(it => { try { return it(); } catch (e) { return e.message.split(" is ")[0]; } })];`,
};

test("what the React Compiler writes is counted", async () => {
  const project = { ...components, "a.test.js": fourTests(`import "./components.jsx";`, "") };
  const [plain, compiled] = await Promise.all([
    report([], "", project),
    report(["--aot", "--react-compiler"], "", project),
  ]);
  expect(plain.lcov).toContain("FNDA:1,useNothing");
  expect(compiled).toEqual(plain);
  expect(compiled.exitCode).toBe(0);
});

test.each<[string, string, Record<string, string>]>([
  [
    "a statement that bun run leaves out",
    "undefined",
    {
      "a.js": `if (module) {}\nconsole.error("said", (function () { return typeof this; })());`,
      "b.js": `if (module) {}\nexport {};`,
      "c.js": `function read(it) { return it.exports; }\n{ /* @__PURE__ */ read(module); }\n/* @__PURE__ */ new read(false || this);`,
      "d.js": `{ late; document; this; }\nlet late;`,
      "main.js": `import "./a.js"; import "./b.js"; import "./c.js"; import "./d.js";`,
    },
  ],
  [
    "a getter that no loop sees",
    "1 1 1 1 1",
    {
      "a.cjs": `const it = 1; Object.defineProperty(exports, "a", { get() { return it; } });`,
      "b.cjs": `const it = 1; Object.defineProperty(exports, false || "b", { get() { return it; } });`,
      "c.cjs": `const it = 1; Object.defineProperty(exports, "c", { enumerable: true && false, get() { return it; } });`,
      "d.cjs": `const it = 1; exports[0 || "e"] = 1; Object.defineProperty(exports, "d", { get() { return it; } });`,
      "e.cjs": `const it = 1; Object.defineProperty(exports, "f", { enumerable: true && false, value: 1 });
      Object.defineProperty(exports, "e", { get() { return it; } });`,
      "main.js": `${[..."abcde"].map(it => `import { ${it} } from "./${it}.cjs";`).join("")} console.error("said", a, b, c, d, e);`,
    },
  ],
  [
    "what an error quotes",
    "o.n is not a function. (In 'o.n(2)', 'o.n' is undefined)",
    { "main.js": `try { (o => o[true && "n"](1 && 0 ? 1 : 2))({}); } catch (e) { console.error("said", e.message); }` },
  ],
  [
    "a name that is evaluated",
    "false",
    {
      "main.js": `try { eval(false || "it"); } catch (e) { console.error("said", /\\beval\\b/.test(e.stack)); } export let it;`,
    },
  ],
  [
    "a mock that does not ask for the original",
    "undefined",
    {
      "bunfig.toml": "[test]\ncoverageSkipTestFiles = false\n",
      "own.js": `globalThis.ran = true; export {};`,
      "a.test.js": `import { vi } from "bun:test";
      vi.doMock("./own.js", async () => { false && (await vi.importActual("./own.js")); return {}; });
      await import("./own.js"); console.error("said", globalThis.ran);`,
    },
  ],
  [
    "what the React Compiler writes",
    "compiled f 1 (a ? a.b : a.c) (a.b || a.c) (a.b ?? (a.c || a.d))",
    { ...components, "main.js": `import said from "./components.jsx"; console.error("said", ...said);` },
  ],
  [
    "the text of a worker",
    "1",
    {
      "main.js": `import { Worker } from "node:worker_threads";
      new Worker("console.error('said', 1)", { eval: false || true });`,
      "a.test.js": `import { once } from "node:events"; const made = once(process, "worker");
      await import("./main.js"); await once((await made)[0], "exit");`,
    },
  ],
])("a program does what it does without --coverage: %s", async (_, said, files) => {
  using dir = tempDir("aot-coverage-same", { "a.test.js": `import "./main.js";`, ...files });
  const lines = /^said .*|^warn: .*|ran from source/gm;
  const [uncounted, counted] = await Promise.all([compile(dir, lines), compile(dir, lines, "--coverage")]);
  expect(uncounted.said?.at(-1)).toBe(`said ${said}`);
  expect(counted).toEqual(uncounted);
  expect(counted.exitCode).toBe(0);
});

test.each([
  [
    `Object.prototype[yes ? "k1" : "k2"] = 1;`,
    `Object.prototype[(no || yes ? "k3" : "k2") as any] = 1;`,
    `Object.prototype[false || "k4"] = 1;`,
    `const key = no || yes ? "k5" : "k2"; Object.prototype[key] = 1;`,
    `const add = (key = "k6") => (Object.prototype[key] = 1); add();`,
    `const a = 0, make = () => ({ k7: 1 }); Object.assign(Object.prototype, make());`,
    `for (const make = () => ({ k8: 1 }); ; ) return Object.assign(Object.prototype, make());`,
    `const add = (key = "k9" as Key) => (Object.prototype[key] = 1); expect(() => add()).toThrow("Cannot assign to");`,
  ],
  [
    `const a = 0, actual = name => jest.requireActual(name); actual("./a.cjs");`,
    `const a = 0, { jest } = require("bun:test"); jest.requireActual("./b.cjs");`,
    `jest.requireActual(class { static it = "./c.cjs" }.it);`,
    `function wrap(it) { return it && it.__esModule ? it : { default: it }; }
    require(wrap(require("path")).default.join(__dirname, "e.cjs"));`,
    `const wrap = (this && this.wrap) || function (it) { return (it && it.__esModule) ? it : { default: it }; };
    require(wrap(require("path")).default.join(__dirname, "f.cjs"));`,
    `const folder = dirname(require.resolve("./in/d.cjs")) + sep;
    for (const key of Object.keys(require.cache)) if (yes && key.startsWith(folder)) delete require.cache[key];`,
  ],
  [
    `(no || yes ? jest : jest).requireActual("./a.cjs");`,
    `(no || yes ? jest : jest).resetModules().requireActual("./b.cjs");`,
    `const load = yes ? createRequire(import.meta.url) : undefined; load("./c.cjs");`,
  ],
])("the build reads what a counted file names as it does without --coverage: %s", async (...bodies) => {
  using dir = tempDir("aot-coverage-names", {
    ...Object.fromEntries(["a", "b", "c", "in/d", "e", "f"].map(it => [`${it}.cjs`, ""])),
    "names.ts": `// @ts-nocheck
    import { expect, jest } from "bun:test"; import { createRequire } from "node:module"; import { dirname, sep } from "node:path";
    type Key = string;
    const yes = Date.now() > 0;
    const no = !yes;
    export default [${bodies.map(it => `() => { ${it} }`)}];`,
    "names.test.js": `import { test } from "bun:test"; import names from "./names.ts";
    names.forEach((it, i) => test(String(i), () => void it()));`,
  });
  const said = /^\(fail\) \d+|^ \d+ pass|scan of \d+ files|sites: .*|every file may load again/gm;
  const [uncounted, counted] = await Promise.all([compile(dir, said), compile(dir, said, "--coverage")]);
  expect(uncounted.said?.at(-1)).toBe(` ${bodies.length} pass`);
  expect(counted).toEqual(uncounted);
  expect(counted.exitCode).toBe(0);
});

test("the type errors are those of the code as it is written", async () => {
  using dir = tempDir("test-aot-coverage-types", {
    "node_modules/@types/bun/package.json": `{ "name": "@types/bun", "version": "1.3.0", "types": "index.d.ts" }`,
    "node_modules/@types/bun/index.d.ts": `declare module "bun" {}`,
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "types": ["bun"], "noFallthroughCasesInSwitch": true } }`,
    "typed.ts": `export function typed(a?: string | number, b?: string) {
      let one = 1, list = [];
      list.push(one);
      switch (one) { case 0: case 1: break; case 2: one++; case 3: }
      if (typeof a === "string" && b) return a.and + b.length;
      if (!(typeof a === "string" || !a)) return a.not;
      if (typeof a !== "string" || false) return;
      if (b && (a === "c" || a === "d")) return a.inner;
      return a.or;
    }
    function ok(it: unknown): asserts it {}
    export function asserted(a?: string, b?: string) {
      let list;
      list ||= [];
      list.push(1);
      ok(a || false);
      if (!b) ok(false && "b");
      return { a, b, list }.all;
    }
    const call = <T, U>(it: (a: T) => U, a: T) => it(a);
    export function called(yes: boolean) {
      if (yes && called) call(yes ? a => a : a => a, "a").chosen;
    }`,
    "typed.test.js": `import { asserted, called, typed } from "./typed.ts"; typed(), asserted("a", "b"), called(true);`,
  });
  const { said, exitCode } = await compile(dir, /^warn: .*/gm, "--coverage");
  expect(said).toEqual([
    "warn: TS7029: Fallthrough case in switch.",
    "warn: TS2339: Property 'and' does not exist on type 'string'.",
    "warn: TS2339: Property 'not' does not exist on type 'number'.",
    `warn: TS2339: Property 'inner' does not exist on type '"c" | "d"'.`,
    "warn: TS2339: Property 'or' does not exist on type 'string'.",
    "warn: TS2339: Property 'all' does not exist on type '{ a: string; b: string; list: number[]; }'.",
    "warn: TS2774: This condition will always return true since this function is always defined. Did you mean to call it instead?",
    "warn: TS2339: Property 'chosen' does not exist on type 'string'.",
  ]);
  expect(exitCode).toBe(0);
});

const compiledAndFromSource = {
  "lib/module.ts": `import { join } from "node:path";
    type Path = string;
    export const read = (path: Path) => join(path);`,
  "lib/common.cts": `type Path = string;
    exports.write = function write(path: Path) {};`,
  "compiled.test.ts": `import { read } from "./lib/module.ts"; read("a");`,
  "source.test.ts": fourTests(
    `import { vi } from "bun:test"; import path from "node:path";
    vi.spyOn(path, "join"), vi.resetModules();
    const { read } = await import("./lib/module.ts");`,
    `read("a"), require("./lib/common.cts").write("a"), delete require.cache[require.resolve("./lib/common.cts")];`,
  ),
};

test.each([
  ["--coverage", ""],
  ["--isolate", ""],
  ["--parallel=2", ""],
  ["--coverage", "[test]\ncoverageIgnoreSourcemaps = true\n"],
  ["--parallel=2", "[test]\ncoverageIgnoreSourcemaps = true\n"],
])("a file runs compiled and from source: %s %j", async (flag, bunfig) => {
  const flags = [flag, "--coverage-include=lib", "./compiled.test.ts", "./source.test.ts"];
  const [plain, compiled] = await Promise.all([
    report(flags, "", compiledAndFromSource),
    report(["--aot", ...flags], bunfig, compiledAndFromSource),
  ]);
  expect(plain.lcov.match(/^FNDA:.*/gm)).toEqual(["FNDA:4,write", "FNDA:5,read"]);
  expect(compiled).toEqual({ ...plain, warnings: [expect.stringMatching(/^2 files ran from source/)] });
  expect(compiled.exitCode).toBe(0);
});

const throughPlugin = (runner: string, contents: string, loader: string, body = "") => ({
  "lib.ts": `type Unused = 1;\nexport function f() {}\nexport function g() {\n  expect(1);\n}\n`,
  "macro.js": `import { appendFileSync } from "node:fs"; export default () => appendFileSync(2, "warn: coverage ran a macro\\n");`,
  "a.test.js": `import "${runner}"; import { f } from "./lib.ts"; f();`,
  "b.test.js": fourTests(
    `import { codeCoverageForFile } from "bun:jsc";
    const text = await Bun.file(import.meta.dir + "/lib.ts").text();
    Bun.plugin({ name: "it", setup: it => void it.onLoad({ filter: /lib\\.ts$/ }, () => ({ contents: ${contents}, loader: "${loader}" })) });
    const { g } = await import("./lib.ts");`,
    `g(); ${body}`,
  ).replace("bun:test", runner),
});
const inOrder = ["./a.test.js", "./b.test.js"];
const isWarning = (line: string) => line.startsWith("warn: ");
const oneVersion = (name: string) =>
  `warn: The code was not the same each time it was loaded. Coverage is of one version of "${name}"`;

test.each([
  ["--isolate", "bun:test", "text", "tsx"],
  ["--isolate", "bun:test", `new Bun.Transpiler({ loader: "ts" }).transformSync(text)`, "js"],
  ["--parallel=2", "bun:test", `"// one more line\\n" + text`, "ts"],
  ["--parallel=2", "vitest", `text + "// more"`, "ts"],
])("a file runs compiled, and a plugin returns the same code: %s %s %s %s", async (flag, runner, contents, loader) => {
  const project = throughPlugin(runner, contents, loader);
  const { lcov, warnings, exitCode } = await report(["--aot", flag, ...inOrder], skipsTests, project);
  expect(lcov.match(/^FN(DA)?:.*/gm)).toEqual(["FN:2,f", "FN:3,g", "FNDA:1,f", "FNDA:4,g"]);
  expect(warnings.filter(isWarning)).toEqual([]);
  expect(exitCode).toBe(0);
});

test.each([
  ["--isolate", ""],
  ["--parallel=2", ""],
  ["--isolate", "coverageIgnoreSourcemaps = true\n"],
])("a file runs compiled, and a plugin returns other code: %s %j", async (flag, bunfig) => {
  const contents = `'import macro from "./macro.js" with { type: "macro" }; macro(); export function g() {}'`;
  const project = throughPlugin("bun:test", contents, "ts");
  const { lcov, warnings, exitCode } = await report(
    ["--aot", flag, ...inOrder],
    skipsTests + bunfig + "coverageThreshold = 1\n",
    project,
  );
  expect(lcov.match(/^FNDA:.*/gm)).toEqual(["FNDA:1,f", "FNDA:0,g"]);
  expect(warnings.filter(isWarning)).toEqual(["warn: coverage ran a macro", oneVersion("lib.ts")]);
  expect(exitCode).toBe(1);
});

test("codeCoverageForFile() adds up what ran compiled and what a plugin returned", async () => {
  const body = `expect(codeCoverageForFile(require.resolve("./lib.ts")).split("|")[1].trim()).toBe("100.00");`;
  const project = throughPlugin("bun:test", `text + "// more"`, "ts", body);
  const { exitCode } = await report(["--aot", "--isolate", ...inOrder], skipsTests, project);
  expect(exitCode).toBe(0);
});

const stub = (contents: string) =>
  `Bun.plugin({ name: "it", setup: it => void it.onLoad({ filter: /lib\\.\\w+$/ }, () => ({ contents: ${JSON.stringify(contents)}, loader: "ts" })) });`;
const runWorker = `await new Promise((done, fail) => {
  const worker = new Worker(new URL("./worker.js", import.meta.url));
  worker.addEventListener("error", fail), worker.addEventListener("close", done);
});`;
const evict = `delete require.cache[require.resolve("./lib.cjs")];`;
// For the build `b` is part of the type and for the transpiler it is not, so the compiled file has no counters.
const twoWays = `// @ts-nocheck\nexport const f = () => 1;\nlet b, a: unique\nb = 1;`;

test.each<[string, Record<string, string>, string[] | null, string[], string?]>([
  [
    "under a query and with a type",
    {
      "lib.mjs": `// is not printed\nexport function f() {}`,
      "b.test.js": `import * as a from "./lib.mjs?ts"; import * as b from "./lib.mjs" with { type: "ts" }; a.f(), b.f();`,
    },
    ["FN:2,f", "FNDA:2,f"],
    [],
  ],
  [
    "compiled for two loaders that print it in two ways, then replaced",
    {
      "lib.js": `import unused from "node:path";\nexport function f() {}`,
      "a.test.js": `import * as a from "./lib.js"; import * as b from "./lib.js" with { type: "ts" }; a.f(), b.f();`,
      "b.test.js": `${stub("export function other() {}")} await import("./lib.js");`,
    },
    ["FN:2,f", "FNDA:2,f"],
    [oneVersion("lib.js")],
  ],
  [
    "compiled for two loaders that print it in two ways, then as one of them prints it",
    {
      "lib.js": `import unused from "node:path";\nexport function f() {}`,
      "a.test.js": `import * as a from "./lib.js"; import * as b from "./lib.js" with { type: "ts" }; a.f(), b.f();`,
      "b.test.js": `${stub("export function f() {}")} (await import("./lib.js")).f();`,
    },
    ["FN:2,f", "FNDA:3,f"],
    [],
  ],
  [
    "compiled, then with another name for an import",
    {
      "lib.js": `import { sep } from "path";\nexport const f = () => sep;`,
      "a.test.js": `import { f } from "./lib.js"; f();`,
      "b.test.js": `${stub(`import { sep } from "node:path"; export const f = () => sep;`)} (await import("./lib.js")).f();`,
    },
    ["FN:2,f", "FNDA:2,f"],
    [],
  ],
  [
    "compiled, then with another value from a macro",
    {
      "lib.js": `export const f = () => undefined;`,
      "one.js": `export default () => 1;`,
      "a.test.js": `import { f } from "./lib.js"; f();`,
      "b.test.js": `${stub(`import one from "./one.js" with { type: "macro" }; export const f = () => one();`)}
        (await import("./lib.js")).f();`,
    },
    ["FN:1,f", "FNDA:1,f"],
    [oneVersion("lib.js")],
  ],
  [
    "compiled, then replaced, and is not transpiled",
    {
      "lib.js": `// @bun\nimport "node:path";`,
      "a.test.js": `import "./lib.js";`,
      "b.test.js": `${stub(`// @bun\nimport "node:os";`)} await import("./lib.js");`,
    },
    null,
    [oneVersion("lib.js")],
  ],
  [
    "compiled, from source, then replaced",
    {
      "lib.cjs": `exports.f = () => {};`,
      "a.test.js": `require("./lib.cjs").f(); ${evict} require("./lib.cjs").f();`,
      "b.test.js": `${stub("exports.other = () => {};")} require("./lib.cjs");`,
    },
    ["FN:1,f", "FNDA:2,f"],
    [oneVersion("lib.cjs")],
  ],
  [
    "compiled, then with the value from a macro",
    {
      "lib.js": `// is not printed\nexport const f = () => 1;`,
      "one.js": `export default () => 1;`,
      "a.test.js": `import { f } from "./lib.js"; f();`,
      "b.test.js": `${stub(`import one from "./one.js" with { type: "macro" }; export const f = () => one();`)}
        (await import("./lib.js")).f();`,
    },
    ["FN:2,f", "FNDA:2,f"],
    [],
  ],
  [
    "compiled, then overwritten",
    {
      "lib.cjs": `exports.f = () => {};`,
      "b.test.js": `require("./lib.cjs"); ${evict}
        await Bun.write(require.resolve("./lib.cjs"), "exports.other = () => {};"); require("./lib.cjs");`,
    },
    ["FN:1,other", "FNDA:0,other"],
    [],
  ],
  [
    "replaced, and compiled in a Worker",
    {
      "lib.cjs": `exports.f = () => {};`,
      "worker.js": `require("./lib.cjs");`,
      "b.test.js": `${stub("exports.other = () => {};")} require("./lib.cjs"); ${runWorker}`,
    },
    ["FN:1,other", "FNDA:0,other"],
    [oneVersion("lib.cjs")],
  ],
  [
    "replaced by code with a source map that is ignored",
    {
      "lib.js": `\n\nexport function f() {}`,
      "b.test.js": `${stub(`export function f() {}\n//# sourceMappingURL=data:application/json,{"sources":[""],"mappings":"AAEA"}`)}
        await import("./lib.js");`,
    },
    ["FN:1,f", "FNDA:0,f"],
    [],
    "coverageIgnoreSourcemaps = true\n",
  ],
  [
    "compiled without counters, then from source",
    { "lib.ts": twoWays, "b.test.js": `await import("./lib.ts"); await import("./lib.ts?again");` },
    null,
    [`warn: Failed to parse the code. Coverage is not measured for "lib.ts"`],
  ],
  [
    "from source, and compiled without counters in a Worker",
    { "lib.ts": twoWays, "worker.js": `import "./lib.ts";`, "b.test.js": `await import("./lib.ts?1"); ${runWorker}` },
    ["FN:2,f", "FNDA:0,f"],
    [oneVersion("lib.ts")],
  ],
])("a file that is loaded %s", async (_, files, functions, warnings, bunfig = "") => {
  const project = { "a.test.js": "", ...files, "b.test.js": fourTests(files["b.test.js"], "") };
  const flags = ["--aot", "--isolate", "--coverage-include=lib.*", ...inOrder];
  const it = await report(flags, skipsTests + bunfig, project);
  expect({
    functions: it.lcov.match(/^FN(DA)?:\d+,\w+$/gm),
    warnings: it.warnings.filter(isWarning),
    exitCode: it.exitCode,
  }).toEqual({ functions, warnings, exitCode: 0 });
});

// Without the condition only the build reads the options.
test.each([
  ["--coverage", `export class A { @mark m() {} }`],
  ["--conditions=aot", `export class A { m(@mark a?) {} }`],
])("a file of a package with its own options runs compiled and from a plugin: %s", async (flag, text) => {
  const project = {
    "own/package.json": `{ "exports": { "aot": "./lib.ts" }, "compilerOptions": { "experimentalDecorators": true } }`,
    "own/lib.ts": `const mark = (...all) => {};\n${text}`,
    "a.test.js": `import { A } from "./own/lib.ts"; new A().m();`,
    "b.test.js": fourTests(
      `${stub(`const mark = (...all) => {}; ${text}`)} const { A } = await import("./own/lib.ts");`,
      "new A().m();",
    ),
  };
  const { lcov, warnings, exitCode } = await report(["--aot", "--isolate", flag, ...inOrder], skipsTests, project);
  expect(lcov.match(/^FNDA:.*/gm)).toEqual(["FNDA:2,mark", "FNDA:5,A.m"]);
  expect(warnings.filter(isWarning)).toEqual([]);
  expect(exitCode).toBe(0);
});

test("what runs in a macro is not counted", async () => {
  const project = {
    "lib.js": `export const pick = v => (v ? 1 : 2);`,
    "entry.txt": `import { pick } from "./lib.js" with { type: "macro" }; console.log(pick(0));`,
    "a.test.js": fourTests(
      `import { expect } from "bun:test"; import { pick } from "./lib.js";
      const { outputs } = await Bun.build({ entrypoints: ["./entry.txt"], loader: { ".txt": "js" } });
      expect(await outputs[0].text()).toContain("console.log(2)");`,
      "pick(1);",
    ),
  };
  const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
  expect(plain.lcov.match(/^BRDA:.*/gm)).toEqual(["BRDA:1,0,0,4", "BRDA:1,0,1,0"]);
  expect(compiled.lcov).toBe(plain.lcov);
  expect(compiled.exitCode).toBe(0);
});

test("a file that only the build can parse is not measured", async () => {
  const project = {
    "only.ts": `let a: { ["a" + "b"](): void };\nexport const f = () => 1;`,
    "a.test.js": fourTests(`import { f } from "./only.ts";`, "f();"),
  };
  const { lcov, warnings, exitCode } = await report(["--aot"], skipsTests, project);
  expect({ lcov, warnings, exitCode }).toEqual({
    lcov: "",
    warnings: [`warn: Failed to parse the code. Coverage is not measured for "only.ts"`],
    exitCode: 0,
  });
});

test.skipIf(isWindows).each([
  ["--coverage", "", false],
  ["--no-coverage", "coverage = true", true],
])("the process that builds says if there is coverage, and not %s from a pipe", async (flag, option, isReported) => {
  using dir = tempDir("aot-coverage-pipe", { ...neverRead, "bunfig.toml": `[test]\n${option}` });
  await using proc = spawn({
    cmd: ["sh", "-c", `echo BUN_OPTIONS=${flag} | "$0" test --aot --env-file=/dev/stdin`, bunExe()],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 4 pass");
  expect(["All files", "things.ts "].map(it => stderr.includes(it))).toEqual([isReported, isReported]);
  expect(exitCode).toBe(0);
});

test("a bundle is reported as if it had no source map", async () => {
  const debugId = "0123456789ABCDEF64756E2164756E21";
  const project = {
    "a.js": "",
    "bundle.js": `// @bun\nObject();\n//# debugId=${debugId}\n`,
    "a.test.js": fourTests(`import "./bundle.js";`, ""),
  };
  const map = JSON.stringify({ version: 3, sources: ["a.js"], sourcesContent: [""], mappings: "", debugId });
  const [plain, compiled] = await Promise.all([
    report([], "", project),
    report(["--aot"], "", { ...project, "bundle.js.map": map }),
  ]);
  expect(compiled).toEqual(plain);
});

// Only on Windows does the working directory keep the link.
test.each(["app", "link"])("a compiled file is known by the path that it has on disk, from %s", async folder => {
  const project = {
    "in/setup.js": "Object();\n",
    "in/loaded.js": "Object();\n",
    "in/unloaded.js": "Object();\n",
    "in/ignored.js": "Object();\n",
    "a.test.js": fourTests(
      `import { codeCoverageForFile } from "bun:jsc"; import "./in/loaded.js"; import "./in/ignored.js";`,
      `codeCoverageForFile(require.resolve("./in/loaded.js"));`,
    ),
  };
  const bunfig = `[test]\npreload = "./in/setup.js"\ncoverageSkipTestFiles = true\ncoverageInclude = ["in", "!in/ig*"]\n`;
  const [plain, compiled] = await Promise.all([[], ["--aot"]].map(flags => report(flags, bunfig, project, folder)));
  expect(plain.lcov.match(/(?<=^SF:).*/gm)).toEqual([join("in", "loaded.js"), join("in", "unloaded.js")]);
  expect(compiled).toEqual(plain);
});

test("test files that are built a few at a time add their counts up", async () => {
  const [plain, compiled] = await Promise.all([report(["--parallel=2"]), report(["--aot", "--parallel=2"])]);
  expect(compiled).toEqual(plain);
});

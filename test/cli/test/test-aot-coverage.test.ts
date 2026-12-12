import { spawn } from "bun";
import { expect, setDefaultTimeout } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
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
    import "./reads.js"; import "./bundled.js"; import "./loader.cjs"; import "./minified.cjs"; import "./webpack.cjs";`,
    "for (const f of [...Object.values(known), alias, shown]) f(0), f(2), f(null);",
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

test('a file that nothing uses is listed though the package says "sideEffects": false', async () => {
  const project = withoutSideEffects;
  const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
  expect(plain.lcov).toContain("FNDA:0,unused");
  expect(compiled).toEqual(plain);
});

test.each([".", "node", "node_modules/pu"])('"sideEffects": false holds for a dependency, from %s', async folder => {
  using dir = tempDir("aot-coverage-dependency", {
    "node_modules/pure/package.json": withoutSideEffects["package.json"],
    "node_modules/pure/index.js": `export { used } from "./used.js"; export { unused } from "./unused.js";`,
    "node_modules/pure/used.js": `export const used = "used";`,
    "node_modules/pure/unused.js": `export const unused = console.log("unused");`,
    [`${folder}/a.test.js`]: `import { used } from "pure"; console.log(used);`,
  });
  await using proc = spawn({
    cmd: [bunExe(), "test", "--aot", "--coverage"],
    env: bunEnv,
    cwd: join(String(dir), folder),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.trim().split("\n").slice(1)).toEqual(["used"]);
  expect(exitCode).toBe(0);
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

test("the code in a string is not counted", async () => {
  const project = {
    "strings.cjs": `new Function("a", "return a || 1")();\n`,
    "strings.test.js": fourTests(`import "./strings.cjs";`, ""),
  };
  const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
  expect(plain.lcov).toContain("FNF:0");
  expect(compiled).toEqual(plain);
});

test("an error quotes the branches that are counted", async () => {
  const calls = [
    `o[true && "n"]()`,
    "o.n((0 || -1) ** 2)",
    "o.n(1 && 0 ? 1 : 2)",
    "o.n(!(false && o))",
    "o.n(1 ?? o)",
    "o.n(o.a ?? (o.b || 1))",
    "o.n((o.a && 1)! ?? o)",
  ];
  const quoted = JSON.stringify(calls).replace(")!", ")");
  const project = {
    "calls.ts": `export default [${calls.map(it => `(o: any) => ${it}`)}];`,
    "calls.test.js": fourTests(
      `import { expect } from "bun:test"; import calls from "./calls.ts";`,
      `calls.forEach((call, i) => expect(() => call({})).toThrow("(In '" + ${quoted}[i] + "'"));`,
    ),
  };
  const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
  expect(compiled).toEqual(plain);
  expect(compiled.exitCode).toBe(0);
});

test("the text of a function that is counted does what the function does", async () => {
  const project = {
    "texts.ts": `// @ts-nocheck
    export default [
      a => DATA,
      a => DATA!.x,
      a => <any>{ a },
      a => a && LIMIT!.toFixed(a),
      a => (a ? OFFSET! ** 2 : 0),
      a => String(a && <any>function () {}).at(-1),
      function (a) { return!OFFSET||a },
      function (a) { const b = a
        DATA
        return b },
      function (a) { if (a) a = 2
        DATA
        return a },
    ];`,
    "texts.test.js": fourTests(
      `import { expect } from "bun:test"; import texts from "./texts.ts";`,
      `for (const it of texts) expect(new Function("return (" + it + ")")()(1)).toEqual(it(1));`,
    ),
  };
  const flags = ["--define=OFFSET=-1", "--define=LIMIT=5", `--define=DATA={"x":1}`];
  const [plain, compiled] = await Promise.all([report(flags, "", project), report(["--aot", ...flags], "", project)]);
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

test("a syntax error in a list of variables is reported as it is without --coverage", async () => {
  const lists = [
    `const a = 0, b = function () { var arguments; };`,
    `for (let a = 0, b = function* () { var yield; }; ; ) break;`,
    `let a = 0, b! = 1;`,
    `for (var a = 0, b = 1 of []);`,
  ];
  using dir = tempDir("aot-coverage-syntax", {
    ...Object.fromEntries(lists.map((it, i) => [`${i}.mjs`, it])),
    ...Object.fromEntries(lists.map((_, i) => [`${i}.test.js`, `import "./${i}.mjs";`])),
  });
  const said = /^SyntaxError: .*/gm;
  const [uncounted, counted] = await Promise.all([compile(dir, said), compile(dir, said, "--coverage")]);
  expect(uncounted.said).toHaveLength(lists.length);
  expect(counted).toEqual(uncounted);
  expect(counted.exitCode).toBe(1);
});

test("a statement that bun run leaves out is counted", async () => {
  const project = {
    "mentions.js": `if (typeof module === "object") {}\n1 ? typeof module : 0;\n`,
    "members.ts": `enum E { A = 1, B = A ? 2 : 3 }\nif (E.B === 2) {} else module.exports = 1;\n`,
    "a.test.js": fourTests(`import "./mentions.js"; import "./members.ts";`, ""),
  };
  const [plain, compiled] = await Promise.all([report([], "", project), report(["--aot"], "", project)]);
  expect(plain.lcov.match(/^BRDA:.*,1$/gm)).toEqual(["BRDA:1,0,0,1", "BRDA:2,1,0,1", "BRDA:1,0,0,1", "BRDA:2,1,0,1"]);
  expect(compiled).toEqual(plain);
  expect(compiled.exitCode).toBe(0);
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

test("the build holds what a field or a default loads", async () => {
  const replaced = ["abs", "ceil", "floor", "max", "min"];
  using dir = tempDir("aot-coverage-held", {
    ...Object.fromEntries(replaced.map(it => [`${it}.cjs`, `Math.${it} = () => "${it}";`])),
    "declared.json": "1",
    "called.json": "2",
    ...Object.fromEntries(["a", "b", "c"].map(it => [`${it}.cjs`, ""])),
    "taken.cjs": `let owner; [owner = module] = []; owner.require("./min.cjs");`,
    "returned.cjs": `const owner = () => module; owner().require("./a.cjs");`,
    "defaults.cjs": `function declared(load = require) { load("./b.cjs"); }
    String(require), declared(), ((load = require) => load("./c.cjs"))();`,
    "held.cjs": `const { createRequire } = require("node:module");
    function named(name) { require(name); }
    class Held { itself = require; written = name => require(name); mentioned = named; owner = module; }
    function declared(from = __filename) { createRequire(from)("./declared.json"); }
    new Held().itself("./abs.cjs");
    new Held().written("./ceil.cjs");
    new Held().mentioned("./floor.cjs");
    new Held().owner.require("./max.cjs");
    declared();
    ((from = __filename) => createRequire(from)("./called.json"))();
    console.error("said", ${replaced.map(it => `Math.${it}(1)`)});`,
    "held.test.js": ["taken", "returned", "defaults", "held"].map(it => `require("./${it}.cjs");`).join(""),
  });
  const said = /scan of \d+ files|^said .*|Cannot assign to \S+/gm;
  const [uncounted, counted] = await Promise.all([compile(dir, said), compile(dir, said, "--coverage")]);
  expect(uncounted.said?.at(-1)).toBe("said abs ceil floor max min");
  expect(counted).toEqual(uncounted);
  expect(counted.exitCode).toBe(0);
});

test("a file that a default writes is loaded as it was written", async () => {
  using dir = tempDir("aot-coverage-written", {
    "made.cjs": `exports.age = "old";`,
    "writes.cjs": `function save(write = Bun.write) { return write(__dirname + "/made.cjs", 'exports.age = "new";'); }
    module.exports = save().then(() => console.error("said", require("./made.cjs").age));`,
    "writes.test.js": `await require("./writes.cjs");`,
  });
  expect(await compile(dir, /^said .*|Cannot load/gm, "--coverage")).toEqual({ said: ["said new"], exitCode: 0 });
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
    }`,
    "typed.test.js": `import { asserted, typed } from "./typed.ts"; typed(), asserted("a", "b");`,
  });
  await using proc = spawn({
    cmd: [bunExe(), "test", "--aot", "--coverage"],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr.match(/^warn: .*/gm)).toEqual([
    "warn: TS7029: Fallthrough case in switch.",
    "warn: TS2339: Property 'and' does not exist on type 'string'.",
    "warn: TS2339: Property 'not' does not exist on type 'number'.",
    `warn: TS2339: Property 'inner' does not exist on type '"c" | "d"'.`,
    "warn: TS2339: Property 'or' does not exist on type 'string'.",
    "warn: TS2339: Property 'all' does not exist on type '{ a: string; b: string; list: number[]; }'.",
  ]);
  expect(exitCode).toBe(0);
});

test("the type errors are those of a list of variables as it is written", async () => {
  using dir = tempDir("test-aot-coverage-types", {
    "node_modules/@types/bun/package.json": `{ "name": "@types/bun", "version": "1.3.0", "types": "index.d.ts" }`,
    "node_modules/@types/bun/index.d.ts": `declare module "bun" {}`,
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "types": ["bun"], "allowJs": true } }`,
    "documented.js": `/** @type {string} */
    export const /** @type {number} */ one = 1, tagged = "b", /** @type {boolean} */ last = true;
    /** @satisfies {string} */
    export let none, satisfied = "d";`,
    "typed.ts": `import { last, tagged } from "./documented.js";
    // @ts-expect-error
    export const first = 1, second = 2;
    tagged.tag, last.tag;`,
    "typed.test.js": `import "./typed.ts";`,
  });
  expect(await compile(dir, /^warn: .*/gm, "--coverage")).toEqual({
    said: [
      "warn: TS2578: Unused '@ts-expect-error' directive.",
      "warn: TS2339: Property 'tag' does not exist on type 'string'.",
      "warn: TS2339: Property 'tag' does not exist on type 'boolean'.",
    ],
    exitCode: 0,
  });
});

test("a counted callback takes its types from the call", async () => {
  using dir = tempDir("test-aot-coverage-types", {
    "node_modules/@types/bun/package.json": `{ "name": "@types/bun", "version": "1.3.0", "types": "index.d.ts" }`,
    "node_modules/@types/bun/index.d.ts": `declare module "bun" {}`,
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "types": ["bun"] } }`,
    "typed.ts": `const call = <T, U>(it: (a: T) => U, a: T) => it(a);
    const make = <T, U>(it: () => (a: T) => U, a: T) => it()(a);
    export function typed(yes: boolean, none?: never) {
      call(yes ? a => a : a => a, "a").chosen;
      call(none ?? (a => a), "a").right;
      make(() => a => a, "a").returned;
    }`,
    "typed.test.js": `import { typed } from "./typed.ts"; typed(true);`,
  });
  expect(await compile(dir, /^warn: .*/gm, "--coverage")).toEqual({
    said: ["chosen", "right", "returned"].map(it => `warn: TS2339: Property '${it}' does not exist on type 'string'.`),
    exitCode: 0,
  });
});

test("coverageIgnoreSourcemaps is said to have no effect", async () => {
  const bunfig = "[test]\ncoverageIgnoreSourcemaps = true\n";
  const [plain, compiled] = await Promise.all([report([], "", neverRead), report(["--aot"], bunfig, neverRead)]);
  expect(compiled).toEqual({
    ...plain,
    warnings: [`warn: "coverageIgnoreSourcemaps" has no effect on code that runs compiled`],
  });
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

test.each(["--coverage", "--isolate", "--parallel=2"])("a file runs compiled and from source: %s", async flag => {
  const flags = [flag, "--coverage-include=lib", "./compiled.test.ts", "./source.test.ts"];
  const [plain, compiled] = await Promise.all([
    report(flags, "", compiledAndFromSource),
    report(["--aot", ...flags], "", compiledAndFromSource),
  ]);
  expect(plain.lcov.match(/^FNDA:.*/gm)).toEqual(["FNDA:4,write", "FNDA:5,read"]);
  expect(compiled).toEqual({ ...plain, warnings: [expect.stringMatching(/^2 compiled files ran from source/)] });
  expect(compiled.exitCode).toBe(0);
});

test("the counts of a compiled file are not added to those of its transpiled code", async () => {
  const bunfig = "[test]\ncoverageIgnoreSourcemaps = true\n";
  const flags = ["--aot", "--isolate", "--coverage-include=lib"];
  const { table, lcov, exitCode } = await report(flags, bunfig, compiledAndFromSource);
  expect(table.match(/not measured/g)).toHaveLength(2);
  expect(lcov).toBe("");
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

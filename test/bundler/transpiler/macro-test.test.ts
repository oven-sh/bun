import { escapeHTML } from "bun" with { type: "macro" };
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync, symlinkSync } from "node:fs";
import { SourceMap, type SourceMapping } from "node:module";
import path from "node:path";
import defaultMacro, {
  addStrings,
  addStringsUTF16,
  default as defaultMacroAlias,
  escape,
  identity,
  identity as identity1,
  identity as identity2,
  ireturnapromise,
  symbolKeys,
} from "./macro.ts" with { type: "macro" };

import * as macros from "./macro.ts" with { type: "macro" };

async function run(files: Record<string, string>, env: Record<string, string> = {}) {
  using dir = tempDir("macro-run", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "index.ts"],
    env: { ...bunEnv, ...env },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // Debug builds also print "[macro] call <name>" to stdout.
  const lines = stdout
    .trim()
    .split("\n")
    .filter(line => !line.startsWith("[macro]"));
  return { lines, stderr, exitCode };
}

test("bun builtins can be used in macros", async () => {
  expect(escapeHTML("abc!")).toBe("abc!");
});

test("latin1 string", () => {
  expect(identity("©")).toBe("©");
});

test("ascii string", () => {
  expect(identity("abc")).toBe("abc");
});

test("type coercion", () => {
  expect(identity({ a: 1 })).toEqual({ a: 1 });
  expect(identity([1, 2, 3])).toEqual([1, 2, 3]);
  expect(identity(undefined)).toBe(undefined);
  expect(identity(null)).toBe(null);
  expect(identity(1.5)).toBe(1.5);
  expect(identity(1)).toBe(1);
  expect(identity(true)).toBe(true);
});

// A Symbol key has no source form. The inlined object keeps the string keys
// only, like JSON.stringify, instead of a string key named by the description.
test("object with Symbol keys", () => {
  const value = symbolKeys();
  expect(value).toEqual({ v: 2 });
  expect(Reflect.ownKeys(value)).toEqual(["v"]);
});

test("escaping", () => {
  expect(identity("\\")).toBe("\\");
  expect(identity("\f")).toBe("\f");
  expect(identity("\n")).toBe("\n");
  expect(identity("\r")).toBe("\r");
  expect(identity("\t")).toBe("\t");
  expect(identity("\v")).toBe("\v");
  expect(identity("\0")).toBe("\0");
  expect(identity("'")).toBe("'");
  expect(identity('"')).toBe('"');
  expect(identity("`")).toBe("`");
  // prettier-ignore
  expect(identity("\'")).toBe("\'");
  // prettier-ignore
  expect(identity('\"')).toBe('\"');
  // prettier-ignore
  expect(identity("\`")).toBe("\`");
  expect(identity("$")).toBe("$");
  expect(identity("\x00")).toBe("\x00");
  expect(identity("\x0B")).toBe("\x0B");
  expect(identity("\x0C")).toBe("\x0C");

  expect(identity("\\")).toBe("\\");

  expect(escape()).toBe("\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C");

  expect(addStrings("abc")).toBe("abc\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\n")).toBe("\n\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\r")).toBe("\r\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\t")).toBe("\t\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("©")).toBe("©\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\x00")).toBe("\x00\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\x0B")).toBe("\x0B\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\x0C")).toBe("\x0C\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\\")).toBe("\\\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\f")).toBe("\f\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\v")).toBe("\v\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("\0")).toBe("\0\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("'")).toBe("'\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings('"')).toBe('"\\\f\n\r\t\v\0\'"`$\x00\x0B\x0C©');
  expect(addStrings("`")).toBe("`\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");
  expect(addStrings("😊")).toBe("😊\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C©");

  expect(addStringsUTF16("abc")).toBe("abc\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\n")).toBe("\n\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\r")).toBe("\r\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\t")).toBe("\t\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("©")).toBe("©\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\x00")).toBe("\x00\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\x0B")).toBe("\x0B\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\x0C")).toBe("\x0C\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\\")).toBe("\\\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\f")).toBe("\f\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\v")).toBe("\v\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("\0")).toBe("\0\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("'")).toBe("'\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16('"')).toBe('"\\\f\n\r\t\v\0\'"`$\x00\x0B\x0C😊');
  expect(addStringsUTF16("`")).toBe("`\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
  expect(addStringsUTF16("😊")).toBe("😊\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C😊");
});

test("utf16 string", () => {
  expect(identity("😊 Smiling Face with Smiling Eyes Emoji")).toBe("😊 Smiling Face with Smiling Eyes Emoji");
});

test("import aliases", () => {
  expect(identity1({ a: 1 })).toEqual({ a: 1 });
  expect(identity1([1, 2, 3])).toEqual([1, 2, 3]);
  expect(identity2({ a: 1 })).toEqual({ a: 1 });
  expect(identity2([1, 2, 3])).toEqual([1, 2, 3]);
});

test("default import", () => {
  expect(defaultMacro()).toBe("defaultdefaultdefault");
  expect(defaultMacroAlias()).toBe("defaultdefaultdefault");
});

test("namespace import", () => {
  expect(macros.identity({ a: 1 })).toEqual({ a: 1 });
  expect(macros.identity([1, 2, 3])).toEqual([1, 2, 3]);
  expect(macros.escape()).toBe("\\\f\n\r\t\v\0'\"`$\x00\x0B\x0C");
});

// test("template string ascii", () => {
//   expect(identity(`A${""}`)).toBe("A");
// });

// test("template string latin1", () => {
//   expect(identity(`©${""}`)).toBe("©");
// });

test("ireturnapromise", async () => {
  expect(await ireturnapromise()).toEqual("aaa");
});

// This file used `assert` for its own imports until TypeScript 7 made that a syntax error (TS2880).
test("the `assert { type: 'macro' }` spelling works for every form of import", async () => {
  using dir = tempDir("macro-import-assertion", {
    "macro.ts": `export function identity(arg: any) {\n  return arg;\n}\nexport default function () {\n  return "default";\n}\n`,
    "index.ts": `
      import { escapeHTML } from "bun" assert { type: "macro" };
      import defaultMacro, { identity, identity as alias, default as defaultAlias } from "./macro.ts" assert { type: "macro" };
      import * as macros from "./macro.ts" assert { type: "macro" };
      console.log(JSON.stringify([escapeHTML("<a>"), defaultMacro(), identity(1), alias(2), defaultAlias(), macros.identity(3)]));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "--no-bundle", "index.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // Every call is replaced by its result, so the macros ran at transpile time. Debug builds print
  // "[macro] call identity" to stdout first, so only the tail of stdout is matched.
  expect({ stdout: stdout.trim(), stderr, exitCode }).toMatchObject({
    stdout: expect.stringMatching(
      /console\.log\(JSON\.stringify\(\["&lt;a&gt;", "default", 1, 2, "default", 3\]\)\);$/,
    ),
    exitCode: 0,
  });
});

// A numeric key >= 100000 (JSC's MIN_SPARSE_ARRAY_INDEX) makes the property put inside
// JSC__JSValue__putToPropertyKey take a path that can throw, so the binding must check for
// an exception. BUN_JSC_validateExceptionChecks=1 aborts the child if the check is missing.
test("object argument with a sparse numeric key", async () => {
  using dir = tempDir("macro-sparse-key", {
    "take.ts": `export function take(o: any) {\n  return Object.keys(o).join(",");\n}\n`,
    "index.ts": `import { take } from "./take.ts" with { type: "macro" };\nconsole.log(take({ 200000: 1 }));\n`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "index.ts"],
    env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // One combined assertion so stderr (where JSC prints the exception check failure) shows up in
  // the diff if the child aborts. Debug builds print "[macro] call take" to stdout before the
  // script's own output, so only the tail of stdout is matched.
  expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toMatchObject({
    stdout: expect.stringMatching(/200000\n$/),
    exitCode: 0,
    signalCode: null,
  });
});

test("object destructuring of a macro result keeps every bound property regardless of key order or repeated keys", async () => {
  using dir = tempDir("macro-destructure-object", {
    "m.ts": `export function m() {\n  return { a: 1, c: 2 };\n}\n`,
    "index.ts": [
      `import { m } from "./m.ts" with { type: "macro" };`,
      `const { c, a } = m();`,
      `const { a: x, a: y, c: z } = m();`,
      `console.log(JSON.stringify([c, a, x, y, z]));`,
      ``,
    ].join("\n"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "index.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ lastLine: stdout.trim().split("\n").pop(), stderr }).toEqual({ lastLine: "[2,1,1,1,2]", stderr: "" });
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["bun run", null],
  ["bun build", []],
  ["bun build --minify", ["--minify"]],
])("destructuring of a macro result keeps what each pattern reads: %s", async (_, flags) => {
  using dir = tempDir("macro-destructure-reads", {
    "m.ts": `
      const o = { p: 1, q: 2 }, a = [1, 2, 3];
      export const twice = () => ({ o, o2: o, a, a2: a });
      export const pair = () => [o, o];
      export const keys = () => ({ a: 1, ab: 2, 0: 3 });
    `,
    "index.ts": `
      import { twice, pair, keys } from "./m.ts" with { type: "macro" };
      const { o: { p }, o2: { q }, a: [first], a2: [, , last] } = twice();
      const { o: { p: p2 }, o2: whole } = twice();
      const { o: { p: p3 }, o: { q: q3 } } = twice();
      const [{ p: p4 }, { q: q4 }] = pair();
      const { a, [String("ab")]: computed } = keys();
      const { ["a" + "b"]: folded } = keys();
      const { 0: numeric } = keys();
      console.log(JSON.stringify([p, q, first, last, p2, whole, p3, q3, p4, q4, a, computed, folded, numeric]));
    `,
  });
  const run = async (...args: string[]) => {
    await using proc = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // Debug builds print "[macro] call <name>" to stdout first.
    return { lastLine: stdout.trim().split("\n").pop(), stderr, exitCode };
  };
  if (flags) {
    expect(await run("build", "index.ts", "--outfile=out.js", ...flags)).toMatchObject({ stderr: "", exitCode: 0 });
  }
  expect(await run(flags ? "out.js" : "index.ts")).toEqual({
    lastLine: `[1,2,1,3,1,{"p":1,"q":2},1,2,1,2,1,2,2,3]`,
    stderr: "",
    exitCode: 0,
  });
});

// A `const` initialized with a macro result is inlined at each use, so every use shares one AST object.
test("spreading a macro result into JSX doesn't change the other uses of its const", async () => {
  using dir = tempDir("macro-jsx-spread-run", {
    "m.ts": `export function m() {\n  return { a: 1, b: [2] };\n}\n`,
    "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = (type, props) => props;\n`,
    "index.jsx": [
      `import { m } from "./m.ts" with { type: "macro" };`,
      `const x = m();`,
      `const before = x;`,
      `const child = <div {...x}>kid</div>;`,
      `const spread = <div {...x} />;`,
      `console.log(JSON.stringify([before, child, spread, x]));`,
      ``,
    ].join("\n"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "index.jsx"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  // Debug builds print "[macro] call <name>" to stdout before the script's own output.
  expect(stdout.trim().split("\n").pop()).toBe(
    `[{"a":1,"b":[2]},{"a":1,"b":[2],"children":"kid"},{"a":1,"b":[2]},{"a":1,"b":[2]}]`,
  );
  expect(exitCode).toBe(0);
});

// A value returned only by a getter can be collected once the walk moves on, and a later value can reuse its address.
test("inlines every new array, object or promise returned by a macro result's getters", async () => {
  const count = 12;
  using dir = tempDir("macro-getter-made-values", {
    "m.ts": `
      // Each read of target[i] creates a new value. Every third read runs the GC first.
      function lazy(target: object, make: (i: number) => unknown) {
        for (let i = 0; i < ${count}; i++) {
          Object.defineProperty(target, i, {
            enumerable: true,
            get() {
              if (i % 3 === 0) Bun.gc(true);
              return make(i);
            },
          });
        }
        return target;
      }
      export function objects() {
        return lazy({}, i => ({ id: i }));
      }
      export function arrays() {
        return lazy([], i => [i, i + 1]);
      }
      export function promises() {
        return lazy({}, i => Promise.resolve(i));
      }
    `,
    "index.ts": `
      import { objects, arrays, promises } from "./m.ts" with { type: "macro" };
      console.log(JSON.stringify({ objects: objects(), arrays: arrays(), promises: promises() }));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "index.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const indices = Array.from({ length: count }, (_, i) => i);
  // Debug builds print "[macro] call <name>" to stdout before the script's own output.
  expect(JSON.parse(stdout.trim().split("\n").pop()!)).toEqual({
    objects: Object.fromEntries(indices.map(i => [i, { id: i }])),
    arrays: indices.map(i => [i, i + 1]),
    promises: Object.fromEntries(indices.map(i => [i, i])),
  });
  expect(exitCode).toBe(0);
});

// A Response or Blob returned from a macro is inlined by its content type: JSON is parsed into an object
// literal, text becomes a string, anything else becomes a base64 data URL. The type has to be classified
// with its parameters stripped: `Response.json()` and most servers send `application/json;charset=utf-8`.
test("a macro that returns a JSON or text Response or Blob is inlined by its content type", async () => {
  await using server = Bun.serve({ port: 0, fetch: () => Response.json({ from: "server" }) });
  using dir = tempDir("macro-response-content-type", {
    "m.ts": [
      `export function json() {`,
      `  return Response.json({ a: 1, b: [true, null, "x"] });`,
      `}`,
      `export function jsonHeader() {`,
      `  return new Response('{"b":2}', { headers: { "content-type": "application/json" } });`,
      `}`,
      `export function fetched() {`,
      `  return fetch(process.env.MACRO_TEST_URL!);`,
      `}`,
      `export function text() {`,
      `  return new Response("hello", { headers: { "content-type": "text/plain; charset=utf-8" } });`,
      `}`,
      `export function blobJson() {`,
      `  return new Blob(['{"c":3}'], { type: "application/json; charset=utf-8" });`,
      `}`,
      `export function binary() {`,
      `  return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/octet-stream" } });`,
      `}`,
    ].join("\n"),
    "index.ts": [
      `import { json, jsonHeader, fetched, text, blobJson, binary } from "./m.ts" with { type: "macro" };`,
      `console.log(JSON.stringify([json(), jsonHeader(), fetched(), text(), blobJson(), binary()]));`,
      ``,
    ].join("\n"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "index.ts"],
    env: { ...bunEnv, MACRO_TEST_URL: server.url.href },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // Debug builds print "[macro] call <name>" to stdout before the script's own output.
  expect({ lastLine: stdout.trim().split("\n").pop(), stderr }).toEqual({
    lastLine: JSON.stringify([
      { a: 1, b: [true, null, "x"] },
      { b: 2 },
      { from: "server" },
      "hello",
      { c: 3 },
      "data:application/octet-stream;base64,AQID",
    ]),
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

test.concurrent("the JSON of a Blob or Response is still inlined after a later macro collects it", async () => {
  const result = await run({
    "m.ts": `
      const json = (letter: string) => JSON.stringify({ text: Buffer.alloc(4096, letter).toString() });
      export const blob = (letter: string) => new Blob([json(letter)], { type: "application/json" });
      export const response = (letter: string) =>
        new Response(json(letter), { headers: { "content-type": "application/json" } });
      const kept: Blob[] = [];
      export function collect() {
        Bun.gc(true);
        // These take the memory that was freed.
        for (let i = 0; i < 64; i++) kept.push(blob("Z"));
        return 0;
      }
    `,
    "index.ts": `
      import { blob, response, collect } from "./m.ts" with { type: "macro" };
      const values = [blob("a"), response("b"), blob("c"), response("d"), blob("e"), response("f")];
      collect();
      console.log(values.map(({ text }) => text.length + [...new Set(text)].join("")).join());
    `,
  });
  expect(result).toEqual({ lines: ["4096a,4096b,4096c,4096d,4096e,4096f"], stderr: "", exitCode: 0 });
});

test.concurrent("a string in the JSON of a Response is folded by its code units", async () => {
  const result = await run({
    "m.ts": `export const parts = () => Response.json({ e: "éa", lead: "\\ud83d", trail: "\\ude00" });`,
    "index.ts": `
      import { parts } from "./m.ts" with { type: "macro" };
      const { e, lead, trail } = parts();
      console.log((e + "!").length, e.charCodeAt(2), lead + trail === "😀");
    `,
  });
  expect(result).toEqual({ lines: ["3 NaN true"], stderr: "", exitCode: 0 });
});

test.concurrent("a macro gets the string that the program has", async () => {
  const result = await run({
    "m.ts": `
      const json = Buffer.from('{"cut":"a\\xE2\\x82b","end":"\\xE2\\x82","rest":"\\xAC","empty":""}', "latin1");
      export const parts = () => new Blob([json], { type: "application/json" });
      export const units = text => escape(text);
    `,
    "index.ts": `
      import { parts, units } from "./m.ts" with { type: "macro" };
      const { cut, end, rest, empty } = parts();
      console.log(units(cut), escape(cut));
      console.log(units(end + rest), escape(end + rest));
      console.log(units(empty + cut), units(empty + "x"), units(empty + empty) === "");
    `,
  });
  expect(result).toEqual({
    lines: ["a%uFFFDb a%uFFFDb", "%uFFFD%uFFFD %uFFFD%uFFFD", "a%uFFFDb x true"],
    stderr: "",
    exitCode: 0,
  });
});

// Both parse an empty JSON document. A Worker parses the defines again.
test.concurrent("a macro that returns an empty JSON Blob doesn't change what an empty --define is", async () => {
  using dir = tempDir("macro-empty-json", {
    "m.ts": `export const empty = () => new Blob([], { type: "application/json" });`,
    "worker.ts": `const object = EMPTY;\nobject.key = 1;\nconsole.log(object.key, object === object);`,
    "index.ts": `
      import { empty } from "./m.ts" with { type: "macro" };
      console.log(JSON.stringify(empty()));
      new Worker("./worker.ts");
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--define", "EMPTY=", "index.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ lastLines: stdout.trim().split("\n").slice(-2), stderr, exitCode }).toEqual({
    lastLines: ["{}", "1 true"],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("the JSON that a macro returns is mapped to the call", async () => {
  const lines = [
    `import { json } from "./m.ts" with { type: "macro" };`,
    `console.log(json());`,
    `console.log("end");`,
  ];
  using dir = tempDir("macro-json-source-map", {
    "m.ts": `export const json = () => Response.json({ first: [1, { second: "value" }], third: null });`,
    "index.ts": lines.join("\n") + "\n",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "index.ts", "--sourcemap=external", "--outdir=out"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "inherit",
  });
  expect(await proc.exited).toBe(0);
  const code = await Bun.file(path.join(String(dir), "out", "index.js")).text();
  const map = new SourceMap(await Bun.file(path.join(String(dir), "out", "index.js.map")).json());
  const positions = ["first", "1", "second", "value", "third", "null"].map(word => {
    const before = code.slice(0, code.indexOf(word)).split("\n");
    const { originalLine, originalColumn } = map.findEntry(before.length - 1, before.at(-1)!.length) as SourceMapping;
    return [originalLine, originalColumn];
  });
  expect(positions).toEqual(Array(6).fill([1, lines[1].indexOf("json")]));
});

test.concurrent("a macro can return JSON that is longer than a file whose last line is not ASCII", async () => {
  using dir = tempDir("macro-json-longer-than-file", {
    "m.ts": `export const json = () => Response.json(Array.from({ length: 200 }, (_, i) => i));`,
    "index.ts": `import { json } from "./m.ts" with { type: "macro" };\nconsole.log(json().at(-1), "é");`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.ts"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toEndWith("199 é\n");
  expect(exitCode).toBe(0);
});

// The classification follows the MIME essence, not the category table the runtime uses for blob types:
// any `+json` suffix or `/json` subtype is JSON, and the JavaScript and XML `application/*` types are text.
// The data URL keeps the raw content type, parameters included.
test("a Response or Blob returned from a macro is classified by its MIME essence", async () => {
  const json = '{"a":1}';
  const cases: [type: string, body: string, expected: unknown][] = [
    ["application/json", json, { a: 1 }],
    ["application/json; charset=utf-8", json, { a: 1 }],
    ["application/vnd.api+json", json, { a: 1 }],
    ["application/ld+json", json, { a: 1 }],
    ["application/ld+json; charset=utf-8", json, { a: 1 }],
    ["application/manifest+json", json, { a: 1 }],
    ["application/geo+json", json, { a: 1 }],
    ["text/json", json, { a: 1 }],
    ["application/javascript", "1+1", "1+1"],
    ["application/javascript; charset=utf-8", "1+1", "1+1"],
    ["application/x-javascript", "1+1", "1+1"],
    ["application/ecmascript", "1+1", "1+1"],
    ["application/xml", "<a/>", "<a/>"],
    ["text/plain", "hi", "hi"],
    ["text/html", "<b>hi</b>", "<b>hi</b>"],
    ["text/javascript", "1+1", "1+1"],
    ["text/xml", "<a/>", "<a/>"],
    ["image/png", "png", "data:image/png;base64,cG5n"],
    ["application/octet-stream", "bin", "data:application/octet-stream;base64,Ymlu"],
    ["application/wasm", "wasm", "data:application/wasm;base64,d2FzbQ=="],
    ["application/x-ndjson", '{"a":1}\n{"a":2}\n', "data:application/x-ndjson;base64,eyJhIjoxfQp7ImEiOjJ9Cg=="],
  ];
  using dir = tempDir("macro-mime-essence", {
    "m.ts": [
      `export function resp(type: string, body: string) {`,
      `  return new Response(body, { headers: { "content-type": type } });`,
      `}`,
      `export function blob(type: string, body: string) {`,
      `  return new Blob([body], { type });`,
      `}`,
    ].join("\n"),
    "index.ts": [
      `import { resp, blob } from "./m.ts" with { type: "macro" };`,
      `console.log(JSON.stringify([`,
      ...cases.map(([type, body]) => `  resp(${JSON.stringify(type)}, ${JSON.stringify(body)}),`),
      ...cases.map(([type, body]) => `  blob(${JSON.stringify(type)}, ${JSON.stringify(body)}),`),
      `]));`,
      ``,
    ].join("\n"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run", "index.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const expected = cases.map(([, , expected]) => expected);
  // Debug builds print "[macro] call <name>" to stdout before the script's own output.
  expect({ lastLine: stdout.trim().split("\n").pop(), stderr }).toEqual({
    lastLine: JSON.stringify([...expected, ...expected]),
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

describe.concurrent("the thread that runs macros", () => {
  const callers = {
    "the entry point": `
      import { m } from "./m.ts" with { type: "macro" };
      console.log(m());`,
    "import()": `console.log((await import("./page.ts")).result);`,
    "import() with a plugin": `
      Bun.plugin({ name: "unused", setup(build) { build.onLoad({ filter: /unused/ }, () => {}); } });
      console.log((await import("./page.ts")).result);`,
    "require()": `console.log(require("./page.ts").result);`,
    "require() in a Worker": `
      if (Bun.isMainThread) new Worker(import.meta.path);
      else console.log(require("./page.ts").result);`,
    "transformSync()": `console.log(new Bun.Transpiler().transformSync(page).split('"')[1]);`,
    "transform()": `console.log((await new Bun.Transpiler().transform(page)).split('"')[1]);`,
    "Bun.build()": `
      const { outputs } = await Bun.build({ entrypoints: ["./page.ts"] });
      console.log((await outputs[0].text()).split('"')[1]);`,
  };
  const page = `import { m } from './m.ts' with { type: 'macro' };\nexport const result = m();\n`;

  test.each(Object.entries(callers))("has its own globals for %s", async (_, caller) => {
    const { lines, stderr, exitCode } = await run({
      "bunfig.toml": `preload = ["./preload.ts"]`,
      "preload.ts": `globalThis.fromProgram = 1;`,
      "m.ts": `export async function m() {\n  await Bun.sleep(1);\n  return typeof globalThis.fromProgram;\n}\n`,
      "page.ts": page,
      "index.ts": `const page = ${JSON.stringify(page)};\nglobalThis.fromProgram = 1;\n${caller}`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["undefined"], stderr: "", exitCode: 0 });
  });

  test("is the same for every caller", async () => {
    const { "the entry point": _, "require() in a Worker": __, ...inOrder } = callers;
    const { lines, stderr, exitCode } = await run({
      "m.ts": `let calls = 0;\nexport const m = () => String(++calls);\n`,
      "page.ts": page,
      "index.ts": [
        `const page = ${JSON.stringify(page)};`,
        ...Object.values(inOrder).map(caller => `{ ${caller} }\ndelete require.cache[require.resolve("./page.ts")];`),
      ].join("\n"),
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["1", "2", "3", "4", "5", "6"], stderr: "", exitCode: 0 });
  });

  test("require() gets the result of an async macro", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export const m = () => Bun.sleep(50).then(() => "macro");`,
      "page.ts": page,
      "index.ts": `console.log(require("./page.ts").result);`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["macro"], stderr: "", exitCode: 0 });
  });

  test("leaves the program running during import()", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export const m = async url => (await fetch(url)).status;`,
      "index.ts": `
        Bun.plugin({ name: "unused", setup(build) { build.onLoad({ filter: /unused/ }, () => {}); } });
        using server = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 204 }) });
        await Bun.write("page.ts", \`import { m } from "./m.ts" with { type: "macro" }; export default m("\${server.url}");\`);
        console.log((await import("./page.ts")).default);`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["204"], stderr: "", exitCode: 0 });
  });

  test("runs a macro while another one awaits", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `
        const { promise, resolve } = Promise.withResolvers();
        let calls = 0;
        export function m() {
          if (++calls === 2) resolve("both");
          return promise;
        }`,
      "a.ts": page,
      "b.ts": page,
      "index.ts": `const a = import("./a.ts");\nconsole.log(require("./b.ts").result, (await a).result);`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["both both"], stderr: "", exitCode: 0 });
  });

  test.each([
    ["import()", `(await import(path)).result`],
    ["transform()", `(await new Bun.Transpiler().transform(page)).split('"')[1]`],
    ["Bun.build()", `(await (await build).outputs[i].text()).split('"')[1]`],
  ])(
    "finishes the file reads of macros while every thread that parses waits for one, with %s",
    async (name, result) => {
      const paths = ["./a.ts", "./b.ts", "./c.ts", "./d.ts"];
      const { lines, stderr, exitCode } = await run(
        {
          // The read starts once both threads of the pool are in a call.
          "m.ts": `
          const { promise, resolve } = Promise.withResolvers();
          let calls = 0;
          export async function m() {
            if (++calls === 2) resolve();
            await promise;
            const transformed = await new Bun.Transpiler().transform("read");
            return (await Bun.file(import.meta.dir + "/text.txt").text()) + transformed.length;
          }`,
          "text.txt": "text",
          ...Object.fromEntries(paths.map(path => [path, page])),
          "index.ts": `
          const page = ${JSON.stringify(page)};
          const paths = ${JSON.stringify(paths)};
          const build = ${name === "Bun.build()"} && Bun.build({ entrypoints: paths });
          console.log((await Promise.all(paths.map(async (path, i) => ${result}))).join());`,
        },
        { UV_THREADPOOL_SIZE: "2" },
      );
      expect({ lines, stderr, exitCode }).toEqual({ lines: ["text6,text6,text6,text6"], stderr: "", exitCode: 0 });
    },
  );

  test.each([
    ["imports a file", `import text from "./text.ts";\npostMessage(text);`],
    [
      "calls transform()",
      `postMessage((await new Bun.Transpiler().transform("export default 'text'")).split('"')[1]);`,
    ],
    ["starts a Worker", `new Worker(import.meta.dir + "/inner.ts").onmessage = event => postMessage(event.data);`],
  ])("finishes a Worker of a macro that %s while every thread that parses waits for the macro", async (_, worker) => {
    const { lines, stderr, exitCode } = await run(
      {
        // The Workers start once both threads of the pool are in a call.
        "m.ts": `
          const { promise, resolve } = Promise.withResolvers();
          let calls = 0;
          export async function m() {
            if (++calls === 2) resolve();
            await promise;
            const worker = new Worker(import.meta.dir + "/worker.ts");
            return await new Promise((resolve, reject) => {
              worker.onmessage = event => resolve(event.data);
              worker.onerror = reject;
            });
          }`,
        "worker.ts": worker,
        "inner.ts": `import text from "./text.ts";\npostMessage(text);`,
        "text.ts": `export default "text";`,
        "a.ts": page,
        "b.ts": page,
        "index.ts": `console.log((await Promise.all([import("./a.ts"), import("./b.ts")])).map(it => it.result).join());`,
      },
      { UV_THREADPOOL_SIZE: "2" },
    );
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["text,text"], stderr: "", exitCode: 0 });
  });

  test("finishes the file reads of macros while every transform() of another macro waits for one", async () => {
    const { lines, stderr, exitCode } = await run(
      {
        // The reads start once both calls of transform() are in a call.
        "m.ts": `
          const { promise, resolve } = Promise.withResolvers();
          let calls = 0;
          export async function m() {
            if (++calls === 2) resolve();
            await promise;
            return await Bun.file(import.meta.dir + "/text.txt").text();
          }
          export async function outer(page) {
            const transformed = await Promise.all([page, page].map(it => new Bun.Transpiler().transform(it)));
            return transformed.map(it => it.split('"')[1]).join();
          }`,
        "text.txt": "text",
        "index.ts": `import { outer } from "./m.ts" with { type: "macro" };\nconsole.log(outer(${JSON.stringify(page)}));`,
      },
      { UV_THREADPOOL_SIZE: "2" },
    );
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["text,text"], stderr: "", exitCode: 0 });
  });

  test("does not keep the process alive", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export function m() {\n  setInterval(() => {}, 1);\n  return "macro";\n}\n`,
      "index.ts": callers["the entry point"],
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["macro"], stderr: "", exitCode: 0 });
  });

  test("goes on after an uncaught error", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `
        export function m() {
          setTimeout(() => { throw new Error("uncaught in the macro"); });
          return Bun.sleep(5).then(() => Bun.file(import.meta.path).exists());
        }`,
      "index.ts": callers["the entry point"],
    });
    expect(stderr).toContain("error: uncaught in the macro");
    expect({ lines, exitCode }).toEqual({ lines: ["true"], exitCode: 0 });
  });

  test("awaits the promises inside of a value in order", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `
        export function m() {
          const later = value => Bun.sleep(1).then(() => (Bun.gc(true), value));
          const shared = later({ a: later([1, later(2), 3]) });
          return { first: shared, get second() { return later(new Response("text", { headers: { "content-type": "text/plain" } })); }, third: [shared] };
        }`,
      "index.ts": `import { m } from "./m.ts" with { type: "macro" };\nconsole.log(JSON.stringify(m()));`,
    });
    const shared = { a: [1, 2, 3] };
    expect({ lines, stderr, exitCode }).toEqual({
      lines: [JSON.stringify({ first: shared, second: "text", third: [shared] })],
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(["function", "async function"])("runs what a %s has queued before the caller goes on", async kind => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `
        process.nextTick(() => {});
        export ${kind} m() {
          // A caller that goes on too early prints first.
          queueMicrotask(() => (Bun.sleepSync(100), console.log("microtask")));
          process.nextTick(() => console.log("tick"));
          return typeof globalThis.fromProgram;
        }`,
      "a.ts": page,
      "b.ts": page,
      "index.ts": `globalThis.fromProgram = 1;\nconsole.log(require("./a.ts").result);\nconsole.log(require("./b.ts").result);`,
    });
    const call = ["tick", "microtask", "undefined"];
    expect({ lines, stderr, exitCode }).toEqual({ lines: [...call, ...call], stderr: "", exitCode: 0 });
  });

  test("answers a call before it runs the next one", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `
        import { existsSync } from "node:fs";
        let calls = 0;
        export function m() {
          // Nothing tells that the other calls are queued.
          if (++calls === 2) Bun.sleepSync(200);
          if (calls === 4) for (let i = 0; i < 300 && !existsSync("answered-3"); i++) Bun.sleepSync(10);
          return calls + (existsSync("answered-3") ? " after 3" : "");
        }`,
      "index.ts": `
        const call = async () => {
          const result = (await new Bun.Transpiler().transform(${JSON.stringify(page)})).split('"')[1];
          require("node:fs").writeFileSync("answered-" + result, "");
          return result;
        };
        await call();
        console.log((await Promise.all([call(), call(), call()])).sort().join());`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["2,3,4 after 3"], stderr: "", exitCode: 0 });
  });

  test("exits while other calls are queued", async () => {
    const names = Array.from({ length: 8 }, (_, i) => `page${i}.ts`);
    const { lines, stderr, exitCode } = await run(
      {
        "m.ts": `
          let calls = 0;
          export function m() {
            console.log(++calls);
            // Nothing tells that the other calls are queued.
            if (calls === 2) Bun.sleepSync(100), process.exit(3);
          }`,
        ...Object.fromEntries(names.map(name => [name, page])),
        "index.ts": `require("./page0.ts");\nawait Bun.build({ entrypoints: ${JSON.stringify(names)} });`,
      },
      { BUN_DESTRUCT_VM_ON_EXIT: "1" },
    );
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["1", "2"], stderr: "", exitCode: 3 });
  });

  test("has its own plugins", async () => {
    const plugin = (text: string) =>
      `Bun.plugin({ name: "foo", setup(build) { build.onLoad({ filter: /\\.foo$/ }, () => ({ exports: { default: "${text}" }, loader: "object" })); } });`;
    const { lines, stderr, exitCode } = await run({
      "a.foo": "",
      "m.ts": `${plugin("of the macro")}\nexport const m = async () => (await import("./a.foo")).default;`,
      "page.ts": page,
      "index.ts": `${plugin("of the program")}\nconsole.log(require("./page.ts").result, require("./a.foo").default);`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["of the macro of the program"], stderr: "", exitCode: 0 });
  });

  test.each(["transformSync()", "transform()", "Bun.build()"] as const)(
    "has the options of the process when %s starts it",
    async caller => {
      const { lines, stderr, exitCode } = await run({
        "bunfig.toml": `env = false\n[define]\nDEFINED = '"defined"'`,
        ".env": "FROM_FILE=loaded",
        "m.ts": `export const m = () => DEFINED + " " + process.env.FROM_FILE;`,
        "page.ts": page,
        "index.ts": `const page = ${JSON.stringify(page)};\n${callers[caller]}`,
      });
      expect({ lines, stderr, exitCode }).toEqual({ lines: ["defined undefined"], stderr: "", exitCode: 0 });
    },
  );

  test.each(["build page.ts", "build --app ./prints.ts", "test ./prints.ts", "lint page.ts"])(
    "has the options of bun %s",
    async command => {
      const { lines, stderr, exitCode } = await run({
        "bunfig.toml": `[define]\nDEFINED = '"defined"'`,
        "m.ts": `export const m = () => "a " + typeof DEFINED;`,
        "page.ts": page,
        "prints.ts": `import { result } from "./page.ts";\nconsole.log(result);`,
        "eslint.config.js": `
          import plugin from "./plugin.js";
          export default [{ files: ["page.ts"], plugins: { plugin }, rules: { "plugin/rule": "error" } }];`,
        "plugin.js": `
          import { result as message } from "./page.ts";
          const create = context => ({ Program: node => context.report({ node, message }) });
          export default { rules: { rule: { create } } };`,
        "index.ts": `
          const { stdout } = Bun.spawnSync([process.execPath, ...${JSON.stringify(command.split(" "))}]);
          console.log(stdout.includes("a string"));`,
      });
      expect({ lines, stderr, exitCode }).toEqual({ lines: ["true"], stderr: "", exitCode: 0 });
    },
  );

  test("loads the plugins of [serve.static] in a compiled executable", async () => {
    const { lines, stderr, exitCode } = await run({
      "bunfig.toml": `[serve.static]\nplugins = ["./plugin.ts"]`,
      "plugin.ts": `export default { name: "plugin", setup: () => void (globalThis.isSetUp = true) };`,
      "index.html": `<p></p>`,
      "m.ts": `
        import html from "./index.html";
        export async function m() {
          using server = Bun.serve({ port: 0, development: false, routes: { "/": html } });
          await fetch(server.url, { method: "HEAD" });
          return String(globalThis.isSetUp);
        }`,
      "page.ts": page,
      "program.ts": `console.log((await import(process.cwd() + "/page.ts")).result);`,
      "index.ts": `
        const { outputs } = await Bun.build({ entrypoints: ["./program.ts"], compile: { outfile: "./program" } });
        Bun.spawnSync([outputs[0].path], { stdio: ["ignore", "inherit", "inherit"] });`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["true"], stderr: "", exitCode: 0 });
  });

  test("does not have the options of Bun.build()", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export const m = () => typeof DEFINED;`,
      "page.ts": page,
      "index.ts": `
        const { outputs } = await Bun.build({ entrypoints: ["./page.ts"], define: { DEFINED: "1" } });
        console.log((await outputs[0].text()).split('"')[1]);`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["undefined"], stderr: "", exitCode: 0 });
  });

  test("resolves and loads files like the program", async () => {
    const { lines, stderr, exitCode } = await run(
      {
        "vendor/dep/index.ts": `export default "from NODE_PATH";`,
        "file.unknown": "not a script",
        "m.ts": `import dep from "dep";\nimport file from "./file.unknown";\nexport const m = () => dep + " " + typeof file;`,
        "index.ts": callers["the entry point"],
      },
      { NODE_PATH: "vendor" },
    );
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["from NODE_PATH string"], stderr: "", exitCode: 0 });
  });

  test("rejects promises that are fulfilled with each other", async () => {
    const { stderr, exitCode } = await run({
      "m.ts": `
        export function m() {
          const [a, b] = [Promise.withResolvers(), Promise.withResolvers()];
          a.promise.then = b.promise.then = undefined;
          a.resolve(b.promise);
          b.resolve(a.promise);
          return a.promise;
        }`,
      "index.ts": callers["the entry point"],
    });
    expect(stderr).toContain("error: The value returned by this macro is nested too deeply");
    expect(exitCode).toBe(1);
  });

  test("gets a copy of the context of transformSync()", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export const m = context => context.name + ++context.calls;`,
      "index.ts": `
        const transpiler = new Bun.Transpiler();
        const code = 'import { m } from "./m.ts" with { type: "macro" }; f(m(), m());';
        const context = { name: "call", calls: 0 };
        console.log(transpiler.transformSync(code, context).trim(), context.calls);
        try {
          transpiler.transformSync(code, { greet() {} });
        } catch (error) {
          console.log(error.name);
        }`,
    });
    expect({ lines, stderr, exitCode }).toEqual({
      lines: [`f("call1", "call1"); 0`, "DataCloneError"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("gets the Blobs in the context of transformSync()", async () => {
    const { lines, stderr, exitCode } = await run({
      "file.txt": "file",
      "m.ts": `export const m = async context => (await context.blob.text()) + " " + (await context.file.text());`,
      "index.ts": `
        const code = 'import { m } from "./m.ts" with { type: "macro" }; f(m());';
        console.log(new Bun.Transpiler().transformSync(code, { blob: new Blob(["blob"]), file: Bun.file("file.txt") }).trim());`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: [`f("blob file");`], stderr: "", exitCode: 0 });
  });

  test.each([`new Error("returned")`, `[new Error("returned")]`])("fails a macro that returns %s", async value => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export const m = () => ${value};`,
      "index.ts": `import { m } from "./m.ts" with { type: "macro" };\nexport const unused = () => m();\nconsole.log("ran");`,
    });
    expect(stderr.match(/error: returned/g)).toEqual(["error: returned"]);
    expect({ stdout: lines.join(""), exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });

  test.each([
    `throw new Error("thrown");`,
    `return Bun.sleep(1).then(() => ({ get a() { throw new Error("thrown"); } }));`,
  ])("prints what a macro throws: %s", async body => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export function m() {\n  ${body}\n}\n`,
      "index.ts": `import { m } from "./m.ts" with { type: "macro" };\nconsole.log(m());`,
    });
    expect(stderr.match(/^error: .*/gm)).toEqual(["error: thrown", "error: This macro threw an exception"]);
    expect({ stdout: lines.join(""), exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });

  test("leaves the IPC channel to the program", async () => {
    const { lines, stderr, exitCode } = await run({
      "m.ts": `export function m() {\n  process.disconnect?.();\n  return process.connected;\n}\n`,
      "child.ts": `
        import { m } from "./m.ts" with { type: "macro" };
        process.send([m(), process.connected]);`,
      "index.ts": `
        const child = Bun.spawn({ cmd: [process.execPath, "child.ts"], stdout: "ignore", ipc: message => console.log(JSON.stringify(message)) });
        process.exitCode = await child.exited;`,
    });
    expect({ lines, stderr, exitCode }).toEqual({ lines: ["[false,true]"], stderr: "", exitCode: 0 });
  });

  test("runs the macros of code that a macro passes to transform(), but not to transformSync()", async () => {
    const { lines, stderr, exitCode } = await run({
      "inner.ts": `export const inner = () => "inner";`,
      "m.ts": `
        export async function m() {
          const transpiler = new Bun.Transpiler();
          const code = 'import { inner } from "./inner.ts" with { type: "macro" }; f(inner());';
          try {
            transpiler.transformSync(code);
          } catch (error) {
            console.log(error.message);
          }
          return (await transpiler.transform(code)).trim();
        }`,
      "index.ts": callers["the entry point"],
    });
    expect({ lines, stderr, exitCode }).toEqual({
      lines: [
        `A macro cannot synchronously transpile code that calls a macro: use "await transpiler.transform()"`,
        `f("inner");`,
      ],
      stderr: "",
      exitCode: 0,
    });
  });

  test("reports a macro that fails to load every time it is called", async () => {
    const { lines, exitCode } = await run({
      "m.ts": `throw new Error("thrown at load");\nexport const m = () => 1;`,
      "a.ts": page,
      "b.ts": page,
      "index.ts": `
        for (const file of ["./a.ts", "./b.ts"]) {
          try {
            require(file);
          } catch (error) {
            console.log(error.message);
          }
        }`,
    });
    expect({ lines, exitCode }).toEqual({ lines: Array(2).fill("The macro failed: MacroLoadError"), exitCode: 0 });
  });
});

test("a macro in a module transpiled off the main thread sees --define", async () => {
  using dir = tempDir("macro-off-thread-define", {
    "m.ts": `export function mode() {\n  return process.env.MODE ?? "none";\n}\n`,
    "lib.ts": `import { mode } from "./m.ts" with { type: "macro" };\nexport const x = mode();\n`,
    "index.ts": `import { x } from "./lib.ts";\nconsole.log(x);\n`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--define", 'process.env.MODE:"prod"', "index.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ lastLine: stdout.trim().split("\n").pop(), stderr }).toEqual({ lastLine: "prod", stderr: "" });
  expect(exitCode).toBe(0);
});

describe("--no-macros", () => {
  const files = {
    "macro.ts": `
      import { writeFileSync } from "node:fs";
      export function f() {
        writeFileSync("MACRO_RAN", "macro executed");
        return "INLINED_RESULT";
      }
    `,
    "entry.ts": `
      import { f } from "./macro.ts" with { type: "macro" };
      console.log(f());
    `,
  };

  test("bun build --no-macros refuses to run macros", async () => {
    using dir = tempDir("bundler-no-macros-cli", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--no-macros", "./entry.ts", "--outdir", "dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({
      stderr: expect.stringContaining("Macros are disabled"),
      exitCode: 1,
    });
    expect(existsSync(path.join(String(dir), "MACRO_RAN"))).toBe(false);
    expect(existsSync(path.join(String(dir), "dist", "entry.js"))).toBe(false);
  });

  test("Bun.build({ macros: false }) refuses to run macros", async () => {
    using dir = tempDir("bundler-no-macros-api", {
      ...files,
      "build.ts": `
        const result = await Bun.build({
          entrypoints: ["./entry.ts"],
          outdir: "./dist",
          macros: false,
          throw: false,
        });
        console.log(JSON.stringify({
          success: result.success,
          logs: result.logs.map(l => l.message),
        }));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run", "build.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const parsed = JSON.parse(stdout.trim().split("\n").pop()!);
    expect({ parsed, stderr, exitCode }).toMatchObject({
      parsed: {
        success: false,
        logs: expect.arrayContaining([expect.stringContaining("Macros are disabled")]),
      },
      exitCode: 0,
    });
    expect(existsSync(path.join(String(dir), "MACRO_RAN"))).toBe(false);
  });

  test.concurrent("bun --no-macros rejects the import() of a file that calls a macro", async () => {
    using dir = tempDir("runtime-no-macros", {
      ...files,
      "index.ts": `await import("./entry.ts").catch(error => console.log(error.message));`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--no-macros", "index.ts"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "Macros are disabled\n", stderr: "", exitCode: 0 });
    expect(existsSync(path.join(String(dir), "MACRO_RAN"))).toBe(false);
  });

  test("bun build without --no-macros still runs macros", async () => {
    using dir = tempDir("bundler-macros-enabled", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "./entry.ts", "--outdir", "dist"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({ exitCode: 0 });
    const out = await Bun.file(path.join(String(dir), "dist", "entry.js")).text();
    expect(out).toContain("INLINED_RESULT");
    expect(existsSync(path.join(String(dir), "MACRO_RAN"))).toBe(true);
  });
});

describe("macros in data: URL modules", () => {
  const macroSource = `
    import { writeFileSync } from "node:fs";
    export function f() {
      writeFileSync("MACRO_RAN", "macro executed");
      return "INLINED_RESULT";
    }
  `;
  const callerSource = (dir: string) =>
    `import { f } from ${JSON.stringify(path.join(dir, "macro.ts"))} with { type: "macro" }; console.log(f(), f\`\`);`;
  const toDataUrl = (code: string) => "data:text/javascript;base64," + Buffer.from(code).toString("base64");

  describe.each([
    ["direct import", (dir: string) => toDataUrl(callerSource(dir))],
    ["nested data: URL", (dir: string) => toDataUrl(`import ${JSON.stringify(toDataUrl(callerSource(dir)))};`)],
  ])("%s", (_, getSpecifier) => {
    test.concurrent.each([
      ["bun build", ["build", "./entry.ts", "--outdir", "dist"]],
      ["bun run", ["run", "./entry.ts"]],
    ])("%s errors", async (_, args) => {
      using dir = tempDir("macro-data-url", { "macro.ts": macroSource });
      await Bun.write(path.join(String(dir), "entry.ts"), `import ${JSON.stringify(getSpecifier(String(dir)))};\n`);
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr.split('error: Macros cannot be run from a "data:" URL module.').length - 1).toBe(2);
      expect(existsSync(path.join(String(dir), "MACRO_RAN"))).toBe(false);
      expect(exitCode).toBe(1);
    });
  });
});

describe("macros in dependency paths", () => {
  const isCaseInsensitive = existsSync(import.meta.path.toUpperCase());
  const macroFiles = (folder: string) => ({
    [`${folder}/caller.js`]: `import { f } from "./macro.js" with { type: "macro" };\nexport const value = f();\n`,
    [`${folder}/macro.js`]: `import { writeFileSync } from "node:fs";\nexport function f() {\n  writeFileSync("MACRO_RAN", "");\n  return "INLINED";\n}\n`,
  });
  async function runBuild(dir: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "./entry.js", "--target=browser", "--outdir=dist"],
      env: bunEnv,
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stderr, exitCode, ran: existsSync(path.join(dir, "MACRO_RAN")) };
  }
  const refused = {
    stderr: expect.stringContaining("macros cannot be run from node_modules"),
    exitCode: 1,
    ran: false,
  };
  const allowed = { stderr: "", exitCode: 0, ran: true };

  test.concurrent.each([
    "Node_Modules/dep",
    "NODE_MODULES/@scope/dep",
    "cache/dep@1.0.0@@@1",
    "cache/@scope/dep@1.0.0@@@1/lib",
    "cache/dep@1.0.0@@registry.example.com@@@1",
    "cache/dep@1.0.0@@@1_patch_hash=0123456789abcdef",
    "cache/@G@0123456789abcdef0123456789abcdef01234567",
    "cache/@GH@owner-dep-0123456@@@1",
    "cache/@T@0123456789abcdef@@@1",
  ])("errors in %s", async folder => {
    using dir = tempDir("macro-dependency", {
      "entry.js": `import "dep";\n`,
      "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      "node_modules/dep/index.js": `try { require("../../${folder}/caller.js") } catch {}\n`,
      ...macroFiles(folder),
    });
    expect(await runBuild(String(dir))).toEqual(refused);
  });

  test.concurrent.skipIf(!isCaseInsensitive)("errors for a path with different case", async () => {
    using dir = tempDir("macro-dependency-case", {
      "entry.js": `import "dep";\n`,
      "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      "node_modules/dep/index.js": `import "../../Node_Modules/dep/caller.js";\n`,
      ...macroFiles("node_modules/dep"),
    });
    expect(await runBuild(String(dir))).toEqual(refused);
  });

  test.concurrent.each(["src", "node_modules_old", "my-node_modules/x", "a@@b"])("allowed in %s", async folder => {
    using dir = tempDir("macro-project", { "entry.js": `import "./${folder}/caller.js";\n`, ...macroFiles(folder) });
    expect(await runBuild(String(dir))).toEqual(allowed);
  });

  test.concurrent("allowed in linked packages", async () => {
    using dir = tempDir("macro-linked", {
      "entry.js": `import "dep";\n`,
      "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0" }),
      "node_modules/dep/index.js": `import "linked";\n`,
      ...macroFiles("packages/linked"),
      "packages/linked/package.json": JSON.stringify({ name: "linked", version: "1.0.0", main: "caller.js" }),
    });
    symlinkSync(path.join(String(dir), "packages/linked"), path.join(String(dir), "node_modules/linked"), "junction");
    expect(await runBuild(String(dir))).toEqual(allowed);
  });
});

test("bun build of a macro call next to a property read of the same import", async () => {
  using dir = tempDir("bundler-macro-property-read", {
    "macro.ts": `export function m() {\n  return 42;\n}\n`,
    "entry.ts": `import { m } from "./macro.ts" with { type: "macro" };\nconsole.log(m.name, m());\n`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "./entry.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toContain("console.log(m.name, 42);");
  expect(exitCode).toBe(0);
});

test("bun build reports a macro result that is nested too deeply", async () => {
  using dir = tempDir("bundler-macro-deep-result", {
    "macro.ts": `export function m() {\n  let list = null;\n  for (let i = 0; i < 100000; i++) list = { i, next: list };\n  return list;\n}\n`,
    "entry.ts": `import { m } from "./macro.ts" with { type: "macro" };\nexport const list = m();\n`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "build", "./entry.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("error: The value returned by this macro is nested too deeply");
  expect(exitCode).toBe(1);
});

// The first macro call creates the macro VM, which loads the cwd's `.env` files.
describe("macro VM env loader", () => {
  const macroModules = 8;
  const files: Record<string, string> = {
    ".env": Array.from({ length: 5000 }, (_, i) => `VAR_${i}=value_number_${i}`).join("\n") + "\n",
    "macro.ts": `export function value(name: string) {\n  return name;\n}\n`,
    "entry.ts":
      Array.from({ length: macroModules }, (_, i) => `import m${i} from "./m${i}.ts";`).join("\n") +
      `\nconsole.log(${Array.from({ length: macroModules }, (_, i) => `m${i}`).join(", ")});\n`,
  };
  for (let i = 0; i < macroModules; i++) {
    files[`m${i}.ts`] = `import { value } from "./macro.ts" with { type: "macro" };\nexport default value("m${i}");\n`;
  }

  test("bun build doesn't crash with several macro modules and a .env", async () => {
    using dir = tempDir("macro-env-loader-race", files);
    const builds = 4;
    const results = await Promise.all(
      Array.from({ length: builds }, async (_, i) => {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "build", "./entry.ts", "--target=bun", "--outdir", `out${i}`],
          env: { ...bunEnv, UV_THREADPOOL_SIZE: "8" },
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { stderr, exitCode };
      }),
    );
    expect(results).toEqual(results.map(() => ({ stderr: "", exitCode: 0 })));
    for (let i = 0; i < builds; i++) {
      const out = await Bun.file(path.join(String(dir), `out${i}`, "entry.js")).text();
      for (let m = 0; m < macroModules; m++) {
        expect(out).toContain(`var m${m}_default = "m${m}";`);
      }
    }
  }, 60_000);

  // `bun build` without `--env` doesn't read `.env`.
  test.concurrent("the .env loaded for a macro doesn't affect the build's resolver", async () => {
    using dir = tempDir("macro-env-loader-isolated", {
      "vendor/dep/index.ts": `export const dep = "from NODE_PATH";\n`,
      "macro.ts": `export function value(name: string) {\n  return name;\n}\n`,
      "with-macro.ts": `import { value } from "./macro.ts" with { type: "macro" };\nimport { dep } from "dep";\nconsole.log(value("a"), dep);\n`,
      "without-macro.ts": `import { dep } from "dep";\nconsole.log("b", dep);\n`,
    });
    await Bun.write(path.join(String(dir), ".env"), `NODE_PATH=${path.join(String(dir), "vendor")}\n`);
    const build = async (entry: string) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", entry, "--target=bun"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return {
        resolved: stdout.includes("from NODE_PATH"),
        unresolved: stderr.includes('Could not resolve: "dep"'),
        exitCode,
      };
    };
    const [withMacro, withoutMacro] = await Promise.all([build("./with-macro.ts"), build("./without-macro.ts")]);
    expect(withoutMacro).toEqual({ resolved: false, unresolved: true, exitCode: 1 });
    expect(withMacro).toEqual(withoutMacro);
  });
});

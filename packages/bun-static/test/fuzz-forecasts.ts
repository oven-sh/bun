// Random programs whose predictions hold at first, and are then broken where the build does not look, also in the middle of a use.
// Every other seed has its predictions scrambled too.
//
//   bun test/fuzz-forecasts.ts <first seed> <last seed> [options of the build]

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Each trial has a process of its own, since a few changes end all structs. */
const [UNITS, TRIALS] = [30, 6];

let seed = 0;
const below = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = <T>(...all: T[]) => all[below(all.length)];
const times = (n: number, f: (n: number) => string) => Array.from({ length: n }, (_, n) => f(n));

function unit(u: number) {
  const [A, B, C] = [..."ABC"].map(c => c + u);
  const key = () => pick("x", "y", "z", "x", "y", "w", "late") + u;
  // That makes closures of the members.
  const captured = pick("", "", " + copy");
  const [x, y, z, m, g] = [..."xyzmg"].map(c => c + u);
  const object = () => pick("p", "q", "p", "q", "t", "all[i % 3]");
  const made = (d: number) =>
    pick(
      () => "new " + pick(A, A, B, C) + "(" + times(below(4), () => value(d)) + ")",
      () => "({" + [x, y, z].map(k => k + ":" + value(d)) + "})",
      () => pick("p", "q") + ".plus" + u + "(" + object() + ")",
    )();
  const value = (d: number): string =>
    d <= 0
      ? pick("i", "1", "0.5", "n", "-0", object() + "." + key(), object() + "." + x)
      : pick(
          () =>
            "(" +
            value(d - 1) +
            pick(" + ", " - ", " * ", " | ", " & ", " >>> ", " === ", " == ", " < ", " || ", " ?? ") +
            value(d - 1) +
            ")",
          () => made(d - 1) + "." + key(),
          () => pick("p", "q") + "." + m + "(" + value(d - 1) + ")",
          () => object() + "." + g,
          () => object() + "[name]",
          () => "(" + object() + " instanceof " + pick(A, B, C) + ")",
          () => pick("list", "view") + "[" + pick("i", "i + 3", "i - 1", "n", value(0)) + "]",
          () => "(view[i] + 1)",
          () => '("a" + ' + value(d - 1) + " + s + " + value(d - 1) + ")",
          () =>
            "s." +
            pick("slice", "charAt", "charCodeAt", "substring", "indexOf", "startsWith", "at", "codePointAt") +
            "(" +
            times(1 + below(2), () => value(0)) +
            ")",
          () =>
            pick(
              "/b/.test(s)",
              's.replace(/b/g, "c")',
              'new RegExp("b" + "+").test(s)',
              "String.fromCharCode(i + 64)",
              "String.fromCodePoint(i * 200)",
              "typeof " + value(0),
              "list.length",
              "list.pop()",
            ),
        )();
  const statement = (d: number): string =>
    pick(
      () => "log(" + value(2) + ");",
      () => "n = small(" + value(2) + ");",
      () => object() + "." + key() + " = " + pick(value(0), "small(" + value(1) + ")") + ";",
      () => object() + "[name] = " + value(0) + ";",
      () => "t = " + made(1) + ";",
      () =>
        "{ const k = " +
        made(0) +
        ", l = k; l." +
        key() +
        " = i; " +
        (d ? statement(d - 1) : "") +
        " if (i === " +
        below(4) +
        ") t = k; log(k." +
        key() +
        "); log(t === l); }",
      () =>
        "{ let k = " +
        made(0) +
        "; try { k." +
        x +
        " = 7; " +
        (d ? statement(d - 1) : "") +
        " k." +
        y +
        " = 8; if (i & 1) throw k; } catch (e) { log(e === k); log(k); } log(k." +
        y +
        "); }",
      () => pick("list[list.length]", "list[i]", "view[i]") + " = " + value(0) + ";",
      () => "for (const k in " + object() + ") log(k);",
      () => "midway();",
      () => (d ? "if (" + value(1) + ") { " + statement(d - 1) + " } else { " + statement(d - 1) + " }" : "log(t);"),
    )();
  const start =
    "this." +
    x +
    " = " +
    pick("a", "a | 0", "a || 2") +
    "; this." +
    y +
    " = " +
    pick("b", "b ?? 3", "!b") +
    "; this." +
    z +
    " = " +
    pick("0", "[]", "c") +
    ";" +
    pick("", "", " midway();", " if (c) this.w" + u + " = c;");
  const members =
    m +
    "(a) { " +
    pick("", "midway(); ") +
    "return this." +
    x +
    " + a" +
    captured +
    "; }# get " +
    g +
    "() { return this." +
    y +
    captured +
    "; }# plus" +
    u +
    "(o) { return new " +
    A +
    "(this." +
    x +
    " - o." +
    x +
    ", o." +
    y +
    "); }";
  return [
    below(3)
      ? "class " + A + " { constructor(a, b, c) { " + start + " } " + members.replaceAll("#", "") + " }"
      : "function " + A + "(a, b, c) { " + start + " } " + A + ".prototype = { " + members.replaceAll("#", ",") + " };",
    "class " +
      B +
      (below(2)
        ? " extends " + A + " { w" + u + " = 1; " + pick("", m + "(a) { return a; }") + " }"
        : " { " + z + " = 1; constructor(a, b, c) { " + start + " } " + members.replaceAll("#", "") + " }"),
    "function " + C + "(a, b) { this." + y + " = a; this." + x + " = b; }",
    "function run" +
      u +
      "(p, q, all, list, view, s, name) { let n = 0, t = p; for (let i = 0; i < 4; i++) { " +
      times(2 + below(5), () => statement(2)).join("\n") +
      " } log(t); }",
    "if (only === " +
      u +
      ") for (let round = 0; round < 6; round++) { const w = { p: new " +
      A +
      "(1, 2), q: new " +
      pick(A, B) +
      "(3, 4), list: [1, 2, 3], view: round & 1 ? new Int8Array([1, -2, 3]) : new Uint16Array([9, 65535, 3]), s: 'abbc' };",
    "  for (let k = 0; k < 40; k++) { plan(k, round, w, [" +
      [A, B, C] +
      "], " +
      u +
      "); try { run" +
      u +
      "(w.p, w.q, [w.q, new " +
      C +
      "(5, 6), w.p], w.list, w.view, w.s, k & 1 ? '" +
      x +
      "' : '" +
      y +
      "'); } catch (e) { log(e instanceof Error ? e.name : e); } } finish(" +
      u +
      "); }",
  ].join("\n");
}

function harness(seed: number) {
  let [hash, pending, undo] = [0, undefined as any, [] as any[]];
  const below = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
  const pick = (...all: any[]) => all[below(all.length)];
  const hidden = (name: string) => (Reflect as any)[JSON.parse('"' + name + '"')];
  const codeAt = Function.prototype.call.bind("".charCodeAt);
  function log(v: any) {
    const text =
      Object(v) === v
        ? Object.entries(Object.getOwnPropertyDescriptors(v))
            .map(([k, d]) => k + (Object(d.value) === d.value ? "o" : String(d.value)))
            .join()
        : typeof v + String(v) + Object.is(v, -0);
    for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 31) + codeAt(text, n)) | 0;
  }
  const odd = () =>
    pick("7", "\u3042b", null, undefined, true, NaN, 2 ** 32 + 5, -1, 3n, Symbol.iterator, [2], {
      valueOf: () => (log("valueOf"), 2),
      toString: () => (log("toString"), "b"),
    });
  function define(o: any, key: any, d: any) {
    const old = Object.getOwnPropertyDescriptor(o, key);
    undo = [() => (old ? hidden("defineProperty")(o, key, old) : hidden("deleteProperty")(o, key)), ...undo];
    hidden("defineProperty")(o, key, { configurable: true, ...d });
  }
  function harm(w: any, classes: any[], u: number, isLate: boolean) {
    const [C, key, set] = [pick(...classes), pick("x", "y", "z", "m", "g", "late", "plus") + u, hidden("set")];
    const [own, which] = [Object(pick(w.p, w.q)), pick("p", "q")];
    const o = pick(own, own, C.prototype);
    if (u < 9 && below(2))
      return void set(w, which, pick("abc", [1, 2, 3], new Uint8Array(2), new Map([[1, 2]]), /a/g));
    pick(
      () => set(own, key, odd()),
      () => hidden("deleteProperty")(own, key),
      () => define(o, key, { get: () => (log("get"), 5), set: (v: any) => log(v) }),
      () => define(o, key, { value: pick(odd(), () => 9), writable: !!below(2) }),
      () => hidden("apply")(pick(Object.freeze, Object.seal, Object.preventExtensions), Object, [pick(own, w.list)]),
      () => hidden("setPrototypeOf")(own, pick(null, C.prototype, { [key]: () => 3 })),
      () =>
        set(
          w,
          which,
          pick(odd(), w.p, Object.create(own), { ...own }, new Proxy(own, { get: (t, k) => (log(k), t[k]) })),
        ),
      () =>
        set(
          w,
          pick("s", "list", "view"),
          pick("\u3042bb", "", [1, , "3"], new Float32Array([0.1, 2]), new Uint32Array([-1]), { length: 1, 4: 4 }),
        ),
      () => define(C, Symbol.hasInstance, { value: () => true }),
      () => isLate && set(C, "prototype", Object.create(C.prototype)),
      () =>
        isLate &&
        u > 20 &&
        define(String.prototype, pick("slice", "charAt", "substring", "at", "startsWith"), {
          value: () => "patched",
          writable: true,
        }),
      () => isLate && u > 24 && define(RegExp.prototype, "test", { value: () => 7, writable: true }),
      () => isLate && u > 27 && define(Array.prototype, 5, { value: 55, writable: true }),
    )();
  }
  return {
    log,
    small: (v: any) => (typeof v === "string" && v.length > 40 ? v.length : v),
    midway: () => void (pending?.(), (pending = undefined)),
    plan(k: number, round: number, w: any, classes: any[], u: number) {
      // Their shapes then change in place.
      if (!k && !below(3))
        for (const o of [w.p, w.q]) {
          for (const key of ["first", "second"]) hidden("set")(o, key, 0);
          hidden("deleteProperty")(o, "first");
          for (let n = 0; n < 100; n++) log(o.second);
        }
      if (k === 20 && round) harm(w, classes, u, round > 3);
      if (k === 30 && round) pending = () => harm(w, classes, u, round > 3);
    },
    finish: (u: number) => (
      undo.forEach(f => f()),
      (undo = []),
      (pending = undefined),
      console.log(u, hash),
      (hash = 0)
    ),
  };
}
// Some keys mean something else on strings, arrays, functions and patterns.
const SPECIAL = ["length", "length", "length", "length", "name", "size", "lastIndex", "byteLength", "source"];
const renamed = (u: number) =>
  u < SPECIAL.length ? unit(u).replace(new RegExp("\\bx" + u + "\\b", "g"), SPECIAL[u]) : unit(u);
function generate(first: number) {
  seed = first * 7919 + 1;
  return [
    "const [only, trial, copy = 0] = process.argv.slice(2).map(Number);",
    `const { log, small, midway, plan, finish } = (${harness})(${seed} + 1000 * only + trial);`,
    ...times(UNITS, u => (u % 3 ? renamed(u) : `function unit${u}(copy) { ${renamed(u)} } unit${u}(0), unit${u}(1);`)),
    "export {};",
  ].join("\n");
}

function run(cmd: string[], env = {}) {
  const { stdout, stderr, success } = Bun.spawnSync(cmd, { env: { ...process.env, ...env } });
  return success ? `${stdout}` : `${stdout}failed: ${stderr}`;
}
for (let n = +process.argv[2]; n <= +process.argv[3]; n++) {
  const directory = mkdtempSync(join(tmpdir(), "forecasts-"));
  const [main, out] = ["main.js", "main"].map(name => join(directory, name));
  const flags = ["--without", "inference", ...(n & 2 ? ["--check"] : []), ...process.argv.slice(4)];
  writeFileSync(main, generate(n));
  const built = run([process.execPath, join(import.meta.dir, "../cli.ts"), main, "-o", out, ...flags], {
    BUN_STATIC_AUDIT: "1",
    BUN_STATIC_VERIFY: "1",
    BUN_STATIC_SCRAMBLE: n & 1 ? `${n}:${1 + (n % 5)}` : "",
  });
  if (built.includes("failed: ")) throw new Error(`${main}: ${built}`);
  const wrong = times(UNITS * TRIALS, k => `${Math.floor(k / TRIALS)} ${k % TRIALS}`).filter(
    args => run([process.execPath, main, ...args.split(" ")]) !== run([out, ...args.split(" ")]),
  );
  console.log("seed", n, wrong.length ? `differs in ${main} with ${wrong.join(", ")}` : "is right");
  if (wrong.length) process.exitCode = 1;
  else rmSync(directory, { recursive: true });
}

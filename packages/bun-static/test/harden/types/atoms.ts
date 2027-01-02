// Cases for single guards: one operation, which the profile sees with some values. Then each operand gets all values of all kinds.
//
// Kernels have several operations and few values, so chance seldom brings the one value that gets past a missing check.

import TEXT from "./atoms.txt";
import { sectionsOf, type Random } from "./program";

const FORMS = sectionsOf(TEXT);
const KINDS = [..."IDXSNRLTMGFC"];
function allOf(form: string): string[] {
  const [choice, all] = /«(.*?)»/.exec(form) ?? [];
  return choice ? all!.split("|").flatMap(one => allOf(form.replace(choice, () => one))) : [form];
}
const changesOf = (kind: string) => (FORMS[kind + " changes"] ?? []).flatMap(allOf);
const valuesOf = (kind: string, part: string) =>
  FORMS[`${kind} ${part}`]
    .flatMap(form => (form.includes("CHANGE") ? changesOf(kind).map(change => form.replace("CHANGE", change)) : form))
    .flatMap(allOf);
const VALUES = KINDS.map(kind => [...valuesOf(kind, "usual"), ...valuesOf(kind, "others")]);
const listOf = (head: string, all: string[]) => `[${all.map(text => `${head} => (${text})`).join(", ")}]`;

/** A program has this once. */
export const SWEEP = `let hook, victim;
function touch() { const f = hook; hook = undefined; try { isShared(victim) || f?.(victim); } catch {} }
const same = far.hide(x => x), text = s => ["-", s, none].join("").slice(1), record = (x, y) => ({ x, y }), plus = (x, y = 1) => x + y, closure = c => x => c + x;
const accessors = c => ({ x: 1, get g() { return c; }, set g(v) { this.x = v + c; } }), PARENT = { x: 2, m: plus }, spoil = o => ((o.lastIndex += 7), o.lastIndex);
const local = c => class { constructor(x) { this.x = x; } m() { return c; } get g() { return c; } };
class Base { #p = 1; constructor(x) { this.x = x; this.y = 2; } m(i) { return this.#p + i; } get g() { return this.x; } set g(v) { this.y = v; } }
class Heir extends Base { z = 3; m(i) { return -super.m(i); } }
function Other(x) { if (!new.target) return; this.x = x; this.y = 2; }
Object.defineProperties(Other.prototype, { m: { value: closure(7), configurable: true }, g: { get: (c => () => c)(1), configurable: true } });
class List extends Array {}
class Table extends Map { get() { return 23; } get size() { return 24; } }
// Nothing may change or print what all cases share.
const isShared = x => typeof x === "function";
const POOL = far.hide([${VALUES.map(all => listOf("()", all)).join(",\n")}]), HOOKS = far.hide([${KINDS.map(kind => listOf("o", changesOf(kind)))}]);
function digest(x, depth) {
  if (typeof x === "string") return /=>|class|function/.test(x) ? "code" : "'" + x.length + escape(x.slice(0, 24));
  if (typeof x !== "object" || !x) return typeof x === "number" ? "" + (x || 1 / x) : typeof x === "function" ? "f" : (typeof x)[1] + String(x);
  if (!depth) return "o";
  let all = x instanceof List ? "<" : "{";
  for (const k of Object.keys(x).slice(0, 12)) all += k + ":" + digest(x[k], depth - 1) + ",";
  return all;
}
const sweep = far.hide((n, f, rows, { writes, isSmall, hooks, shares }) => {
  const make = ([kind, k]) => POOL[kind][k]();
  function operands(row) { const all = row.map(make); if (shares && "" + row[0] === "" + row[1]) all[1] = all[0]; return all; }
  function call(all, label) {
    if (all.some(x => (isSmall && typeof x === "number" && x > 99) || (writes && isShared(x)))) return;
    let seen;
    try { seen = f((victim = all[0]), all[1], all[2]); } catch (e) { seen = e?.name; }
    hook = undefined;
    if (late) try { out += label + "=" + digest(seen, 1) + (writes ? digest(all[0], 1) : "") + " "; } catch {}
  }
  call(operands(rows[n % rows.length]), "");
  if (!late || n > 1) return;
  const [row, last] = [rows[0], rows.at(-1)];
  if (hooks) HOOKS[row[0][0]].forEach((change, k) => { const all = operands(row); hook = change; call(all, "h" + k); });
  // Some values turn fast paths off for good, so those of its own kind come first.
  for (const kind of new Set([...row.map(([kind]) => kind), ...POOL.keys()]))
    POOL[kind].forEach((value, k) => {
      if (k > 30 && (k + rows.length) % 5 && !row.some(([own]) => own === kind)) return;
      const label = "${KINDS.join("")}"[kind] + k;
      row.forEach((_, at) => call(operands(k & 1 ? last : row).with(at, value()), at + label));
      if (row[1]) for (const all of [row.map(value), [...row].fill(value())]) call(all, label);
      if (row[1] && kind === row[0][0]) for (let j = k % 3; j < Math.min(POOL[row[1][0]].length, 30); j += 3) call(operands(row).with(0, value()).with(1, make([row[1][0], j])), label + "," + j);
    });
  // What the sites have remembered changes.
  for (const [holder, key] of [[Other.prototype, "g"], [Other.prototype, "m"], [Base.prototype, "g"], [Base.prototype, "m"], [Base.prototype, "z"], [Table.prototype, "size"], [PARENT, "x"], [PARENT, "m"]]) {
    const was = Object.getOwnPropertyDescriptor(holder, key);
    for (const now of [was?.get ? { get: closure("c"), set: closure(1) } : { value: (c => () => c)(31) }, was?.get ? { value: 32 } : { get: plus }])
      try { Object.defineProperty(holder, key, { ...now, configurable: true }), call(operands(row), key), call(operands(row), key); } catch {}
    was ? Object.defineProperty(holder, key, was) : delete holder[key];
  }
});`;

/** Of the operation "@". */
const USES = [
  ...Array(5).fill("return @;"),
  "if (@) return 1; return 2;",
  "return @ «+ 1|or 0|* -1|=== 1|< 1|=== undefined|=== true»;",
  "const first = @; H; return [first, @];",
  "for (; g < 3; g++) (got = @), H; return got;",
  "try { got = @; } catch { return 3; } return got;",
  "return (() => @)();",
  "return (function* () { yield @; })().next().value;",
];

export function atom({ pick, chance, below }: Random): string {
  const chosen = (form: string) =>
    form.replace(/«(.*?)»/g, (_, all) =>
      pick<string>(all.split("|")).replace(/\b(or)+\b/g, s => "|".repeat(s.length / 2)),
    );
  const isStatement = chance(0.12);
  const form = chosen(pick(FORMS[isStatement ? "statements" : "operations"]));
  const kinds: string[] = [];
  const operation = form.replace(/^~ /, "").replace(/\b[IDXSNRLTMGFCVW]\b/g, kind => "abc"[kinds.push(kind) - 1]);
  const body = isStatement ? operation : chosen(pick(USES)).replaceAll("@", () => `(${operation})`);
  const hooks = /\bH\b/.test(body) && chance(0.7);
  const anyKind = () => pick([...KINDS, ..."SSNNRRI"]);
  const own = kinds.map(kind => (kind === "V" ? anyKind() : kind));
  function value(kind: string) {
    const count = chance(0.95) ? valuesOf(kind, "usual").length : VALUES[KINDS.indexOf(kind)].length;
    return [KINDS.indexOf(kind), chance(0.25) ? 0 : below(count)];
  }
  const [mixes, agrees] = [chance(0.4), pick([0, 0.5, 1])];
  const rows = Array.from({ length: pick([1, 1, 1, 2, 2, 3, 9]) }, () => {
    const at = (n: number) => value(kinds[n] === "V" && mixes ? anyKind() : own[n]);
    const first = at(0);
    return kinds.map((kind, n) => (!n || (kind === "W" && chance(agrees)) ? first : at(kind === "W" ? 0 : n)));
  });
  const locals = [..."abc"].map((name, n) => {
    if (!kinds[n]) return `${name} = ""`;
    const kind = KINDS[rows[0][n][0]].replace(/[DX]/, "I").replace(/[^IS]/, "V");
    const isKnown = form[0] !== "~" && chance(kind === "I" ? 0.45 : 0.15);
    return `${name} = ${(isKnown ? chosen(pick(FORMS[kind + " known"])) : "@").replaceAll("@", "p" + n)}`;
  });
  const writes = /[^=!<>]= |\+\+|delete|push|pop|shift/.test(form) && !isStatement;
  const options = { writes, isSmall: form[0] === "~" || /\b[FC]\b/.test(form), hooks, shares: chance(0.6) };
  return `function atom§(${kinds.map((_, n) => "p" + n)}) { let ${locals.join(", ")}, got, g = 0; ${body.replace(/\bH\b/g, hooks ? "touch()" : "0")} }
function run§(n) { sweep(n, atom§, ${JSON.stringify(rows)}, { ${Object.entries(options).flatMap(([key, is]) => (is ? key + ": 1" : []))} }); }`;
}

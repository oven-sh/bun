// Small functions that make a value, hand it through a few steps, and then read it or let it escape. One with a single way out
// is where a proof that loses sight of the value goes wrong. A long one mostly has a second way, which hides the first.
//
// The steps are in the .txt files, as "before > after: declarations @ code", under the name of their [family].
// - The code gets X. It is an expression, or statements that declare Y. With "=" for ">", it only changes X.
// - A type lists holders from the outside in, and a step replaces the start of that. An Array, a seT or a Generator has the value as an
//   element, an Object or a Map under "a", a map as its Key, an Entry at 1, and a Function or a Promise as its result.
//   It ends with n for a number, String, Regexp, or ? for anything. "AT" is either.
// - <<x y>> stands for more steps, from x to y. With f, a or g in front, they are in a plain function, an async one or a generator.
// - «a¦b» is a choice, and %name a macro. {{a#}} is repeated with # as the index, ## as the next, and ### after it as the count.
// - Within %name:other, %it is that other macro. %pause suspends, if the function can.
// - %key is one odd key for the whole step, %quoted its name, and %unfolded an expression for it. So is %method.
// - A name that begins with _ is unique to the step. ´ and § stand for a backquote and the dollar sign of a template.

import { parse } from "acorn";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { BORROWERS } from "../../../src/parts/lending";
import { allModels } from "../../../src/parts/models";
import { recursion } from "./recursions";

interface Rule {
  from: string[];
  to: string;
  isChange: boolean;
  text: string;
}
type Value = [name: string, type: string];
export type Below = (limit: number) => number;
export interface Case {
  name: string;
  code: string;
  /** Its entry in the list that harness.js gets. */
  entry: string;
}

const read = (name: string) => readFileSync(path.join(import.meta.dir, name), "utf8");
export const [macros, families] = [new Map<string, string>(), new Map<string, Rule[]>()];
let family: Rule[];
for (const line of ["flows", "places", "operands", "soups", "corners", "misses", "unique"].flatMap(name =>
  read(name + ".txt").split("\n"),
)) {
  if (line[0] === "[") families.set(line.slice(1, -1), (family = []));
  else if (macros.has(line.split(" ")[0])) throw new Error("defined twice: " + line);
  else if (line[0] === "%") macros.set(line.split(" ")[0], line.slice(line.indexOf("=") + 2));
  else if (line && line[0] !== "#") {
    const [, from, sign, to, text] = /^([\w ]*)([>=])([\w? ]*): (.*)/.exec(line)!;
    const rule = { from: from.match(/\w+/g) ?? [], to: to.replaceAll(" ", ""), isChange: sign === "=", text };
    const choices = /%store|%look/.test(text)
      ? 200
      : /%is|%soup|%apart|%callee/.test(text)
        ? 60
        : text.split("¦").length;
    for (let n = choices ** 0.75; n > 0; n--) family!.push(rule);
  }
}

// Each operand of each built-in that may borrow, so a new one is tried without a rule of its own.
const RECEIVERS: Record<string, [holding: string, other: string]> = {
  Array: ["«[X]¦[X]¦[X, X]¦[[X]]¦[1, X]¦X»", "«[1, 2]¦[]¦%array»"],
  String: ["X", "%string"],
  Map: ["«new Map().set(1, X)¦new Map().set(X, 1)»", "«_map¦new Map()»"],
  Set: ["new Set([X])", "«_set¦new Set()»"],
  RegExp: ["X", "«_pattern¦re¦%literal»"],
};
families.set("borrow", (family = []));
for (const code of BORROWERS) {
  if (!/^(new )?[A-Z][\w.]+$/.test(code) || /Promise|getPrototypeOf/.test(code)) continue;
  const [holder, method] = code.replace("PATH", "path").split(".prototype.");
  for (const { params, hasRest, call } of allModels().get(code) ?? []) {
    const count = params + 2 * +hasRest;
    const isText = /^(String|RegExp|path|Buffer)/.test(holder);
    const usual: string[] = Array.from({ length: count }, (_, n) => {
      if (call?.callee.root === n + 1) return method === "sort" ? "(a, b) => (hold(«a¦b»), 0)" : "%keeper";
      if (!n && /match|replace|split/.test(code)) return "%pattern";
      return method === "sort"
        ? "undefined"
        : !n && call
          ? "[1]"
          : isText
            ? "«%text¦%text¦%int¦%any»"
            : "«1¦0¦%int¦%any»";
    });
    // X is in the receiver, in one of the arguments, or only in the callback.
    for (let at = method ? -1 : 0; at < count; at++) {
      const given = isText || method ? "«X¦X¦X¦[X]»" : "«X¦X¦[X]¦{ a: X }¦[[X, 1]]¦[[1, X]]»";
      const all = at < 0 ? usual : usual.with(at, call?.callee.root === at + 1 ? "() => «X¦[X]¦peek(X)»" : given);
      const least = Math.max(at + 1, call?.callee.root ?? 0);
      const list = "«" + Array.from({ length: count - least + 1 }, (_, n) => all.slice(0, least + n)).join("¦") + "»";
      const self = RECEIVERS[holder]?.[+(at >= 0)];
      const text = !method
        ? "const Y = " + holder + "(" + list + ");"
        : "«const Y = S.M(L)¦const _r = S, Y = _r.M(L)¦const _r = S, Y = «_r.M(L)¦C.call(_r, L)¦(_r.M(L), _r)¦(_r.M(L), _r)»»;".replace(
            /\b[SMLC]\b/g,
            name => ({ S: self, M: method, L: list, C: code })[name]!,
          );
      const from = at < 0 && isText ? [holder[0]] : [];
      for (let n = at < 0 && (call || isText) ? 4 : 1; n--;)
        family.push({ from, to: "?", isChange: false, text: (at < 0 ? "" : "%olds @ ") + text });
    }
  }
}

/**
 * The families of the steps of a case. "*" is any, "?" makes one optional, and "out" takes the value out of its holders.
 * With "!", it does nothing else but keep the result. Any call of the prelude would save all that it owns.
 */
const PLOTS = [
  ...Array(6).fill("plain borrow!"),
  ...Array(6).fill("plain corner!"),
  ...Array(3).fill("plain pass!"),
  ...Array(5).fill("string text|text|borrow!"),
  ...Array(2).fill("plain key!"),
  ...Array(2).fill("plain steps!"),
  ...Array(2).fill("plain method!"),
  ...Array(2).fill("plain added!"),
  ...Array(3).fill("plain syntax!"),
  ...Array(4).fill("plain walk!"),
  ...Array(7).fill("recursion!"),
  "recursion await?",
  "plain wrap!",
  "plain wrap out!",
  "plain hold convert|unwrap!",
  "plain hold convert convert|unwrap!",
  "plain hold? operate|idiom!",
  "plain await",
  "plain crowd!",
  ...Array(9).fill("plain miss!"),
  ...Array(5).fill("plain near!"),
  ...Array(2).fill("plain protocol!"),
  ...Array(2).fill("plain limit!"),
  "plain limit await?",
  "plain miss await?",
  ...Array(2).fill("plain sink await?"),
  "plain crowd await?",
  "new corner out?",
  "new wrap convert? out",
  "new wrap wrap? convert convert? out",
  "new wrap? pass out?",
  "new pass",
  "new wrap? operate out?",
  "new hook operate",
  "new hook convert|unwrap|borrow",
  "new wrap? borrow out?",
  "make text text? out?",
  "make text",
  "make wrap? operate|borrow",
  "call|loop *? out?",
  "call|loop",
  "new call|loop|coroutine out?",
  "new? await await? out?",
  "coroutine|await|loop *?",
  "new * * *? *? out?",
  "soup",
  "soup",
  "new? soup|soup|await",
  "new wrap? idiom out?",
  "new future|future|await",
  "plain future|future|future|await",
].map(plot => plot.split(" "));
const CHOSEN = PLOTS.filter(plot => plot.join(" ").match(process.env.PLOTS ?? ""));
const ANY =
  "wrap wrap unwrap unwrap convert convert text text pass call loop coroutine hook soup await await yield yield".split(
    " ",
  );

/** What values that are no strings turn into, and what the proofs use as marks. */
const ODD_KEYS = [
  ...[0, 1, 9, -1, -0.5, 0.5, 1e21, 1e-7, 2 ** 32, NaN, Infinity, -Infinity, 1n, -1n, undefined, null, true],
  ...["", "01", "*", "[]", "#0", "$key", "?a", "push", "set", "value"],
];

const fitting = new Map<string, Rule[]>();
export class Writer {
  declarations: string[] = [];
  #steps = 0;
  #depth = 0;
  constructor(
    public name: string,
    public below: Below,
  ) {}
  pick = <T>(list: T[]) => list[this.below(list.length)];

  expand(text: string, bound: Record<string, string>, depth = 0): string {
    for (let before; before !== text;)
      text = (before = text).replace(/«([^«»]*)»/g, (_, all) => this.pick(all.split("¦")));
    return text.replace(/(%[a-z]+)(?::([a-z]+))?/g, (_, name, it) => {
      if (name === "%flow" && depth > 4) return depth > 7 ? "" : this.expand("%it", bound, depth + 1);
      return this.expand(bound[name] ?? macros.get(name)!, it ? { ...bound, "%it": "%" + it } : bound, depth + 1);
    });
  }
  #apply(rule: Rule, [x, type]: Value, context: string, code: string[]): Value {
    const [id, count] = [this.name + "_" + this.#steps++, this.pick([1, 2, 3, 4, 5, 6, 7, 9, 13, 25, 42, 66])];
    const repeat = (_: string, part: string) =>
      Array.from({ length: count }, (_, n) => part.replaceAll("##", n + 1 + "").replaceAll("#", n + "")).join("");
    let rest = type.slice(rule.from.length);
    const given = rest || "?";
    const key = this.pick(ODD_KEYS);
    const parts = this.expand(rule.text, {
      "%pause": { a: "await 0;", g: "yield 0;" }[context] ?? "churn(1);",
      "%key": typeof key === "string" ? JSON.stringify(key) : key + (typeof key === "bigint" ? "n" : ""),
      "%method": this.pick("own find get has add set push includes test next call".split(" ")),
      "%quoted": JSON.stringify(String(key)),
      "%unfolded": typeof key === "number" ? "%key - (i & 0)" : "i < 0 ? 7 : %key",
    })
      .replace(/\{\{(.*?)\}\}/g, repeat)
      .replaceAll("###", count + "")
      .replace(/\b(_[a-zA-Z]\w*|X|Y)\b/g, name => (name === "X" ? x : name + id))
      .split(" @ ");
    const isStatement = rule.isChange || parts.at(-1)!.includes("Y" + id) || parts.at(-1)!.endsWith(";");
    const [body, declarations] = parts.reverse().map(part =>
      part.replace(/<<(?:(\w) )?(\w+) (\w+)>>/g, (_, inner = context, from, to) => {
        const lines: string[] = [];
        let value: Value = [from, given];
        this.#depth++;
        if (given === "n") value = this.step(this.below(4) ? "new" : "call|loop", value, inner, lines);
        for (let n = this.below(2) + +(given !== "n"); n--;) value = this.step("*", value, inner, lines);
        if (inner !== "f" && this.below(2)) value = this.step(inner === "a" ? "await" : "yield", value, inner, lines);
        this.#depth--;
        return ((rest = value[1]), [...lines, "const " + to + " = " + value[0] + ";"].join("\n    "));
      }),
    );
    if (declarations) (this.below(5) ? this.declarations : code).push(declarations);
    code.push(isStatement ? body : "const Y" + id + " = " + body + ";");
    return rule.isChange ? [x, type] : ["Y" + id, (rule.to + rest + "?").match(/.*?[nSR?]/)![0]];
  }
  step(name: string, value: Value, context: string, code: string[]): Value {
    const use = (text: string, to: string) =>
      this.#apply({ from: [], to, isChange: false, text }, value, context, code);
    if (name.endsWith("?")) return this.below(2) ? this.step(name.slice(0, -1), value, context, code) : value;
    if (name === "new")
      return this.step(this.below(2) ? "plain" : "wrap|make", use("++tick & 255", "n"), context, code);
    if (name === "recursion") return use(recursion(this.below, context), "?");
    if (name === "out") {
      if (value[1] === "?") return use("X?.«[0]¦[0]¦a¦[1]¦[0]?.[1]¦value»", "?");
      for (let n = value[1].replace(/.?n$|.$/, "").length; n--;) value = this.step("unwrap", value, context, code);
      return value;
    }
    for (let tries = 0; tries < 9; tries++) {
      const one = this.pick(name === "*" ? ANY : name.split("|"));
      if ((/await|future/.test(one) && context !== "a") || (one === "yield" && context !== "g")) continue;
      const rules = fitting.getOrInsertComputed([one, value[1].slice(0, 2), this.#depth < 2, context].join(), () =>
        families
          .get(one)!
          .filter(({ from }) => from.every((kinds, n) => kinds.includes(value[1][n])))
          .filter(({ text, to }) => (this.#depth < 2 || !text.includes("<<")) && (to !== "P" || context === "a")),
      );
      if (rules.length) return this.#apply(this.pick(rules), value, context, code);
    }
    return value;
  }
}

export function caseOf(id: number, below: Below, isSloppy = false): Case {
  const writer = new Writer("c" + id, below);
  const [{ name, pick }, code, values] = [writer, [] as string[], [["tick", "n"]] as Value[]];
  const plot: string[] = isSloppy && !below(9) ? ["plain", "sloppy!"] : pick(CHOSEN);
  const isBare = plot.at(-1)!.endsWith("!");
  const context = plot.join().includes("await") || !below(12) ? "a" : "f";
  for (const step of plot) values.push(writer.step(step.replace("!", ""), values.at(-1)!, context, code));
  let last = values.at(-1)!;
  if (!isBare && !below(3)) code.push("churn(2), peek(" + pick(values)[0] + ");");
  if (isBare) code.push(pick(["keep($);", "keep($);", "keep($);", "keep($?.[0]);", "peek($);"]).replace("$", last[0]));
  else if (below(/loop|await/.test(plot.join()) ? 6 : 3) < 2)
    writer.step("escape", below(6) ? last : pick(values), context, code);
  else {
    for (let n = last[1].length; --n;) last = writer.step("unwrap", last, context, code);
    code.push("peek(" + last[0] + ");");
  }
  const head = (context === "a" ? "async " : "") + "function " + name + "(given) {";
  const text = [...writer.declarations, [head, ...code].join("\n  "), "}"]
    .join("\n")
    .replaceAll("path.", below(4) ? "" : "path.");
  const rounds = /MANY|LONG/.test(text)
    ? 14
    : /\b([pquvwstnm]|key|name|re|all)\b(?![(:])|\bp\(|given[^)]|below/.test(text)
      ? 52
      : 12;
  const runs = pick([pick([0, 3]), 20, 52, 250, 250, 1100, 1100, 1100]);
  return {
    name,
    code: text
      .replaceAll("´", "\x60")
      .replaceAll("§", "$")
      .replace(/\bpeek\b/g, "peek" + (id >> 3)),
    entry: "[" + [name, runs, pick([1, 1, 2, 2, 6, 100]), context === "a", rounds] + "]",
  };
}

/** What each sort of value inherits or comes with. One that has a "then" may never be done. */
const SPECIAL_KEYS = [
  {},
  [],
  () => {},
  new Map(),
  new Set(),
  /a/,
  /a/.exec("a"),
  [].values(),
  [].values().next(),
  new Error(),
]
  .map(o => [o, Object.getPrototypeOf(o)].flatMap(Object.getOwnPropertyNames).filter(key => /^\D/.test(key)))
  .concat([["prototype", "toJSON", "NaN", "undefined", "raw", "cause", "return", "__proto__", "length"]]);

/** The same case with another spelling, key or number of arguments. It may do anything, such as change a built-in, so Bun does not judge it. */
export function twisted(one: Case, below: Below): Case {
  type Edit = [from: number, to: number, text: string];
  const pick = <T>(list: T[]) => list[below(list.length)];
  const [key, renames, others] = [pick(pick(SPECIAL_KEYS)), [] as Edit[], [] as Edit[]];
  const textOf = (n: any) => one.code.slice(n.start, n.end);
  function visit(n: any) {
    const name = n.computed ? undefined : (n.property ?? n.key);
    if (name?.name === "a" && name.type === "Identifier")
      renames.push([name.start, name.end, n.shorthand ? key + ": a" : key]);
    if (n.value === "a") renames.push([n.start, n.end, JSON.stringify(key)]);
    if (n.type === "MemberExpression" && n.computed && n.property.value === 0)
      others.push([
        n.property.start,
        n.property.end,
        pick(['"0"', "-0", "0n", "i & 0", "[0]", '"" + (i & 0)', JSON.stringify(key)]),
      ]);
    const list = /^(Call|New)Expression/.test(n.type) ? n.arguments : n.type === "ArrayExpression" ? n.elements : [];
    const [value] = /\b(Y|_[xy])c\w+/.exec(list.length ? textOf(n) : "") ?? [];
    if (value && list.every(Boolean) && !/^(keep|peek)/.test(textOf(n))) {
      const [all, gap] = [list.map(textOf), "undefined, ".repeat(below(6))];
      const forms = [
        "...[$]",
        "...[], $",
        "$, ...[]",
        "$, " + gap + value,
        gap + "$",
        "$, $",
        "$, spy",
        "yes ? ($) : p",
        all.toReversed().join(),
      ];
      others.push([list[0].start, list.at(-1).end, pick(forms).replaceAll("$", () => all.join())]);
      if (n.type === "CallExpression")
        others.push([n.callee.end, n.callee.end, pick(["?.", "?.", ".call", ".bind(p)"])]);
    }
    for (const child of Object.values(n).flat()) if ((child as any)?.type) visit(child);
  }
  const parsed = (code: string) => parse(code, { ecmaVersion: "latest", sourceType: "module" });
  try {
    visit(parsed(one.code));
    const edits = renames.length && (below(2) || !others.length) ? renames : [pick(others)];
    const code = edits
      .sort((a, b) => b[0] - a[0])
      .reduce((code, [from, to, text]) => code.slice(0, from) + text + code.slice(to), one.code);
    return (parsed(code), { ...one, code });
  } catch {
    return one;
  }
}

/** Reads a value without keeping it. A function only gets so many summaries, so there are copies. */
const PEEK = `function peek(x) {
  if (typeof x === "number") mix(x | 0);
  else if (typeof x === "string") say(x);
  else if (typeof x !== "object" || !x || depth > 3) mix(x ? 43 : 45);
  else { const y = Array.isArray(x) ? (mix(x.length), x[0]) : x.a; depth++, peek(y), depth--; }
}`;
/** What a sealed program may add to the built-ins that lack it. */
const EXTENDED = [Array, String, Number, BigInt, Boolean, Symbol, Map, Set, RegExp, Function, Date, Uint8Array];
/** Statements. A program has only some, since a proof may give up for the wrong prototype. */
export const ADDABLE = "reveal box push unshift includes some test toJSON".split(" ").flatMap(key => {
  const prototypes = EXTENDED.filter(C => !(key in C.prototype));
  return [...prototypes.map(C => C.name + ".prototype"), "isAbsolute"].map(
    holder =>
      `Object.defineProperty(${holder}, "${key}", { value: ${key === "box" ? "box" : "spy"}, writable: true });`,
  );
});
export function programOf(cases: Case[], { hasEngine = true, added = [] as string[], isSloppy = false }) {
  const code = cases.map(one => one.code).join("\n");
  const peeks = [...new Set(code.match(/\bpeek\d+/g))].map(name => PEEK.replaceAll("peek", name));
  const start = "main([" + cases.map(one => one.entry) + "]);";
  let harness = read("harness.js").replace("ENGINE", hasEngine + "");
  if (isSloppy) harness = harness.replace(/^import (?:\* as )?(.*) from (.*);/gm, "const $1 = require($2);");
  return [harness, ...added, ...peeks, code, start].join("\n");
}

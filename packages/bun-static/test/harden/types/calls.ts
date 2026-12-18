// Calls each built-in that has a model under Bun, with every pair of OPERANDS and some triples. A call becomes a case if it is the first
// to run some code, or to put some value somewhere. So the cases have all that the built-in was seen to do, whatever its model says.

import path from "node:path";
import { unseal } from "../../../src/parts/sealed";
import { describeWorld } from "../../../src/parts/world";
import { formsOf } from "./program";

const spelled = (forms: string) =>
  formsOf(
    forms
      .replace(/F\((.*?)\)/g, "(function (x, y, z, w) { see§(this), see§(x), see§(y), see§(z), see§(w); return $1; })")
      .replace(/\bN\b/g, '({ toString() { return see§(this), "1"; } })'),
  );
/** The plainer ones come first, since they are more likely to fit a model. */
const OPERANDS =
  spelled(`0 ¦ "s" ¦ undefined ¦ 9 ¦ N ¦ F(N) ¦ F([N]) ¦ F(0) ¦ [[N, N]] ¦ [, N] ¦ /(?<p>x)?(?<q>s)/d ¦ /s/g ¦ /x/
  ({ length: N, 0: N, raw: { length: N, 0: N }, [Symbol.for("p")]: N, get p() { return see§(this), N; } }) ¦ null`);
const RECEIVERS = Object.entries({
  "Array": "[N, N] ¦ [, N] ¦ [] ¦ [[N]]",
  "Map": 'new Map([["s", N], [N, N]])',
  "Set": 'new Set(["s", N])',
  "WeakMap": "new WeakMap()",
  "WeakSet": "new WeakSet()",
  "%iterator": "[N].values() ¦ [].values()",
  "%typed": "new Uint8Array(2)",
  "String": '"1s" + none',
  "RegExp": "/(?<p>x)?(?<q>s)/d ¦ /s/g",
  "Number": "zero + 1.5",
  "Boolean": "!zero",
  "BigInt": "1n",
  "Symbol": "Symbol.iterator",
  "Date": "new Date(0)",
  "Function": "F(N)",
  "Object": "({ s: N, get [Symbol.toStringTag]() { see§(this); } })",
}).map(([name, forms]) => [name[0] === "%" ? name + "." : name + ".prototype.", spelled(forms)] as const);

/** A replacer that returns new objects never ends. */
const MAX_EVENTS = 100;
const makers = new Map<string, Function>();
const make = (form: string, see: Function) =>
  makers.getOrInsertComputed(
    form,
    () => new Function("see", `"use strict"; const zero = 0, none = ""; return ${form.replaceAll("§", "")}`),
  )(see);
/** Gives each part with an expression for it, and goes on into those for which that is true. */
function walk(x: any, text: string, visit: (x: any, text: string) => unknown, depth = 4): void {
  if (!visit(x, text) || typeof x !== "object" || !x || !depth--) return;
  if (x instanceof Map || x instanceof Set || (x instanceof Iterator && text === "r"))
    return walk([...x], `all(${text})`, visit, depth);
  for (const key of Object.keys(x))
    if (!(+key > 2) && /^\w+$/.test(key) && key !== "toString")
      walk(Object.getOwnPropertyDescriptor(x, key)!.value, `${text}[${+key >= 0 ? key : `"${key}"`}]`, visit, depth);
}
const kindOf = (x: any) =>
  x === null || typeof x === "boolean"
    ? `${x}`
    : Array.isArray(x)
      ? "array"
      : x instanceof RegExp
        ? "pattern"
        : typeof x;

function* casesOf(start: string, receivers: readonly string[], hasOverloads: boolean) {
  const isRead = start.includes("get:");
  const run = new Function("PATH", "o0", "all", `return ${isRead ? start.replace("get:", "") : start + "(...all)"}`);
  const known = new Set<string>();
  let lists = receivers.map(form => [form]);
  for (let count = 0; count <= (isRead ? 0 : 3); count++) {
    for (const forms of lists) {
      const [events, looks, names, before] = [
        [] as string[],
        [] as string[],
        new Map<unknown, string>(),
        new Map<string, unknown>(),
      ];
      const nameOf = (x: unknown) => names.get(x) ?? kindOf(x);
      const values = forms.map((form, n, _, calls = 0) =>
        make(form, (x: unknown) => {
          if (events.push(`${n} gets ${nameOf(x)} as ${form.startsWith("(f") && calls++ % 5}`) > MAX_EVENTS) throw 0;
        }),
      );
      values.forEach((value, n) =>
        walk(value, "o" + n, (x, text) => (Object(x) === x && names.set(x, text), before.set(text, x))),
      );
      function look(x: unknown, text: string) {
        events.push(`${text.replace(/\[\d\]/, "[]")} is ${nameOf(x)}`);
        looks.push(Array.isArray(x) && !names.has(x) ? `${text}.forEach(x => see§(x));` : `see§(${text});`);
        return !names.has(x);
      }
      try {
        walk(run(path, values[0], values.slice(1)), "r", look);
        values.forEach((value, n) =>
          walk(
            value,
            "o" + n,
            (x, text) =>
              before.get(text) === x || (/^all\(\w+\)(\[\d\])?$/.test(text) && Array.isArray(x)) || look(x, text),
          ),
        );
      } catch {}
      if (events.length > MAX_EVENTS) continue;
      const overload = hasOverloads ? values.slice(1, 3).map(x => (x && Object(x) !== x) || kindOf(x)) : "";
      const { size } = known;
      for (const event of events) known.add(`${overload} ${event.replace(/(o\d)\[.*?( |$)/g, "$1[]$2")}`);
      if (known.size === size) continue;
      const call = isRead ? start.replace("get:", "") : `${start}(${forms.slice(1).map((_, n) => "o" + (n + 1))})`;
      const rest = looks
        .join(" ")
        .replaceAll("all(r)", "all")
        .replace(/all\((\w+)\)/g, "[...$1]");
      yield `function run§() { const ${forms.map((form, n) => `o${n} = ${form}`)}, r = ${call}${/\ball\b/.test(rest) ? ", all = [...r]" : ""}; ${rest} }`;
    }
    // Two forms are tried for the third.
    lists = lists.flatMap(forms => (count < 2 ? OPERANDS : [OPERANDS[4], OPERANDS[8]]).map(form => [...forms, form]));
  }
}
const cases = (function* () {
  const heads = (unseal([]), describeWorld()).lines.flatMap(
    line => /^(call|new)\t[^\t@#]*(?=\t)/.exec(line)?.[0] ?? [],
  );
  for (const [head, { length }] of Map.groupBy(heads, head => head)) {
    const [how, code] = head.split("\t");
    const [prefix, receivers] = RECEIVERS.find(([prefix]) => code.startsWith(prefix)) ?? [];
    if (prefix) yield* casesOf(code.replace(prefix, "o0."), receivers!, length > 1);
    else if (code.split(".")[0] in globalThis || code.startsWith("PATH."))
      yield* casesOf((how === "new" ? "new " : "") + code, ["0"], length > 1);
  }
})();
export const call = () => cases.next().value ?? null;

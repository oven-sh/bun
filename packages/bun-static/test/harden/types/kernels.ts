// Cases for the fast paths: a typed function, which the profile sees with its usual operands. Then it gets others, and they change under it.
//
// Where the others have the same type, the solver proves that, and the checks go. Where they do not, the checks have to stay.

import TEXT from "./kernels.txt";
import { formsOf, sectionsOf, type Random } from "./program";

const FORMS = sectionsOf(TEXT);
const THEMES = "IID IID IDXL IXLL IXS IXSS IDXT IDRR IDSBR IDSBR IRQX IDF IXLF IXSM IDXSBRLQTMF".split(" ");
const FIELDS = "x, y, s, b, n";
const STORES = "this.x = x; this.y = y; this.s = s; this.b = b; this.n = n;";
const METHODS = ["m(i) { return this.x + i; }", "get g() { return this.x; }"];
const MAKERS =
  formsOf(`({ ${FIELDS} }) ¦ ({ ${FIELDS} }) ¦ ({ b, s, n, y, x }) ¦ ({ ${FIELDS}, ${METHODS[0]} }) ¦ ({ ${FIELDS}, c: !b, k: "k", u: undefined, w: 1 })
  new Base§(${FIELDS}) ¦ new Base§(${FIELDS}) ¦ new Heir§(${FIELDS}) ¦ { const o = { x, y }; o.s = s; o.b = b; o.n = n; return o; } ¦ ({ ...(b && { b }), x, y, s, n })`);
const SAY = `function say§(v) { if (late) out += (typeof v === "number" ? v || 1 / v : typeof v === "object" ? v && "o" : typeof v === "function" ? "f" : ((typeof v)[0] + v).slice(0, 99)) + " "; }`;

export function kernel({ pick, chance, below }: Random): string {
  const theme = [...pick(THEMES)];
  const params = theme.map((type, n) => type.toLowerCase() + n);
  const [oddness, hooks] = [pick([0, 0, 0.2, 0.5]), chance(0.5)];
  let names = params.length;
  const chosen = (form: string) =>
    form.replace(/«(.*?)»/g, (_, all) =>
      pick(all.split("|") as string[]).replace(/\b(or)+\b/g, s => "|".repeat(s.length / 2)),
    );
  const usual = (type: string) => chosen(pick(FORMS[type + " usual"]));
  const spread = (form: string, type: string): string =>
    chosen(form).replace(/~(CHANGE|[A-Z])\b/g, (_, t) =>
      t[1] ? spread(pick(FORMS[type + " changes"]), type) : other(t),
    );
  function other(type: string): string {
    if (type === "V" || chance(oddness / 4))
      return `(${pick(FORMS[oddness ? "V near" : "I near"].filter(v => type !== "X" || v.length < 9))})`;
    return `(${spread(pick(FORMS[type + (chance(oddness) ? " odd" : " near")]), type)})`;
  }
  function fill(type: string, depth: number, scope: string[]): string {
    const named = (t: string) => scope.filter(name => name[0] === t.toLowerCase());
    if (type === "H") return hooks ? "hook§()" : "0";
    if (type === "V") type = pick([...theme, "B"]);
    if (type === "Z" && depth <= 0) return `say(${fill("V", 1, scope)});`;
    if (type !== "Z" && (depth <= 0 || chance(0.2))) {
      const [all, constants] = [named(type), FORMS[type + " constants"]];
      if (all.length && (!constants || chance(0.7))) return pick([pick(all), all.at(-1)!]);
      if (type !== "B" || depth < 0) return `(${pick(constants)})`;
    }
    const wrappers = type === "Z" ? [] : [`B ? ${type} : ${type}`, `H, ${type}`, `${type} «??|oror|&&» ${type}`];
    for (;;) {
      const form = chosen(pick(wrappers.length && chance(0.15) ? wrappers : FORMS[type + " forms"]));
      const needed = [...form.matchAll(/\$([a-z])\b|\b([RLQTMF])\b/g)].map(m => m[1] ?? m[2]);
      if (needed.some(t => !named(t).length) || (!named("s").length && /\bS\b/.test(form) && chance(0.8))) continue;
      const [id, variables] = [names++, new Map<string, string>()];
      const inner = [...scope, ...new Set(form.match(/\b[a-su-z](?=#)/g)?.map(name => name + id))];
      // A variable is there in statements, and in the function whose parameter it is.
      const isInside = (hole: string, before: string) => hole === "Z" || /=> [^()]*$/.test(before);
      const text = form
        .replaceAll("#", `${id}`)
        .replace(/\$([a-z])\b|\b[IDXSBRLQTMFVZH]\b/g, (hole, variable, at, all) => {
          if (variable) return variables.getOrInsert(variable, pick(named(variable)));
          return fill(
            hole,
            type === "Z" && hole !== "Z" ? 1 + below(2) : depth - 1,
            isInside(hole, all.slice(0, at)) ? inner : scope,
          );
        });
      return type === "Z" ? text.replace(/\bconst (?=[[{]|\w\d)/g, "let ") : `(${text})`;
    }
  }
  const body =
    Array.from({ length: 1 + below(3) }, () => fill("Z", 2, params)).join("\n  ") +
    `\n  return ${fill("V", 2, params)};`;
  const used = params.filter(name => new RegExp(`\\b${name}\\b`).test(body));
  const typeOf = (name: string) => name[0].toUpperCase();
  const changes = used.flatMap(name =>
    FORMS[typeOf(name) + " changes"]
      ? [0, 1].map(() => spread("~CHANGE", typeOf(name)).replace(/\bo\b(?! =>|\)\)\()/g, name))
      : [],
  );
  const scalars = used.filter(name => /^[id]/.test(name)).map(name => `say(${name});`);
  const after = {
    r: "say(%?.x), say(%?.y), say(%?.s), say(%?.b), say(%?.z);",
    l: "say(%?.length), say(%?.[0]), say(%?.[2]);",
    t: "say(%?.[0]), say(%?.[1]);",
  };
  const call = pick(["kernel§", "kernel§", "far.hide(kernel§)"]);
  const operand = (name: string, n: number) =>
    `const ${name} = ${[0, 1, 2, 3].map(k => `(k >> ${3 * (n % 9)} & 7) === ${k + 1} ? ${other(typeOf(name))} : `).join("")}(${usual(typeOf(name))});`;
  let text = `function kernel§(${used}) {\n  ${body.replace(/\n  return/, end => " " + scalars.join(" ") + end)}\n}
function once§(n, k) {
  ${used.map(operand).join("\n  ")}
  ${hooks && changes.length ? `if (late) (wait§ = k >> 27 & 3), (pending§ = () => { switch (k % ${changes.length + 1}) { ${changes.map((c, n) => `case ${n}: ${c}; break;`).join(" ")} } });` : ""}
  try { say(${call}(${used})); } catch (e) { say(e.name); }
  ${chance(0.7) ? used.map(name => after[name[0] as "r"]?.replaceAll("%", name) ?? "").join(" ") : ""}
}
function run§(n) { for (let k = late ? 24 : 1; k--; ) once§(n, late ? Math.imul(k + 24 * n, 0x9e3779b1) >>> 2 : 0); }`;
  const needs = (name: RegExp, declaration: string) => name.test(text) && (text = declaration + "\n" + text);
  needs(/kept§/, 'let kept§ = make(1, 1.5, "k", true, null);');
  needs(/\bmake\(/, `const make§ = (${FIELDS}) => ${pick(MAKERS)};`);
  needs(
    /Heir§/,
    `class Heir§ extends Base§ { ${pick(["", "z = 1;", "#p = 2; m(i) { return super.m(i) + this.#p++; }"])} }`,
  );
  needs(
    /Base§/,
    `class Base§ { ${pick(["", "x; y;", "x = 0; b = false;"])} constructor(${FIELDS}) { ${STORES} } ${METHODS.join(" ")} }`,
  );
  needs(/first§|closure§/, "function first§(i, j = 2) { return i * j; } const closure§ = c => i => i + c++;");
  needs(/hook§|wait§/, "let pending§, wait§ = 0; function hook§() { if (--wait§ === 0) pending§(); }");
  return `${SAY}\n${text}`.replace(/\b(say|make)\(/g, "$1§(");
}

/** Ways to call "@" with the depth "d". Each has its declarations in front of a "~". */
const EDGES =
  formsOf(`~ @(d) ¦ ~ @(d) ¦ ~ @(d) ¦ ~ @?.(d) ¦ ~ @.call(null, d) ¦ ~ @.apply(null, [d]) ¦ ~ @(...[d]) ¦ ~ @(d, 1, 2, 3, 4, 5) ¦ ~ (() => 1 + @(d))() ¦ ~ (f => 1 + f(d))(@) ¦ ~ far.hide(@)(d) ¦ ~ (d & 1 ? @ : x => 1 + @(x))(d)
  const % = @.bind(null); ~ %(d) ¦ const % = { m: @ }; ~ %.m(d) ¦ const % = { m: @ }; ~ %["m" + none](d) ¦ const % = [@]; ~ %[zero](d) ¦ const % = new Map([[1, @]]); ~ %.get(1)(d) ¦ let % = x => x; ~ (late && (% = @), %(d))
  const % = [${Array.from({ length: 17 }, (_, n) => `() => ${n}`)}, @]; ~ %[17 + zero](d) ¦ function %(d, x = @(d)) { return x; } ~ %(d) ¦ function %(d) { this.x = @(d); } ~ new %(d).x ¦ function %(_, d) { return 1 + @(d); } ~ %\`\${d}\`
  class % { constructor(d) { this.x = @(d); } } ~ new %(d).x ¦ class % { x = @(depth§); } ~ new %().x ¦ class % extends class { constructor(d) { this.x = @(d); } } {} ~ new %(d).x ¦ class % { static #m(d) { return 1 + @(d); } static m(d) { return 1 + %.#m(d); } } ~ %.m(d)
  class % extends class { m(d) { return 1 + @(d); } } { m(d) { return 1 + super.m(d); } } ~ new %().m(d) ¦ class % { get x() { return 1 + @(depth§); } } ~ new %().x ¦ ~ (class { static x = @(d); }).x
  const % = { get x() { return 1 + @(depth§); } }; ~ «%.x|%["x" + none]|({ ...% }).x|Object.values(%)[0]|Object.assign({}, %).x|JSON.stringify(%).length|(({ ...o }) => o.x)(%)|(late ? % : { x: 1 }).x» ¦ const % = { set x(d) { @(d); } }; ~ («%.x|%["x" + none]|(late ? % : { x: 1 }).x» = d)
  const % = { «valueOf|[Symbol.toPrimitive]»() { return 1 + @(depth§); } }; ~ «+%|-%|% * 1|% + 1|(% & 1)|(% < 1)|(% == 1)|Math.abs(%)|Math.max(%, 1)|"a".charCodeAt(%)|[1].at(%)|(late ? % : 1) - 1|(new Uint8Array(1)[0] = %, 1)»
  const % = { toString() { return @(depth§), "s"; } }; ~ «\`\${%}\`.length|String(%).length|("" + %).length|({ s: 1 })[%]|(% in {})|"s".startsWith(%)|/s/.test(%)» ¦ const % = { toJSON() { return 1 + @(depth§); } }; ~ JSON.stringify(%).length
  const % = { [Symbol.hasInstance](d) { return !@(d); } }; ~ (d instanceof %) ¦ const % = new Proxy({}, { «get|has|getPrototypeOf»() { return @(depth§), null; } }); ~ (%.x, "x" in %, % instanceof Map)
  const % = { [Symbol.iterator]: () => ({ next: () => ({ done: !!(@(depth§), 1) }) }) }; ~ «[...%].length|(([x]) => 1)(%)|new Set(%).size|(() => { for (const x of %); })()» ¦ const % = { [Symbol.iterator]: () => ({ next: () => ({}), return: () => (@(depth§), {}) }) }; ~ (([x]) => 1)(%)
  function* %(d) { yield @(d); } ~ «%(d).next().value|[...%(d)][0]|(function* () { yield* %(d); })().next().value» ¦ ~ [d].«map|filter|flatMap»(@).length ¦ ~ [d].«some|every|find|forEach»(«@|x => 1 + @(x)») ¦ ~ [d, d].«sort|reduce»(@).length
  ~ new Set([d]).forEach(@) ¦ ~ "s".replace(«"s"|/s/», () => 1 + @(d)).length ¦ ~ Array.from([d], @)[0] ¦ ~ Reflect.apply(@, null, [d]) ¦ const % = Object.defineProperty([1], 0, { get: () => 1 + @(depth§) }); ~ «%[0]|(late ? % : [1])[zero]|%.at(0)|%.includes(1)»`);

/** Functions that call each other without end, which the profile may not have seen. One of them has to check the stack. */
export function cycle({ pick, chance }: Random): string {
  if (chance(0.15)) {
    // An accessor that has no call.
    const [member, use] = pick([
      ["get x() { return this.next ? this.next.x + 1 : 0; }", "first.x"],
      ["set x(v) { if (this.next) this.next.x = v; this.v = v; }", "first.x = 1"],
    ]);
    const make = pick(["new Link§(next)", "({ __proto__: Link§.prototype, next })", `({ next, ${member} })`]);
    return `class Link§ { constructor(next) { this.next = next; } ${member} } const link§ = next => ${make};
function run§(n) { const first = link§(link§(link§(null))); if (late && n === 1) first.next = first; try { see§(${use}); } catch (e) { see§(e instanceof RangeError); } }`;
  }
  const names = Array.from({ length: pick([1, 1, 1, 2, 2, 3, 6]) }, (_, n) => `f${n}_§`);
  const functions = names.map((name, n) => {
    const [declarations, call] = (chance(1 / names.length) ? pick(EDGES) : EDGES[0])
      .replace(/«(.*?)»/g, (_, all) => pick(all.split("|")))
      .replaceAll("@", names[(n + 1) % names.length])
      .replaceAll("%", "of_" + name)
      .split("~");
    return `${declarations} function ${name}(d) { if (d <= 0) return 0; depth§ = --d; return 1 + (${call}); }`;
  });
  return `let depth§ = 0;\n${(chance(0.5) ? functions : functions.reverse()).join("\n")}
function run§(n) { try { see§(${pick(names)}(late && n === 1 ? 1e9 : ${pick([0, 1, 2, 7])})); } catch (e) { see§(e instanceof RangeError); } }`;
}

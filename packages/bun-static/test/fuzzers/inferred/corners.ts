// Small programs that cross the ways to make an object with the ways to change and to look at one, on both sides of the snapshot.
// Each has only a few of them, since one that a closed program lacks would hide the others. Operands log when they are evaluated.
//
//   #o an object   #k a name   #K a computed key   #v a value   #x a variable   #C a class   #<list> an entry of that list

import { list } from "./forms";
import { Random, withHelpers } from "./programs";

const LISTS: Record<string, string[]> = {
  value: list(
    `1 ¦ 2 ¦ Z ¦ 0.5 ¦ -0 ¦ NaN ¦ 2147483648 ¦ "a" ¦ "s" + ++fuel ¦ "t" + ++fuel ¦ null ¦ undefined ¦ true ¦ #o ¦ #o ¦ #x ¦ [++fuel] ¦ { #k: "u" + ++fuel } ¦ #make ¦ #read ¦ #read ¦ #effect, #v ¦ log(#n), #v ¦ () => #x ¦ function () { return this?.#k; } ¦ S ¦ #converts ¦ --fuel % 3 ? #v : #v ¦ --fuel % 3 ? #v : fail(#n)`,
  ),
  key: list(
    `"#k" ¦ "#k" ¦ Z ? "#k" : "#k" ¦ --fuel & 1 ? "#k" : "#k" ¦ "x#k".slice(Z + 1) ¦ "x#k".slice(Z + 1) ¦ "abc"[++fuel & 1] ¦ 0 ¦ 1 ¦ Z ¦ Z + 2 ¦ Z - 1 ¦ -Z ¦ Z + 0.5 ¦ "0" ¦ "" + Z ¦ "01" ¦ S ¦ --fuel & 1 ? S : "#k" ¦ --fuel & 1 ? 0 : "#k" ¦ undefined ¦ Z ? 0 : undefined ¦ "undefined" ¦ null ¦ !Z ¦ "xtrue".slice(Z + 1) ¦ "NaN" ¦ Z / Z ¦ 4294967295 ¦ ["#k"] ¦ { toString() { log(#n); #effect; return #K; } } ¦ log(#n), #K ¦ #effect, #K`,
  ),
  converts: list(
    `{ valueOf() { log(#n); return #v; } } ¦ { toString() { log(#n); #effect; return "c" + fuel; } } ¦ { [Symbol.toPrimitive](h) { log(h); #effect; return fuel; } }`,
  ),
  member: list(
    `#k: #v ¦ #k: #v ¦ #k: #v ¦ [#K]: #v ¦ 0: #v ¦ 1: #v ¦ ...#o ¦ ...#v ¦ #accessor ¦ #accessor ¦ #k() { return #v; } ¦ __proto__: null ¦ __proto__: #o ¦ kind: "#k"`,
  ),
  accessor: list(
    `get #k() { log(#n); return #v; } ¦ get #k() { return this._; } ¦ set #k(v) { log(text(v)); this._ = v; } ¦ set #k(v) { #guarded } ¦ get #k() { #guarded return 1; } ¦ get [#K]() { return #v; } ¦ get 0() { return #n; } ¦ get #k() { return super.#k; }`,
  ),
  element: list(
    `#k = #v; ¦ #k; ¦ #k; ¦ #k = this.#k; ¦ #k = dump(this); ¦ #k = () => this.#k; ¦ 0 = #v; ¦ [S] = #v; ¦ #accessor ¦ #accessor ¦ #k() { return this.#k; } ¦ #k() { return super.#k; } ¦ #k(v) { #guarded } ¦ static #k = #n; ¦ static #accessor ¦ *[Symbol.iterator]() { try { yield this.#k; yield #v; } finally { log(#n); } } ¦ valueOf() { return this.#k; } ¦ toJSON() { return this.#k; }`,
  ),
  step: list(
    `this.#k = v; ¦ this.#k = #v; ¦ this.#k = #v; ¦ this.#k = this.#k; ¦ this.#k ??= v; ¦ this.#k = this; ¦ this[#K] = v; ¦ if (--fuel & 1) { #step } ¦ if (--fuel & 1) { #step #step } else { #step #step } ¦ for (let n = fuel-- & 3; n--;) { #step } ¦ try { #step if (--fuel & 1) fail(1); #step } catch { #step } ¦ try { #step } finally { #step } ¦ for (const n of [1, 2]) { #step } ¦ #guarded ¦ log(dump(this)); ¦ log(text(this.#k)); ¦ log("#k" in this); ¦ #x = this; ¦ if (--fuel & 1) return; ¦ if (--fuel % 3 === 0) throw 1; ¦ if (--fuel & 1) return #v; ¦ delete this.#k; ¦ Object.assign(this, #o); ¦ Object.freeze(this); ¦ init.call(this, v); ¦ this.init(v); ¦ (() => { #step })(); ¦ { const self = --fuel & 1 ? this : #o; self.#k = v; } ¦ ({ #k: this.#k = #v } = #o); ¦ log(new.target?.name);`,
  ),
  make: list(`
    {} ¦ { #member } ¦ { #member, #member } ¦ { #member, #member, #member } ¦ { a: #v, b: #v } ¦ { b: #v, a: #v } ¦ new #C(#v) ¦ new #C(#v) ¦ new #C(#v) ¦ new (--fuel & 1 ? #C : #C)(#v) ¦ Object.create(#o) ¦ Object.create(#C.prototype) ¦ Object.create(null) ¦ Object.create({ #member }) ¦ #C.prototype ¦ #C
    [] ¦ [#v, #v] ¦ [#v, , #v] ¦ [1, 2, 3] ¦ Array(2).fill(#v) ¦ new Array(2) ¦ [...#o] ¦ new Uint8Array(2) ¦ new Float64Array(2) ¦ (function () { return arguments; })(#v, #v) ¦ () => #v ¦ new Map([[1, #v]]) ¦ new Set([#v]) ¦ /a/.exec("a" + Z) ¦ "ab" + Z
    Object.freeze(#make) ¦ Object.seal(#make) ¦ Object.preventExtensions(#make) ¦ Object.assign(#make, #o) ¦ Object.defineProperty(#make, #K, #descriptor) ¦ Object.fromEntries([[#K, #v]]) ¦ JSON.parse('{"#k":' + Z + ',"#k":[1]}') ¦ copy(#make, #o) ¦ --fuel & 1 ? #make : #make ¦ new (class { #element #element })() ¦ new (function () { this.#k = #v; })() ¦ steps([#v, #v]) ¦ (function* () { try { #x = yield #v; yield #v; } finally { log(#n); } })()
  `),
  descriptor: list(
    `{ value: #v } ¦ { value: #v, writable: true, enumerable: true, configurable: true } ¦ { value: #v, writable: #flag, enumerable: #flag, configurable: #flag } ¦ { enumerable: #flag } ¦ { writable: #flag } ¦ { configurable: false } ¦ { get() { log(#n); return #v; }, enumerable: #flag, configurable: #flag } ¦ { get() { return this._; }, set(v) { this._ = v; }, enumerable: true, configurable: true }`,
  ),
  place: list(`#o.#k ¦ #o.#k ¦ #o[#K] ¦ #o[#K] ¦ #x ¦ #o.#k.#k`),
  effect: list(`
    #place = #v ¦ #place = #v ¦ #o.#k = #v ¦ #o[#K] = #v ¦ #place += #v ¦ #place -= #v ¦ #place++ ¦ --#place ¦ #place ??= #v ¦ #place ||= #v ¦ #place &&= #v ¦ #place = #place = #v ¦ delete #o.#k ¦ delete #o[#K] ¦ delete #v?.#k ¦ #O = #make ¦ #O = #o
    [#place, #place] = [#v, #v] ¦ [#place = #v, #place] = #o ¦ [#place, ...#place] = #o ¦ [, #place] = #o ¦ { #k: #place, #k: #place = #v } = #o ¦ { [#K]: #place, ...#place } = #o ¦ { #k: #x, ...#O } = #o
    Object.assign(#o, #o) ¦ Object.assign(#o, #make, #v) ¦ copy(#o, #o) ¦ Object.defineProperty(#o, #K, #descriptor) ¦ Object.defineProperty(#o, "#k", #descriptor) ¦ Object.defineProperties(#o, Object.getOwnPropertyDescriptors(#o)) ¦ Object.freeze(#o) ¦ Object.seal(#o) ¦ Object.preventExtensions(#o) ¦ Object.setPrototypeOf(#o, #o) ¦ Reflect.deleteProperty(#o, #K) ¦ Reflect.set(#o, #K, #v)
    #o.push?.(#v) ¦ #o.pop?.() ¦ #o.length = fuel & 1 ¦ #o.#k?.(#v) ¦ init.call(#o, #v) ¦ #C.call(#o, #v) ¦ #C.prototype.#k = #v ¦ delete #C.prototype.#k
  `),
  read: list(`
    #o.#k ¦ #o.#k ¦ #o[#K] ¦ #o[#K] ¦ #v?.#k?.#k ¦ #v?.[#K] ¦ #o.length ¦ #K in #o ¦ "#k" in #o ¦ Object.hasOwn(#o, #K) ¦ #o.hasOwnProperty("#k") ¦ #o.propertyIsEnumerable(#K) ¦ Object.keys(#o) ¦ Object.keys(#o).length ¦ Object.values(#o) ¦ Object.entries(#o) ¦ Reflect.ownKeys(#o).map(String).sort() ¦ Object.getOwnPropertySymbols(#o) ¦ Object.getOwnPropertyDescriptor(#o, #K) ¦ JSON.stringify(#o) ¦ { ...#o } ¦ [...#o]
    Object.isFrozen(#o) ¦ Object.isSealed(#o) ¦ Object.isExtensible(#o) ¦ #o instanceof #C ¦ #o.constructor === #C ¦ Object.getPrototypeOf(#o) === #o ¦ #o.isPrototypeOf(#o) ¦ #o === #v ¦ #v == #v ¦ #v < #v ¦ #v >= #v ¦ #v + #v ¦ #v + "" + #v + #v ¦ #v * #v ¦ #v >>> #v ¦ \`\${#v}\${#v}\` ¦ typeof #o.#k ¦ [#o.#k, #effect, #o.#k] ¦ first(#o[#K], #effect) ¦ #o[#K](#v) ¦ #o.#k.call(#o, #v) ¦ #o.#k.apply(#o, [#v]) ¦ (#v?.#k)(#v) ¦ new #o.constructor(#v) ¦ Math.floor(#v / #v) ¦ [#o, #v].indexOf(#o) ¦ new Set([#o, #o, #v]).size ¦ ({ a: 1, b: [2] })[#K] ¦ [1, { a: 2 }][#K]
  `),
  statement: list(`
    for (const k in #o) log(k); ¦ for (const k in #o) { log(k); break; } ¦ for (const k in o0) { log(k + text(o0[k])); #effect; } ¦ for (const k of Object.keys(o0)) { #effect; log(k + text(o0[k])); } ¦ for (const k in o0) { const v = o0[k]; #effect; #o[k] = v; } ¦ for (#place in #o) log(#n);
    for (const v of #o) { if (--fuel < 0) break; #effect; log(dump(v)); } ¦ { const t = #o; for (let n = 0; n < t.length && n < 5; n++) { #effect; log(dump(t[n])); } } ¦ { const t = #o, k = #K; if (Object.hasOwn(t, k)) { #effect; log(dump(t[k])); } } ¦ { const k = #K; #o[k] = #o[k]; } ¦ { const k = #K, v = #o[k]; #o[k] = v === undefined ? #v : v; }
    { const t = #read; #effect; log(dump(t)); } ¦ { const t = #o; if (t.#k === #v) log(dump(t)); else log(text(t.#k)); } ¦ { const t = #o; switch (t.#k) { case #v: log(dump(t)); break; case #v: log(1); default: log(text(t.#k)); } } ¦ { const t = #v; if (t instanceof #C) { #effect; log(dump(t.#k)); } else log(dump(t)); } ¦ { const { #k: p = #v, [#K]: q, ...r } = #o; log(dump([p, q, r])); } ¦ { const [p = #v, { #k: q } = #o, ...r] = #o; log(dump([p, q, r])); }
  `),
};
const CHAINS: Record<string, string[]> = {
  value: list(`++fuel ¦ "s" + ++fuel ¦ [++fuel] ¦ #n`),
  key: list(`"#k" ¦ "x#k".slice(Z + 1) ¦ --fuel & 1 ? "#k" : "#k"`),
  make: list(
    `{ #accessor } ¦ { a: #v, b: #v } ¦ { #k: #v, #accessor } ¦ Object.create(o0 ?? null) ¦ Object.create(o0 ?? null) ¦ Object.create(#o ?? {}) ¦ Object.create(#o ?? {}, { #k: #descriptor }) ¦ Object.defineProperty(#make, "#k", #descriptor) ¦ Object.defineProperty(#make, "#k", #descriptor) ¦ new #C(#v) ¦ #C.prototype ¦ Object.freeze(#make) ¦ Object.seal(#make)`,
  ),
  effect: list(
    `#o.#k = #v ¦ #o.#k = #v ¦ #o[#K] = #v ¦ #o[#K] = #v ¦ delete #o.#k ¦ delete #o[#K] ¦ Object.assign(#o, { #k: #v }) ¦ Object.defineProperty(#o, #K, #descriptor) ¦ Object.freeze(#o) ¦ Object.preventExtensions(#o) ¦ #O = #make`,
  ),
  read: list(
    `#o.#k ¦ #o[#K] ¦ #K in #o ¦ Object.getOwnPropertyDescriptor(#o, #K) ¦ { ...#o } ¦ Object.keys(#o) ¦ Object.isFrozen(#o) ¦ JSON.stringify(#o)`,
  ),
};
const many = (count: number, form: (n: number) => string) => Array.from({ length: count }, (_, n) => form(n)).join();
/** Past the sizes at which inference or a layout goes another way. */
const LARGE: Record<string, string[]> = {
  make: [5, 13, 26].flatMap(count => [
    `[${many(count, n => `{ k${n}: fuel, #k: ${n % 4 ? n : '"s" + fuel'} }`)}, #make][++fuel % 2 ? ${count} : fuel % ${count}]`,
    `{ ${many(3 * count, n => `k${n}: ${["fuel", "fuel > 100", '"s" + fuel', "fuel / 2"][n % 4]}`)}, #member }`,
    `(t => (${many(count, n => `++fuel % 3 && (t.k${n} = "s" + fuel)`)}, t))(#make)`,
  ]),
  key: [3, 5, 170].map(count => `["a", "b", ${many(count, n => `"k${n}"`)}][++fuel % 5]`),
};
/** Functions, classes and built-ins with state, which the image has to take over from the build. */
const STATEFUL: Record<string, string[]> = {
  make: list(`
(c => ({ a: v => c = v, b: () => c }))(#v) ¦ (c => ({ get a() { return c; }, set a(v) { c = v; }, b() { return c += 1; } }))(#v) ¦ (() => { const t = {}; for (let n = 0; n < 2; n++) t["ab"[n]] = () => n += 2; return t; })() ¦ (function () { return { a: () => this, b: v => arguments[0] = v ?? arguments[0] }; }).call(#make, #v) ¦ (() => { try { throw #v; } catch (e) { return { a: () => e, b: v => e = v }; } })() ¦ ((p, a = () => p) => ({ a, b(v) { p = v; } }))(#v) ¦ (() => { return { a: () => late, b: v => late = v }; let late; })() ¦ (c => ({ a: v => () => c = v, b: function self(v) { return v === 1 ? c : self(1); } }))(#v)
counter(#v) ¦ counter(#v) ¦ new (mixin(#C, #v))(#v) ¦ new (mixin(mixin(#C, #v), #v))(#v) ¦ mixin(#C, #v) ¦ new Secret(#v) ¦ new Secret(#v) ¦ Secret ¦ { a: init.bind(#o, #v), b: first.bind(null, #v) } ¦ new (#C.bind(null, #v))() ¦ { __proto__: counter(#v), a(v) { return super.a(v); } }
(m => (m.delete(1), { a: v => m.set(v, fuel).size, b: () => [...m] }))(new Map([[1, 2], [#v, #v]])) ¦ (m => ({ a: v => m.set(Object(v), fuel) && 1, b: v => m.get(v) }))(new WeakMap([[#make, #v]])) ¦ (l => ({ a: l.push.bind(l), b: () => l.shift() }))([#v, #v]) ¦ (u => ({ a: u, b: u.subarray(1) }))(new Int16Array(3)) ¦ (r => ({ a: () => r.test("aab"), b: () => r.lastIndex }))(/a/g) ¦ new Failure(#v) ¦ new Table([[#v, #v]]) ¦ Object(#v) ¦ { a: Symbol.for("a"), b: Symbol() }
`),
  effect: list(
    `#o.#k(#v) ¦ #o.#k(#v) ¦ #x = #o.#k ¦ #x = #o.#k(#v) ¦ #x?.(#v) ¦ #O = #make ¦ #o.#k = #o.#k ¦ #o.#k.call(#o, #v) ¦ #O = new #o(#v)`,
  ),
  read: list(
    `#o.#k() ¦ #o.#k(#v) ¦ #o.#k ¦ #o.#k === #o.#k ¦ #x?.() ¦ #o.#k.length ¦ #o instanceof #o.constructor ¦ #o.constructor === #o.constructor ¦ new #o.constructor(#v).#k(#v) ¦ Secret.b(#o)`,
  ),
};
const MAKERS = {
  counter: "function counter(c) { let n = 0; return { a(v) { c = v; return ++n; }, b: () => [c, n] }; }",
  mixin:
    "function mixin(Base, c) { return class extends Base { #p = c; static a(v) { return c = v; } a(v) { return [this.#p = v, c, super.b?.()]; } b() { return this.#p; } }; }",
  Secret:
    "class Secret { #p; static #n = 0; constructor(v) { this.#q = v; } set #q(v) { this.#p = v; Secret.#n++; } #m() { return this.#p; } a(v) { [this.#q] = [v]; } b() { return this.#m(); } static a() { return this.#n; } static b(o) { return #p in o && o.#p; } }",
  Failure:
    'class Failure extends Error { constructor(v) { super("m", { cause: v }); this.a = v; } b() { return [this.cause, this.message]; } }',
  Table: "class Table extends Map { a(v) { return super.set(v, fuel).size; } b() { return [...this]; } }",
};
const NAMES = "length name kind value done size index then toString valueOf undefined NaN true".split(" ");

function corner(seed: number): string {
  const random = new Random(seed);
  const names = ["a", "b", ...random.times(0, 1, () => (random.chance(0.3) ? random.pick(NAMES) : "c"))].slice(
    random.below(2),
  );
  const chosen = new Map(
    Object.entries(LISTS).map(([name, all]) => [name, random.times(2, 5, () => random.pick(all))]),
  );
  const [objects, classes] = [1 + random.below(3), 1 + random.below(2)];
  // What an object inherits and which attributes a key has matter most when few other things go on.
  const isChain = random.chance(0.35);
  if (isChain)
    for (const name in CHAINS)
      chosen.set(
        name,
        random.times(2, 4, () => random.pick(CHAINS[name])),
      );
  const special: typeof LARGE = isChain ? {} : random.pick([{}, {}, LARGE, STATEFUL, STATEFUL]);
  for (const name in special) chosen.get(name)!.splice(0, 2, ...random.times(2, 3, () => random.pick(special[name])));
  // Known: a symbol on the left of an operator throws before the right operand is converted, and a typed array ignores attributes under null or true.
  const drop = (name: string, pattern: RegExp, other: string) =>
    chosen.set(
      name,
      chosen.get(name)!.map(form => (pattern.test(form) ? other : form)),
    );
  if (chosen.get("value")!.includes("#converts")) drop("value", /^S$/, "3");
  if (/Uint8|Float64/.test(chosen.get("make")!.join()) && /seal|prevent|define/.test([...chosen.values()].join()))
    drop("key", /null|true|undefined|!Z/, "0");
  // Known: in a closed program, a store misses what a computed key has defined in front of an inherited property.
  const inherits = isChain || /accessor|create|__proto__/.test(chosen.get("element")!.join() + chosen.get("make"));
  for (const [name, forms] of inherits && Number.isInteger(seed) ? chosen : [])
    chosen.set(
      name,
      forms.map(form => form.replace("#K, #descriptor", '"#k", #descriptor')),
    );
  const SIMPLEST: Record<string, string> = {
    value: '"v" + fuel',
    key: '"a"',
    make: "{}",
    step: "",
    effect: "0",
    read: "0",
    place: "x0",
    member: "a: 1",
  };
  let numbers = 0;
  function expand(form: string, depth: number, hasThis = false): string {
    return form.replace(/#(\w+)/g, (_, word) => {
      if (word === "k") return random.pick(names);
      if (word === "n") return `${++numbers}`;
      if (word === "o" && hasThis && random.chance(0.5)) return "this";
      if (word === "o" || word === "O") return `o${random.below(objects)}`;
      if (word === "x") return `x${random.below(2)}`;
      if (word === "C") return `C${random.below(classes)}`;
      if (word === "flag") return random.pick(["true", "false", "!Z"]);
      if (word === "guarded") return expand("if ((fuel -= 9) > 0) #effect;", depth, true);
      const name = word === "v" ? "value" : word === "K" ? "key" : word;
      const text =
        (depth <= 0 ? SIMPLEST[name] : undefined) ?? expand(random.pick(chosen.get(name)!), depth - 1, hasThis);
      return /value|key|make|effect|read|converts/.test(name) ? `(${text})` : text;
    });
  }
  const several = (least: number, most: number, form: string) =>
    random.times(least, most, () => expand(form, 2)).join("\n");
  const guarded = (form: string) => `try { ${expand(form, 3)} } catch (e) { caught(e); }`;
  const isOld = random.chance(0.3);
  const declarations = random.times(classes, classes, n => {
    const extendsFirst = n > 0 && random.chance(0.7);
    const steps = several(0, 4, "#step");
    if (isOld)
      return `function C${n}(v) { ${extendsFirst ? "C0.call(this, v);" : ""} ${steps} }\n${extendsFirst ? "C1.prototype = Object.create(C0.prototype);" : ""}`;
    return `class C${n} ${extendsFirst ? "extends C0" : ""} { ${several(0, 3, "#element")} constructor(v) { ${extendsFirst ? random.pick(["super(v);", "super(v);", "const f = () => this; if (fuel % 5 === 0) f(); super(f);"]) : ""} ${steps} } }`;
  });
  declarations.push(`function init(v) { ${several(3, 3, "this.#k = #v;")} }`);
  if (declarations.some(text => text.includes("this.init"))) declarations.push("C0.prototype.init = init;");
  const variables = `let x0, x1, ${random.times(objects, objects, n => `o${n}`)};`;
  const starts = random.times(objects, objects, n => guarded(`o${n} = #make;`));
  const looks = ["log(dump(#read));", "log(text(#read));", random.pick(["log(dump(#o));", "log(text(#o.#k));"])];
  const actions = random.times(4, 14, () =>
    guarded(random.pick(["#effect;", "#effect;", "log(text(#effect));", "#statement", ...looks])),
  );
  const all = [...starts, ...actions];
  for (const [name, text] of Object.entries(MAKERS))
    if ([...declarations, ...all].join().includes(name)) declarations.push(text);
  const boundary = random.pick([
    0,
    isChain || special === STATEFUL ? starts.length + 2 : 0,
    starts.length,
    random.below(all.length),
  ]);

  const isLocal = !boundary && random.chance(0.7);
  let early = all.slice(0, boundary).join("\n") + (!boundary && random.chance(0.2) ? "run();" : "");
  let outer = variables;
  // Constants are what most of the lookups of a real program start from.
  if (
    boundary >= starts.length &&
    random.chance(0.6) &&
    !/\bo\d (=[^=]|})/.test([...declarations, ...actions].join())
  ) {
    outer = variables.replaceAll("o", "p");
    early =
      starts.map((text, n) => `${text.replace(/\bo(\d)/g, "p$1")}\nconst o${n} = p${n};\n`).join("") +
      all.slice(starts.length, boundary).join("\n");
  }
  return withHelpers(`${outer}\n${declarations.join("\n")}\n${early}
function run() {\n${isLocal ? variables : ""}\n${all.slice(boundary).join("\n")}\n}
Z = process.argv.length - 2;
for (let n = 0; n < 3; n++) { fuel = 100 + n; run(); }
console.log(out);`);
}

/** An open program takes long to build whatever its size, so it gets several. */
export function corners(seed: number, count: number) {
  if (count === 1) return corner(seed);
  const own =
    /(?<![."\w])([oxpC]\d|run|init|counter|mixin|Secret|Failure|Table|out|fuel|Z|S|log|text|dump|caught|copy|steps|first|fail)\b|(?<=\.\.\.)[oxp]\d/g;
  const halves = Array.from({ length: count }, (_, n) =>
    corner(seed + n / count)
      .replace(own, `$&_${n}`)
      .split(/(?=^Z_\d+ = process)/m),
  );
  return [0, 1].flatMap(half => halves.map(parts => parts[half])).join("\n");
}

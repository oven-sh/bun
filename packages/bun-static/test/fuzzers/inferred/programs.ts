// Random programs in the whole language. They are mostly well typed, since a program that mixes everything gets no optimization.

import { ANY_TYPE, COMPOUND, OF_KIND, SIMPLE } from "./forms";

export class Random {
  #state: number;
  constructor(seed: number) {
    this.#state = Bun.hash.crc32(`${seed}`);
  }
  next() {
    let t = (this.#state = (this.#state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  }
  below = (n: number) => Math.floor(this.next() * n);
  chance = (p: number) => this.next() < p;
  pick = <T>(list: readonly T[]) => list[this.below(list.length)];
  times = <T>(least: number, most: number, make: (n: number) => T) =>
    Array.from({ length: least + this.below(most - least + 1) }, (_, n) => make(n));
  shuffled = <T>(list: readonly T[]) =>
    list
      .map(x => [this.next(), x] as const)
      .sort((a, b) => a[0] - b[0])
      .map(x => x[1]);
}

interface Type {
  kind: string;
  id: number;
  /** An element or a result. */
  of?: Type;
  params?: Type[];
  fields?: [string, Type][];
  methods?: [string, Type][];
  /** The classes that make one. */
  makers?: string[];
}
interface Variable {
  name: string;
  type: Type;
  mutable?: boolean;
  /** A function that cannot lead back to its caller. */
  isEarlier?: boolean;
}
interface Frame {
  result?: Type;
  yields?: Type;
  awaits?: boolean;
  mayRecurse?: boolean;
  jumps: string[];
}

export const EDGES =
  "0 1 2 3 7 8 31 32 127 128 255 256 65535 65536 536870911 536870912 1073741823 1073741824 2147483646 2147483647 2147483648 4294967295 4294967296 94906267 4503599627370496 9007199254740991 9007199254740992".split(
    " ",
  );
const DOUBLES = "0.5 (-0.5) (-0) NaN Infinity (-Infinity) 1.5 1e21 2147483647.5 5e-324 0.1 9223372036854775808".split(
  " ",
);
const FIELDS = ["a", "b", "c", "d"];
const TYPED = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64".split(" ");
const WRAPPER = /^(arr|opt|map|set|dict|iter|stream|promise|get)(.+)/;
const OPENS = /using|setPrototypeOf|__proto__|Proxy|Reflect.set|localClass|create\(#T|\(\)\.map|\[\$k\] =|copy\(#T/;
const NO_FIT = Symbol();

export const HELPERS: Record<string, string> = {
  same: "function same(x) { return x; }",
  first: "function first(x, y) { return x; }",
  fail: "function fail(x) { throw x; }",
  copy: "function copy(to, from) { for (const k in from) to[k] = from[k]; return to; }",
  steps: `function steps(list) { let n = 0; return { [Symbol.iterator]() { return this; }, next() { return n < list.length ? { value: list[n++], done: false } : { value: undefined, done: true }; }, return() { log("closed"); return {}; } }; }`,
  caught: `function caught(e) { log(e instanceof Error ? e.name + (e instanceof RangeError ? e.message : "") : "threw " + text(e)); }`,
  dump: `function dump(v, d = 0) { if (typeof v !== "object" || !v || d > 2) return text(v); let s = Array.isArray(v) ? v.length + "[" : "{"; for (const k of Object.keys(v)) s += k + ":" + dump(v[k], d + 1) + ","; return s + "}"; }`,
  text: `function text(v) { return typeof v === "string" ? "'" + v : typeof v === "function" || (typeof v === "object" && v !== null) ? typeof v : v === 0 && 1 / v < 0 ? "-0" : String(v); }`,
  log: `function log(s) { out += s + "\\n"; }`,
};
export function withHelpers(source: string) {
  for (const name in HELPERS) if (new RegExp(`\\b${name}[().]`).test(source)) source = `${HELPERS[name]}\n${source}`;
  if (source.includes("region(")) source = `import { region } from "./annotations.ts";\n${source}`;
  return `let out = "", fuel = 100, Z = 0;\nconst S = Symbol("S");\n${source}`;
}

class Program extends Random {
  names = 0;
  types = new Map<string, Type>();
  pool: Type[] = [];
  scope: Variable[] = [];
  frame: Frame = { jumps: [] };
  shows = new Map<Type, string>();
  switches = new Map<string, boolean>();
  budget = 0;
  density = this.pick([0.1, 0.2, 0.35, 0.6]);
  rarity = this.pick([0, 0, 0.03, 0.1, 0.4]);
  chaos = this.pick([0, 0, 0, 0.005, 0.03]);
  typed = this.times(1, 2, () => this.pick(TYPED) + "Array");
  edges = this.times(2, 8, () => this.pick(EDGES));
  key!: Type;
  staysClosed = false;

  on(feature: string, p = feature.startsWith("**") ? 1 : feature.startsWith("!!") ? this.rarity : this.density) {
    return this.switches.getOrInsertComputed(feature, () => this.chance(p));
  }
  sometimes = (feature: string, p = 0.4) => this.on(feature) && this.chance(p);
  fresh = (prefix: string) => prefix + this.names++;
  type(kind: string, of?: Type, params?: Type[]): Type {
    if (kind === "get") return this.type("fn", of, []);
    if (kind === "opt" && /opt|prim|any/.test(of!.kind)) return of!;
    const key = `${kind} ${of?.id} ${params?.map(t => t.id)}`;
    return this.types.getOrInsertComputed(key, () => ({ kind, of, params, id: this.names++ }));
  }
  some<T>(list: T[]) {
    if (!list.length) throw NO_FIT;
    return this.pick(list);
  }
  scoped<T>(variables: Variable[], make: () => T, frame = this.frame) {
    const outer = [this.scope, this.frame] as const;
    [this.scope, this.frame] = [[...this.scope, ...variables], frame];
    try {
      return make();
    } finally {
      [this.scope, this.frame] = outer;
    }
  }
  jumping(jumps: string[], make: () => string) {
    const outer = this.frame.jumps;
    this.frame.jumps = [...outer, ...jumps];
    try {
      return make();
    } finally {
      this.frame.jumps = outer;
    }
  }

  /** All that a few steps lead to from the variables. */
  paths(): Variable[] {
    let last =
      this.scope.length > 14 ? [...this.times(6, 6, () => this.pick(this.scope)), ...this.scope.slice(-8)] : this.scope;
    const all = [...last];
    for (let depth = this.below(4); depth--; all.push(...last))
      last = last.flatMap(({ name, type }): Variable[] => {
        const mutable = !name.includes("?.") && this.on(`stores ${type.id}`, 0.7);
        if (type.fields)
          return [
            ...type.fields.map(([key, type]) => ({ name: `${name}.${key}`, type, mutable })),
            ...type.methods!.map(([key, type]) => ({ name: `${name}.${key}`, type })),
          ];
        if (type.kind === "tuple") return type.params!.map((type, n) => ({ name: `${name}[${n}]`, type, mutable }));
        if (type.kind === "arr" && this.chance(0.3))
          return [{ name: `${name}[${this.pick(["0", "Z"])}]`, type: type.of!, mutable }];
        if (type.kind !== "opt") return [];
        return type.of!.fields?.map(([key, t]) => ({ name: `${name}?.${key}`, type: this.type("opt", t) })) ?? [];
      });
    return all;
  }
  edge() {
    const n = this.pick(this.edges);
    return this.chance(0.25) && n !== "0" ? `(-${n})` : n;
  }
  leaf(t: Type, depth = 0): string {
    const inner = (t: Type) => this.expression(t, depth - 1);
    switch (t.kind) {
      case "int":
        return this.pick([`(${this.below(5)})`, `(Z + ${this.below(9)})`, `(${this.edge()})`, "(fuel & 7)"]);
      case "num":
        return this.chance(0.5) ? `(${this.pick(DOUBLES)})` : this.leaf(this.type("int"));
      case "str":
        return this.pick([
          '"a"',
          '"b"',
          '""',
          '"1"',
          '("s" + fuel)',
          '("s" + fuel)',
          '(Z + "\\u3042")',
          `(fuel + "${"long".repeat(12)}")`,
        ]);
      case "bool":
        return this.pick(["true", "false", "(Z === 0)", "(Z > 0)", "(--fuel % 2 === 0)", "(--fuel % 3 === 0)"]);
      case "prim":
        return this.chance(0.25)
          ? this.pick(["null", "undefined"])
          : inner(this.type(this.pick(["int", "num", "str", "bool"])));
      case "any":
        return inner(depth < -2 ? this.type("prim") : this.pick(this.pool));
      case "opt":
        return depth < -2 || this.chance(0.3) ? this.pick(["null", "undefined"]) : inner(t.of!);
      case "arr":
        return `[${depth < -3 ? "" : this.times(1, 3, () => inner(t.of!))}]`;
      case "tuple":
        return `[${t.params!.map(inner)}]`;
      case "dict":
        return `({ ${this.pick(FIELDS)}: ${inner(t.of!)} })`;
      case "map":
        return "new Map()";
      case "set":
        return `new Set([${inner(t.of!)}])`;
      case "typed":
        return `new ${this.pick(this.typed)}([${this.times(1, 5, () => this.edge())}])`;
      case "iter":
        return `[${inner(t.of!)}].values()`;
      case "stream":
        return `[${inner(t.of!)}]`;
      case "promise":
        return `Promise.resolve(${inner(t.of!)})`;
      case "fn":
        return this.closure(t.params!, { result: t.of }, depth);
    }
    if (t.makers) {
      const maker = this.sometimes("chosen class", 0.2)
        ? `(fuel & 1 ? ${this.pick(t.makers)} : ${this.pick(t.makers)})`
        : this.pick(t.makers);
      return `new ${maker}(${t.fields!.map(f => inner(f[1]))})`;
    }
    const members = (this.sometimes("other order", 0.2) ? this.shuffled(t.fields!) : t.fields!).flatMap(
      ([key, type]) => {
        if (type.kind === "opt" && this.sometimes("missing key")) return [];
        if (depth > 0 && this.sometimes("!!literal accessor", 0.2))
          return `get ${key}${this.callable([], { result: type }, 1)}, set ${key}${this.callable([type], {}, 1)}`;
        return `${key}: ${inner(type)}`;
      },
    );
    if (this.sometimes("extra key", 0.15)) members.push(`e: ${inner(this.type("prim"))}`);
    if (depth > 0 && this.sometimes("literal conversion", 0.2))
      members.push(
        this.pick(["valueOf", "toString"]) +
          this.callable([], { result: this.type("prim") }, 1, [{ name: "this", type: t }]),
      );
    return `({ ${members} })`;
  }
  call(wanted: Type | undefined, depth: number) {
    const f = this.some(this.paths().filter(({ type }) => type.kind === "fn" && (!wanted || type.of === wanted)));
    this.frame.mayRecurse ||= !f.isEarlier;
    const args = f.type.params!.map(t => this.expression(t, depth - 1));
    if (this.sometimes("extra argument", 0.1)) args.push(this.expression(this.pick(this.pool), 0));
    return this.sometimes("spread call", 0.15) ? `${f.name}(...[${args}])` : `${f.name}(${args})`;
  }
  expression(t: Type, depth: number): string {
    if (depth >= 0 && this.chance(this.chaos)) t = this.pick([...this.pool, this.type("prim")]);
    if (--this.budget < 0) depth = Math.min(depth, 0);
    for (let tries = depth > 0 && this.chance(0.75) ? 6 : 0; tries--;)
      try {
        if (this.chance(0.2)) return this.call(t, depth);
        const own = t.fields
          ? [...OF_KIND.object, ...(t.makers ? [] : OF_KIND.record)]
          : (OF_KIND[t.kind] ?? ["**#new"]);
        const isOwn = this.chance(0.7);
        const made = this.form(isOwn ? own : ANY_TYPE, { T: t, ...(isOwn && { E: t.of, O: t.fields && t }) }, depth);
        // An unhandled rejection would end the program.
        return t.kind === "promise"
          ? `(p => (p.catch?.(caught), p))(${made})`
          : made.includes("?.")
            ? `(${made})`
            : made;
      } catch (error) {
        if (error !== NO_FIT) throw error;
      }
    const found = this.paths().filter(
      v => (v.type === t || (t.kind === "opt" && v.type === t.of)) && !/\.#?m\d+$/.test(v.name),
    );
    return found.length && this.chance(0.75) ? `(${this.pick(found).name})` : this.leaf(t, Math.min(depth, 1));
  }

  form(forms: string[], bound: Record<string, Type | undefined>, depth: number): string {
    const form = this.some(forms.filter(f => this.on(f))).replace(/^(\*\*|!!)/, "");
    if (this.staysClosed && OPENS.test(form)) throw NO_FIT;
    if ((form.includes("await") && !this.frame.awaits) || (form.includes("yield") && !this.frame.yields)) throw NO_FIT;
    const names = new Map<string, string>();
    const declared: Variable[] = [];
    let field: [string, Type];
    const fieldOf = () => (field ??= this.pick(typeOf("O").fields!));
    const typeOf = (text: string): Type => {
      const [, kind, inner] = WRAPPER.exec(text) ?? [];
      if (kind) {
        const known = this.pool.filter(t => t.kind === kind);
        if (inner === "E" && known.length) bound.E ??= this.pick(known).of;
        const t = this.type(kind, typeOf(inner));
        if (!this.pool.includes(t) && !/promise|stream/.test(kind) && !this.on(`temporary ${kind}`, 0.4)) throw NO_FIT;
        return t;
      }
      if (/^(any|typed)$/.test(text) && !this.pool.includes(this.type(text)) && !this.on(`!!${text}`)) throw NO_FIT;
      if (text.length > 1) return this.type(text);
      if (text === "F") return fieldOf()[1];
      if (text === "Y" || text === "K") return text === "K" ? this.key : this.frame.yields!;
      return (bound[text] ??= this.some(text === "O" ? this.pool.filter(t => t.fields) : this.pool));
    };
    const label = this.fresh("L");
    const below = forms === SIMPLE || forms === COMPOUND ? 1 + this.below(3) : depth - 1;
    const block = () => this.scoped(declared, () => `{\n${this.statements(depth - 1)}}`);
    const loop = () => this.jumping(["break;", "continue;", `break ${label};`, `continue ${label};`], block);
    const of = (kind: string) => this.expression(this.type(kind), below);
    const signature = (text: string, frame: Partial<Frame>) => {
      const [params, result] = text.split(":");
      return this.closure(params ? params.split(",").map(typeOf) : [], { ...frame, result: typeOf(result) }, below);
    };
    const words: Record<string, (argument: string) => string> = {
      block,
      loop,
      fueled: () => `{ if (--fuel < 0) break; ${loop().slice(1)}`,
      in: t =>
        this.scoped(
          declared,
          () => this.expression(typeOf(t), below),
          form.includes("=>") ? { jumps: [] } : this.frame,
        ),
      fn: text => signature(text, {}),
      async: text => signature(text, { awaits: true }),
      generator: t => this.closure([], { yields: typeOf(t) }, 2),
      asyncGenerator: t => this.closure([], { yields: typeOf(t), awaits: true }, 2),
      show: t => `${this.show(typeOf(t))}(${this.expression(typeOf(t), below)})`,
      showVariable: () => this.shown(this.some(this.scope.slice(-5))),
      new: () => this.leaf(bound.T!, depth),
      call: () => this.call(undefined, 2),
      key: () => fieldOf()[0],
      field: () => this.pick([...FIELDS, "e"]),
      name: () =>
        this.sometimes("any name")
          ? this.pick(['"abcde"[fuel & 3]', '("k" + (fuel & 1))', "String(fuel & 1)", '"xab".slice(Z + 2)'])
          : this.chance(0.5)
            ? `"${this.pick([...FIELDS, "e"])}"`
            : `(${of("bool")} ? "${this.pick(FIELDS)}" : "${this.pick(FIELDS)}")`,
      index: () =>
        this.chance(0.4) ? `${this.below(3)}` : `(${of("int")} ${this.sometimes("any index") ? "% 4" : "& 3"})`,
      small: () => `(${this.below(6) - 2})`,
      shift: () => this.pick(["0", "1", "8", "16", "24", "30", "31", "32", "33", "-1"]),
      edge: () => this.edge(),
      literal: () => this.pick(["null", "undefined", "(0)", "(1)", '""', '"a"', '"0"', "true", "false", "NaN", "(-0)"]),
      compare: () => this.pick(["<", "<=", ">", ">=", "===", "!==", "==", "!="]),
      typeof: () => `"${this.pick(["number", "string", "object", "undefined", "boolean", "function"])}"`,
      Typed: () => this.pick(this.typed),
      class: () => this.some(this.pool.flatMap(t => t.makers ?? [])),
      patch: () => {
        const t = typeOf("O");
        const [key, type] = this.some(t.methods!);
        const holder = this.chance(0.5) ? `${this.pick(t.makers!)}.prototype` : this.expression(t, 0);
        return `${holder}.${key} = function ${this.callable(type.params!, { result: type.of }, 1, [{ name: "this", type: t }])}`;
      },
      jump: () =>
        this.frame.result && this.chance(0.4)
          ? `return ${this.expression(this.frame.result, 2)};`
          : this.some(this.frame.jumps),
      labeled: () => this.jumping([`break ${label};`], block),
      switch: () => {
        const t = this.type(this.pick(["int", "str", "prim"]));
        const test = () =>
          this.chance(0.2) ? this.expression(t, 1) : t.kind === "int" ? this.below(5) - 1 : words.literal("");
        const cases = this.shuffled([
          ...this.times(1, 5, () => `case ${test()}:`),
          ...this.times(0, 1, () => "default:"),
        ]);
        const arm = (head: string) =>
          head + (this.chance(0.6) ? this.jumping(["break;"], block) : "") + (this.chance(0.5) ? " break;" : "");
        return `switch (${this.expression(t, 2)}${t.kind === "int" ? " % 4" : ""}) {\n${cases.map(arm).join("\n")}\n}`;
      },
      function: () => this.declaration(depth),
      localClass: () => {
        const t = this.some(this.pool.filter(t => t.makers));
        const [name, made] = [this.fresh("C"), this.fresh("v")];
        const text = `${this.class(t, name, this.chance(0.5) ? t.makers![0] : undefined)}\nconst ${made} = ${this.leaf({ ...t, makers: [name] })};`;
        return (this.scope.push({ name: made, type: t }), text);
      },
    };
    const expand = (_: string, sign: string, word: string, how: string, declares: string, argument: string) => {
      if (sign === "$") {
        const name = names.getOrInsertComputed(word, () => this.fresh(word));
        if (how) declared.push({ name, type: typeOf(declares), mutable: how === "=" });
        return name;
      }
      if (sign === "#" && words[word]) return words[word](argument);
      const t = typeOf(word);
      if (sign === "@") return this.some(this.paths().filter(v => v.mutable && v.type === t)).name;
      if (sign === "&")
        return names.getOrInsertComputed(
          word,
          () => this.some((this.chance(0.8) ? this.scope : this.paths()).filter(v => v.type === t)).name,
        );
      return this.scoped([], () => this.expression(t, below), form.includes("=>") ? { jumps: [] } : this.frame);
    };
    const text = form.replace(
      /([#@&$])(\w+)(?:([:=])(\w+))?(?:(?<=#(?:in|fn|async|show|\w+enerator))\(([^)]*)\))?/g,
      expand,
    );
    if (forms === SIMPLE) this.scope.push(...declared);
    return text.includes(` ${label};`) ? `${label}: ${text}` : text;
  }
  statement(depth: number): string {
    for (;;)
      try {
        const text = this.form(depth > 0 && this.budget > 0 && this.chance(0.35) ? COMPOUND : SIMPLE, {}, depth);
        const isGuarded = !/^(let|const|var|function|async|class|using)\b/.test(text) && this.sometimes("guards", 0.5);
        return isGuarded ? `try { ${text} } catch (e) { caught(e); }\n` : text + "\n";
      } catch (error) {
        if (error !== NO_FIT) throw error;
      }
  }
  statements(depth: number, least = 1, most = 3) {
    const text = this.times(least, most, () => this.statement(depth)).join("");
    return (
      text +
      (this.scope.length && text && this.chance(0.5) ? `log(${this.shown(this.pick(this.scope.slice(-4)))});\n` : "")
    );
  }
  /** Parameters and a body. "self" is missing for an arrow function. */
  callable(types: Type[], partial: Partial<Frame>, depth: number, self: Variable[] | null = []) {
    const frame: Frame = { ...partial, jumps: [] };
    const params = types.map(type => ({ name: this.fresh("p"), type, mutable: true }));
    return this.scoped(
      [],
      () => {
        if (self) this.scope = [...this.scope.filter(v => !/^(this|super|arguments)/.test(v.name)), ...self];
        const head = params.map(p => {
          const text =
            depth > 0 && this.sometimes("defaults", 0.3)
              ? `${p.name} = ${this.scoped([], () => this.expression(p.type, 0), { jumps: [] })}`
              : p.name;
          return (this.scope.push(p), text);
        });
        if (self && this.sometimes("arguments", 0.2))
          types.forEach((type, n) => this.scope.push({ name: `arguments[${n}]`, type }));
        const outer = [...this.scope];
        let body = depth > 0 && this.budget > 0 ? this.statements(depth - 1, depth - 1, 2 * depth - 1) : "";
        if (frame.yields) body += `yield ${this.expression(frame.yields, 1)};\n`;
        if (frame.result) body += `return ${this.expression(frame.result, depth > 0 ? 2 : depth - 1)};\n`;
        this.scope = outer;
        if (frame.mayRecurse)
          body = `if ((fuel -= 3) < 0) return ${frame.result ? this.expression(frame.result, 0) : ""};\n${body}`;
        return `(${head})${self ? "" : " =>"} {\n${body}}`;
      },
      frame,
    );
  }
  closure(params: Type[], frame: Partial<Frame>, depth: number) {
    const prefix = frame.awaits ? "async " : "";
    if (!frame.yields && this.chance(0.8))
      return `(${prefix}${this.callable(params, frame, Math.min(depth, 2), null)})`;
    return `(${prefix}function${frame.yields ? "*" : ""} ${this.callable(params, frame, Math.min(depth, 2))})`;
  }
  signature() {
    const known = this.pool.filter(t => t.kind === "fn");
    if (known.length && this.chance(0.3)) return this.pick(known);
    return this.type(
      "fn",
      this.pick(this.pool),
      this.times(0, this.sometimes("many parameters", 0.2) ? 10 : 3, () => this.pick(this.pool)),
    );
  }
  /** What makes a function with this result. */
  flavor({ kind, of }: Type, result: Type): [string, string, Partial<Frame>] {
    if (kind === "iter") return ["", "*", { yields: of }];
    if (kind === "stream") return ["async ", "*", { yields: of, awaits: true }];
    return kind === "promise" ? ["async ", "", { result: of, awaits: true }] : ["", "", { result }];
  }
  declaration(depth: number) {
    const f = { name: this.fresh("f"), type: this.signature() };
    const [prefix, star, frame] = this.flavor(f.type.of!, f.type.of!);
    const text = this.callable(f.type.params!, frame, depth, this.sometimes("recursion") ? [f] : []);
    this.scope.push({ ...f, isEarlier: true });
    return `${prefix}function${star} ${f.name}${text}`;
  }
  class(t: Type, name: string, parent?: string) {
    const isOld = this.on(`old ${t.id}`, 0.25);
    const self: Variable[] = [{ name: "this", type: t }];
    const params = t.fields!.map(([key, type]) => ({ name: key, type, mutable: true }));
    const members: string[] = [];
    const inner = <T>(variables: Variable[], make: () => T) =>
      this.scoped(
        [],
        () => (
          (this.scope = [...this.scope.filter(v => !/^(this|super|arguments)/.test(v.name)), ...variables]),
          make()
        ),
        { jumps: [] },
      );
    const simple = this.pool.filter(other => other.id < t.id);
    for (const [feature, declared, used] of [
      ["private", "#p", "this.#p"],
      ["field", "e", "this.e"],
      ["static", "static s", `${name}.s`],
    ]) {
      if (isOld || !this.sometimes(feature)) continue;
      const type = feature === "static" ? this.type("str") : this.pick(simple);
      members.push(`${declared} = ${inner([], () => this.expression(type, -3))};`);
      self.push({ name: used, type, mutable: true });
    }
    const steps: string[] = [];
    for (const { name: key, type } of this.sometimes("order of fields") ? this.shuffled(params) : params) {
      if (this.sometimes("accessors", 0.25)) {
        const effect = () => (this.chance(0.5) ? `if ((fuel -= 5) > 0) { ${inner([], () => this.statement(0))} }` : "");
        members.push(
          `get ${key}() { ${effect()} return this._${key}; }`,
          `set ${key}(v) { this._${key} = v; ${effect()} }`,
        );
      } else if (!isOld && this.sometimes("declared fields")) members.push(`${key};`);
      else if (parent && this.chance(0.7)) continue;
      steps.push(
        `${type.kind === "opt" && this.sometimes("conditional field") ? `if (${key}) ` : ""}this.${key} = ${key};`,
      );
    }
    while (this.sometimes("busy constructor", 0.5)) {
      const step = `if ((fuel -= 5) > 0) { ${inner([...params, ...self], () => this.statement(1))} }`;
      steps.splice(this.sometimes("early this") ? this.below(steps.length) : steps.length, 0, step);
    }
    if (this.sometimes("!!returning constructor"))
      steps.push(`if (--fuel > 0 && fuel % 3 === 0) return ${inner(params, () => this.expression(t, 0))};`);
    if (parent && !isOld) self.push(...t.methods!.map(([key, type]) => ({ name: `super.${key}`, type })));
    for (const [key, type] of t.methods!) {
      const [prefix, star, frame] = this.flavor(type.of!, type.of!);
      if (!parent || this.chance(0.6))
        members.push(prefix + star + key + this.callable(type.params!, frame, 1 + this.below(2), self));
    }
    if (this.sometimes("conversion"))
      members.push(
        this.pick(["valueOf", "toString", "[Symbol.toPrimitive]", "toJSON"]) +
          this.callable([], { result: this.type("prim"), mayRecurse: true }, 1, self),
      );
    const list = params.map(p => p.name);
    if (parent) steps.unshift(isOld ? `${parent}.call(this, ${list});` : `super(${list});`);
    const constructor = `(${list}) {\n${steps.join("\n")}\n}`;
    if (isOld)
      return `function ${name}${constructor}\n${name}.prototype = { ${parent ? `__proto__: ${parent}.prototype, ` : ""}constructor: ${name},\n${members.join(",\n")} };`;
    return `class ${name}${parent ? ` extends ${parent}` : ""} {\n${parent && steps.length === 1 ? "" : "constructor" + constructor}\n${members.join("\n")}\n}`;
  }

  shown = (v: Variable) => `${this.show(v.type)}(${v.name})`;
  /** One function for each type, since one for all would make inference mix them. */
  show(t: Type): string {
    if (t.kind === "any" || (t.fields && this.on("dumps", 0.15))) return "dump";
    if (t.kind === "opt") return this.show(t.of!);
    if (!t.fields && !/arr|tuple|dict|map|set|typed/.test(t.kind)) return "text";
    if (!this.shows.has(t)) {
      this.shows.set(t, "");
      const add = (type: Type | undefined, value: string) =>
        `s += ${type ? this.show(type) : "text"}(${value}, d + 1) + ",";`;
      const body = t.fields
        ? t.fields.map(([key, type]) => add(type, `v.${key}`)).join(" ")
        : t.kind === "tuple"
          ? t.params!.map((type, n) => add(type, `v[${n}]`)).join(" ")
          : t.kind === "dict"
            ? `for (const k in v) { s += k; ${add(t.of, "v[k]")} }`
            : /map|set/.test(t.kind)
              ? `for (const x of v.values()) ${add(t.of, "x")}`
              : `for (let n = 0; n < v.length && n < 9; n++) ${add(t.of, "v[n]")}`;
      this.shows.set(
        t,
        `function show${t.id}(v, d = 0) { if (typeof v !== "object" || v === null) return text(v); let s = "("; if (d < 3) { ${body} } return s + ")"; }`,
      );
    }
    return `show${t.id}`;
  }

  chooseTypes(focus: string) {
    const simple =
      focus === "numbers"
        ? ["int", "int", "int", "num", "prim", "typed"]
        : ["int", "str", "str", "num", "prim", "bool", "any", "typed"];
    const pool = (this.pool = this.times(1, 3, () => this.type(this.pick(simple))));
    const kinds =
      {
        numbers: "arr opt record",
        objects: "record class class arr opt fn",
        coroutines: "iter promise promise stream record class",
      }[focus] ?? "record record class class arr arr opt fn tuple dict map set iter";
    for (const kind of this.times(focus === "numbers" ? 0 : 2, focus === "numbers" ? 2 : 5, () =>
      this.pick(kinds.split(" ")),
    ))
      if (kind === "fn") pool.push(this.signature());
      else if (kind === "tuple")
        pool.push(
          this.type(
            kind,
            undefined,
            this.times(2, 3, () => this.pick(pool)),
          ),
        );
      else if (kind !== "record" && kind !== "class") pool.push(this.type(kind, this.pick(pool)));
      else {
        const t: Type = { kind, id: this.names++, methods: [] };
        const keys = this.shuffled(FIELDS);
        t.fields = this.times(1, 4, n => [
          keys[n],
          this.chance(0.15) ? this.type(this.pick(["opt", "opt", "arr"]), t) : this.pick(pool),
        ]);
        pool.push(t, ...t.fields.map(f => f[1]).filter(f => f.of === t));
        if (kind === "record") continue;
        t.makers = this.times(1, this.pick([1, 1, 3]), () => this.fresh("C"));
        t.methods = this.times(0, 2, n => [`m${n}`, this.signature()]);
      }
    this.key = this.chance(0.7) ? this.type(this.pick(["int", "str", "prim"])) : this.pick(pool);
  }
  /** Declarations, statements that can run during the build, and a call of the rest. They share nothing with other cases. */
  case(focus: string, awaits: boolean) {
    this.scope = [];
    this.shows.clear();
    for (const key of this.types.keys())
      if (!key.endsWith("undefined undefined") || key.startsWith("typed")) this.types.delete(key);
    this.chooseTypes(focus);
    const within = <T>(budget: number, make: () => T) => ((this.budget = budget), make());
    const globals = this.times(0, 4, () => ({
      name: this.fresh("g"),
      type: this.pick(this.pool),
      mutable: this.chance(0.7),
    }));
    const initial = globals.map(g =>
      within(
        0,
        () => `${g.mutable ? "let" : "const"} ${g.name} = ${this.expression(g.type, 0)};` + (this.scope.push(g), ""),
      ),
    );
    // No constructor is busy without fuel, and so none meets a variable that has no value yet.
    const classes = [...new Set(this.pool)].flatMap(
      t =>
        t.makers?.map((name, n) => within(40, () => this.class(t, name, n ? t.makers![this.below(n)] : undefined))) ??
        [],
    );
    const functions = this.times(0, 4, () => within(50, () => this.declaration(1 + this.below(3))));
    const early = this.on("early", 0.5) ? within(40, () => this.scoped([], () => this.statements(1, 1, 4))) : "";
    const name = this.fresh("run");
    const types = [this.type("int"), ...this.times(0, 3, () => this.pick(this.pool))];
    const main = within(160, () => this.callable(types, { awaits, result: this.pick(this.pool) }, 4));
    const args = within(0, () =>
      this.scoped([{ name: "n", type: types[0] }], () => types.slice(1).map(t => this.expression(t, 0))),
    );
    const guarded = (text: string) => `try { ${text} } catch (e) { caught(e); }`;
    const after = globals.map(g => guarded(`log(${this.shown(g)});`)).join("\n");
    const call = guarded(`${awaits ? "await " : ""}${name}(n, ${args});`);
    const inputs = `[0, 1, 2, ${this.times(1, 5, () => this.edge())}]`;
    if (!awaits && this.sometimes("runs early")) functions.push(`for (const n of [1]) { fuel = 50; ${call} }`);
    return [
      [
        ...this.shows.values(),
        ...classes,
        "fuel = 0;",
        ...initial,
        `${awaits ? "async " : ""}function ${name}${main}`,
        ...functions,
        early && `fuel = 60; ${guarded(early)}`,
      ].join("\n"),
      `for (const n of ${inputs}) { fuel = 100 + (n & 3); ${call}\n${after} }\nconsole.log(out); out = "";`,
    ];
  }
  source(focus: string) {
    const awaits = focus === "coroutines" || this.chance(0.05);
    const cases = this.times(1, 4, () => this.case(focus, awaits));
    const parts = cases.map(c => c[0]);
    parts.splice(
      this.staysClosed || this.chance(0.85) ? parts.length : this.below(parts.length),
      0,
      "Z = process.argv.length - 2;",
    );
    const runs = cases.map(c => c[1]).join("\n");
    parts.push(awaits && this.chance(0.7) ? `(async () => {\n${runs}\n})();` : runs);
    if (awaits)
      parts.push(`(async () => { for (let n = 0; n < ${this.pick([0, 5, 40])}; n++) log("tick " + await n); })();`);
    return withHelpers(parts.join("\n"));
  }
}

export const program = (seed: number, focus: string, staysClosed?: boolean) =>
  Object.assign(new Program(seed), { staysClosed }).source(focus);

// Small random programs in which a few objects point at each other, for run.ts.
//
// A journey has one value and one way. These have aliases, cycles, loops and recursion. Each is typed, so that it seldom throws,
// and has few types and few forms, so that its values meet often and the compiler can prove much of it.

/**
 * By the kind of a type T, whose parts have the type E. A is a value of T, and X one of E.
 * A form gives a T, gives an E from a T, or changes a T. "C" is the class of T, and "f" and "g" are its keys.
 */
const KINDS: Record<string, [makes: string, reads: string, changes: string]> = {
  record: [
    "({ f: X, g: X }) ¦ ({ g: X, f: X }) ¦ ({ f: X, z: P, g: X }) ¦ ({ ...A }) ¦ ({ ...A, f: X }) ¦ ({ g: X, ...A }) ¦ Object.assign({}, A) ¦ (({ z, ...r }) => r)(A) ¦ Object.fromEntries(Object.entries(A)) ¦ Object.create(A) ¦ Object.freeze(A) ¦ ({ g: X, get f() { return this.g; }, set f(x) { this.g = x; } }) ¦ ({ f: X, g: X, z() { return this; } }).z()",
    "A.f ¦ A.g ¦ (A?.f) ¦ A[B ? 'f' : 'g'] ¦ Object.values(A)[0] ¦ Object.entries(A)[0][1] ¦ (({ f: x }) => x)(A) ¦ (({ g: x = X }) => x)(A) ¦ (A.f = X) ¦ (A.g ??= X) ¦ (A.y ?? X)",
    "A.f = X; ¦ A.g = X; ¦ A.y = X; ¦ A[B ? 'f' : 'g'] = X; ¦ [A.f, A.g] = [A.g, A.f]; ¦ Object.assign(A, A); ¦ { const o = A; delete o.f; o.f = X; } ¦ { const o = A; for (const k in o) o[k] = X; } ¦ delete A.z; ¦ { const o = A; o.s = o.t = o.u = o.w = o.x = P; } ¦ out += Object.keys(A); ¦ out += 'y' in A;",
  ],
  instance: [
    "new C(X, X) ¦ new C(X) ¦ new D(X, X) ¦ A.with(X) ¦ A.copy() ¦ C.of(X) ¦ new (B ? C : D)(X) ¦ Reflect.construct(C, [X], D) ¦ Object.setPrototypeOf(A, D.prototype) ¦ Object.preventExtensions(A) ¦ Object.freeze(A)",
    "A.f ¦ A.g ¦ A.read() ¦ A.both ¦ A.swap(X) ¦ ({ ...A }).f ¦ C.prototype.read.call(A) ¦ A.later()() ¦ (A.y ?? X) ¦ C.prototype.read.call({ g: X, f: X })",
    "A.f = X; ¦ A.g = X; ¦ A.with(X); ¦ A.both = X; ¦ A.y = X; ¦ A.each(U); ¦ { const o = A; delete o.f; o.f = X; } ¦ A.read = () => { T return X; }; ¦ out += A instanceof D; ¦ out += Object.keys(A); ¦ A.around(() => { S }); ¦ Object.defineProperty(A, 'f', { get() { return this.g; }, set(x) { this.g = x; }, configurable: true });",
  ],
  list: [
    "[X] ¦ [X, X] ¦ [...A, X] ¦ [X, ...A] ¦ A.slice() ¦ A.concat([X]) ¦ A.map(M) ¦ A.flatMap(x => [x, X]) ¦ A.filter(Q) ¦ A.toReversed() ¦ A.reverse() ¦ Array.from(A) ¦ Array.from(A, M) ¦ ((...r) => r)(X, X) ¦ ((...r) => r)(...A) ¦ new Array(2).fill(X) ¦ [...new Set(A)] ¦ A.splice(0, 1, X) ¦ Array.from({ length: 2 }, () => X) ¦ [A, A].flat() ¦ A.with(0, X) ¦ [1, 2].map(() => X) ¦ (([, ...r]) => r)([X, X]) ¦ A.filter(Q).map(M) ¦ Object.values({ f: X })",
    "A[0] ¦ A.at(-1) ¦ (A[1] ?? X) ¦ (A.pop() ?? X) ¦ (A.shift() ?? X) ¦ (A.find(Q) ?? X) ¦ A.reduce((x, y) => B ? x : y, X) ¦ (([x]) => x)(A) ¦ A.values().next().value ¦ (x => x)(...A) ¦ (A[0] = X) ¦ A.findLast(() => true)",
    "A.push(X); ¦ A[0] = X; ¦ A.unshift(X); ¦ A.push(...A.slice(0, 3)); ¦ A.forEach(U); ¦ for (const V of A) { T S } ¦ for (const [, V] of A.entries()) { T S } ¦ A.length = 1; ¦ A.fill(X); ¦ out += A.includes(X); ¦ out += A.length; ¦ out += A.some(Q); ¦ { const a = A; for (let k = 0; k < a.length; k++) { T const V = a[k]; S } } ¦ { const a = A; for (let k = 0; k < 12; k++) a.push(X); } ¦ A.sort(() => 0);",
  ],
  map: [
    "new Map().set(1, X) ¦ new Map([[1, X]]) ¦ new Map(A) ¦ A.set(1, X) ¦ new Map([...A])",
    "A.get(1) ¦ (A.get(2) ?? X) ¦ [...A.values()][0] ¦ [...A][0][1] ¦ A.entries().next().value[1] ¦ A.getOrInsertComputed(2, () => X)",
    "A.set(1, X); ¦ A.set(2, X); ¦ A.set(X, X); ¦ A.delete(2); ¦ A.forEach(U); ¦ for (const [, V] of A) { T S } ¦ for (const V of A.values()) { T S } ¦ out += A.size; ¦ out += A.has(X);",
  ],
  set: [
    "new Set().add(X) ¦ new Set([X, X]) ¦ new Set(A) ¦ A.add(X) ¦ A.union(A)",
    "[...A][0] ¦ A.values().next().value ¦ Array.from(A).pop() ¦ (([x]) => x)(A)",
    "A.add(X); ¦ A.delete(X); ¦ A.forEach(U); ¦ for (const V of A) { T S } ¦ out += A.size; ¦ out += A.has(X);",
  ],
  closure: [
    "(x => y => (x = y ?? x))(X) ¦ (x => () => x)(X) ¦ (() => { T S return X; }) ¦ (x => { T return (M)(x ?? X); }) ¦ (h => x => h(x))(A) ¦ A.bind(null) ¦ (h => (...r) => h(...r))(A) ¦ (function h(x, k) { T return k ? x ?? X : h(x, 1); })",
    "A() ¦ A(X) ¦ A.call(null, X) ¦ (A?.()) ¦ A.apply(null, [X]) ¦ [X].map(A)[0] ¦ ({ f: A }).f()",
    "A(X); ¦ [X].forEach(A); ¦ out += A.length;",
  ],
  generator: [
    "(function* (x) { for (;;) x = (yield x) ?? x; })(X) ¦ (function* () { for (;;) { T const V = X; yield X; S yield X; } })() ¦ (function* (x) { yield X; yield* x; })(A) ¦ (function* () { const V = X; try { for (;;) yield X; } finally { S yield X; } })() ¦ [X, X].values() ¦ A.map(M)",
    "(A.next().value ?? X) ¦ (A.next(X).value ?? X) ¦ (([x = X]) => x)(A) ¦ (A.return?.(X).value ?? X)",
    "A.next(X); ¦ for (const V of A) { T S if (B) break; }",
  ],
};
const PRIMITIVES =
  "++count ¦ n ¦ 1 ¦ 0 ¦ 'k' ¦ '' ¦ n / 2 ¦ -0 ¦ n * 1e7 ¦ B ¦ `a text that is long enough for a view ${++count}` ¦ ('s' + ++count) ¦ (P + P) ¦ `${P}` ¦ `${P}/${P}`.slice(1, 60) ¦ `${P} `.trim() ¦ `${P}/`.split('/')[0] ¦ (P | 0) ¦ (P - 1) ¦ (typeof A)";
const TESTS =
  "n & 1 ¦ n > 999 ¦ n <= 999 ¦ ++count & 1 ¦ ++count % 3 ¦ A === A ¦ !A ¦ A != null ¦ typeof A === 'object' ¦ typeof P === 'string' ¦ Array.isArray(A) ¦ P < P";
const CHOICES =
  "(B ? A : A) ¦ (A ?? A) ¦ (A || A) ¦ (() => { S return A; })() ¦ (B ? A : undefined) ¦ (n > 1000 ? P : A) ¦ [A, A][n & 1] ¦ ({ f: A }).f";
const CONTROLS =
  "if (B) { S } ¦ if (B) { S } else { S } ¦ for (let k = 0; k < 3; k++) { T S S } ¦ for (let k = 0; k < 3; k++) { T S if (B) continue; S } ¦ for (let k = 0; k < 3; k++) { T S if (B) break; S } ¦ try { S if (B) throw 0; S } catch { S } ¦ try { S } finally { S } ¦ try { if (B) throw X; S } catch (V) { S } ¦ noise(n); ¦ if (n > 1000) throw 0; ¦ switch (n % 3) { case 0: { S } case 1: { S } break; default: { S } } ¦ (() => { S })(); ¦ for (let k = 0, V = X; k < 2; k++) { T S S }";

interface Type {
  id: number;
  kind?: string;
  part: Type;
}
interface Name {
  name: string;
  type: Type;
  /** Of a function, whose type is that of its result. */
  params?: Type[];
  isAsync?: boolean;
  isFixed?: boolean;
}

/** The text defines "run§". */
export function web(random: () => number) {
  const below = (n: number) => Math.floor(random() * n);
  const pick = <T>(list: T[]) => list[below(list.length)];
  const [share, chosen] = [pick([0.1, 0.25, 0.6]), new Map<string, string[]>()];
  const formsOf = (all: string) =>
    chosen.getOrInsertComputed(all, () => all.split(" ¦ ").filter((_, n) => !n || random() < share));
  const primitive = { id: 0 } as Type;
  const types = [(primitive.part = primitive)];
  const kinds = [pick(["record", "list"]), pick(Object.keys(KINDS)), pick(["record", "list", "instance", "closure"])];
  for (let left = 1 + below(3); left--;)
    types.push({ id: types.length, kind: pick(kinds), part: pick([types.at(-1)!, pick(types)]) });
  if (!below(4)) pick(types.slice(1)).part = types.at(-1)!;
  const anyType = () => pick([...types, ...types.slice(1), ...types.slice(1)]);
  let [names, serial, budget, awaits] = [[] as Name[], 0, 0, false];
  let result: Type | undefined;
  const declare = (type: Type, more = {}) => names[names.push({ name: `v${++serial}_§`, type, ...more }) - 1].name;
  function scoped<T>(make: () => T) {
    const before = [names.slice(), awaits, result] as const;
    const made = make();
    return (([names, awaits, result] = before), made);
  }
  /** P is a primitive, B a test, S a statement, T a step towards the limit of a run, and V a new variable of E. M, Q and U are callbacks. */
  const fill = (form: string, type: Type, depth: number, subject?: string): string =>
    scoped(() => {
      if (/=>|function|\) { return this/.test(form)) [awaits, result] = [false, undefined];
      let waiting: Name | undefined;
      const callback = (body: string) => fill(`(V) => { T ${below(2) ? "S " : ""}${body} }`, type, depth);
      const parts: Record<string, () => string> = {
        A: () => subject ?? value(type, depth - 1),
        X: () => value(type.part, depth - 1),
        P: () => value(primitive, depth - 1),
        B: () => `(${fill(pick(depth < 0 ? ["n & 1"] : formsOf(TESTS)), anyType(), depth - 1)})`,
        S: () => statement(depth - 1),
        T: () => "if (--fuel < 0) throw 0;",
        V: () => (declare(type.part, { isFixed: form.includes("const") }), (waiting = names.pop())!.name),
        M: () => callback("return X;"),
        Q: () => callback("return B;"),
        U: () => callback("S"),
        C: () => `C${type.id}_§`,
        D: () => `D${type.id}_§`,
        f: () => "p§",
        g: () => "q§",
      };
      const outer: Name[][] = [];
      return form.replace(/\b[A-Zfg]\b|[{};]/g, word => {
        if (parts[word]) return parts[word]();
        word === "{" ? outer.push(names.slice()) : word === "}" && (names = outer.pop()!);
        if (waiting) (names.push(waiting), (waiting = undefined));
        return word;
      });
    });
  const call = ({ name, params, isAsync }: Name, depth: number) =>
    `(${isAsync ? "await " : ""}${name}(${["n", ...params!.map(type => value(type, depth - 1))].join(", ")}))`;
  const callees = () => names.filter(({ params, isAsync }) => params && (awaits || !isAsync));
  function value(type: Type, depth: number): string {
    const variables = names.filter(one => one.type === type && !one.params);
    if (--budget < 0) depth = Math.min(depth, 0);
    if (variables.length && random() < (depth > 0 ? 0.35 : 0.85))
      return pick([variables.at(-1)!, pick(variables)]).name;
    if (depth < -3 && type.kind) return "null";
    const [holder, callee] = [
      pick(types.filter(one => one.kind && one.part === type)),
      pick(callees().filter(f => f.type === type)),
    ];
    const way = depth > 0 ? below(10) : 9;
    if (way < 3 && holder) return fill(pick(formsOf(KINDS[holder.kind!][1])), holder, depth);
    if (way < 5 && callee) return call(callee, depth);
    if (way === 5) return fill(pick(formsOf(CHOICES)), type, depth);
    const forms = formsOf(type.kind ? KINDS[type.kind][0] : PRIMITIVES);
    return `(${fill(pick(depth > 0 ? forms : forms.filter(form => !/\b[ABPSM]\b/.test(form))), type, depth)})`;
  }
  function show({ name, type }: Name) {
    for (let left = 2 + below(3); type.kind && left--; type = type.part)
      name = fill(pick(formsOf(KINDS[type.kind][1])), type, 0, name);
    return `try { const x = ${name}; out += typeof x === "string" ? x.slice(0, 99) : typeof x === "number" ? x : typeof x; } catch { out += "!"; }`;
  }
  function statement(depth: number): string {
    const [way, type, variable] = [
      below(depth > 0 && budget > 0 ? 17 : 11),
      anyType(),
      pick(names.filter(one => !one.params)),
    ];
    if (way < 2 && variable) return show(variable);
    if (way < 4 && variable && !variable.isFixed)
      return `${variable.name} ${variable.type.kind || below(2) ? "" : "+"}= ${value(variable.type, depth + 1)};`;
    if (way < 8 && type.kind && depth > -2) return fill(pick(formsOf(KINDS[type.kind][2])), type, depth + 1);
    if (way === 11 && callees().length) return call(pick(callees()), depth) + ";";
    if (way === 12 && awaits) return pick(["await 0;", `await ${value(type, 1)};`]);
    if (way === 12 && result) return fill("if (B) return A;", result, depth);
    if (way === 13) return functions(1 + below(2), depth - 1);
    if (way > 10) return fill(pick(formsOf(CONTROLS)), type, depth);
    const [text, isFixed] = [value(type, depth + 1), !below(2)];
    return `${isFixed ? "const" : "let"} ${declare(type, { isFixed })} = ${text};`;
  }
  const statements = (count: number, depth: number) => Array.from({ length: count }, () => statement(depth)).join("\n");
  const isAsync = !below(4);
  function functions(count: number, depth: number) {
    const all = Array.from(
      { length: count },
      () => (
        declare(anyType(), { params: Array.from({ length: below(3) }, anyType), isAsync: isAsync && !below(2) }),
        names.pop()!
      ),
    );
    const recurses = !below(3);
    return all
      .map(f => {
        const text = scoped(() => {
          if (recurses) names.push(...all);
          [awaits, result, budget] = [f.isAsync!, f.type, depth > 1 ? 15 : budget];
          const head = `${f.isAsync ? "async " : ""}function ${f.name}(${["n", ...f.params!.map(type => declare(type))].join(", ")})`;
          const end = recurses ? `if (--fuel < 0) throw 0; if (fuel % 4 === 0) return ${value(f.type, 0)};\n` : "";
          return `${head} {\n${end}${statements(below(3), depth)}\nreturn ${value(f.type, 2)};\n}`;
        });
        return (names.push(f), text);
      })
      .join("\n");
  }
  const classes = types
    .filter(type => type.kind === "instance")
    .map(type => {
      const [fields, own] = pick([
        ["", "f"],
        ["f; g = null;", "g"],
        ["#h;", "#h"],
      ]);
      const last = pick([
        "this.g = y;",
        "this.g = y;",
        "if (++count & 1) this.z = 0; this.g = y;",
        "this.read(); this.g = y;",
      ]);
      return fill(
        `class C { ${fields} constructor(x, y = x) { this.f = this.${own} = x; ${last} } static of(x) { return new this(x); } read() { return this.f; } with(x) { this.f = x; return this; } copy() { return new C(this.g, this.f); } swap(x) { const y = this.${own}; this.${own} = x; return y; } get both() { return this.g; } set both(x) { this.f = this.g = x; } later() { return () => this.g; } each(h) { h(this.f); h(this.g); } around(h) { const x = this.f; h(); this.f = this.g; this.g = x; } }\nclass D extends C { ${pick(["", "w = this.f;", "constructor(x, y) { super(y ?? x, x); this.w = x; }"])} read() { return this.w ?? super.read(); } }\n`,
        type,
        0,
      );
    });
  const kept = Array.from({ length: below(3) }, anyType).map(type => [value(type, 0), declare(type)]);
  const helpers = functions(below(4), 2);
  const shown = () =>
    names
      .filter(one => !one.params)
      .map(show)
      .join("\n");
  [awaits, budget] = [isAsync, 40];
  const body = scoped(() => `${statements(2 + below(5), 2)}\nnoise(n);\n${shown()}`);
  const [async, wait] = isAsync ? ["async ", "await "] : ["", ""];
  return `${classes.join("")}${kept.map(([, name]) => `let ${name};\n`).join("")}${helpers}
${async}function main§(n) {\n${body}\n}
${async}function run§(n) {\nfuel = 30; count = n; ${kept.map(([text, name]) => `${name} = ${text};`).join(" ")}
for (const k of [n, n + 1]) try { ${wait}main§(k); } catch { out += "?"; }\nnoise(n);\n${shown()}\n}`;
}

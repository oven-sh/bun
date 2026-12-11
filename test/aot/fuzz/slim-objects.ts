// Objects that keep fields where other compiled objects have their order and shape words ("Slim objects" in the engine's README). The field
// in the place of the order word holds what would be flags and orders. Every use runs often enough to fill caches, on such objects alone or
// among other values. Three objects of four are held only by the field in the place of the shape word.
// One use that lets them escape or change costs all of them their layout, so a program has few uses.
import type { Random } from "./random.ts";

interface Field {
  name: string;
  type: string;
  /** An expression of `i` and `link`. */
  value: string;
  isLink?: boolean;
}

const names = ["a", "b", "left", "right", "next", "value", "length", "done", "size", "name", "key", "kind"];

const values: [type: string, value: string][] = [
  ["number", "i | 0"],
  ["number", "~i"],
  ["number", "1 << i"],
  ["number", "(i & 7) << 15"],
  ["number", "Math.imul(i, 0x9e3779b1)"],
  ["number", "(i << 27) >>> 0"],
  ["number", "i & 255"],
  ["number", "i + 0.5"],
  ["number", "i * 4294967296"],
  ["number", "7"],
  ["number | undefined", "i % 3 ? 1 << i : undefined"],
  ["number | null", "i % 3 ? i & 15 : null"],
  ["boolean", "i % 3 === 0"],
  ["boolean | undefined", "i % 3 ? i % 2 === 0 : undefined"],
  ["string", '"s" + i'],
  ["string", '"same"'],
  ["string | null", 'i % 3 ? "s" + i : null'],
  ["bigint", "BigInt(i)"],
  ["number[]", "[i, 1]"],
  ["() => number", "() => i"],
  ["any", 'i % 3 ? i : "s" + i'],
  ["undefined", "undefined"],
  ["Stranger | { other: number }", "i & 1 ? new Stranger() : { other: i }"],
];

// x and y are objects, all is the list of them. K is the name of a field and V a value for it. L is the name of a link, N any name, and `key` a
// name that is known at run time. T(..) makes a text of any value without letting it escape.
const reads = [
  "T(x.K)",
  "T(x.N)",
  "T(x.L?.L?.K)",
  "T((x.L ?? y).K)",
  "(x.L === null) + ':' + (x.L === undefined) + (x.L == null) + !x.L + typeof x.L + (x.L === y.L)",
  "T(x[key])",
  "T(x[i & 3]) + T(x['' + (i & 1)])",
  "T(x[Symbol.iterator])",
  "T(x.N())",
  "T(x.method?.())",
  "T(x.getter)",
  "T(x[key]())",
  "T(x())",
  "T(new x())",
  "('N' in x) + ':' + ('K' in x) + (key in x) + (0 in x)",
  "Object.hasOwn(x, 'N') + ':' + Object.hasOwn(x, 'L') + Object.hasOwn(x, key)",
  "x.hasOwnProperty('K') + ':' + x.hasOwnProperty(key) + x.propertyIsEnumerable('L')",
  "Reflect.has(x, 'N') + T(new WeakMap([[x, y]]).get(x)?.K)",
  "typeof x + Array.isArray(x) + (x instanceof Object) + (x instanceof Stranger) + (x instanceof Made) + (x instanceof Error)",
  "Stranger.has(x)",
  "Stranger.read(x)",
  "x.constructor === Made",
  "Object.getPrototypeOf(x) === Object.prototype",
  "Object.isFrozen(x) + ':' + Object.isSealed(x) + Object.isExtensible(x)",
  "Object.prototype.toString.call(x)",
  "typeof x === 'function' || `${x}` + (x + 1) + (x < y) + (x == 1) + x.toString()",
  "Object.keys(x).join()",
  "Object.keys(x).length",
  "Reflect.ownKeys(x).length + Object.getOwnPropertyNames(x).join() + Object.getOwnPropertySymbols(x).length",
  "Object.values(x).map(v => T(v)).join()",
  "Object.entries(x).map(([k, v]) => k + T(v)).join()",
  "{ for (const k in x) say(k + T(x[k])); }",
  "{ for (const k in x) if (Object.hasOwn(x, k)) say(k + T(y[k])); }",
  "{ for (const k of Object.keys(x)) say(x[k] === y[k]); }",
  "{ const { K: p, N: q = 1, L: r } = x; say(T(p) + T(q) + T(r)); }",
  "JSON.stringify(x)",
  "JSON.stringify([x, { y }], null, 1)",
  "T(new Map([[x, y]]).get(x)?.K) + new Set([x, y, x]).size",
  "all.indexOf(x) + ':' + all.includes(x.L)",
  "all.findIndex(o => o.K === x.K) + ':' + all.some(o => o.L === x.L)",
  "all.filter(o => o.L).length + ':' + all.every(o => o.K)",
  "all.map(o => o.L).map(o => T(o?.K)).join()",
  "all.reduce((sum, o) => sum + (typeof o.K === 'number' ? o.K : 1), 0)",
  "all.toSorted((p, q) => (T(p.K) < T(q.K) ? -1 : T(p.K) > T(q.K) ? 1 : 0)).indexOf(x)",
  "{ let n = 0; for (let j = 0; j < all.length; j++) if (all[j].L !== null) n += all[j].K ? 1 : 2; say(n); }",
  "{ let n = 0; for (let j = 0; j < all.length; j++) n += all[j].K ? 1 : 2; say(n); }",
  "{ let n = 0; for (let j = 0; j < all.length + (i & 1); j++) n += +all[j].K; say(n); }",
  "{ let n = 0; for (let j = i & 31; j < all.length; j++) n = (n + all[j].L.K) | 0; say(n); }",
  "{ let n = 0; for (const o of all) if (o?.L?.L) n++; say(n); }",
  "T(x.L.L.L.K)",
  "{ let n = 0; for (let o = x; o; o = o.L) n++; say(n); }",
  "{ switch (x.K) { case 7: case 'same': case null: say(1); break; case y.K: say(2); } }",
  "T((await x).K)",
  "{ const link = x.L; await 0; say(T(link?.K)); }",
  "{ for (const o of (function* (o) { for (; o; o = o.L) yield o; })(x)) say(T(o.K)); }",
  "{ let n = 0; for (const v of { [Symbol.iterator]: () => ({ next: () => x }) } ANY) if ((say(T(v)), ++n > 1)) break; }",
  "{ if (i === 5) say(Bun.generateHeapSnapshot('v8').length > 0); }",
];

const copies = [
  "{ const { K: p, ...rest } = x; say(T(p) + T(rest.L?.K) + Object.keys(rest)); }",
  "{ const { [key]: p, ...rest } = x; say(T(p) + Object.keys(rest)); }",
  ...[
    "{ ...x }",
    "{ ...x, extra: i }",
    "{ extra: i, ...x }",
    "{ ...x, ...y }",
    "{ ...x, K: V }",
    "{ [key]: 1, ...x }",
    "Object.assign({}, x)",
    "Object.assign({ L: null, extra: 1 }, x, y)",
    "Object.assign(new Stranger(), x)",
    "Object.assign(Object.create(null), x)",
    "Object.fromEntries(Object.entries(x))",
    "structuredClone(x)",
  ].map(copy => `{ const c = ${copy} ANY; copies[i & 3] = c; say(T(c.K) + T(c.L) + T(c.L?.K) + Object.keys(c)); }`),
];

// `link` is an object without links, so no store makes a cycle.
const stores = [
  "{ x.K = V; }",
  "{ x.L = link; }",
  "{ x.L = i & 1 ? link : NONE; }",
  "{ x.L ??= link; x.K ||= V; }",
  "{ [x.L, y.L] = [y.L, x.L]; }",
  "{ const before = x.L; y.L = link; say(before === x.L); x.L = before; say(y.L === link); }",
  "{ const before = x.L; x.L = NONE; if (i % 16 === 0) Bun.gc(true); MAKE(i, link); x.L = before; }",
  "{ for (let j = 0; j < 5; j++) { x.L = j & 1 ? NONE : link; x.K = V; say(T(y.L) + T(y.K)); } }",
  "{ for (let j = 0; j < all.length; j++) all[j].K = V; }",
  "{ let before = NONE ANY; for (let o = x.L, after; o; o = after) { after = o.L; o.L = before; before = o; } say(T(before?.K)); }",
  "{ if (typeof x.K === 'number') x.K ^= 1 << i; }",
  "{ if (typeof x.K === 'number') x.K++; }",
  "{ const o = MAKE(i, link); o.K = V; if (i & 1) x.L = o; say(T(o.K) + T(o.L)); }",
  "{ const o = i & 1 ? MAKE(i, link) : x; say(T(o.K) + Object.keys(o)); }",
  "{ Object.assign(x, { K: V }); }",
  "{ Object.assign(x, y); }",
];

// No layout is slim beside one of these today.
const changes = [
  "T(Reflect.get(x, key)) + Reflect.has(x, 'N')",
  "T(Object.getOwnPropertyDescriptor(x, 'L')?.value)",
  "JSON.stringify(x, ['K', 'L'])",
  "Bun.inspect(x)",
  "Bun.deepEquals(x, y) + ':' + Bun.deepEquals(x.L, y.L, true)",
  "{ if (i < 3) console.log(x); }",
  "T(new WeakMap([[x, y]]).get(x)?.K) + T(new WeakRef(x).deref()?.K)",
  "[x].concat(y).flat().length",
  "{ x.setter = link; }",
  "{ x[never ? 'L' : 'K'] = V; }",
  "{ for (const k in x) x[k] = y[k]; }",
  "Reflect.set(x, 'L', link)",
  "{ x.N = i; }",
  "{ x[key] = i; }",
  "{ x[0] = i; say(x[0]); }",
  "delete x.N",
  "delete x[key]",
  "{ x.L = 'text'; }",
  "{ Object.freeze(x); x.K = V; }",
  "{ Object.preventExtensions(x); say(Object.isExtensible(x)); }",
  "{ Object.defineProperty(x, 'K', { value: V }); }",
  "{ Object.defineProperty(x, 'K', { enumerable: false }); say(Object.keys(x).join()); }",
  "{ Object.setPrototypeOf(x, { above: 1 }); say(x.above); }",
  "T(Object.create(x).K)",
  "T(new Proxy(x, {}).K)",
  "{ new Stamp(x); say(Stamp.read(x)); }",
  "{ Error.captureStackTrace(x); say('stack' in x); }",
  "{ try { throw x; } catch (caught) { say(T((caught ANY).K)); } }",
];

const withThreads = [
  "T(Atomics.load(x, 'L')?.K)",
  "{ Atomics.store(x, 'K', V); }",
  "T(Atomics.exchange(x, 'L', link)?.K)",
  "T(Atomics.compareExchange(x, 'L', x.L, link)?.K)",
  "T(Atomics.compareExchange(x, 'K', x.K, V))",
  "T(Atomics.xor(x, 'K', 1 << i))",
  "T(new Thread(() => MAKE(i, link)).join().L?.K)",
];

function maker(random: Random, typed: boolean, id: number, fields: Field[], none: string): string {
  const type = (text: string) => (typed ? `: ${text}` : "");
  const parameters = `i${type("number")}, link${type(`Made${id} | ${none}`)}`;
  const head = `function make${id}(${parameters})${type(`Made${id}`)}`;
  const each = (write: (field: Field) => string, some = fields) => some.map(write).join(" ");
  const assign = (to: string, some = fields) => each(field => `${to}.${field.name} = ${field.value};`, some);
  const literal = (some = fields) => `{ ${each(field => `${field.name}: ${field.value},`, some)} }`;
  const link = fields.find(field => field.isLink)!.name;
  const members = `method() { return this.${link}; } get getter() { return this.${fields[0].name}; } set setter(link${type("any")}) { this.${link} = link; }`;
  const record = `${typed ? `type Made${id} = { ${each(field => `${field.name}: ${field.type};`)} };\n` : ""}const Made${id} = Object;`;
  const constructs = `${head} { return ${random.chance(0.9) ? `new Made${id}(i, link)` : `Reflect.construct(Made${id}, [i, link])`}; }`;
  const declared = (word: string) => each(field => `${word}${field.name}${type(field.type)};`);
  const cut = random.below(fields.length);
  const between = random.pick(["", "", "if (i % 64 === 9) Bun.gc(true);", "if (never) throw new Error();"]);
  const body = `${assign("this", fields.slice(0, cut))} ${between} ${assign("this", fields.slice(cut))}`;
  const inClass = (declarations: string) =>
    `class Made${id} { ${declarations} constructor(${parameters}) { ${body} } ${members} }\n${constructs}`;
  return random.weighted([
    [5, `${record}\n${head} { return ${literal()}; }`],
    [1, `${record}\n${head} { return i & 1 ? ${literal()} : ${literal()}; }`],
    [1, `${record}\n${head} { const o${type("any")} = ${literal(fields.slice(0, cut))}; ${assign("o", fields.slice(cut))} return o; }`],
    [4, inClass(typed ? declared("declare ") : "")],
    [3, inClass(declared(""))],
    [typed ? 0 : 1, `const classes${id} = [0, 1].map(() => class { constructor(i, link) { ${body} } ${members} }), Made${id} = classes${id}[0];\n${head} { return new classes${id}[i & 1](i, link); }`],
    [typed ? 0 : 3, `function Made${id}(i, link) { ${body} }\nMade${id}.prototype.method = function () { return this.${link}; };\n${constructs}`],
  ]); // prettier-ignore
}

export function program(random: Random, typed: boolean, usesThreads: boolean): string {
  const type = (text: string) => (typed ? `: ${text}` : "");
  const lines = [
    ...(typed ? ["// @ts-nocheck"] : []),
    "const never = process.argv.length > 100;",
    "let hash = 0;",
    `function say(said${type("unknown")}) { const text = "" + said; for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0; }`,
    `class Stranger { #own = 1; ${random.pick(names)} = 0.5; method() { return 2; } static has(o) { return #own in o; } static read(o) { return o.#own; } }`,
    "class Stamp extends function (o) { return o; } { #stamp = 3; static read(o) { return o.#stamp; } }",
    "const copies = [];",
    // Atomics take objects only in a program that has threads.
    ...(usesThreads ? ["new Thread(() => {}).join();"] : []),
  ];
  const text = (value: string) =>
    `(v => (typeof v === "function" ? "f" : typeof v === "object" ? (v ? "o" : "null") : "" + v))(${value})`;
  const expandTexts = (code: string): string => {
    const start = code.search(/\bT\(/);
    if (start < 0) return code;
    let end = start + 2;
    for (let depth = 1; depth; end++) depth += code[end] === "(" ? 1 : code[end] === ")" ? -1 : 0;
    return expandTexts(code.slice(0, start) + text(code.slice(start + 2, end - 1)) + code.slice(end));
  };

  const layouts = Array.from({ length: random.pick([1, 1, 2, 3]) }, (_, id) => {
    const none = random.pick(["null", "null", "undefined"]);
    const fields = random.shuffled(
      random.sample(names, random.pick([1, 2, 2, 2, 2, 3, 4, 4, 6, 10])).map((name, place): Field => {
        if (!place || random.chance(0.15))
          return { name, type: `Made${id} | ${none}`, value: place ? `i % 3 ? ${none} : link` : "link", isLink: true };
        if (id && random.chance(0.2)) return { name, type: "Made0", value: "make0(i, null)" };
        const [type, value] = random.pick(values);
        return { name, type, value };
      }),
    );
    const shown = fields.map(({ name, isLink }) => (isLink ? `show${id}(o.${name}, depth - 1)` : text(`o.${name}`)));
    lines.push(
      maker(random, typed, id, fields, none),
      `function show${id}(o${type(`Made${id} | ${none}`)}, depth)${type("string")} { return o && depth ? "(" + ${shown.join(' + "," + ')} + ")" : typeof o; }`,
      `const all${id}${type(`Made${id}[]`)} = [];`,
      `for (let i = 0; i < 37; i++) { let o = make${id}(i + 100, ${none}); for (let j = i % 4; j >= 0; j--) o = make${id}(i + j * 9, i % 9 ? o : ${none}); all${id}.push(o); }`,
    );
    return { id, none, fields };
  });

  for (let scene = 0, scenes = random.between(1, 4); scene < scenes; scene++) {
    const { id, none, fields } = random.pick(layouts);
    const field = random.pick(fields);
    const link = random.pick(fields.filter(field => field.isLink));
    const uses = random.weighted([[24, reads], [10, stores], [4, copies], [1, changes], [usesThreads ? 2 : 0, withThreads]]); // prettier-ignore
    const use = random.pick(uses);
    const words: Record<string, string> = {
      K: field.name,
      V: `(${field.value})`,
      L: link.name,
      N: random.pick(names),
      NONE: none,
      MAKE: `make${id}`,
      Made: `Made${id}`,
      ANY: typed ? "as any" : "",
    };
    const code = (use.startsWith("{") ? use : `say(${use});`).replace(/\b(K|V|L|N|NONE|MAKE|Made|ANY)\b/g, word => words[word]); // prettier-ignore
    const record = random.pick([
      (n: number) => `{ own${n}: ${n} }`,
      (n: number) => `{ own${n}: ${n}, ${field.name}: null }`,
      (n: number) => `new (class { own${n} = 1; method() { return ${n}; } })()`,
      (n: number) => `new (class { own${n} = 1; ${field.name} = null; method() { return ${n}; } })()`,
    ]);
    const others = random.weighted([
      [8, []],
      [2, [random.pick(["null", "undefined"])]],
      [2, layouts.map(other => `all${other.id}[1]`)],
      [3, random.sample(["new Stranger()", "() => 1", '"text"', "[1]", "5", "new Map()", record(0)], random.between(1, 3))],
      [2, Array.from({ length: random.pick([2, 5, 12, 40, 80]) }, (_, n) => record(n))],
      [2, [`JSON.parse(never ? "1" : '{"${link.name}":null}')`]],
    ]); // prettier-ignore
    const isAsync = use.includes("await");
    const parameterType = type(random.pick([`Made${id}`, `Made${id}`, "any", `Made${random.pick(layouts).id}`]));
    const loop = `for (let i = 0; i < 150; i++) try { ${isAsync ? "await " : ""}use${scene}(all[i % all.length], all[(i * 7) % all.length], all, i, keys[i % keys.length], make${id}(i, ${none})); } catch (error) { say(error.name); }`;
    lines.push(
      `${isAsync ? "async " : ""}function use${scene}(x${parameterType}, y${parameterType}, all, i, key, link) { ${expandTexts(code)} }`,
      "{",
      `  const all = ${others.length ? `[${random.shuffled([others.join(", "), `...all${id}`]).join(", ")}]` : `all${id}`};`,
      `  const keys = ${random.chance(0.5) ? `"${field.name} ${link.name} ${words.N}".split(" ")` : `["${field.name}", "${link.name}"]`};`,
      `  ${usesThreads && !isAsync && random.chance(0.6) ? `new Thread(() => { ${loop} }).join();` : loop}`,
      ...(random.chance(0.3) ? [`  Bun.gc(${random.chance(0.5)});`] : []),
      `  for (const o of all${id}) say(show${id}(o, 5));`,
      `  console.log("afterward", ${scene}, hash);`,
      "}",
    );
  }
  return lines.join("\n") + "\nexport {};\n";
}

export const generate = (random: Random, typed: boolean) => program(random, typed, false);

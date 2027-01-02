// Finds steps for run.ts by experiment. It runs a few random statements on containers and hooks, and looks where the value has turned up.

const words = (text: string) => text.trim().split(/\s*[¦\n]\s*/);
const PROTOTYPES = [Array, Map, Set, WeakMap, String, RegExp, Function, Object, Iterator].map(c => c.prototype);
const NAMESPACES = "Object Array Reflect JSON Map String Number Iterator Error".split(" ");
const functionsOf = (o: any) =>
  Object.getOwnPropertyNames(o).filter(key => typeof Object.getOwnPropertyDescriptor(o, key)!.value === "function");
const METHODS = [...new Set(PROTOTYPES.flatMap(functionsOf))]
  .filter(key => !/constructor|ocale|compile/.test(key))
  .concat("next");
const FUNCTIONS = [
  ...NAMESPACES.flatMap(name => functionsOf((globalThis as any)[name]).map(key => `${name}.${key}`)).filter(
    name => !/Async|Stack|JSON$/.test(name),
  ),
  ..."Array Object String Number Boolean BigInt Symbol RegExp Error Math.max Math.floor parseInt isNaN encodeURIComponent".split(
    " ",
  ),
  ..."Array Object Map Set WeakMap WeakSet RegExp Error AggregateError Proxy Date Uint8Array"
    .split(" ")
    .map(name => `new ${name}`),
];
const KEYS = [
  ..."v 0 1 -1 NaN length size lastIndex index toString valueOf toJSON constructor prototype __proto__ name call get set add push has next return value".split(
    " ",
  ),
  ..."iterator toPrimitive toStringTag isConcatSpreadable species hasInstance replace split match"
    .split(" ")
    .map(name => `Symbol.${name}`),
];
// K is the key of the experiment, V any variable, X any operand, and M a method.
const HOLDERS =
  words(`[A] ¦ [A] ¦ [A, 1] ¦ [[A]] ¦ [["v", A]] ¦ { v: A } ¦ { v: A } ¦ { K: A } ¦ { v: A, K: spy } ¦ { v: A, K: 1 } ¦ { 0: A, length: 1 } ¦ { value: A } ¦ [spy, A] ¦ [{ v: A, K: spy }]
  new Map([[1, A]]) ¦ new Map([[A, 1]]) ¦ new Set([A]) ¦ () => (/**/A) ¦ function () { return (/**/A); } ¦ { K: () => (/**/A) } ¦ [A].values() ¦ { K: { v: A, valueOf: spy, toString: spy } }`);
const OTHERS =
  words(`[] ¦ [] ¦ [1, 2] ¦ {} ¦ { v: 1 } ¦ { K: 1 } ¦ new Map() ¦ new Set() ¦ new Map([[1, 2]]) ¦ new WeakMap() ¦ "av" ¦ /v/g ¦ function () {/**/0} ¦ [spy] ¦ { K: spy } ¦ { K: spy }
  { get K() { return spy.call(this); } } ¦ { set K(x) { spy.call(this, x); } } ¦ { get: spy, set: spy } ¦ { K: { get: spy, set: spy } } ¦ [[K, spy]] ¦ { value: spy } ¦ "a,b".split(",")`);
const OPERANDS = words(
  "V ¦ V ¦ V ¦ V ¦ o ¦ A ¦ spy ¦ spy ¦ K ¦ K ¦ 0 ¦ 1 ¦ null ¦ undefined ¦ false ¦ x => (/**/x) ¦ (x, y) => (/**/y) ¦ [V]",
);
const SETUPS =
  words(`V[K] = spy ¦ V[K] = spy ¦ V[K] = X ¦ V[K] = X ¦ V[[K][n & 0]] = X ¦ V[K] ??= X ¦ Object.assign(V, V) ¦ Object.defineProperty(V, K, V) ¦ Object.setPrototypeOf(V, V) ¦ V.__proto__ = V
  { ...V, ...V } ¦ { __proto__: V, ...V } ¦ { ...V, K: X } ¦ { K: X, ...V } ¦ Object.create(V) ¦ V.__defineGetter__(K, spy) ¦ Reflect.set(V, K, X) ¦ Object.fromEntries(V) ¦ n < 0 ? X : V ¦ delete V[K]`);
const SYNTAX =
  words(`V[K]() ¦ V[K](X) ¦ V[K](X) ¦ V[K](X, X) ¦ V[K](X, X, X) ¦ V[K]?.(X) ¦ V[K](...V) ¦ V[K] ¦ V[X] ¦ V[X](X) ¦ V[X] = X ¦ V[K]++ ¦ V[K] += 1 ¦ V(X) ¦ new V(X) ¦ V + 1 ¦ -V ¦ V < X ¦ V == 1 ¦ V in V ¦ V instanceof V
  [...V] ¦ { [V]: 1 } ¦ (([x]) => x)(V) ¦ (([, ...x]) => x)(V) ¦ (({ v, ...x }) => x)(V) ¦ (v => { for (const x of v) return x; })(V) ¦ (v => { for (const k in v) return v[k]; })(V) ¦ spy(...V) ¦ [].concat(V) ¦ JSON.stringify(V)`);

/** No experiment gets hold of these, so none changes them. */
const INTRINSICS = new Set<any>([
  globalThis,
  [].values(),
  new Map().keys(),
  new Set().keys(),
  [].values().map(x => x),
  "".matchAll(/a/g),
  ""[Symbol.iterator](),
]);
for (const name of FUNCTIONS) INTRINSICS.add((globalThis as any)[name.replace(/^new |\..*/, "")]);
for (const o of INTRINSICS)
  if (o !== globalThis && Object(o) === o) {
    INTRINSICS.add(Object.getPrototypeOf(o));
    for (const key of Reflect.ownKeys(o))
      for (const v of Object.values(Object.getOwnPropertyDescriptor(o, key)!)) INTRINSICS.add(v);
  }
// Nothing can look into it, so a step does the same for any value.
const { proxy: VALUE, revoke } = Proxy.revocable({}, {});
revoke();

function* pathsIn(v: any, path: string, depth: number): Generator<string> {
  if (v === VALUE) return yield path;
  if (!depth-- || Object(v) !== v || INTRINSICS.has(v)) return;
  try {
    for (let o = v; o && !INTRINSICS.has(o); o = Object.getPrototypeOf(o))
      for (const key of Reflect.ownKeys(o))
        yield* pathsIn(
          Object.getOwnPropertyDescriptor(o, key)!.value,
          `${path}[${typeof key === "symbol" ? key.description : /^\d$/.test(key) ? key : JSON.stringify(key)}]`,
          key === "constructor" && /prototype.*prototype/.test(path) ? 0 : depth,
        );
    yield* pathsIn(Object.getPrototypeOf(v), `Object.getPrototypeOf(${path})`, depth - +!!depth);
    if (v instanceof Map || v instanceof Set) yield* pathsIn([...v], `[...${path}]`, depth + 1);
    else if (v instanceof Iterator) yield* pathsIn(v.next().value, `${path}.next().value`, depth);
    else if (typeof v === "function" && v.name !== "spy") yield* pathsIn(v(), `(0, ${path})()`, depth);
  } catch {}
}
const ROOTS = "o p r0 r1 r2 self a b c".split(" ");
function attempt(start: string, statements: string[], end: string) {
  let fuel = 50;
  const guard = (v: unknown) => (--fuel < 0 || (Object(v) === v && INTRINSICS.has(v)) ? (null as any).x : v);
  const body = start + statements.map((text, n) => (text ? `r${n} = guard(${text});` : "")).join("");
  try {
    return new Function(
      "A",
      "n",
      "guard",
      `"use strict"; let r0, r1, r2; ${body.replaceAll("/**/", "guard(), ")} return ${end};`,
    )(VALUE, 1, guard);
  } catch {}
}

export function discover(random: () => number, experiments: number) {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  /** By what they use, so that the common ones do not crowd out the rest. */
  const found = new Map<string, string>();
  while (experiments--) {
    const method = pick(METHODS);
    const name = random() < 0.2 ? method : pick(KEYS);
    const key = name.startsWith("Symbol.") ? name : JSON.stringify(name);
    const variables = ["o", "p"];
    const fill = (text: string) =>
      text
        .replace(/\bX\b/g, () => `(${pick(OPERANDS)})`.replace(/^\((\w+)\)$/, "$1"))
        .replace(/\bV\b/g, () => pick(variables))
        .replace(/\bK(?=[:(])/g, key === name ? "[K]" : "K")
        .replace(/\bK\b/g, key);
    const parts = [fill(pick(HOLDERS)), fill(pick(random() < 0.15 ? HOLDERS : OTHERS))];
    const result = pick(["0", "1", "1", "x", '""', "[].values()", "{ done: true }"]);
    const start = `let self, a, b, c; const spy = function (x, y, z) { self = this; a = x; b = y; c = z; return (/**/${result}); }; const o = ${parts[0]}, p = ${parts[1]};`;
    const length = pick([1, 1, 2, 2, 2, 3]);
    const forms = Array.from({ length }, (_, n) => {
      const args = Array(pick([0, 1, 1, 2, 2, 3]))
        .fill("X")
        .join(", ");
      if (random() < (n < length - 1 ? 0.7 : 0.1)) return pick(SETUPS);
      return pick([
        pick(SYNTAX),
        `V.${method}(${args})`,
        `V.${pick(METHODS)}(${args})`,
        `${pick(FUNCTIONS)}(${args || "V"})`,
      ]);
    });
    const statements = forms.map((form, n) => [fill(form), variables.push(`r${n}`)][0] as string);
    const paths = (attempt(start, statements, `[${ROOTS}]`) ?? []).flatMap((v: unknown, n: number) => [
      ...pathsIn(v, ROOTS[n], 4).take(2),
    ]);
    for (const path of paths.length > 1 ? [paths.at(-1), pick(paths)] : []) {
      const works = (all: string[]) => attempt(start, all, path) === VALUE;
      if (path.includes("guard") || !works(statements)) continue;
      const needed = statements.reduceRight(
        (all, _, n) => (works(all.with(n, "")) ? all.with(n, "") : all),
        statements,
      );
      const used = forms.filter((_, n) => needed[n]);
      const isSpied = /\b(self|[abc])\b/.test(path);
      // Two steps in a row are nothing new.
      if (!used.length || (used.length > 1 && !isSpied && /\br\d/.test(needed.join()) && random() < 0.9)) continue;
      let code = needed.map((text, n) => text && `const r${n} = ${text}; `).join("") + `B = ${path};`;
      for (const [n, text] of needed.entries()) if (!text) code = code.replaceAll(`r${n}`, "undefined");
      for (const n of [1, 0])
        if (new RegExp(`\\b${ROOTS[n]}\\b`).test(code)) code = `const ${ROOTS[n]} = ${parts[n]}; ${code}`;
      if (code.includes("spy")) code = start.split("const o")[0] + code;
      found.set(`${used} ${isSpied && name}`, `{ ${code.replaceAll("/**/", "")} }`);
    }
  }
  return [...found.values()];
}

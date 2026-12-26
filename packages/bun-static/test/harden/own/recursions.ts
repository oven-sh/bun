// A step, in the notation of cases.ts: functions that call each other and shuffle their operands, so that a summary takes several
// rounds to find out what becomes of one. Most have a single effect. The case enters them at several places, which share summaries.

import type { Below } from "./cases";

/** How each sort of holder H is made with a value V, read, written and emptied. */
const HOLDERS = [
  ["{ a: V }", "H?.a", "H.a = V", "H.a = 0"],
  ["{ a: V }", "H?.a", "«H.a = V¦H.b = V¦H[name] = V¦H.a &&= V»", "H.a = H.b = 1"],
  ["[V]", "H?.[0]", "«H[0] = V¦H.push(V)¦H.unshift(V)»", "H.length = 0"],
  ["new _Box(V)", "H?.«a¦get?.()»", "«H.a = V¦H.put(V)»", "H.a = 0"],
  ["new Map().set(1, V)", "H?.get?.(1)", "H.set(1, V)", "H.clear()"],
];
const BOX = "class _Box { constructor(x) { this.a = x; } get() { return this.a; } put(x) { this.a = x; } }";
/** P is a parameter. */
const EFFECTS = [
  ...Array(6).fill("STORE;"),
  ...Array(4).fill("return P;"),
  "return «WRAPPED¦INNER¦() => P¦FRESH»;",
  "return «WRAPPED¦INNER¦FRESH»;",
  "«keep(P)¦keep(INNER)¦if (late) keep(P)¦throw P¦_last = P¦_last = () => P»;",
  "P.«push¦put¦get¦set¦toString» = spy;",
  "«f(P)¦return f(P)¦f(INNER)»;",
  "%pause peek(P);",
];

export function recursion(below: Below, context: string) {
  const pick = <T>(list: T[]) => list[below(list.length)];
  const times = <T>(length: number, make: (n: number) => T) => Array.from({ length }, (_, n) => make(n));
  const [make, read, write, empty] = pick(HOLDERS).map(
    form =>
      (H: string, V = H) =>
        form.replace(/\b[HV]\b/g, hole => (hole === "H" ? H : V)),
  );
  const [size, params] = [pick([1, 1, 2, 2, 2, 3, 3, 4, 7]), times(pick([1, 1, 2, 3, 4, 4, 5, 7]), n => "x" + n)];
  const fresh = () => make("++tick");
  const holes: Record<string, () => string> = {
    P: () => pick(params),
    FRESH: fresh,
    WRAPPED: () => make(pick(params)),
    INNER: () => read(pick(params)),
    STORE: () => write(below(2) ? params.at(-1)! : pick(params), fill("«x0¦x0¦x0¦P¦P¦WRAPPED¦INNER¦FRESH»")),
  };
  const fill = (form: string): string => form.replace(/\b[A-Z]+\b/g, hole => holes[hole]?.() ?? hole);
  const effects = times(pick([1, 1, 1, 2, 3]), () => ({
    fn: below(size),
    place: pick(["end", "end", "end", "before", "after"]),
    code: fill(pick(EFFECTS)),
  }));
  const hasCallback = effects.some(({ code }) => /\bf\(/.test(code));
  const [head, wait] =
    context === "a"
      ? ["async function", "«await ¦await ¦await ¦»"]
      : below(9)
        ? ["function", ""]
        : ["function*", "yield* "];

  function callOf(fn: number) {
    // The first few stay in place, while the others go round.
    const [fixed, args] = [pick([0, 1, 1, below(params.length)]), [...params]];
    if (below(5)) args.push(...args.splice(fixed, 1));
    if (!below(4)) args[below(args.length)] = fill("«P¦P¦WRAPPED¦INNER¦FRESH¦_old»");
    const list = ["k - 1", ...args, ...(hasCallback ? [fill("«f¦f¦f¦y => f([y])¦y => f(P)¦y => y¦spy»")] : [])];
    const call = below(9)
      ? "F(L)"
      : "«F.call(0, L)¦(() => F(L))()¦[0].map(() => F(L))[0]¦F(...[L])¦(yes ? F : _f0)(L)»";
    return wait + call.replace(/\b[FL]\b/g, hole => (hole === "F" ? "_f" + fn : list.join(", ")));
  }
  const functions = times(size, fn => {
    const at = (place: string) =>
      effects.flatMap(one => (one.fn === fn && one.place === place ? one.code : [])).join(" ");
    const sometimes = (place: string) => at(place) && `if («k & 1¦k === 2¦yes») { ${at(place)} }`;
    const other = below(4) ? "" : `if («k === 1¦k === 2¦k < 4») «return ¦¦${pick(params)} = »${callOf(below(size))};`;
    const result = below(4) ? "r" : fill(`«0¦${make("r")}¦${read("r")}¦r ?? P¦void (${write("P", "r")})»`);
    const descent = `if (k > 0) { ${other} const r = ${callOf((fn + 1) % size)}; ${sometimes("after")} return ${result}; }`;
    return `${head} _f${fn}(k, ${params}${hasCallback ? ", f" : ""}) { ${sometimes("before")} ${descent} ${at("end")} }`;
  });

  const locals = new Set<string>();
  const local = (name: string) => (locals.add(name), name);
  function entry() {
    const args = params.map((_, n) => (below(3) ? fresh() : local("_l" + n)));
    if (args.length > 1 && below(4)) args[1 + below(args.length - 1)] = "_old";
    const call = `_f${below(size)}(i % ${pick([7, 9, 12])}, ${args}${hasCallback ? ", «y => y¦y => peek(y)¦y => keep(y)»" : ""})`;
    return head === "function*" ? call + ".next().value" : context === "a" ? "await " + call : call;
  }
  const entries = times(below(3), () => `«peek¦peek¦void »(${entry()});`).join(" ") + ` const Y = ${entry()};`;
  const declarations = `${fresh().includes("_Box") ? BOX : ""} let _last; const _old = ${make("1")};`;
  const start = Array.from(locals, name => `const ${name} = ${fresh()};`).join(" ");
  const end = Array.from(locals, name => `«¦peek(${name});¦peek(${name});¦keep(${read(name)});»`).join(" ");
  return `${declarations}\n${functions.join("\n")} @ ${empty("_old")}, keep(_old), keep(_last); ${start} ${entries} churn(1); ${end}`;
}

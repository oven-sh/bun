// Cases for run.ts in which an object, or what holds it, only escapes on a way that the profile has hardly seen or not at all.
//
// One such way would hide another, so a case has few of them.

/** How to make one, and how to read X. */
const LEAVES = [
  ["({ v: ++count })", "X?.v"],
  ["[++count]", "X?.[0]"],
  ["`a text that is long enough for a view, ${++count}`", "X?.length"],
  ["`a text that is long enough for a view, ${++count}`.slice(2)", "X?.length"],
  ["(v => () => v)(++count)", "X?.()"],
  ["new Leaf§(++count)", "X?.v"],
  ["({ v: ++count, get() { return this.v; } })", "X?.get()"],
];
/** An empty one, one with X, a store into H, and a read. */
const HOLDERS = [
  ["[]", "[X]", "H.push(X)", "H[0]"],
  ["[0]", "[X].slice()", "H[0] = X", "H.at(-1)"],
  ["[0].filter(x => x)", "[0].map(() => X)", "H.push(X)", "H[0]"],
  ["({ kid: null })", "({ kid: X })", "H.kid = X", "H.kid"],
  ["({})", "({ ...BLANK§, kid: X })", "H.kid = X", "H.kid"],
  ["new Map()", "new Map().set(1, X)", "H.set(1, X)", "H.get(1)"],
  ["new Holder§()", "new Holder§(X)", "H.put(X)", "H.kid"],
  ["cell§()", "cell§(X)", "H.put(X)", "H.get()"],
];
const RARELY = ["n > 999", "n > 999 && k", "n > 999 && !k", "n > 999 && !(count % 3)", "n % 100 === 1 && n > 1"];
const ESCAPES = `
if (RARELY) kept§.push(X); ¦ if (RARELY) last§ = X; ¦ if (RARELY) throw X; ¦ if (RARELY) return X; ¦ if (RARELY) kept§.push([{ x: X }]);
if (RARELY) keep§(X); ¦ if (RARELY) { const x = X; keep§(() => x); } ¦ last§ = RARELY ? X : last§; ¦ maybe§(X, RARELY); ¦ slowly§(X, RARELY);
far§.hook(X); ¦ (0, far§.hook)(X); ¦ far§.hook.call(X); ¦ new far§.Class(X); ¦ far§.instance.see(X); ¦ (RARELY ? keep§ : far§.ignore)(X);
far§.list.includes(X); ¦ far§.list.indexOf(X, far§.ignore()); ¦ far§.table.has(X); ¦ far§.table.get(X); ¦ far§.builtin(X); ¦ far§.list.concat(X);
{ const x = X; far§.list.some(() => x); } ¦ { const x = X; far§.list.map(() => x); } ¦ far§.list.reduce(x => x, X); ¦ far§.list.flatMap(() => [X]);
far§.record[X]; ¦ far§.text.startsWith(X); ¦ far§.pattern.test(X); ¦ (X)?.split?.(far§.text); ¦ (X)?.replace?.(far§.pattern, "");
[...steps§(X, RARELY)]; ¦ [X].forEach(x => { if (RARELY) keep§(x); }); ¦ [X].forEach(x => far§.hook(x)); ¦ deep§(X, 2, RARELY);
try { if (RARELY) null.x; } catch { keep§(X); } ¦ if (RARELY) STATEMENT ¦ if (RARELY) STATEMENT ¦ if (RARELY) SUSPENSION ¦ if (RARELY) SUSPENSION
`
  .trim()
  .split(/ ¦ |\n/);
const HELPERS = `const BLANK§ = {};
class Leaf§ { constructor(v) { this.v = v; } }
class Holder§ { constructor(kid) { this.kid = kid; } put(x) { this.kid = x; } }
function cell§(kid) { return { put(x) { kid = x; }, get: () => kid }; }
function maybe§(x, does) { if (does) kept§.push(x); }
async function slowly§(x, waits) { if (waits) { await 0; out += x?.v ?? x?.kid?.v ?? x?.[0]?.v; } }
function* steps§(x, does) { yield 1; if (does) yield keep§(x); }
function deep§(x, depth, does) { if (depth) deep§(depth & 1 ? x : [x], depth - 1, does); else if (does) keep§(x); }`.split(
  "\n",
);
/** What the profile sees, and what takes its place. */
const FAR = {
  hook: ["function () {}", "function (x) { keep§(x ?? this); }"],
  ignore: ["() => {}", "() => {}"],
  Class: ["class {}", "class { constructor(x) { keep§(x); } }"],
  instance: ["new (class { see() {} })()", "new (class { see(x) { keep§(x); } })()"],
  list: [
    "[1, 2]",
    "Object.assign(ANY, { includes: keep§, indexOf: keep§, concat: keep§, some: keep§, map: keep§, flatMap: keep§, reduce: (_, x) => keep§(x), forEach: f => (keep§(f), f(0)) })",
  ],
  table: ["new Map()", "new (class extends Map { has(x) { keep§(x); } get(x) { keep§(x); } })()"],
  builtin: ["Array.isArray", "keep§"],
  record: ["{}", "new Proxy({}, { get: (_, key) => keep§(key) })"],
  text: ['"a"', "{ startsWith: keep§, [Symbol.split]: keep§ }"],
  pattern: ["/a/", "Object.assign(/a/, { exec: keep§ })"],
};

export function escape(random: () => number) {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const [[leaf, read], [empty, filled, put, take]] = [pick(LEAVES), pick(HOLDERS)];
  const kind = pick(["function", "function", "function", "async function", "function*"]);
  const functions: string[] = [];
  let names = 0;
  /** The variables of leaves, of their holders, and of the holders of those. */
  type Scope = string[][];
  function value(scope: Scope, level: number, isOld = random() < 0.6): string {
    if (isOld && scope[level + 1]?.length && random() < 0.25)
      return (level ? "H.kid" : take).replace("H", pick(scope[level + 1]));
    if (isOld && scope[level].length) return pick(scope[level]);
    if (random() < 0.15 && names < 12) return call(scope, 0, level);
    if (level === 2) return `({ kid: ${value(scope, 1)} })`;
    return level ? pick([empty, empty, filled]).replace("X", () => value(scope, 0)) : leaf;
  }
  function call(scope: Scope, depth: number, result?: number) {
    const inner = scope.map(all => all.filter(() => random() < 0.6));
    const head = `f${names++}_§(${["n", "k", ...inner.flat()]})`;
    functions.push(
      `function ${head} { ${block(inner, depth, false)}${result === undefined ? "" : ` return ${value(inner, result)};`} }`,
    );
    return pick(["", "", "far§."]) + head;
  }
  function statement(scope: Scope, depth: number, isMain: boolean): string {
    const level = pick([0, 1, 1, 2]);
    const inner = (isSame = isMain) =>
      `{ ${block(
        scope.map(all => [...all]),
        depth - 1,
        isSame,
      )} }`;
    const store = () =>
      put.replace(/\b[HX]\b/g, x => (x === "H" ? value(scope, 1, true) : value(scope, 0, random() < 0.3))) + ";";
    const loop = () => `for (let k = 0; k < 3; k++) ${inner()}`;
    const nested = [
      loop,
      loop,
      () => `if (count & 1) ${inner()} else ${inner()}`,
      () => `try ${inner()} finally ${inner()}`,
      () => `${pick(["far§.list", "[0, 1]"])}.forEach(k => ${inner(false)});`,
      () => call(scope, depth - 1) + ";",
    ];
    return pick([
      store,
      store,
      () => (scope[level].length ? `${pick(scope[level])} = ${value(scope, level)};` : store()),
      () => (scope[2].length ? `${pick(scope[2])}.kid = ${value(scope, 1)};` : store()),
      () => `count += (${read.replace("X", () => value(scope, 0, true))}) & 3;`,
      ...(depth > 0 ? nested : []),
    ])();
  }
  /** What each place between two statements would get. */
  const places: (() => string)[] = [];
  function block(scope: Scope, depth: number, isMain: boolean) {
    let text = "";
    for (let left = pick([1, 2, 3]) + depth; left--;) {
      const level = pick([0, 1, 1, 2]);
      if (random() < 1 / (1 + scope.flat().length)) {
        const name = "v" + names++;
        ((text += `let ${name} = ${value(scope, level)}; `), scope[level].push(name));
      } else text += statement(scope, depth, isMain) + " ";
      const here = scope.map(all => [...all]);
      const parts: Record<string, () => string> = {
        X: () => value(here, pick(here.flatMap((all, level) => all.map(() => level)).concat(0)), true),
        RARELY: () => pick(RARELY),
        STATEMENT: () => statement(here, 0, isMain),
        SUSPENSION: () => (!isMain || kind === "function" ? ";" : kind === "function*" ? "yield;" : "await 0;"),
      };
      text += `@${places.push(() => pick(ESCAPES).replace(/\b(X|RARELY|STATEMENT|SUSPENSION)\b/g, x => parts[x]())) - 1}@`;
    }
    return text;
  }
  const main = `${kind} main§(n, k) { ${block([[], [], []], pick([1, 2]), true)}}`;
  const chosen = new Map(
    Array.from({ length: pick([1, 1, 2, 3]) }, () => pick([...places.keys()])).map(n => [n, places[n]()]),
  );
  const code = [...functions, main]
    .join("\n")
    .replace(/@(\d+)@/g, (_, n) => (chosen.has(+n) ? chosen.get(+n) + " " : ""));
  const far = [...new Set(code.match(/(?<=far§\.)[\w§]+/g))].map(name => [
    name,
    ...(FAR[name as keyof typeof FAR] ?? [name, pick([name, `(...all) => (keep§(all), ${name}(...all))`])]),
  ]);
  const members = (n: number) => far.map(all => `${all[0]}: ${all[n].replace("ANY", pick(["[]", "{}"]))}`).join(", ");
  const start = {
    "async function": "const p = main§(n, 0); noise(n); last§ = (await p) ?? last§;",
    "function*": "for (const _ of main§(n, 0)) noise(n);",
  };
  return `${HELPERS.filter(line => code.includes(/\w+§/.exec(line)![0])).join("\n")}
let kept§ = [], last§, far§ = (globalThis.early§ = { ${members(1)} });
const odd§ = (globalThis.later§ = { ${members(2)} });
function keep§(x) { return kept§.push(x), null; }
function show§(x, depth = 5) { return !depth ? "" : typeof x === "function" ? x.length || show§(x(), depth - 1) : Object(x) === x ? \`(\${(x instanceof Map ? [...x] : Object.values(x)).map(y => show§(y, depth - 1))})\` : x; }
${code}
${kind[0] === "a" ? "async " : ""}function run§(n) {
  far§ = globalThis[n === 1000 ? "later§" : "early§"];
  try { ${start[kind as "function*"] ?? "last§ = main§(n, 0) ?? last§;"} } catch (x) { last§ = x instanceof Error || x; }
  if (n > 1000) for (const x of (noise(n), [last§, ...kept§])) try { out += show§(x) + count; } catch {}
}`;
}

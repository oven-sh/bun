// Programs in which each function has a profile of a few kinds of values. With an argument, they give it all the others.

const program = (values, groups, bodies) => `
  const log = [], kept = [];
  const made = s => s.split("").join("");
  const apply = (f, x) => f?.(x), pass = (x, f) => apply(f, x), wrap = f => () => f(), same = x => x, all = (...x) => x;
  const pick = ({ k = 1 } = {}) => k, bump = (o = {}) => (o.n = (o.n ?? 0) + 1), has = (list, x) => list.includes(x);
  const listed = x => (Array.isArray(x) ? x : []), relisted = x => listed(x), options = x => x ?? { k: 5 };
  function leaked() { const made = []; kept.push(() => made.push(1)); return made; }
  function second() { return arguments[1]; }
  function* later(f) { yield f(); }
  const values = [${values.map(v => `() => (${v})`)}];
  const show = v => typeof v === "function" ? "function" : typeof v === "object" && v
    ? Object.keys(v).map(k => k + ":" + (v[k] === v ? "self" : show(v[k]))) + "#" + (v.length ?? v.size)
    : typeof v + String(v) + Object.is(v, -0);
  function attempt(f, x, y) {
    const a = values[x](), b = x === y ? a : values[y]();
    try { log.push(show(f(a, b)), show(a)); } catch (e) { log.push(e.name ?? e); }
    return log.splice(0).join();
  }
  function check(name, group, rounds, f) {
    if (!process.argv[2]) for (let n = 0; n < rounds; n++) attempt(f, group[n % group.length], group[(n >> 1) % group.length]);
    else for (let x = 0; x < values.length; x++) {
      let hash = 0;
      for (let y = 0; y < (f.length > 1 ? values.length : 1); y++)
        for (const c of attempt(f, x, y)) hash = (hash * 31 + c.charCodeAt(0)) | 0;
      console.log(name, group.join(), rounds, x, hash);
    }
    for (const f of kept.splice(0)) console.log(typeof f, f.length, attempt(() => f(1, 0, []), 0, 0));
  }
  ${bodies
    .flatMap(body =>
      groups.flatMap(group =>
        [4, 20, 1200].map(
          rounds =>
            `check(${JSON.stringify(body)}, [${group}], ${rounds}, (${/\bb\b/.test(body) ? "a, b" : "a"}) => ${body});`,
        ),
      ),
    )
    .join("\n")}`;

export const operands = program(
  `undefined; null; false; true; 0; 2; ""; "ab"; made("ab"); made("ac"); {}; [1, 2]; Math.abs; -0; NaN; 0n; 2n; BigInt("2"); Symbol.iterator;
   made("ab").slice(2); new Proxy([], {}); [, 1]; []; new Set([1]); new Uint8Array(2); new ArrayBuffer(1); Object.freeze([3])`.split(
    ";",
  ),
  [[0], [2, 3], [3], [4, 5], [6, 7], [8, 9], [10], [11], [0, 10], [0, 8], [3, 8, 11]],
  [
    ...`a ? 1 : 2; !a; a === b; a == b; a < b; a - b; ++a; Array.isArray(a); a && b ? 1 : 2`.split(";"),
    ...["string", "object", "function"].map(kind => `typeof a === "${kind}"`),
    "typeof a === 'function' || `${a}`",
    "{ for (const x of a) if (log.push(x) > 1) break; }",
    "{ const [x, y] = a; return [x, y]; }",
    "{ const f = x => () => [a, x], g = f(1), h = f(2); return [g(), h()]; }",
  ],
);

const WALKS = "forEach some every find findIndex findLast findLastIndex map filter flatMap".split(" ");
export const walks = program(
  [
    ...`[1, 0, 2]; []; [, 1, , 0]; Object.freeze([1]); new Uint8Array([0, 1]); new Set([1]); [1, 0].values(); "ab"; null;
      /a/.exec("a"); new Proxy([1], {}); new (class extends Array {})(1, 2); Array(40).fill(made("ab")); [0, 0, 0]`.split(
      ";",
    ),
    ...["{}", "[1]"].map(o => `Object.assign(${o}, { ${WALKS.map(name => `${name}: f => kept.push(f)`)} })`),
  ],
  [[0, 1]],
  WALKS.flatMap(name =>
    [
      "x => x",
      "(x, n, all) => (log.push(n, all === a), x > 1)",
      "(...all) => log.push(all.length) > 2",
      "x => (a.pop?.(), x)",
      "x => (a.push?.(1), !x)",
      "x => { if (x === 0) throw 'thrown'; }",
      "x => [x, 2].some(y => y === x && a)",
      "x => (Array.isArray(a) && Object.defineProperty(a, 1, { get: () => 7, configurable: true }), log.push(x), 0)",
      "show",
      "a[1] === 0 ? show : 1",
    ].map(f => `a.${name}(${f})`),
  ),
);

export const methods = program(
  `"a b"; ["a", "b"]; new Map([["a", 1]]); new Set("a"); /a/; undefined; 1; new String("a"); Object.freeze(["a"]); "\u0100a"; new WeakMap();
   Object.assign(new Map(), { get: () => 2, has: () => 3 }); new (class extends Set { has() { return 4 } })(); Object.create(Map.prototype);
   { get includes() { return log.push("read"), () => 5 } }; Object.assign([], { push: () => 6 }); /a/g;
   { first: Array.prototype, get push() { return log.push("read"), () => 7 } }`.split(";"),
  [[0], [1], [2], [3], [4]],
  [
    ..."includes indexOf startsWith slice split push at get has add delete test exec charCodeAt"
      .split(" ")
      .flatMap(name => [`a.${name}(b)`, `a.${name}((log.push("argument"), b ?? 0))`]),
    ...`a.replace(/a/g, b); a.match(/a/); a.trim(); a.join("-"); a.pop(); a.sort(); [...a.values()]; a.set(b, 1); new Set(a); a.size`.split(
      ";",
    ),
  ],
);

export const literals = program(
  `undefined; "a b"; [1]; { k: 2 }; null; 1; { replace: re => re.lastIndex++, match: re => (re.n = (re.n ?? 0) + 1) }`.split(
    ";",
  ),
  [[0], [1], [0, 2]],
  [
    ...`pass(1, x => [a, x]); apply(x => x.k, a); pick(a); pick({ k: 3 }); bump(); bump({ n: 1 }); has(["a b", 1], a); [...(a ?? [])];
      ({ ...(a ? { x: 1 } : {}) }); (a ?? []).some(x => x); (a ?? []).push(1); (a ?? []).length++; same([]).push(1); all([])[0].push(1);
      second(0, []).push(1); [1].some((x, n, own) => own.push(x) > 2); ({ 1: "one" })[a]; ({}).valueOf().k ??= a;
      a.replace(/\\w/g, "$&$&"); a.replace(/\\w/y, "-"); a.match(/\\w/g); a.split(/ /); [0, 1].map(() => []).reduce((x, y) => x === y)`.split(
      ";",
    ),
    ...["same(F)", "wrap(F)", "all(F)[0]", "second(0, F)", "(g => () => g.next().value)(later(F))"].map(
      kept =>
        `{ const fs = []; for (const n of [1, 2]) fs.push(${kept.replace("F", "() => [a, n]")}); return fs.map(f => f()); }`,
    ),
    "{ let last; for (const n of [1, 2]) { const f = () => n; log.push(last?.()); last = f; } }",
  ],
);

export const temporaries = program(
  `undefined; [1, 0, 2]; new Map([[made("ab"), [1]], [{}, made("cd")]]); new Set([[1, 2], "xy"]); []; [, 1]; [[1], [[2]], []]; "ab";
   new Proxy([1, [2]], {}); new Uint8Array(2); [1, 2, 3, 4, 5]; new (class extends Array {})(1, 2); { entries: () => [[1, 2, 3], "ab", 1] }`.split(
    ";",
  ),
  [[0], [1], [2]],
  [
    ...`a.flatMap(x => (x ? [x, [x]] : [])); a.flatMap(x => [, x]); a.flatMap(x => [x, ...a]); a.flatMap(x => b); a.flatMap(listed);
      a.flatMap(x => relisted(x)); a.flatMap(x => [() => x]).map(f => f()); a.flatMap(x => a.flatMap(y => (x === y ? [] : [y])));
      a.flatMap((x, n) => [a.pop(), n]); a.flatMap(x => [x, x.k.k]); a.flatMap(() => leaked()); a.map(listed).map(x => x.push(1));
      [...relisted(a)]; relisted(a).push(1); listed(a) === listed(a); listed(a).map(same).push(1); listed(a).filter(same).push(1);
      listed(a).reduce(same); listed(a).at(-1); leaked().length; options(a).k; options(a).k++`.split(";"),
    "a.flatMap(x => { const made = [x]; try { return made; } finally { made.push(1); } })",
    "a.flatMap(x => { for (const y of later(() => x)) return [y]; })",
    "a.flatMap(x => { try { return [x.k.k]; } catch { return []; } })",
    ...["a", "a.entries()"].flatMap(source =>
      [
        "const [k, v] of S) out.push(k, v)",
        "const [, v, more] of S) out.push(v, more)",
        "const [k, v] of S) for (const [l, w] of S) out.push(k, v, l, w)",
        "const [k, v] of S) a.clear?.(), a.pop?.(), out.push(made('other'), k, v)",
        "let [k, v] of S) kept.push(() => [k, v])",
        "const [k = [...S], ...rest] of S) out.push(k, rest)",
        "const pair of S) out.push(pair)",
      ].map(loop => `{ const out = []; for (${loop.replaceAll("S", source)}; return out; }`),
    ),
    ...[
      "1",
      "1, log.push(2)",
      "1, 2, 3",
      "1, 2, 3, 4",
      "rest.length, all(0, ...rest)",
      "rest[0], rest['len' + 'gth']",
    ].flatMap(first => [
      `((...rest) => all(${first}, ...rest))(...listed(a))`,
      `((x, ...rest) => ({ x, f() { return [this.x, ...arguments]; } }).f(${first}, ...rest))(...listed(a))`,
    ]),
    "(function () { return all(arguments.length, ...arguments); })(...listed(a))",
    "((...rest) => a(log.push(1), ...rest))(1)",
  ],
);

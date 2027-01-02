// Cases for which closures may copy a variable: a store and a closure in any two places of any syntax, of which many run more than
// once or not in the order of the source. The closures are called afterwards. More stores would make the compiler give up.

import { choose, formsOf, type Random } from "./program";

/** Z is a statement, and E an expression. Each ends as a store, a closure or nothing. "#" tells names apart. */
const FORMS: Record<string, string[]> = {
  Z: formsOf(`E; ¦ E; ¦ E; ¦ { Z Z } ¦ l#: { Z if (bit()) break l#; Z } ¦ if (E, bit()) { Z } else { Z } ¦ if (bit()) return E; ¦ «let|var|const» a# = E, b# = E; ¦ const { [E]: a# = E } = [E]; ¦ const [a# = E, b# = E] = [void E];
    do { Z Z } while (again(#)); ¦ do { Z if (bit()) continue; Z } while (E, again(#)); ¦ do E; while (E, again(#)); ¦ while (again(#)) { Z Z } ¦ while (E, again(#)) { Z } ¦ for (E; E, again(#); E) { Z } ¦ for (;;) { Z if (!again(#)) break; Z }
    for (let a# = E; again(#); E) { Z } ¦ for (const a# «of|in» [E, 1]) { Z Z } ¦ for (const [a# = E] of [[], [void E]]) { Z } ¦ for ({}[E] «of|in» [1, E]) { Z } ¦ l#: while (again(#)) { try { Z continue l#; } finally { Z } }
    try { Z throw E; } catch { Z } ¦ try { Z } finally { Z } ¦ try { return E; } finally { Z } ¦ try { throw [void E]; } catch ([a# = E]) { Z } ¦ switch (E, 1) { default: Z case (E, 0): Z } ¦ switch (+bit()) { case (E, 0): Z case (E, 1): Z }
    class C# «|extends (E, Object)» { static a = E; [E]() {} static [E] = 1; } ¦ class C# { static { E; } [E] = 1; } ¦ { all.push(h#); Z function h#() { return x; } } ¦ all.push(h#); Z function h#() { return x; }
    switch (1) { case 0: function h#() { return x; } case 1: Z all.push(h#); Z } ¦ PAUSE; Z`),
  E: formsOf(`E, E ¦ (E, bit()) ? E : E ¦ (E, 1) && E ¦ void E ?? E ¦ [E, E] ¦ { [E]: E } ¦ Math.max(E, E) ¦ E + E ¦ ({})[E] «=|??=|+=» E ¦ [{}[E] = E] = [void E] ¦ { [E]: {}.a = E } = [E] ¦ [E].at?.(E) ¦ new Array(E, E)
    class { static a = E; [E]() {} }, 0 ¦ new (class { a = E; [E]() {} })() ¦ ((a = E) => a)(void E) ¦ [...[E], E] ¦ x «=|+=|&&=» (E, ++count) ¦ [{}.a = E, x] = [, ++count] ¦ [x] = [(E, ++count)] ¦ { a: x = (E, ++count) } = {} ¦ PAUSE, E`),
};
const STORES = {
  E: formsOf(
    `x = ++count ¦ x = ++count ¦ x = "s" + ++count ¦ x++ ¦ --x ¦ x += 0.5 ¦ x &&= ++count ¦ [x] = [++count] ¦ { x } = { x: ++count } ¦ [...x] = []`,
  ),
  Z: formsOf(`for («x|[x]|VAR x» «of|in» ["" + ++count]); ¦ VAR x = ++count; ¦ VAR [x] = [++count];`),
};
const CLOSURES =
  formsOf(`() => x ¦ () => x ¦ () => x ¦ function () { return x; } ¦ (a = x) => a ¦ (() => () => x)() ¦ { m() { return x; } }.m ¦ class { static m() { return x; } }.m
  (o => () => o.a)({ get a() { return x; } }) ¦ (C => () => new C().a)(class { a = x; }) ¦ (g => () => g.next().value)((function* () { for (;;) yield x; })())`);
/** The parameters and the body. */
const SCOPES =
  formsOf(`() { let x = 1; BODY } ¦ () { let x«| = 1»; BODY } ¦ () { var x«| = 1»; BODY } ¦ () { BODY var x; } ¦ (x) { BODY } ¦ («{ x = 1 }|...x|x = 1») { BODY } ¦ (x, a = E) { «|var x;» BODY } ¦ (a, b = E, x = 1) { BODY }
  () { while (again(0)) { «let|var» x«| = ++count»; BODY } } ¦ () { for («let|let|var» x = 1«|, a = E»; «|E, »again(0); «|x++|E») { BODY } } ¦ () { for («let|var» «x|[x, a = E]» «of|in» ["a", "b"]) { BODY } }
  () { try { throw [1]; } catch («x|[x]|[x, a = E]») { BODY } } ¦ () { switch (1) { case 1: let x = 1; default: BODY } } ¦ () { E; let x = 1; BODY } ¦ () { function x() {} x = 1; BODY }`);
/** How the function begins, pauses and is called. */
const FRAMES = formsOf(
  `function ~ look() ~ f(1) ¦ function ~ 0 ~ f(1) ¦ function* ~ yield ~ for (const _ of f(1)) look() ¦ async function ~ await look() ~ await f(1)`,
);

export function capture(random: Random): string {
  const { pick, chance, below } = random;
  const [head, pause, call] = pick(FRAMES).split(" ~ ");
  let next = 0;
  function fill(form: string, depth: number): string {
    const id = ++next;
    return choose(random, form).replace(/#|\b[ZE]\b/g, hole => {
      if (hole === "#") return `${id}`;
      const text = depth > 0 && (form === "Z" || chance(0.4)) ? fill(pick(FORMS[hole]), depth - 1) : hole;
      return hole === "E" ? `(${text})` : text;
    });
  }
  // With a single form, each pair of its places soon comes up.
  const isBare = chance(0.5);
  const scope = isBare ? SCOPES[0] : fill(pick(SCOPES), 0).replace("BODY", pick(["BODY", "Z BODY", "BODY Z"]));
  const body = isBare ? fill(chance(0.6) ? pick(FORMS.Z) : `(${pick(FORMS.E)});`, 0) : fill("Z", 1 + below(3));
  const parts = scope.replace("BODY", body).split(/\b([ZE])\b/);
  const free = parts.flatMap((_, n) => (n & 1 ? n : []));
  for (const role of pick(["sc", "sc", "sc", "cs", "scc", "css", "c"]).slice(0, free.length)) {
    const [at] = free.splice(below(free.length), 1);
    const code = role === "c" ? `all.push(${pick(CLOSURES)})` : pick(STORES.E);
    parts[at] = parts[at] === "E" ? code : role === "s" && chance(0.25) ? pick(STORES.Z) : `(${code});`;
  }
  for (const at of free) parts[at] = parts[at] === "E" ? "zero" : ";";
  const code = choose(random, parts.join(""))
    .replaceAll("PAUSE", pause)
    .replaceAll("VAR", /var \[?x|^\(x/.test(scope) ? "var" : "");
  // Where a function can pause, Bun gives such a variable no place apart from the parameter's.
  if (head !== "function" && /^\(x, a.*var \[?x/.test(code)) return "";
  return `let all, count, bits, turns; const bit = () => (bits >>= 1) & 1, again = k => (turns[k] = -~turns[k]) % 3;
function look() { if (late) for (const read of all.slice(0, 6)) try { see§(read()); } catch { see§("early"); } }
${head} f${code}
${call.includes("await") ? "async " : ""}function run§(n) { all = [], turns = [], count = 1, bits = Math.imul(n + ${below(99)}, 0x9e3779b1); try { ${call}; } finally { look(); } }`.replace(
    /\b(all|count|bits?|turns|again|look|f)\b/g,
    "$1§",
  );
}

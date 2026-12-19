// Functions that have a great many of one thing, so that offsets outgrow their instructions, and counts their fields.

import { times, type Dice } from "./dice";
import { withAll } from "./programs";

/** Bodies. "«text»" is there many times, with its number for "#". "N" is how many, "@" a value, and "!" may throw or collect. */
const GIANTS = [
  "«let v# = @;» try { !; «v# = @;» !; } catch (e) { sorry(e); } «see(v#);»",
  "«let v# = b + #;» for (let n = 2; n--;) try { «v# = v# * 0.5 + 1.#;» !; } catch (e) { sorry(e); } see(«v# +» 0);",
  "«const v# = @;» !; «see(v#.x ?? v#.length);»",
  "«let v# = @;» const all = () => [«v#,»]; !; see(all());",
  "«let v# = @;» hide(() => { «v# = @;» })(); !; «see(v#);»",
  "«const v# = @;» [1, 2].forEach(() => { !; «see(v#);» });",
  "«const v# = () => a + #;» !; see(«v#() +» 0);",
  "for (let n = 2; n--;) try { «if (a & 1 << # % 31) b = b * 0.#1 + roll(9); else if (may(# % 8, N)) throw #;» } catch (e) { sorry(e); } see(b);",
  "«try { if (may(# % 8, 9)) throw @; a ^= #; } catch (e) { sorry(e); }» see(a);",
  "try { «if (!roll(N)) return @;» !; } finally { see(a); }",
  "for (let n = 9; n--;) switch (roll(N + 1)) { «case #: see(@); break;» default: !; }",
  'for (let n = 9; n--;) switch ("k" + roll(N + 1)) { «case "k#": see(@); continue;» default: !; }',
  "function g(«p#,») { !; return [«p#,»]; } see(g(«@,»)); see(hide(g)(«@,»)); see(hide(g)(a));",
  "function g(...all) { !; return all.at(-1) + all[roll(N)] + all.length; } see(g(«@,»)); see(g.call(«@,» 1));",
  "function g() { !; see(arguments[N - 1]); see([...arguments]); } new g(«@,»); g.bind(0, «@,»)(1);",
  "const all = []; all.push(«@,»); all.unshift(«@,»); !; see(all.concat(«@,»)); see(Math.max(«a + #,»));",
  "const all = [«@,»]; !; see(all[roll(N)]); see(all.length);",
  "const [«v#,»] = hide([«@,»]); !; «see(v#);»",
  "const o = { «k#: @,» }; !; «see(o.k#);»",
  "const o = keep({ «k#: @,» }); !; «if (may(# % 8, 9)) o.k# = @;» see({ ...o, a }); «see(o.k#);»",
  "const o = keep({}); «o.k# = @;» !; const { «k#,» ...rest } = o; see([«k#,» rest]);",
  "class C { «k# = @;» } for (let n = 2; n--;) { const o = keep(new C()); !; «see(o.k#);» see(o); }",
  "const o = keep(new C§(a, b, c)); !; «if (may(# % 8, 9)) o.k# = @;» «see(o.k#);» see(o); } class C§ { constructor(a, b, c) { «this.k# = @;» }",
  "const o = keep(new C§(a, b, c)); !; see(o.all()); } class C§ { «$k#;» constructor(a, b, c) { «this.$k# = @;» } all() { return [«this.$k#,»]; }",
  "const o = new C§(); «see(o.m#(a, b, c));» } class C§ { «m#(a, b, c) { return @; }»",
  "for (const o of [«{ k#: a, x: @ },»]) see(o.x), see('k1' in o);",
  "see(`«${@}#,»`); see(c «+ (@)»);",
  "function* g() { «let v# = @;» try { yield 1; «see(v#);» yield 2; } finally { see([«v#,»]); } } for (const x of g()) !;",
  "function* g() { «try { yield @; } catch (e) { sorry(e); }» } const it = g(); for (const x of it) see(may(5, 9) ? it.throw(1) : x);",
  "async function g() { «let v# = @;» await 0; !; return [«v#,»]; } later(async () => see(await g()));",
  "async function g(x) { return may(3, 2) ? await x : x; } later(async () => { «see(await g(@));» });",
  "function g(n) { «const v# = n + #;» if (n) g(n - 1); return «v# ^» 0; } see(g(may(7, 40) ? -1 : 2));",
  'see(/«(a#)?»$/.exec("a" + roll(N)).join("")); see(/^(?:«k#|»x)$/.test("k" + roll(N + 9)));',
];
const VALUES = [
  "(a + #) | 0",
  "b * 1.#",
  "c + #",
  "[a, #]",
  "({ x: a + # })",
  "a > #",
  "#",
  "c.slice(# % 2)",
  "[c + a]",
];
const START = `
const hidden = [], kept = [];
const hide = x => (hidden.push(x), hidden.splice(0)[0]);
const keep = x => (kept[roll(200)] = x);
const later = f => waiting.push(f);
function disturb() {
  if (may(4, 200)) Bun.gc(!roll(2));
  for (let n = 9; n--;) keep([n, "" + state, { n }]);
  if (may(6, 4)) throw 1;
}
`;

export function giantsOf({ below, pick, oneIn, favor }: Dice, budget: number) {
  const functions: string[] = [];
  for (let own = 0; budget > 0 || own < 8; own++) {
    const giant = pick(GIANTS);
    // The compiler recurses on a chain of operators, and a pattern has at most 2,048 groups.
    const power = 2 ** (budget > 0 ? 4 + below(oneIn(8) && !/[+^|]»|«\+/.test(giant) ? 10 : 7) : 4);
    const [count, values] = [oneIn(3) ? power + below(power / 2) : power + 2 - below(9), favor(VALUES)];
    const body = giant
      .replace(/«(.*?)»/g, (_, one: string) =>
        times(count, n => one.replace(/@/g, () => pick(values)).replaceAll("#", String(n))).join(""),
      )
      .replace(/\bN\b|!;|§|\$k/g, mark => ({ "N": `${count}`, "!;": "disturb();", "§": `${own}` })[mark] ?? "#k");
    budget -= count;
    functions.push(`function g${own}(a, b, c) { ${body} }
function f${own}(a, b, c) { for (let n = ${pick([1, Math.ceil(3e4 / count)])}; n--;) try { see(g${own}(a + n, b, c)); } catch (e) { sorry(e); } }\n`);
  }
  return withAll(START + functions.join(""), functions.length);
}

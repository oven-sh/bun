// Small functions that mostly jump, throw and suspend, so that they are inlined into each other with handlers that nothing leads to,
// loops with several entries, and numbers, texts and objects that live across those.

import { randomFrom, type Case } from "./programs";

const split = (text: string) => text.trim().split(/\s*[¦\n]\s*/);
/**
 * E is a number, T a text, O an object and L a list, and V, U, P and K are variables for those. X is any of them, and C a condition.
 * S is statements, B the body of a loop, J a jump and Y a suspension. G makes a generator, H an asynchronous one and A a promise. F is a callback.
 */
const FORMS: Record<string, string[]> = {
  E: split(`
    V ¦ V ¦ 1 ¦ 2 ¦ V + 1 ¦ E + E ¦ E ^ E ¦ E & 3 ¦ E * 0.5 ¦ E - E | 0 ¦ V++ ¦ V = E ¦ C ? E : E ¦ U.length ¦ K.length ¦ P.x ¦ O.x ¦ L[0] ¦ K[E & 3] ¦ K.pop() ¦ view[E & 3]
    U.charCodeAt(E & 3) ¦ fail_$(C, E) ¦ E ^ odd_$[E & 3] ¦ F(E) ¦ twice_$(F, E) ¦ L.reduce(F, E) ¦ L.findIndex(F) ¦ G.next().value ¦ Math.max(0, ...G) ¦ (Y, V) ¦ V + (Y ?? 1) ¦ P.next?.x ?? E ¦ later()`),
  T: split(
    `U ¦ U ¦ "a" ¦ "0123456789abcdef" ¦ T + T ¦ T + E ¦ U += T ¦ U.slice(1) ¦ U.slice(-20) ¦ C ? T : T ¦ P.t ¦ O.t ¦ L.join() ¦ fail_$(C, T) ¦ U + (Y, T) ¦ "" + F(E)`,
  ),
  O: split(`
    P ¦ P ¦ { x: E, t: T } ¦ { x: E, t: T } ¦ { x: E, t: T, next: P } ¦ { ...O, x: E } ¦ new Point_$(E, T) ¦ point_$(E, T) ¦ C ? O : O ¦ P = O ¦ P.next ?? O ¦ fail_$(C, O) ¦ [O, O][E & 1]`),
  L: split(`
    K ¦ K ¦ [E, E] ¦ [E, E, E] ¦ [] ¦ [...G] ¦ [...K.slice(0, 2), E] ¦ L.map(F) ¦ L.filter(F) ¦ K.slice(1) ¦ Array.from(G) ¦ G.take(2).toArray() ¦ C ? L : L ¦ fail_$(C, L)`),
  X: split(`E ¦ E ¦ T ¦ O ¦ L`),
  C: split(
    `V & 1 ¦ V < V ¦ E > 2 ¦ E === E ¦ !C ¦ C && C ¦ C || C ¦ ++ticks_$ % 3 === 0 ¦ ++ticks_$ & 1 ¦ !isTraining && C ¦ true ¦ false ¦ P === P ¦ U === T ¦ L.some(F)`,
  ),
  S: split(`
    V = E; ¦ V ^= V; ¦ V++; ¦ V += E; ¦ U += T; ¦ U += E; ¦ U = T; ¦ P = O; ¦ P.x = E; ¦ P.t += T; ¦ P.next = O; ¦ K = L; ¦ K.push(E); ¦ view[E & 3] = E; ¦ log(X); ¦ kept_$.push(X); ¦ later = () => V + P.x + U.length;
    Y; ¦ Y; ¦ if (C) Y; ¦ if (C) J ¦ if (C) J ¦ if (C) { S J } ¦ S S ¦ S S ¦ S S S ¦ if (C) { S } ¦ if (C) { S } else { S } ¦ L.forEach(F); ¦ F(E); ¦ [V, V = E] = G; ¦ [V, ...K] = L; ¦ ({ x: V, t: U } = O); ¦ [P, P] = [O, P];
    try { S } catch {} ¦ try { S S } catch {} ¦ try { S } catch (e) { log(caught(e)); S } ¦ try { S } finally { S } ¦ try { S } catch { S } finally { S } ¦ try { try { S S } catch {} S } catch {}
    { let @V = E; S S } ¦ { let @U = T; S S } ¦ { let @P = O; S S } ¦ { let @K = L; S S } ¦ { using r = { [Symbol.dispose]: F }; S }
    #: { S S } ¦ #: switch (E & 3) { case 0: S case 1: S break; default: S case 2: S }
    #: for (let i = 0; i < 3; i++) { let @V = i; B } ¦ #: for (let i = 0; i < 3; i++) { B B } ¦ #: for (let @V = E, left = 3; left--; V++) { B } ¦ { let left = 2; #: do { B } while (left-- && C); }
    #: for (let i = E & 1; i < text.length && i < 4; i++) { V ^= text.charCodeAt(i); B } ¦ #: for (let @V of L.slice(0, 3)) { B } ¦ #: for (let @U in O) { B }
    #: for (let @V of G) { B } ¦ #: for (let @V of G) { B } ¦ #: for (const x of G) { log(x); B } ¦ #: for (const x of G) { kept_$.push(x); B }
    { const g = G; log(g.next()); S log(g.next(E)); log(C ? g.return(E) : g.throw(E)); log(g.next()); }
    #: for await (let @V of H) { B } ¦ #: for await (const x of G) { log(x); B } ¦ V = await A; ¦ K = await Promise.all([A, A]); ¦ { const p = A.catch(caught); S log(await p); }`),
};
const LEAVES: Record<string, string[]> = {
  E: ["V", "V", "1"],
  T: ["U", '"b"'],
  O: ["P", "{ x: V, t: U }"],
  L: ["K", "[V, 2]"],
  X: ["V", "U", "P"],
  C: ["V & 1", "V < V", "++ticks_$ & 1"],
  S: ["V++;", "V ^= V;", "U += V;", "Y;", "Y;", "if (C) J", "fail_$(C);", "P = O;", "log(X);"],
};
const START = `let ticks_$, kept_$;
const odd_$ = [1, 0.5, 1n, 2], point_$ = (x, t) => ({ x, t }), twice_$ = (f, x) => f(f(x));
class Point_$ { constructor(x, t) { this.x = x; this.t = t; } }
function fail_$(fails, x) { if (fails) throw x; return x; }`;

interface Place {
  variables: string[];
  jumps: string[];
  yields?: boolean;
  awaits?: boolean;
}
export function jumping(seed: number): Case {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const share = pick([0.15, 0.3, 0.6]);
  const forms = new Map(Object.entries(FORMS).map(([name, all]) => [name, all.filter(() => random() < share)]));
  const [isAsync, yielded] = [random() < 0.25, pick(["E", "E", "X", "O", "T"])];
  let [count, fuel, functions] = [10, pick([12, 25, 50]), ""];

  function expand(form: string, around: Place, depth: number): string {
    const [place, label] = [{ ...around }, "l" + count++];
    let declared: string[] = [];
    return form.replace(/#|@?\b[A-Z]\b/g, name => {
      if (name === "#") return ((place.jumps = [...place.jumps, `break ${label};`]), label);
      if (name[0] === "@") return (declared = [name[1].toLowerCase() + count++])[0];
      if ("VUPK".includes(name)) return pick(place.variables.filter(v => v[0] === name.toLowerCase()));
      if (name === "S" || name === "B") place.variables = [...place.variables, ...declared, ...declared];
      if (name === "B") return expand("S", { ...place, jumps: [...place.jumps, `continue ${label};`] }, depth);
      if (name === "J") return expand(pick([...place.jumps, ...place.jumps, "return E;", "throw X;"]), place, 9);
      if ("GHAF".includes(name)) return callee(name, place);
      if (name === "Y") {
        const yields = place.yields ? [...Array(5).fill("yield " + yielded), fuel > 0 ? "yield* G" : "yield V"] : [];
        return `(${expand(pick([...yields, ...(place.awaits ? ["await E"] : [])]) ?? "V", place, depth + 2)})`;
      }
      const goesOn = fuel > 0 && random() < (name === "S" ? 1.1 - depth / 6 : 0.5);
      const chosen = goesOn && pick(forms.get(name)!.filter(f => place.awaits || !f.includes("await")));
      if (chosen) fuel--;
      const text = expand(chosen || pick(LEAVES[name]), place, depth + 1);
      return name === "S" || /^\w+$/.test(text) ? text : `(${text})`;
    });
  }
  function bodyOf(form: string, kind: string, outer: string[]) {
    const [v, w, u, p, k] = [..."vvupk"].map(letter => letter + count++);
    const place = {
      variables: [...outer, v, w, u, p, k],
      jumps: [],
      yields: /G|H/.test(kind),
      awaits: /H|A/.test(kind),
    };
    const text = expand(form, place, 0);
    const values = { [v]: "n", [w]: "n & 7", [u]: '"u" + n', [p]: '{ x: n, t: "t" }', [k]: "[n, 1]" };
    const used = Object.entries(outer.length ? values : { ...values, later: "() => 0" }).filter(([name]) =>
      text.includes(name),
    );
    return `{ ${used.map(([name, value]) => `let ${name} = ${value}; `).join("")}${text} }`;
  }
  function callee(kind: string, place: Place) {
    fuel -= 2;
    if (kind === "F") return `((n = 0) => ${bodyOf("S return E;", kind, place.variables)})`;
    const head = { G: "function*", H: "async function*", A: "async function" }[kind];
    const loop = "#: for (let i = 0; i < 3; i++) { B B }";
    const form = pick(["S Y; S return E;", loop, loop + " log(X);", `try { ${loop} } finally { log(X); }`]);
    const argument = expand("V", place, 9);
    if (random() < 0.3) return `(${head} (n) ${bodyOf(form, kind, place.variables)})(${argument})`;
    const [name, body] = [`f${count++}_$`, bodyOf(form, kind, [])];
    functions += `${head} ${name}(n, view, text) ${body}\n`;
    return `${name}(${argument}, view, text)`;
  }
  const first = pick([
    "S",
    "#: for (const x of G) { log(x); B }",
    "#: for (let @V of G) { B }",
    "#: for (let i = 0; i < 3; i++) { B B }",
  ]);
  const body = bodyOf(`S ${first} log(V); log(U); log(P.x); return X;`, isAsync ? "A" : "F", []);
  const [async, wait] = isAsync ? ["async ", "await "] : ["", ""];
  return {
    seed,
    text: `${START}\n${functions}${async}function top_$(n, view, text) ${body}
${async}function run_$(v0, v1, v2) { ticks_$ = 0; kept_$ = []; try { return ${wait}top_$(v0, v1, v2); } finally { log(kept_$); } }`,
    rounds: pick([3, 40, 300, 1100, 1100]),
    kinds: ["int", "typed", "str"],
    isAsync,
  };
}

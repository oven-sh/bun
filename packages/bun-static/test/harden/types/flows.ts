// Cases for how the solver follows control: a few variables get values of distinct types on many ways, and are tested and read.

import { formsOf, type Random } from "./program";

/** Z is a statement, E an expression, T a test and V a value. "$" and "%" are variables, and "#" tells labels apart. */
const FORMS: Record<string, string[]> = {
  V: formsOf(`undefined ¦ null ¦ true ¦ false ¦ 0 ¦ 1 ¦ -0 ¦ 0.5 ¦ NaN ¦ 2147483647 ¦ "" ¦ "s" ¦ 0n ¦ 1n ¦ Symbol.iterator ¦ {} ¦ { p: V } ¦ { p: V } ¦ [] ¦ [V] ¦ () => V ¦ () => V ¦ x => x
    far.hide(V) ¦ Math ¦ Function.prototype ¦ Array.prototype ¦ new Date(0) ¦ new Proxy([], {})`),
  T: formsOf(`bit§() ¦ bit§() ¦ bit§() ¦ bit§() ¦ $ ¦ !$ ¦ E ¦ !T ¦ T && T ¦ T || T ¦ $ «==|!=|===|!==» «null|undefined|true|false|0|1|""|"s"|%» ¦ «null|undefined|0|"s"» === $ ¦ Array.isArray($) ¦ $ instanceof Object
    typeof $ «===|!==|==» "«undefined|boolean|number|string|symbol|bigint|function|object|object»" ¦ !T «===|!==» «true|false» ¦ $ = !% ¦ $ = typeof % === "object" ¦ $ === ($ = V) ¦ $?.p`),
  E: formsOf(`$ ¦ V ¦ V ¦ $ = E ¦ $ «??|&&|oror»= E ¦ T ? E : E ¦ E «??|&&|oror» E ¦ E, E ¦ $?.«p|p.p|[0]|(E)|p(E)|p?.(E)|()()» ¦ ($?.«p|()»)«(E)|.p|?.(E)» ¦ $«++|--» ¦ «++|-|~|+|!|typeof |void »$ ¦ E «+|+|-|*|%|>>>|<<|&» E
    { p: E, q: E } ¦ [E, E][«0|1»] ¦ () => «$|$ = V» ¦ (() => «$|$ = V|{ ^Z }»)() ¦ risk§() ¦ risk§(), E ¦ fail§() ¦ OWN ¦ OWN ¦ OWN ¦ T ¦ ((x = $, y = x) => y)(«|E»)`),
  Z: formsOf(`$ = V; ¦ $ = V; ¦ $ = E; ¦ $ = %; ¦ see§($); ¦ see§($); ¦ see§(E); ¦ $ = OWN; ¦ { $ = V; risk§(); $ = V; } ¦ { Z Z } ¦ { Z Z Z } ¦ if (T) Z ¦ if (T) { Z } else { Z } ¦ if (T) see§([$][0]); else see§([%][0]);
    if (T) JUMP; ¦ if (T) JUMP; ¦ if (T) { Z JUMP; } ¦ if ($?.p) $.p = E; ¦ [$, % = V] = [%, E]; ¦ ({ p: $ = V, q: % } = { p: E }); ¦ b#: { Z Z } ¦ l#: for (let k = 0; k < 3; k++) { Z Z } ¦ l#: while ((tick(), T)) { Z Z }
    l#: do { Z Z } while ((tick(), T)); ¦ l#: for ($ «of|of|in» [V, V]) { Z } ¦ l#: for (let x = V, k = 0; k++ < 2; x = $) { % = «x|() => x»; Z } ¦ l#: for (let k = 0; k < 2; k++) { «let|var» x#; if (T) x# = $; % = x#; Z }
    try { Z Z } catch { Z } ¦ try { Z Z } catch (e) { $ = e instanceof Error || e; } ¦ try { Z Z } finally { Z } ¦ try { Z } catch { Z } finally { Z } ¦ b#: switch ($) { case V: Z case «0|"s"|null|undefined»: Z break; default: Z }
    b#: switch (typeof $) { case "number": Z case "object": see§([$][0]); break; default: Z case "string": see§([$][0]); } ¦ { const f = () => x; if (T) $ = f(); let x = E; Z % = f(); } ¦ { $ = g(); function g() { return %; } Z }`),
};
/** A function, how it is called, and what only it can say. */
const FRAMES =
  formsOf(`function f§(PARAMS) { BODY } ~ see§(f§(ARGS)); ~ arguments[«0|1|2»] ¦ const f§ = (PARAMS) => { BODY }; ~ see§(f§(ARGS)); ~ V
  function* f§(PARAMS) { BODY } ~ const g = f§(ARGS); for (let k = 0; k < 4; k++) see§((bit§() && bit§() ? g.«return|throw»(V) : g.next(V)).value); ~ yield«| E|* [E]»
  function* f§(PARAMS) { BODY } ~ for (const x of f§(ARGS)) if ((see§(x), bit§() && bit§())) break; ~ yield E
  async function f§(PARAMS) { BODY } ~ see§(await f§(ARGS)); ~ await «E|(async x => x)(E)» ¦ async function* f§(PARAMS) { BODY } ~ for await (const x of f§(ARGS)) see§(x); ~ «await|yield» E
  class f§ extends class { p = V; } { constructor(PARAMS) { BODY } } ~ see§(new f§(ARGS).p); ~ «super()|super()|bit§() && super()|this.p = E|this.p|this|(() => super())()»
  class f§ extends class { p = V; } { constructor(PARAMS) { let n = 0; BODY } } ~ see§(new f§(ARGS).p); ~ n++ ? «this.p = V|this» : super()
  class f§ { «|p;|q = V;» constructor(PARAMS) { BODY } } ~ const o = new f§(ARGS); see§(o.p), see§(o.q), see§(o.r); ~ «this.p = E|this.q = V|this.r = V|this.p = V|this.q|this|kept§ = this|kept§?.q»
  function f§(PARAMS) { BODY } ~ see§(new f§(ARGS).p); ~ «this.p = E|this.q = E|this.p|new.target»`);

export function flow({ pick, chance, below }: Random): string {
  const [frame, call, own] = pick(FRAMES).split(" ~ ");
  const names = ["a", "b", "c"].slice(0, 1 + below(3));
  let next = 0;
  function fill(form: string, depth: number, labels: string[], isInner = false): string {
    const [id, variables] = [next++, { $: pick(names), "%": pick(names) }];
    form = form.replace(/«(.*?)»/g, (_, all) =>
      pick(all.split("|") as string[])
        .replace("oror", "||")
        .replace(/^%$/, all.includes("*") ? "‰" : "%"),
    );
    if (/^[bl]#/.test(form)) labels = [...labels, form[0] + id];
    return form.replace(/[$%#‰]|\^Z|\b([VTEZ]|OWN|JUMP)\b/g, hole => {
      if (hole === "$" || hole === "%") return variables[hole];
      if (hole === "#" || hole === "‰") return hole === "#" ? `${id}` : "%";
      if (hole === "^Z") return fill("Z", depth - 1, [], true);
      if (hole === "OWN") return `(${fill(isInner ? "V" : own, depth - 1, [], isInner)})`;
      const jumps = labels.flatMap(label => [`break ${label}`, `${label[0] === "l" ? "continue" : "break"} ${label}`]);
      if (hole === "JUMP") return fill(pick([...jumps, ...jumps, "return«| $| V»", "throw «$|V»"]), 0, []);
      const simple = { V: FORMS.V.length, T: 6, E: 3, Z: 9 }[hole];
      const text = fill(
        pick(FORMS[hole].slice(0, depth > 0 ? undefined : simple)),
        hole === "Z" ? depth - 1 : Math.min(depth - 1, 1),
        labels,
        isInner,
      );
      return hole === "Z" ? text : `(${text})`;
    });
  }
  const params = names.slice(0, below(3));
  const locals = names.slice(params.length).map(name => fill(`«let|let|var» ${name}«| = V| = V»;`, 0, []));
  const start = frame.includes("this") || own.includes("this") ? fill("«|OWN;|OWN; OWN;»", 0, []) : "";
  const body = [
    ...locals,
    start,
    fill("Z\nZ", 2 + below(2), []),
    ...names.map(name => `see§(${name});`),
    own.includes("this") ? "" : fill("return $;", 0, []),
  ];
  const defaults = params.map(name => (chance(0.2) ? `${name} = ${fill(pick(["V", pick(params)]), 0, [])}` : name));
  return `let bits§ = 0, kept§; const bit§ = () => (bits§ = Math.imul(bits§, 1664525) + 1013904223 | 0) < 0;
function risk§() { if (bit§() && bit§()) throw 0; } function fail§() { throw 0; }
${fill(frame, 0, [])
  .replace("PARAMS", `${defaults}`)
  .replace("BODY", () => body.join("\n").replace(/\n+/g, "\n"))}
${call.includes("await") ? "async " : ""}function run§(n) { for (let k = late ? ${call.includes("await") ? 3 : 10} : 1; k--; ) try { fuel = 9, bits§ = late ? (k + 10 * n) * 77777777 : n & 1; ${fill(call.replace("ARGS", "bit§() ? V : V«|, V»"), 0, [])} } catch (e) { see§(e instanceof Error); } }`;
}

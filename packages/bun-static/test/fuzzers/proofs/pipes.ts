// Ordinary programs of many tiny functions, for run.ts. Nearly all of one can be proven, inlined and fused, and it prints all that it makes.
//
// So these test the code that is emitted for a proof, where journeys and webs test the proofs. pipes.txt has the forms.

import TEXT from "./pipes.txt";

const FORMS = TEXT.replace(/^#.*/gm, "")
  .split(/^\[(?=[?\w]+\]$)/m)
  .slice(1)
  .flatMap(section => {
    const [heading, ...all] = section.trim().split(/\s*[¦\n]\s*/);
    return all.map((text, n) => ({
      pattern: heading.slice(0, -1),
      text,
      isLeast: !n && /^\??(.|.X|.XY)\]/.test(heading) && heading !== "X]",
    }));
  });
const HELPERS: Record<string, string> = {
  same: "x => x",
  tally: "(e, r) => (e.k++, r.a)",
  reshaped: "r => (late ? { b: r.b, get a() { return count++, r.a; } } : r)",
  apply: "(f, x) => f(x)",
  guard: "f => { try { return f(); } finally { count++; } }",
  last: "(...r) => r[r.length - 1]",
  all: "(...r) => r",
  add: "(r, x) => { r.push(x); }",
  fail: "b => { if (b) throw 0; }",
  option: "({ b, a = b }) => a",
  record: "(a, b) => ({ a, b })",
  always: "x => () => x",
  compose: "(f, g) => x => g(f(x))",
  mapped: "(list, f) => { const r = []; for (const x of list) r.push(f(x)); return r; }",
  keep: "(kept => x => (kept = x))()",
};
const CLASS = `class K { FIELDS constructor(a, b) { this.a = a; this.b = b; } first() { return this.a; } get second() { return this.b; } with(a) { this.a = a; return this; } copy() { return new K(this.a, this.b); } visit(f) { return f(this.a, this.b); } }
class SubK extends K { c = 1; first() { return super.first(); } }`;

const arityOf = (type: string) => ("RCPF".includes(type[0]) ? 2 : +"LOMDTGHA?".includes(type[0]));
/** The type that a text starts with. */
function firstOf(text: string) {
  let end = 0;
  for (let open = 1; open;) open += arityOf(text[end++]) - 1;
  return text.slice(0, end);
}
function match(pattern: string, type: string, bound: Record<string, string> = {}) {
  for (const c of pattern) {
    const part = /[XYZ]/.test(c) ? (bound[c] ??= firstOf(type)) : c;
    if (!type.startsWith(part) || (part !== c && /^[GHA?]/.test(part))) return;
    type = type.slice(part.length);
  }
  return bound;
}
type Variable = [text: string, type: string];
function pathsOf([text, type]: Variable): Variable[] {
  if (!/^[RCP]/.test(type)) return [[text, type], ...(/^[Ls]/.test(type) ? [[text + ".length", "i"] as Variable] : [])];
  const [first, steps] = [firstOf(type.slice(1)), type[0] === "P" ? ["[0]", "[1]"] : [".a", ".b"]];
  return [
    [text, type],
    ...[first, type.slice(1 + first.length)].flatMap((part, n) => pathsOf([text + steps[n], part])),
  ];
}

/** The text defines "run§". */
export function pipe(random: () => number) {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const [share, outlines] = [pick([0.15, 0.3, 1]), pick([0.1, 0.3, 0.5])];
  const drifts = random() < 0.4;
  const forms = FORMS.filter(
    form => form.isLeast || random() < (drifts && /late|reshaped|\+\+,|tally/.test(form.text) ? 1 : share),
  );
  const types = ["i", pick([..."issd"])];
  for (let left = pick([1, 2, 2, 3]); left--;) {
    const kind = pick([..."LLLLLRRRRCPFOMDT"]);
    const parts = [types.at(-1)!, pick(types.slice(0, 3))].slice(0, arityOf(kind));
    types.push(kind + (kind === "F" ? parts.reverse() : parts).join(""));
  }
  const declarations = new Map<string, string>();
  const functions: { name: string; params: Variable[]; type: string }[] = [];
  let [serial, budget] = [0, 0];

  /** Makes a function of a body, with the variables that it uses as its parameters. */
  function outline(body: string, type: string, scope: Variable[]) {
    const [, async = "", star, rest] = /^(async )?(\*?)(.*)/s.exec(body)!;
    const arrow = (params: string) =>
      star ? `${async}function* (${params}) ${rest}` : `${async}(${params}) => ${rest}`;
    if (random() < 0.15) return `(${arrow("")})()`;
    const [name, params] = [`v${++serial}_§`, scope.filter(([text]) => new RegExp(`\\b${text}\\b`).test(body))];
    const list = params.map(([text]) => text).join(", ");
    const block = rest[0] === "{" ? rest : `{ return ${rest}; }`;
    declarations.set(
      name,
      random() < 0.3 ? `const ${name} = ${arrow(list)};` : `${async}function${star} ${name}(${list}) ${block}`,
    );
    if (params.every(([, type]) => type)) functions.push({ name, params, type });
    return `${name}(${list})`;
  }
  function expand(text: string, bound: Record<string, string>, scope: Variable[], depth: number, subject = "") {
    const id = ++serial;
    const typeOf = (pattern: string) => pattern.replace(/[XYZ]/g, c => (bound[c] ??= pick(types)));
    // An operand may as well be a variable.
    for (const [, pattern] of text.matchAll(/«(\w+)/g))
      Object.assign(bound, match(pattern.replace("G", "L"), pick(scope)[1] || "i", { ...bound }));
    text = text
      .replace(/\$([a-z])/g, `$1${id}`)
      .replace(/(?<![.\w])\w+(?=\()/g, name =>
        HELPERS[name] && declarations.set(name, `const ${name}§ = ${HELPERS[name]};`) ? name + "§" : name,
      )
      .replace(/\bK\b(\.Sub)?/, (_, sub) => {
        const name = `K${typeOf("XY")}§`;
        declarations.getOrInsert(name, CLASS.replaceAll("K", name).replace("FIELDS", pick(["", "a; b;", "#h = 0;"])));
        return sub ? "Sub" + name : name;
      })
      .replaceAll("@", () => subject);
    return text.replace(/«(.*?)»/g, (_, hole: string) => {
      const [pattern, ...words] = hole.split(" ");
      if (pattern[0] !== "?")
        return value(
          typeOf(pattern),
          [...scope, ...words.map((w): Variable => [w[0] + id, typeOf(w.slice(2))])],
          depth - 1,
        );
      const names = words[0].match(/\b[a-z]\d+/g)!.filter(name => !scope.some(([text]) => text === name));
      return value(
        typeOf(pattern),
        [...scope, ...[...new Set(names)].map((name): Variable => [name, ""])],
        1,
        words[0],
      );
    });
  }
  function value(type: string, scope: Variable[], depth: number, subject?: string): string {
    if (/^\?.$/.test(type)) return `(${subject} + ",")`;
    if (!subject && --budget < 0) depth = 0;
    const paths = scope.flatMap(pathsOf).filter(path => path[1] === type);
    if (paths.length && random() < (type === "e" ? 1 : depth > 0 ? 0.3 : type === "i" ? 1 : 0.7)) {
      const [text] = pick([paths.at(-1)!, paths.at(-1)!, pick(paths)]);
      return type === "i" && random() < 0.7 ? `(${text} + ${++serial})` : text;
    }
    const callee = !subject && depth > 0 && random() < 0.4 && pick(functions.filter(f => f.type === type));
    if (callee) return `${callee.name}(${callee.params.map(([, type]) => value(type, scope, depth - 1)).join(", ")})`;
    const fitting = forms.filter(form => (depth > 0 || form.isLeast) && match(form.pattern, type));
    const { pattern, text } = pick(random() < 0.5 ? fitting : fitting.filter(form => form.pattern !== "X"));
    const made = expand(text, match(pattern, type)!, scope, depth, subject);
    if (/^(async )?\*?\{ /.test(text)) return outline(made, type, scope);
    return random() < outlines ? outline(`(${made})`, type, scope) : `(${made})`;
  }
  const depth = pick([2, 3, 3, 4, 5]);
  const main = pick([
    "function run§(n) { const $x = «X»; report(«?X $x»); }",
    "function run§(n) { const $x = «X», $y = «X x=X»; noise(n); report(«?X $x» + «?X $y»); }",
    "function run§(n) { for (const $x of «GX») report(«?X $x»); }",
    "function run§(n) { const $y = «LY»; for (let $k = 0; $k < 3; $k++) { const $x = «X y=LY k=i»; report(«?X $x»); } report(«?LY $y»); }",
    "function run§(n) { const $y = «Y», $e = { k: 0 }, $x = «X y=Y e=e»; report(«?X $x» + $e.k); }",
    "async function run§(n) { const $y = «Y», $x = await «AX y=Y»; report(«?X $x» + «?Y $y»); }",
  ]);
  budget = pick([8, 20, 40]);
  const text = expand(main, { X: types.at(-1)!, Y: pick(types) }, [["n", "i"]], depth);
  return [...declarations.values(), text].join("\n");
}

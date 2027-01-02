// Makes cases from the grammars of this directory, and programs from cases.
//
// In a grammar, "name:" starts a rule, and each line below has a level and alternatives between "¦". Level 0 is ordinary code,
// 1 is unusual, and 2 is hostile. "%name" expands a rule, and "@name" is a variable that starts as "%name".
// "%own.name" is the rule "name" behind the name of the family. A case takes only a few alternatives of a "sticky" rule, so that
// types stay narrow. For a "chosen" rule it may have two, and picks one at run time. The first alternative is the simplest.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Form = { rule: string; level: number; text: string };
export type Node = { rule: string; form?: Form; variable?: string; bit?: number; parts: (Node | string)[] };
type Statement = { name?: string; node: Node; salt?: number };
export type Case = {
  family: string;
  level: number;
  isEarly: boolean;
  isShy: boolean;
  isLong: boolean;
  statements: Statement[];
};
/** Replaces a node, or with null drops its statement. */
export type Edits = Map<Node, Node | null>;

const RULES = new Map<string, { flags: string; forms: Form[] }>();
for (const file of readdirSync(import.meta.dir)
  .filter(name => name.endsWith(".grammar"))
  .sort()) {
  let rule = "";
  for (const line of readFileSync(join(import.meta.dir, file), "utf8").split("\n")) {
    if (/^\w+:/.test(line)) RULES.set((rule = line.split(":")[0]), { flags: line.split(":")[1], forms: [] });
    else if (/^\d /.test(line))
      for (const text of line.slice(2).split("¦"))
        RULES.get(rule)!.forms.push({ rule, level: +line[0], text: text.trim() });
  }
}
export const FAMILIES = [...RULES.keys()].filter(name => name.endsWith("Step")).map(name => name.slice(0, -4));
const piecesOf = (form: Form) => form.text.split(/([%@](?:own\.)?[a-z][a-zA-Z]*)/);
const ruleOf = (piece: string, family: string) =>
  piece.slice(1).replace(/^own\.(.)/, (_, c) => family + c.toUpperCase());
for (const { forms } of RULES.values())
  for (const piece of forms.flatMap(form => piecesOf(form).filter((_, n) => n & 1)))
    for (const family of FAMILIES)
      if (!RULES.has(ruleOf(piece, family))) throw new Error(`no rule ${piece} for ${family}`);

export function randomOf(seed: number) {
  return (n: number) => {
    let x = (seed = (seed + 0x9e3779b9) | 0);
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return ((x ^ (x >>> 15)) >>> 0) % n;
  };
}

/** A shy case does not look into objects to print them, since that gives their classes all that reflection needs. */
export function generate(random: (n: number) => number, family: string, level: number, isShy = false): Case {
  const pick = <T>(list: T[]) => list[random(list.length)];
  const statements: Statement[] = [];
  const stuck = new Map<string, Form[]>();
  const oddity = pick([10, 20, 40, 70]);
  function formOf(rule: string) {
    const { forms } = RULES.get(rule)!;
    const wanted = random(100) < oddity ? (random(3) ? level : Math.min(level, 1)) : 0;
    for (let at = wanted; at >= 0; at--) {
      const found = forms.filter(form => form.level === at);
      if (found.length) return pick(found);
    }
    return pick(forms);
  }
  function variable(rule: string, depth: number): Node {
    const known = statements.filter(s => s.name && s.node.rule === rule);
    if (known.length && (depth > 2 || random(2 + 3 * known.length)))
      return { rule, variable: pick(known).name, parts: [] };
    const node = expand(rule, depth);
    statements.push({ name: rule[0] + statements.length, node });
    return { rule, variable: statements.at(-1)!.name, parts: [] };
  }
  function expand(rule: string, depth: number): Node {
    const { flags, forms } = RULES.get(rule)!;
    if (flags.includes("chosen") && depth < 5 && !random(4))
      return { rule, bit: random(24), parts: [expand(rule, depth + 1), expand(rule, depth + 1)] };
    if (flags.includes("sticky") && !stuck.has(rule))
      stuck.set(
        rule,
        Array.from({ length: pick([1, 1, 1, 2, 2, 3, 5]) }, () => formOf(rule)),
      );
    let form = stuck.has(rule) ? pick(stuck.get(rule)!) : formOf(rule);
    if (depth > (stuck.has(rule) ? 8 : 5) && /[%@]/.test(form.text)) form = forms[0];
    const parts = piecesOf(form).map((piece, n) =>
      n & 1 ? (piece[0] === "@" ? variable : expand)(ruleOf(piece, family), depth + 1) : piece,
    );
    return { rule, form, parts };
  }
  // A long one repeats its statements in a random order, so that what they work on grows, shrinks and changes its form.
  const isLong = /^(array|typed|object|collection|like)$/.test(family) && !random(6);
  for (let n = isLong ? 4 + random(14) : pick([1, 2, 3, 4, 6, 12]) + 2 * +isShy; n--;) {
    const node = expand(random(isShy || isLong ? 2 : 4) ? `${family}Step` : `${family}Effect`, 0);
    statements.push({ node, salt: random(1e6) });
  }
  const c = { family, level, isShy, isLong, isEarly: family !== "promise" && !random(4), statements };
  return { ...c, isLong: isLong && !/140000|20000|\.push\(a\d+\)|2 \*\* /.test(summaryOf(c)) };
}

const childrenOf = (node: Node) => node.parts.filter(part => typeof part !== "string");
const walk = (node: Node): Node[] => [node, ...childrenOf(node).flatMap(walk)];
const textOf = (node: Node): string =>
  node.variable ??
  (node.bit !== undefined
    ? `(bits & ${1 << node.bit} ? ${childrenOf(node).map(textOf).join(" : ")})`
    : node.parts.map(part => (typeof part === "string" ? part : textOf(part))).join(""));
/** The alternatives that a case has, other than the simplest. */
export const traitsOf = (c: Case) =>
  new Set(
    c.statements
      .flatMap(s => walk(s.node))
      .filter(n => n.form && (n.form !== RULES.get(n.rule)!.forms[0] || /Step$|Effect$/.test(n.rule)))
      .map(n => `${n.rule} ${n.form!.text}`),
  );

function simplest(rule: string, family: string): Node {
  const form = RULES.get(rule)!.forms[0];
  return {
    rule,
    form,
    parts: piecesOf(form).map((piece, n) => (n & 1 ? simplest(ruleOf(piece, family), family) : piece)),
  };
}
/** The ways to make a case smaller, from the boldest. */
export function editsOf(c: Case): [Node, Node | null][] {
  const edits: [Node, Node | null][] = c.statements
    .filter(s => !s.name)
    .map(s => [s.node, null] as [Node, null])
    .reverse();
  const nodes = c.statements.flatMap(s => walk(s.node)).filter(n => !n.variable && !/Step$/.test(n.rule));
  for (const node of nodes.sort((a, b) => textOf(b).length - textOf(a).length)) {
    const plain = simplest(node.rule, c.family);
    if (textOf(plain) !== textOf(node) && !(node.form === plain.form && walk(node).some(n => n.variable)))
      edits.push([node, plain]);
    for (const inner of childrenOf(node)
      .filter(n => n.rule === node.rule)
      .slice(0, 2))
      edits.push([node, inner]);
  }
  return edits;
}
export function edited(c: Case, edits: Edits): Case {
  const copy = (node: Node): Node =>
    edits.get(node)
      ? copy(edits.get(node)!)
      : { ...node, parts: node.parts.map(p => (typeof p === "string" ? p : copy(p))) };
  const [used, statements] = [new Set<unknown>(), [] as Statement[]];
  for (const { name, node, salt } of c.statements.toReversed()) {
    if (name ? !used.has(name) : edits.get(node) === null) continue;
    statements.unshift({ name, salt, node: copy(node) });
    for (const n of walk(statements[0].node)) used.add(n.variable);
  }
  return { ...c, statements };
}

export const summaryOf = (c: Case) =>
  (c.isEarly ? "/* early */ " : "") +
  (c.isLong ? "/* long */ " : "") +
  c.statements.map(s => `${s.name ? `${s.name} = ` : ""}${textOf(s.node)};`).join(" ");
function sourceOf(c: Case) {
  const declare = ({ name, node }: Statement) =>
    `const ${name} = ${textOf(node)};${node.rule === "promise" ? ` watch("${name}", ${name});` : ""}`;
  const run = ({ node }: Statement) =>
    `fuel = 3; try { put(" = ", ${textOf(node)}); } catch (e) { put(" ! ", e); }` +
    [...new Set(walk(node).map(n => n.variable))]
      .map(name => (name && !c.isShy ? ` put(" ${name}: ", ${name});` : ""))
      .join("") +
    ' text += ";";';
  if (!c.isEarly && !c.isLong) return `() => {\n${c.statements.map(s => (s.name ? declare(s) : run(s))).join("\n")}\n}`;
  const { true: steps = [], false: variables = [] } = Object.groupBy(c.statements, s => `${!s.name}`);
  const head = variables.map(declare).join("\n");
  const body = c.isLong
    ? `for (let turn = 0, start = bits; turn < 60; turn++) {\n${steps.map(s => `if (roll(start + turn, ${s.salt})) { ${run(s)} }\n`).join("")}}`
    : steps.map(run).join("\n");
  // The build makes the variables of an early one, and they live through all rounds.
  return c.isEarly
    ? `(() => { try {\n${head}\nreturn () => {\n${body}\n}; } catch { return () => {}; } })()`
    : `() => {\n${head}\n${body}\n}`;
}

const HARNESS = readFileSync(join(import.meta.dir, "harness.txt"), "utf8").split("\n");
/** Its arguments are a seed and the first case to run. A line of the harness that ends in a pattern is there if the cases match. */
export function programOf(cases: Case[]) {
  const text = cases.map(c => `/* case */ ${c.isShy ? "/* shy */ " : ""}${sourceOf(c)}`).join(",\n");
  const isWanted = (pattern?: string) =>
    !pattern || new RegExp(pattern.replace(/^!/, "")).test(text) !== (pattern[0] === "!");
  const lines = HARNESS.map(line => line.split(" //? ")).filter(line => isWanted(line[1]));
  return lines.map(line => (line[0] === "CASES" ? text : line[0])).join("\n");
}

const transpiler = new Bun.Transpiler({
  loader: "js",
  minify: { syntax: true },
  inline: true,
} as Bun.TranspilerOptions);
/** Bun folds `[1][0] = 2` into a syntax error, which would cost the whole program. */
export function isAccepted(c: Case) {
  try {
    return !!new Function(transpiler.transformSync(`f(${sourceOf(c)})`));
  } catch {
    return false;
  }
}

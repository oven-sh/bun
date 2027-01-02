// Guesses from its uses whether a variable is a string or a number. open/lower.ts makes a copy of the code for that case.

import { needsCell, type Node, type Var } from "../scope";

const STRING_METHODS =
  /^(char(Code)?At|codePointAt|substr(ing)?|(starts|ends)With|to(Lower|Upper)Case|trim(Start|End)?|split|replace(All)?|match|search|pad(Start|End))$/;
const ARITHMETIC = /^([-*/%&|^]=?|[<>]+=?|\+\+|--)$/;
const WORTHWHILE = 4;

function evidence(use: Node): [kind: string, weight: number] | undefined {
  const p = use.parent;
  if (p.object === use) return !p.computed && STRING_METHODS.test(p.property.name) ? ["string", WORTHWHILE] : undefined;
  const other =
    p.discriminant === use ? p.cases[0]?.test : p.type === "BinaryExpression" && (p.left === use ? p.right : p.left);
  if (
    other?.type === "Literal" &&
    /^(string|number)$/.test(typeof other.value) &&
    p.operator !== "+" &&
    p.operator !== "in"
  )
    return [typeof other.value, 1];
  if (ARITHMETIC.test(p.operator)) return ["number", 1];
}

export function guessKind(v?: Var) {
  if (!v || v.record || needsCell(v)) return;
  const scores = new Map<string, number>();
  for (const { node } of v.refs) {
    let [kind, weight = 0] = evidence(node) ?? [];
    for (let n = node; n && n.start >= v.ready; n = n.parent)
      weight *= n.fn ? 0 : /^(For|While|DoWhile)/.test(n.type) ? WORTHWHILE : 1;
    if (weight) scores.set(kind!, (scores.get(kind!) ?? 0) + weight);
  }
  const [[kind, score] = [], other] = scores;
  return !other && score! >= WORTHWHILE ? kind : undefined;
}

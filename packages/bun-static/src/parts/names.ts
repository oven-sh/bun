// Names that a program puts together from constants, as in: const ARGS = `${PREFIX}/args`.
// Only a string of the image can be the key of a memo, so the code takes that one if the variables turn out to be as expected.

import type { Node, Var } from "../scope";

const MAX_DEPTH = 4;
const MAX_PIECES = 4;
const MAX_LENGTH = 96;

/** "valueOf" has the constants of the top level, whose declarations may be in another part. */
function textOf(n: Node | undefined, valueOf: (v: Var) => unknown, depth: number): string | undefined {
  if (!n || depth > MAX_DEPTH) return;
  const value = n.type === "Identifier" ? n.v && valueOf(n.v) : n.value;
  if (typeof value === "string") return value.length <= MAX_LENGTH ? value : undefined;
  // A part takes every variable of the top level for one that is assigned again.
  if (n.type === "Identifier")
    return n.v && (!n.v.reassigned || !n.v.fn.parent) ? textOf(n.v.initializer, valueOf, depth + 1) : undefined;
  if (n.type !== "TemplateLiteral" || n.expressions.length > MAX_PIECES) return;
  let text: string = n.quasis[0].value.cooked;
  for (const [at, expression] of n.expressions.entries()) {
    const piece = textOf(expression, valueOf, depth + 1);
    if (piece === undefined) return;
    text += piece + n.quasis[at + 1].value.cooked;
  }
  return text;
}

const variablesIn = (n: Node): Node[] => (n.type === "Identifier" ? [n] : (n.expressions?.flatMap(variablesIn) ?? []));

/** What a template that gives a variable its value is expected to spell, if that may well be a key, and what its variables are then. */
export function expectedName(n: Node, valueOf: (v: Var) => unknown) {
  if (n.type !== "TemplateLiteral" || !n.expressions.length) return;
  if (n.parent?.type !== "VariableDeclarator" && n.parent?.operator !== "=") return;
  const text = textOf(n, valueOf, 0);
  if (!text || text.length > MAX_LENGTH || /\s/.test(text)) return;
  return { text, variables: variablesIn(n).map(node => ({ node, text: textOf(node, valueOf, 0)! })) };
}

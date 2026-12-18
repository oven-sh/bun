// Finds the loops that only copy elements, which the runtime does at once for two typed arrays of one kind.

import type { Fn, Node } from "../scope";

/** For `for (let i = first; i < end; i++) to[a + i] = from[b + i]`, those six operands. An offset may be missing. */
export function operandsOfCopy(loop: Node, fn: Fn): (Node | undefined)[] | undefined {
  const { init, test, update, body } = loop;
  if (loop.type !== "ForStatement" || init?.kind !== "let" || init.declarations.length !== 1) return;
  const [{ id, init: first }] = init.declarations;
  const isCounter = (n: Node) => n.type === "Identifier" && id.type === "Identifier" && n.v === id.v;
  if (test?.operator !== "<" || !isCounter(test.left) || update?.operator !== "++" || !isCounter(update.argument))
    return;
  const only = body.type === "BlockStatement" && body.body.length === 1 ? body.body[0] : body;
  if (!first || only.type !== "ExpressionStatement" || only.expression.operator !== "=") return;
  const operands = [first, test.right];
  for (const { computed, object, property: key } of [only.expression.left, only.expression.right]) {
    if (!computed) return;
    if (isCounter(key)) operands.push(object, undefined);
    else if (key.type === "BinaryExpression" && key.operator === "+" && (isCounter(key.left) || isCounter(key.right)))
      operands.push(object, isCounter(key.left) ? key.right : key.left);
    else return;
  }
  // Reading one early, or once more, must have no effect.
  const isInert = (n: Node) =>
    n.type === "Literal"
      ? typeof n.value === "number"
      : n.type === "Identifier" && !!fn.parent && n.v?.fn === fn && !n.v.early && n.v.ready <= loop.start;
  return operands.every(n => !n || isInert(n)) ? operands : undefined;
}

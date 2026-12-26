import type { Node } from "./scope";

/** 1 for `(a, b) => a - b`, -1 for `b - a`, and 0 for any other function. */
export function directionOf(f: Node) {
  const first = f?.body?.body?.[0];
  const result = first?.type === "ReturnStatement" ? first.argument : f?.body;
  if (result?.operator !== "-" || !result.left || f.async || f.generator || f.params?.length !== 2) return 0;
  const [left, right] = [result.left, result.right].map(n =>
    f.params.findIndex((p: Node) => p.v && p.v === n.v && !p.v.reassigned),
  );
  return left + right === 1 ? right - left : 0;
}

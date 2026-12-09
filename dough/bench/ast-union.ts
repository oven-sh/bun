import { measure } from "./harness.ts";

type Expr =
  | { kind: "number"; value: i32 }
  | { kind: "name"; slot: u8 }
  | { kind: "negate"; of: Box<Expr> }
  | { kind: "add"; left: Box<Expr>; right: Box<Expr> }
  | { kind: "times"; left: Box<Expr>; right: Box<Expr> }
  | { kind: "less"; left: Box<Expr>; right: Box<Expr> };

let x: i32 = 1;
function build(depth: i32): Expr {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  const r = (x >>> 16) & 7;
  if (depth === 0) return r < 3 ? { kind: "number", value: r } : { kind: "name", slot: r };
  if (r === 0) return { kind: "negate", of: build(depth - 1) };
  const left = build(depth - 1), right = build(depth - 1);
  return r < 4 ? { kind: "add", left, right } : r < 6 ? { kind: "times", left, right } : { kind: "less", left, right };
}

function evaluate(e: Expr, slots: Int32Array): i32 {
  switch (e.kind) {
    case "number":
      return e.value;
    case "name":
      return slots[e.slot];
    case "negate":
      return -evaluate(e.of, slots) | 0;
    case "add":
      return (evaluate(e.left, slots) + evaluate(e.right, slots)) | 0;
    case "times":
      return Math.imul(evaluate(e.left, slots), evaluate(e.right, slots));
    default:
      return evaluate(e.left, slots) < evaluate(e.right, slots) ? 1 : 0;
  }
}

const tree = build(16), slots = new Int32Array(256);
measure(8, () => {
  let sum: i32 = 0;
  for (let i = 0; i < 300; i++) {
    slots[3 + (i % 5)] = i;
    sum = (sum + evaluate(tree, slots)) | 0;
  }
  return sum;
});

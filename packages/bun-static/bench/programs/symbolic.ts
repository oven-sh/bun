// Differentiation of expressions: a discriminated union with shared subtrees.
type Expr =
  | { kind: "num"; value: number }
  | { kind: "x" }
  | { kind: "add"; left: Expr; right: Expr }
  | { kind: "mul"; left: Expr; right: Expr };

const num = (value: number): Expr => ({ kind: "num", value });

function add(left: Expr, right: Expr): Expr {
  if (left.kind === "num" && right.kind === "num") return num(left.value + right.value);
  if (left.kind === "num" && left.value === 0) return right;
  if (right.kind === "num" && right.value === 0) return left;
  return { kind: "add", left, right };
}

function mul(left: Expr, right: Expr): Expr {
  if (left.kind === "num" && left.value === 0) return left;
  if (right.kind === "num" && right.value === 0) return right;
  return { kind: "mul", left, right };
}

function derive(e: Expr): Expr {
  switch (e.kind) {
    case "num":
      return num(0);
    case "x":
      return num(1);
    case "add":
      return add(derive(e.left), derive(e.right));
    case "mul":
      return add(mul(derive(e.left), e.right), mul(e.left, derive(e.right)));
  }
}

function evaluate(e: Expr, x: number): number {
  switch (e.kind) {
    case "num":
      return e.value;
    case "x":
      return x;
    case "add":
      return evaluate(e.left, x) + evaluate(e.right, x);
    case "mul":
      return evaluate(e.left, x) * evaluate(e.right, x);
  }
}

function round(n: number): number {
  let e: Expr = { kind: "x" };
  for (let i = 1; i < 14; i++) e = mul(e, add({ kind: "x" }, num(1 / (i + n))));
  for (let i = 0; i < 6; i++) e = derive(e);
  return evaluate(e, 0.125);
}

function main(rounds: number) {
  let total = 0;
  for (let n = 0; n < rounds; n++) total += round(n);
  console.log(total.toFixed(4));
}

main(Number(process.argv[2]));

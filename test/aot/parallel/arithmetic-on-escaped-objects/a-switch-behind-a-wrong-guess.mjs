// The ordinary body behind a speculative one finds the case of a name, of a joined text and of what is no text.
// STATISTIC: SpeculativeBodies >= 1
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
function apply(node, left, right) {
  const product = left * right;
  switch (node.kind) {
    case "product":
      return product;
    case "half":
      return product / 2;
    case "square":
      return product * product;
    case "difference":
      return left - right;
    default:
      return "unknown";
  }
}
for (const kind of ["product", "half", "squ" + (process.argv[9] ?? "are"), "a difference".slice(2), "other", 1, undefined]) {
  for (const right of [2.5, "2.5"]) console.log(unseen("apply")(apply, null, [{ kind }, 1.5, right]));
}

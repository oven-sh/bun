// These are too large for the image, and must neither make the program open nor take minutes to build.
const zeros = new Float64Array(3e7);
const rows = Array.from({ length: 2e6 }, (_, id) => ({ id }));
const n = process.argv.length - 2;
const big = "x".repeat(2 ** 26 + n);
const attempt = (name, f) => {
  try {
    console.log(name, f().length);
  } catch (e) {
    console.log(name, e.name, e.message);
  }
};
const laugh = d => (d ? laugh(d - 1) + "-" + laugh(d - 1) : big);
attempt("append", () => {
  let s = "";
  for (;;) s += big;
});
attempt("field", () => {
  const o = { s: "" };
  for (;;) o.s = o.s + big + "a";
});
attempt("laugh", () => laugh(6));
attempt("join", () => Array(40).fill(big).join());
attempt("join mixed", () => [1, ...Array(40).fill(big)].join());
attempt("json", () => JSON.stringify(Array(40).fill({ big })));
attempt("replaceAll", () => "a".repeat(40 + n).replaceAll("a", big));
attempt("replace", () => "a".repeat(40 + n).replace(/a/g, big));
attempt("replace f", () => "a".repeat(40 + n).replace(/a/g, () => big));
attempt("concat", () => big.concat(...Array(40).fill(big)));
attempt("after", () => [n, "a"].join());
console.log(zeros[n], rows[n + 5].id);

// STATISTIC: URLAllocationsElided >= 1
// A generator reads its URL on both sides of a yield, and its steps stand in a row.
function* parts(text) {
  const u = new URL("" + text);
  yield u.search;
  yield u.pathname;
}
function main(texts) {
  const out = [];
  for (let i = 0; i < texts.length; i++) {
    const g = parts(texts[i]);
    const a = g.next().value;
    const b = g.next().value;
    out.push(a, b);
  }
  return out;
}
console.log(main(["http://a.example/x?y=1", "HTTP://B.example/../z"]), main(["http://b.example/z"]));

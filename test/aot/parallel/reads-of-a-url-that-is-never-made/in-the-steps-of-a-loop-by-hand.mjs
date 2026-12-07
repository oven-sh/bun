// STATISTIC: URLAllocationsElided >= 1
// A generator reads its URL on both sides of a yield, and a loop steps it by hand.
function* parts(text) {
  const u = new URL("" + text);
  yield u.search;
  yield u.pathname;
  yield u.searchParams.get("a");
}
function main(text) {
  const out = [];
  const g = parts(text);
  let r = g.next();
  while (!r.done) {
    out.push(r.value);
    r = g.next();
  }
  return out;
}
console.log(main("http://a.example/x?a=1"), main("HTTP://B.example/../z?a=%20b"));

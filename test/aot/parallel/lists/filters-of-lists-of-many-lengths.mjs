// The stub of filter collects up to 1024 elements on the stack and goes through longer lists twice: lengths around that, with elements that its test leaves to the method.
const lengths = [0, 1, 2, 127, 128, 129, 511, 512, 513, 1023, 1024, 1025, 2047, 2049, 5000];
const out = [];
const limit = 2;
function rows(n, hole) {
  const list = JSON.parse(
    JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i, qty: i % 5, name: "n" + (i % 3), max: i % 4 }))),
  );
  if (hole === "text" && n) list[n - 1].qty = "9";
  if (hole === "null" && n) list[n >> 1] = null;
  if (hole === "other" && n > 2) list[n - 2] = { qty: 7, z: 1 };
  return list;
}
function sum(list) {
  let h = list.length;
  for (const r of list) h = (h * 31 + (typeof r === "object" ? (r?.id ?? 5) : r)) | 0;
  return h;
}
function attempt(f) {
  try {
    return f();
  } catch (e) {
    return e.constructor.name;
  }
}
for (let round = 0; round < 3; round++)
  for (const n of lengths) {
    for (const kind of ["", "text", "null", "other"]) {
      const list = rows(n, kind);
      out.push(
        n + kind,
        attempt(() => sum(list.filter(r => r.qty > limit))),
        attempt(() => sum(list.filter(r => !(r.qty > limit)))),
        attempt(() => sum(list.filter(r => r.name === "n1"))),
        attempt(() => sum(list.filter(r => r.qty < r.max))),
        attempt(() => sum(list.filter(r => r.qty))),
      );
    }
    const numbers = Array.from({ length: n }, (_, i) => i % 7),
      doubles = numbers.map(x => x + 0.5),
      texts = numbers.map(x => "t" + x),
      holes = new Array(n);
    if (n) holes[n - 1] = 3;
    out.push(
      sum(numbers.filter(x => x > limit)),
      doubles.filter(x => x > limit).length,
      texts.filter(x => x === "t3").length,
      sum(holes.filter(x => x > limit)),
      sum(numbers.filter(x => x % 2)),
    );
  }
const numbers600 = Array.from({ length: 600 }, (_, i) => i);
let deep = 0;
function dive(k) {
  const list = numbers600.filter(x => x > 596);
  deep = k;
  return dive(k + 1) + list.length;
}
out.push(
  attempt(() => dive(0)),
  deep > 100,
);
console.log(out.join(" "));

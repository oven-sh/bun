const out = [];
const t = f => {
  try {
    const v = f();
    out.push(typeof v + ":" + (Object.is(v, -0) ? "-0" : String(v)));
  } catch (e) {
    out.push(e.name);
  }
};
const l = ["1", "2", "3", "10", "11"];
for (let r = 0; r < 3; r++) {
  t(() => l.map(parseInt).join());
  t(() => l.map(Number.parseInt).join());
  t(() => l.map(Math.max).join());
  t(() =>
    l
      .map(Array.of)
      .map(a => a.length + ":" + a[1])
      .join(),
  );
  t(() => l.map(Number).join());
  t(() => l.map(String).join());
  t(() => l.map(parseFloat).join());
  t(() => [4, 9].map(Math.sqrt).join());
  t(() => [[1], 2].map(Array.isArray).join());
  t(() => [1, "a", NaN].map(isNaN).join());
  t(() => [1, 2].map(Object.is).join());
  t(() => ["a b"].map(encodeURIComponent)[0]);
  t(() => [{ a: 1 }].map(JSON.stringify)[0]);
  t(() => [{ a: 1 }].map(Object.keys).join());
  t(() => [3, 1, 2].map(Symbol).length);
  t(() => [1].map(Promise));
}
console.log(out.join("|"));

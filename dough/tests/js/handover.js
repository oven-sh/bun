function rethrows(n) {
  let caught = 0;
  try {
    try {
      for (let i = 0; i < n; i++) if (i === n - 1) throw new Error("first");
    } catch (e) {
      console.log("caught", e.message, ++caught);
      throw new Error("second");
    }
  } finally {
    console.log("finally", caught);
  }
}
function throwsLater(n) {
  let s = 0;
  try {
    for (let i = 0; i < n; i++) s += i;
  } catch {
    console.log("not here");
  }
  throw new Error("later " + s);
}
for (const f of [rethrows, throwsLater]) {
  try {
    f(1000);
  } catch (e) {
    console.log(e.message);
  }
}
class P { get x() { return [1, 2, 3].length; } }
function reads(p) { const keep = { a: 1 }; let s = 0; for (let i = 0; i < 1000; i++) s += p.x + keep.a; return s; }
console.log(reads(new P()));

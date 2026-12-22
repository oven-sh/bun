// What is copied is an empty literal by turns, and gets names that only a run knows.
let sum = 0;
function use(x) {
  if (x.k) {
    sum += x.k.p ? 1 : 2;
    if (x.k.q) sum += x.k.q.length;
  }
  return x;
}
function first(i) {
  return { a: i, k: i % 2 ? {} : { p: 1, q: "x" }, n: 1 };
}
function step(x, i) {
  return { ...x, k: { ...x.k, ["n" + i]: i } };
}
const seen = [];
let state = first(0);
for (let i = 0; i < 14; i++) {
  if (i % 5 == 4) state = first(i);
  state = step(state, i);
  use(state);
  seen.push(Object.keys(state).join("") + Object.keys(state.k).join(""));
}
console.log(sum, seen.join(" "));

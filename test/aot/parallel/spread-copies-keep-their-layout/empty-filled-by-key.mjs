// An empty literal that a key fills, copied into a field that another record fills too.
let sum = 0;
function use(x) {
  if (x.k) {
    sum += x.k.p ? 1 : 2;
    if (x.k.q) sum += x.k.q.length;
  }
  return x;
}
function filled(i) {
  const made = {};
  made["m" + (i % 3)] = i;
  return made;
}
const base = { a: 1, k: { p: 2, q: "b" }, n: 4 };
function first(i) {
  return { a: i, k: filled(i), n: 1 };
}
function step(x, i) {
  return { ...base, ...x, k: { ...x.k } };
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

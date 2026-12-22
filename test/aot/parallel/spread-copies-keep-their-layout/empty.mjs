// The copy of a literal without fields, stored into a record that is copied again.
function first(i) {
  return { a: i, k: { ...{} }, n: 1 };
}
function step(x, i) {
  return { ...x, k: i % 3 ? { ...x.k, p: i } : {} };
}
let state = first(0),
  seen = [];
for (let i = 0; i < 14; i++) {
  if (i % 5 == 4) state = first(i);
  state = step(state, i);
  seen.push(JSON.stringify(state));
}
console.log(seen.join("\n"));

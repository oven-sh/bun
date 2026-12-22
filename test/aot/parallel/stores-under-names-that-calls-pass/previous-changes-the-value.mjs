// A function that stores what the function before it hands back, where that one is another function, or hands back something else.
// Env: WORD=wrap
function one(x) {
  return x + 1;
}
function two(x) {
  return x * 2;
}
function three(x) {
  return "three" + x;
}
const chain = (table, previous) => (id, value) => (table[id] = previous ? previous(id, value) : value);
const other = (table, previous) => (id, value) => {
  table[id] = previous ? previous(id, value) : value;
  return three;
};
const wrap = (id, value) => x => id + value(x);
const word = process.env.WORD;
const build = previous => {
  const first = {};
  const second = {};
  const add = (previous === "other" ? other : chain)(
    first,
    previous === "wrap" ? wrap : previous === "other" ? other(second) : previous === "none" ? undefined : chain(second),
  );
  console.log(previous, add("a", one)(1), add("b", two)(5));
  console.log(previous, first.a(1), first.b(5), second.a?.(1), second.b?.(5));
};
for (const previous of ["chain", "wrap", "other", "none", word]) build(previous);

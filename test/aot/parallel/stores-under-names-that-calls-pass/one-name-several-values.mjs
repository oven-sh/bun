// One name gets several values in turn, of several kinds, from one registry and from two of one maker.
// Env: WORD=a
function one(x) {
  return x + 1;
}
function two(x) {
  return x * 2;
}
function three(x) {
  return "three" + x;
}
class Registry {
  table = {};
  add(id, value) {
    this.table[id] = value;
    return this;
  }
  get(id) {
    return this.table[id];
  }
}
const word = process.env.WORD;
const left = new Registry().add("a", one).add("number", 4);
const right = new Registry().add("a", two).add("b", three).add("number", "text");
console.log(
  left.table.a(1),
  right.table.a(5),
  left.table.b,
  right.table.b(1),
  left.table.number + 1,
  right.table.number + 1,
  left.get(word)?.(7),
);
left.add("a", three);
console.log(left.table.a(1), right.table.a(5));
delete left.table.a;
console.log(left.table.a, left.add("a", one).table.a(1));
const laid = {};
(add => {
  add("laidOne", one);
  add("laidTwo", two);
})((id, value) => {
  globalThis[id] = laid[id] = value;
});
console.log(laidOne(1), globalThis.laidTwo(5), Object.keys(laid));
globalThis["laid" + "One"] = three;
console.log(laidOne(1), laid.laidOne(1));

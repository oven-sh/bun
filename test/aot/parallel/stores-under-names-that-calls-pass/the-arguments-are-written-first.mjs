// A function that stores one argument under another writes one of them first, has a default, or reaches them through arguments.
// Env: WORD=yes
function one(x) {
  return x + 1;
}
function two(x) {
  return x * 2;
}
function three(x) {
  return "three" + x;
}
const word = process.env.WORD;
const makers = {
  value: table =>
    function (id, value) {
      if (word === "yes") value = three;
      table[id] = value;
    },
  name: table =>
    function (id, value) {
      if (word === "yes") id = "b";
      table[id] = value;
    },
  fallback: table =>
    function (id, value = three) {
      table[id] = value;
    },
  list: table =>
    function (id, value) {
      arguments[0] = "b";
      table[id] = value;
    },
  rest: table =>
    function (...[id, value]) {
      table[id] = value;
    },
};
for (const maker in makers) {
  const table = {};
  const add = makers[maker](table);
  add("a", one);
  add("b", two);
  add("c");
  console.log(
    maker,
    Object.keys(table),
    Object.values(table).map(value => (typeof value === "function" ? value(1) : value)),
  );
}

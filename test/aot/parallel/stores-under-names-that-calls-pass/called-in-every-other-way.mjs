// A function that stores under a name it is given is called by literals, and then in ways that the compiler does not follow; each lays its value too.
// Env: NAMES=a b
function one(x) {
  return x + 1;
}
function two(x) {
  return x * 2;
}
function three(x) {
  return "three" + x;
}
const makeTable = () => {
  const table = {};
  return [
    table,
    (id, value) => {
      table[id] = value;
    },
  ];
};
const ways = {
  literal: add => add("a", three),
  computed: add => add(names[0], three),
  apply: add => add.apply(null, ["a", three]),
  call: add => add.call(null, "a", three),
  spread: add => add(...["a", three]),
  bind: add => add.bind(null, "a")(three),
  reflect: add => Reflect.apply(add, null, ["a", three]),
  forEach: add => new Map([[three, "a"]]).forEach((id, value) => add(id, value)),
  callback: add => new Map([["b", "a"]]).forEach(add),
  unseen: add => {
    globalThis["add" + "Later"] = add;
    addLater("a", three);
  },
  fewer: add => add("a"),
};
const names = process.env.NAMES.split(" ");
for (const way in ways) {
  const [table, add] = makeTable();
  add("a", one);
  add("b", two);
  console.log(way, table.a(1), table.b(5));
  ways[way](add);
  console.log(way, table.a, table.b, Object.keys(table));
}

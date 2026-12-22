// The name that a call passes is an index, __proto__, length, a setter, or a property of a frozen object.
function one(x) {
  return x + 1;
}
function two(x) {
  return x * 2;
}
function three(x) {
  return "three" + x;
}
const above = {
  inherited() {
    return 9;
  },
};
let given;
const makeAdd = table => (id, value) => {
  table[id] = value;
};
const fill = (add, value) => {
  for (const step of [
    () => add("0", one),
    () => add("constructor", two),
    () => add("toString", three),
    () => add("length", value),
    () => add("__proto__", above),
    () => add("accessor", one),
  ]) {
    try {
      step();
    } catch (error) {
      console.log(error.constructor.name);
    }
  }
};
for (const [name, table] of Object.entries({
  plain: {},
  array: [],
  accessor: {
    set accessor(value) {
      given = value;
    },
  },
  frozen: Object.freeze({ accessor: 1 }),
})) {
  fill(makeAdd(table), 3);
  console.log(
    name,
    typeof table[0],
    typeof table.constructor,
    typeof table.toString,
    table.length,
    table.inherited?.(),
    typeof table.accessor,
    given === one,
  );
}

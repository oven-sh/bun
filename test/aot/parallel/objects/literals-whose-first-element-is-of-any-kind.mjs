// Literals with elements: the first one is an integer, a double, a string, an object or null, and the literals are read and written afterwards.
const given = JSON.parse('[1, 2.5, "text", {"x": 1}, null, -7]');
const lines = [];
const show = object =>
  JSON.stringify(Object.entries(object)) +
  JSON.stringify(Reflect.ownKeys(object).map(key => Reflect.getOwnPropertyDescriptor(object, key)));
const zero = value => ({ 0: value });
const far = value => ({ 3: value, 1: value });
const named = value => ({ name: value, 0: value });
const computed = (key, value) => ({ [key]: value });
const several = (first, second) => ({ 0: first, 1: second, 2: first });
const below = value => ({ __proto__: null, 0: value });
function all() {
  for (let turn = 0; turn < 60; turn++) {
    const value = given[turn % 6],
      other = given[(turn * 5 + 1) % 6];
    for (const object of [
      zero(value),
      far(value),
      named(value),
      computed(turn % 4, value),
      computed("k" + (turn % 3), value),
      computed(4294967294 + (turn % 2), value),
      several(value, other),
      below(value),
    ]) {
      if (turn % 12 < 2) lines.push(show(object));
      object[1] = other;
      object[0] = turn;
      if (turn % 12 > 9) lines.push(JSON.stringify(object));
    }
  }
}
all();
const frozen = Object.freeze(zero(1));
try {
  frozen[1] = 2;
} catch (error) {
  lines.push(error.name);
}
console.log(lines.length);
console.log(lines.join("\n"));

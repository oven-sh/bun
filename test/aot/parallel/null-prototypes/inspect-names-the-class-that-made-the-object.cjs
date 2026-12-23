const { inspect } = require("node:util");
class A {
  field = 1;
}
class B {}
function F() {
  this.field = 1;
}
for (const make of [() => new A(), () => new F(), () => ({ field: 1 }), () => JSON.parse('{ "field": 1 }')]) {
  for (const between of [null, B.prototype]) {
    for (const count of [0, 8, 200]) {
      const object = Object.setPrototypeOf(make(), between);
      for (let i = 0; i < count; i++) object["k" + i] = i;
      console.log(count, inspect(Object.setPrototypeOf(object, null), { depth: -1 }));
    }
  }
}

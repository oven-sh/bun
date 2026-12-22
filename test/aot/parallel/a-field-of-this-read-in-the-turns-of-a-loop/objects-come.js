// `this.items[i]` in a method: `this` is proven. In front of the loop the slot is asked whether it is filled and read once; what it gives is told apart: a list of numbers, a list, a buffer, bytes, another view. Objects with a valueOf, null, undefined and a boolean come.
class Box {
  constructor(items) {
    this.items = items;
  }
  sum() {
    let s = 0;
    for (let i = 0; i < this.items.length; i++) s += this.items[i];
    return s;
  }
}
const name = JSON.parse('"sum"');
const box = new Box([
  {
    valueOf() {
      return 2;
    },
  },
  1.5,
  null,
  undefined,
  true,
]);
for (let turn = 0; turn < 3; turn++) console.log(box[name]());

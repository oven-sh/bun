// this[i] = x in a constructor: the stub gives an instance of a class its elements.
// COUNT: operation:operationAOTPutByVal <= 60
class Base {}
class List extends Base {
  constructor(from) {
    super();
    this.length = 0;
    for (let i = 0; i < from.length; i++) this[i] = from[i];
    this.length = from.length;
  }
}
const from = JSON.parse('["a", 1, 2.5, null, true, "f"]');
let told = "";
for (let i = 0; i < 1000; i++) {
  const list = new List(from.slice(0, i % 7));
  if (i % 100 < 7) told += Object.keys(list).join() + list[0] + list[5] + "\n";
}
console.log(told);

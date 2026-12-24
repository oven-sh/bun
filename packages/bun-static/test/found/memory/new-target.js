// parts, parts check
// Only new.target has the class while the arguments of "super" are made.
class Base {
  one = 1;
  constructor(value) {
    this.list = [1, 2];
    this.value = value;
  }
}
let garbage;
function churn() {
  for (let n = 0; n < 50; n++) garbage = [{ __proto__: new Base(n) }, function () {}];
  return 1;
}
const makers = [
  n =>
    new (class extends Base {
      two = 2;
      constructor(n) {
        super({ __proto__: new Base(1) }.one);
      }
    })(n & 1),
  n =>
    new (class extends Base {
      two = 2;
      constructor(n) {
        super(churn());
      }
    })(n & 1),
  n =>
    new (class extends Base {
      two = this.one + 1;
      constructor(n) {
        n ? super(churn()) : super(1);
      }
    })(n & 1),
];
for (const make of makers)
  for (let n = process.argv.length; n < 20000; n++) {
    const made = make(n);
    if (!(made instanceof Base) || made.value + made.two !== 3) throw new Error("wrong");
  }
console.log("done");

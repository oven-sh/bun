// One decorator wraps two accessors of a class. Each name runs its own closure, for a read and for a store.
// STATISTIC: AssignedMemberChecks >= 4
const wrapped = half => function (value) { return half.call(this, value); };
class Box {
  log = "";
  @wrapped get width() { return 1; }
  @wrapped set width(value) { this.log += " width=" + value; }
  @wrapped get height() { return 2; }
  @wrapped set height(value) { this.log += " height=" + value; }
}
function read() { const box = new Box(); return [box.width, box.height].join(); }
function store() { const box = new Box(); box.width = 3; box.height = 4; return box.log; }
function both() { const box = new Box(); const width = box.width; box.width = 5; return width + box.log; }
console.log(read(), store(), both());

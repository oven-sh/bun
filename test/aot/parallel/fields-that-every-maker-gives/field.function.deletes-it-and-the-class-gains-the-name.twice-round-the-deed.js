const again = Number(process.argv.length > 99);
const open = (0, eval)(
  `({ kept: [], keep(o) { this.kept.push(o); return o; }, deed(o) { delete o.issues; Object.getPrototypeOf(o).issues = 71; }, stranger() { return null; } })`,
);
function Old(i) {
  this.issues = i;
}
Old.prototype.size = function () {
  return 1;
};
function make(i) {
  return new Old(i);
}
function read(o, deed) {
  let said = "";
  for (let k = 0; k < 2; k++) {
    const before = o.issues;
    if (deed) deed(o);
    const behind = o.issues;
    said += String(before) + "," + String(behind) + ";";
  }
  return said;
}
function attempt(o, deed) {
  try {
    return read(o, deed);
  } catch (e) {
    return "throws " + e.constructor.name;
  }
}
function run() {
  const said = [];
  const first = make(1),
    second = make(2),
    third = make(3);
  open.keep(first);
  open.keep(second);
  open.keep(third);
  for (let i = 0; i < 4; i++) said.push(attempt(first), attempt(second));
  said.push(attempt(first, o => open.deed(o)));
  open.deed(second);
  for (let i = 0; i < 3; i++) said.push(attempt(first), attempt(second), attempt(third));
  return said.join(" | ");
}
console.log(run());

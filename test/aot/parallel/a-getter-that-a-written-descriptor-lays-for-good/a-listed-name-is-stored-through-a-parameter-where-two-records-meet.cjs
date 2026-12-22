"use strict";
function add(a, b) {
  return (a + b) | 0;
}
function sub(a, b) {
  return (a - b) | 0;
}
const lib = {};
const other = { p1: 1 };
function fill(target) {
  target.add = sub;
}
fill(other);
fill(lib);
function drive(turns) {
  let s = 1;
  for (let i = 0; i < turns; i++) s = lib.add(s, i);
  return s;
}
const early = drive(+(process.argv[2] ?? 50));
Object.defineProperty(lib, "add", {
  get() {
    return add;
  },
});
console.log(early, drive(+(process.argv[2] ?? 50)), other.add(9, 4));

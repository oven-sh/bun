// Array.from(arguments): where nothing else names the arguments, beside parameters, and where the function changes them first.
const lines = [];
function only() {
  return Array.from(arguments);
}
function behind(first, second) {
  return Array.from(arguments).concat(first, second);
}
function changed(first) {
  first = "changed";
  return Array.from(arguments);
}
function strictly(first) {
  "use strict";
  first = "changed";
  return Array.from(arguments);
}
function twice() {
  arguments[1] = "put";
  return Array.from(arguments);
}
function without() {
  delete arguments[Symbol.iterator];
  return Array.from(arguments);
}
function shorter() {
  arguments.length = 1;
  return Array.from(arguments);
}
function mapped() {
  return Array.from(arguments, x => [x]);
}
function inArrow() {
  return (() => Array.from(arguments))();
}
function named(arguments) {
  return Array.from(arguments);
}
function kept() {
  const list = Array.from(arguments);
  list.push("more");
  return list;
}
function* yields() {
  yield Array.from(arguments);
}
async function waits() {
  return Array.from(arguments);
}
function replaced() {
  const from = Array.from;
  return from.call(Array, arguments);
}
const show = list =>
  list.constructor === Array
    ? JSON.stringify(list, (key, value) => (value === undefined ? "undefined" : value))
    : "not a list";
for (let turn = 0; turn < 3; turn++) {
  for (const f of [only, behind, changed, strictly, twice, without, shorter, mapped, inArrow, kept, replaced])
    lines.push(f.name + show(f()) + show(f(turn)) + show(f(turn, undefined, "c")));
  lines.push(show(named("ab")), show(named([turn, , 2])), show([...yields(1, turn)][0]));
}
let sum = 0;
for (let turn = 0; turn < 1000; turn++) sum += only(turn, 1, 2).length + only(turn)[0];
lines.push(sum);
waits(1, 2).then(list => console.log(list.length, lines.join("\n")));

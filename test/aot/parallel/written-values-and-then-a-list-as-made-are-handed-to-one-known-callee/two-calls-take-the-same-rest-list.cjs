"use strict";
// STATISTIC: SpreadCallsUnpackedToParameters >= 2
function inner(who, count, first, second) {
  return [typeof who, count, first === undefined ? "none" : first, second === undefined ? "none" : second].join(":");
}

function other(a, b, c) {
  return [a, b, c].join("-");
}
function outer(...rest) {
  return inner(outer, rest.length, ...rest) + other("x", ...rest);
}
const byValue = JSON.parse("[0,1]").map(() => outer);
function run(turn) {
  return byValue[turn & 1](turn, "b", "c") + byValue[turn & 1]();
}
const turns = JSON.parse("7");
const out = [];
for (let turn = 0; turn < turns; turn++) out.push(run(turn));
console.log(out.join(" "));

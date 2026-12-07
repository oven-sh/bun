const count = process.argv.length;
let misses = 0;
let table = { mark: 1, own: 2 };
const found = [];

function subject() {
  return 1;
}

Function.prototype["mar".padEnd(4, "k")] = 9;

function look(holder) {
  for (const name in table) found.push(table[name], typeof holder[name]);
}

function first() {
  look(subject);
}

function second() {
  table = [4];
}

function givesSecond() {
  return second;
}
function callThrough(next) {
  return next();
}
function reachesSecond() {
  return callThrough(givesSecond);
}

first();
reachesSecond()();
console.log(found.join(), misses);

const count = process.argv.length;
let misses = 0;
let table = { mark: 1, own: 2 };
const found = [];

const subject = () => 3;

Function.prototype[(process.env.NO_SUCH_NAME ?? "m") + "ark"] = 9;

function look(holder) {
  for (const name in table) found.push(holder[name]);
}

function first() {
  look(subject);
}

function second() {
  if (count > 50) table = JSON.parse("{}");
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

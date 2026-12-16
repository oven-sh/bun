let misses = 0;
let answer;
const count = process.argv.length;
const label = {
  tag() {
    return "own";
  },
};
label.tag();

function lay(target, name, value) {
  target[name] = value;
}
lay([5], 0, 6);

const jobs = JSON.parse("[]");
jobs.push(lay);
jobs[0](Object.getPrototypeOf(3), JSON.parse(`"tag"`), () => "laid");

function ask(value) {
  return value.tag();
}

function first() {
  answer = ask(count + 1);
}

function second() {
  try {
    ask(JSON.parse("{}"));
  } catch {
    misses++;
  }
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
console.log(answer, misses);

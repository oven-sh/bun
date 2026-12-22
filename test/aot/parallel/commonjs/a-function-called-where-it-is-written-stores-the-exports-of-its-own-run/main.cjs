globalThis.runs = 0;
globalThis.nestedRuns = 0;
globalThis.found = [];
function loadPoint() {
  return require("./umd.cjs");
}
function loadNested() {
  return require("./nested.cjs");
}
try {
  loadPoint();
} catch (error) {
  console.log(error.message);
}
const Point = loadPoint();
console.log(runs, Point.run, new Point(1).add(new Point(2)).x, loadPoint() === Point);
console.log(typeof readExports(), readExports() === Point, readModule().exports === Point, readExports().run);
for (let i = 0; i < 3; i++) {
  try {
    console.log(JSON.stringify(loadNested()));
  } catch (error) {
    console.log(error.message);
  }
}
const nested = loadNested();
for (let i = 0; i < found.length; i += 2) {
  console.log(
    JSON.stringify(found[i]),
    found[i] === nested,
    found[i + 1]().exports === found[i],
    found[i + 1]().exports === nested,
  );
}
setTimeout(() => console.log(nested.later, found[0].later, nestedRuns), 1);

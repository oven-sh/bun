// The program beside this one, errors-dropped-below-callbacks-that-may-get-display-name.js, behind a formatter: Error.prepareStackTrace is set before the first error is made, and gives every stack the same ten frames.
// A stack that nobody has read is kept as return addresses while 2,000 calls make and drop others. Read at last, behind the names that were given since, it is handed to the formatter, as a stack that is read at once is: every line of names is the ten frames.
// `bun <file>` has two answers: a collection that finds a function or the code of a frame dead formats a stack that nobody has read there and then, and the formatter is never asked. So what the executable prints stands here.
// COUNT: made:ReturnAddressTraceFallbacks <= 0
const frames = "\n    at frame (file:1:1)".repeat(10);
Error.prepareStackTrace = error => String(error) + frames;
const fs = require("node:fs");
const never = process.argv.length > 1000 ? "x" : "";
const handedBack = new Function("f", "return f;" + never);
function component() {}
handedBack(component).displayName = "Shown";

const names = stack =>
  stack
    .split("\n")
    .slice(1)
    .map(line =>
      line
        .trim()
        .replace(/^at /, "")
        .replace(/ ?\(.*\)$/, ""),
    )
    .filter(name => !name.includes("/") && !name.includes("\\"))
    .join(" < ");

let kept = [];
function made(path) {
  const error = new Error(path);
  if (kept.length < 4) kept.push(error);
  return error.message.length;
}
function missing(path) {
  try {
    return fs.statSync(path).size;
  } catch (error) {
    if (kept.length < 4) kept.push(error);
    return 1;
  }
}
function thrown(path) {
  try {
    return path.nothing.here;
  } catch (error) {
    if (kept.length < 4) kept.push(error);
    return 1;
  }
}
function step2(path, visit) {
  return visit(path) + 1;
}
function step1(path, visit) {
  return step2(path, visit) + 1;
}
function work(list, probe, k) {
  const visit = handedBack(function visit(path) {
    return probe(path + k) + 1;
  });
  const each = handedBack(function each(path) {
    return [step1(path, visit)];
  });
  const result = list.flatMap(each).length;
  return { result, visit, each };
}

const list = ["/nowhere/a", "/nowhere/b", "/nowhere/c", "/nowhere/d"];
for (const probe of [made, missing, thrown]) {
  kept = [];
  let sum = 0;
  let first;
  for (let i = 0; i < 2000; i++) {
    const { result, visit, each } = work(list, probe, i & 3);
    sum += result;
    first ??= { visit, each };
  }
  console.log(probe.name, sum);
  console.log("as written |", names(kept[0].stack));
  // The stacks were taken before the names were given and are read behind them.
  handedBack(first.visit).displayName = "visited";
  console.log("one named |", names(kept[1].stack));
  handedBack(first.each).displayName = "for each";
  console.log("both named |", names(kept[2].stack));
  delete handedBack(first.visit).displayName;
  console.log("one again as written |", names(kept[3].stack));
  // Other function objects of the same two functions ran in these.
  kept = [];
  work(list, probe, 0);
  console.log("others |", names(kept[0].stack));
}

// Fewer frames are wanted than there are.
for (const limit of [1, 2, 3, 4, 100]) {
  Error.stackTraceLimit = limit;
  kept = [];
  const { visit, each } = work(list, made, 0);
  handedBack(visit).displayName = "visited";
  handedBack(each).displayName = "for each";
  console.log("limit", limit, "|", names(kept[0].stack));
}

/* Output:
made 8000
as written | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
one named | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
both named | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
one again as written | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
others | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
missing 8000
as written | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
one named | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
both named | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
one again as written | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
others | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
thrown 8000
as written | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
one named | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
both named | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
one again as written | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
others | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
limit 1 | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
limit 2 | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
limit 3 | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
limit 4 | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
limit 100 | frame < frame < frame < frame < frame < frame < frame < frame < frame < frame
*/

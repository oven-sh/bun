// Errors are made and dropped below callbacks that are made anew for each call and handed on. One statement stores a displayName through a value that nobody follows, as react's memo() and forwardRef() do with what they are handed.
// Differs from `bun run` by design: a frame has the name that its function was written with, whatever displayName the function object that ran in it was given (a-stack-trace-names-a-function-as-it-is-written.js).
// Under `bun run` the frame of a callback that has a displayName says it: `visited` in the lines `one named` and `both named` and under each limit from 2 on, `for each` in the lines `both named` and `one again as written` and under the limit 100.
// `bun <file>` has two answers besides: a collection that finds a function or the code of a frame dead formats a stack that nobody has read there and then, with the names of that moment and without asking Error.prepareStackTrace.
// It does so to the errors of `thrown` where the JIT replaces the code of one of their frames before the first collection. So what the executable prints stands here.
// A stack that nobody has read yet is kept as return addresses. Every one of these 24,000 was once walked until the first frame of such a callback, given up and listed frame by frame.
// COUNT: made:ReturnAddressTraceFallbacks <= 0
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
as written | made < visit < step2 < step1 < each < work < <anonymous>
one named | made < visit < step2 < step1 < each < work < <anonymous>
both named | made < visit < step2 < step1 < each < work < <anonymous>
one again as written | made < visit < step2 < step1 < each < work < <anonymous>
others | made < visit < step2 < step1 < each < work < <anonymous>
missing 8000
as written | statSync < missing < visit < step2 < step1 < each < work < <anonymous>
one named | statSync < missing < visit < step2 < step1 < each < work < <anonymous>
both named | statSync < missing < visit < step2 < step1 < each < work < <anonymous>
one again as written | statSync < missing < visit < step2 < step1 < each < work < <anonymous>
others | statSync < missing < visit < step2 < step1 < each < work < <anonymous>
thrown 8000
as written | thrown < visit < step2 < step1 < each < work < <anonymous>
one named | thrown < visit < step2 < step1 < each < work < <anonymous>
both named | thrown < visit < step2 < step1 < each < work < <anonymous>
one again as written | thrown < visit < step2 < step1 < each < work < <anonymous>
others | thrown < visit < step2 < step1 < each < work < <anonymous>
limit 1 | made
limit 2 | made < visit
limit 3 | made < visit < step2
limit 4 | made < visit < step2 < step1
limit 100 | made < visit < step2 < step1 < each < work < <anonymous>
*/

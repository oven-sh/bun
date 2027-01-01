// A variable that is sent to a generator, or given to a method, before it is initialized throws a ReferenceError, however the call is compiled.
const out = [];
let sum = 0;

function* add() {
  for (;;) sum += yield sum;
}
function* three() {
  const first = yield 1;
  const second = yield 2;
  out.push(first.length + second.length);
}
class First {
  kind(value) {
    for (let turn = 0; turn < 2; turn++) sum += 1;
    return typeof value;
  }
}
class Second {
  kind(value) {
    for (let turn = 0; turn < 2; turn++) sum += 2;
    return typeof value;
  }
}
class Third {
  kind(value) {
    for (let turn = 0; turn < 2; turn++) sum += 3;
    return typeof value;
  }
}
class Fourth {
  kind(value) {
    for (let turn = 0; turn < 2; turn++) sum += 4;
    return typeof value;
  }
}
class Fifth {
  kind(value) {
    for (let turn = 0; turn < 2; turn++) sum += 5;
    return typeof value;
  }
}

function stepInLoop() {
  const steps = add();
  let i = 0;
  do {
    if (steps.next(number).done) break;
  } while (i++ < 2);
}
function stepGiven(steps) {
  let i = 0;
  do {
    if (steps.next(text).done) break;
  } while (i++ < 5);
}
function stepAsLongAsItYields() {
  const steps = three();
  let step = steps.next();
  let seen = "";
  while (!step.done) {
    seen += step.value;
    step = steps.next(text);
  }
  out.push(seen);
}
const kindOf = object => object.kind(text);
function callInLoop(list) {
  let kinds = "";
  for (let i = 0; i < list.length; i++) kinds += kindOf(list[i]);
  out.push(kinds);
}
function attempt(what) {
  try {
    what();
    out.push("sum " + sum);
  } catch (error) {
    out.push(error.name + ": " + error.message);
  }
}

function attemptAll() {
  attempt(stepInLoop);
  attempt(() => stepGiven(three()));
  attempt(stepAsLongAsItYields);
  attempt(() => callInLoop([new First(), new Second(), new Third(), new Fourth(), new Fifth()]));
}
for (let turn = 0; turn < 3; turn++) attemptAll();
let number = 2;
let text = "text";
attemptAll();
console.log(out.join("\n"));

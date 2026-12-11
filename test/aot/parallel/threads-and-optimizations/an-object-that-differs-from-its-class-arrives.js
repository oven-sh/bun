// A thread makes an object differ from its class and then publishes it. A loop that began before that sees the difference.
// Env: BUN_JSC_useJSThreads=1
let turns = 0;
function waitForLoop() {
  turns = 0;
  while (turns < 1000);
}

class Counted {
  isLast = false;
  get count() {
    return "of the class";
  }
}
let counted = new Counted();
const readsGetter = new Thread(() => {
  for (; ; turns++) {
    const object = counted;
    const count = object.count;
    if (object.isLast) return count;
  }
});
function withOwnCount() {
  const object = new Counted();
  Object.defineProperty(object, "count", { value: "its own" });
  object.isLast = true;
  return object;
}
waitForLoop();
counted = withOwnCount();
console.log(readsGetter.join());

class Named {
  isLast = false;
  name() {
    return "of the class";
  }
}
const box = { named: new Named() };
const callsMethod = new Thread(() => {
  for (; ; turns++) {
    const object = box.named;
    const name = object.name();
    if (object.isLast) return name;
  }
});
function withOwnName() {
  const object = new Named();
  object[["name", "other"][turns < 0 ? 1 : 0]] = () => "its own";
  object.isLast = true;
  return object;
}
waitForLoop();
box.named = withOwnName();
console.log(callsMethod.join());

function evaluateClass() {
  return class {
    isLast = false;
  };
}
const First = evaluateClass();
const list = [new First()];
const testsClass = new Thread(() => {
  for (; ; turns++) {
    const object = list[0];
    const isFirst = object instanceof First;
    if (object.isLast) return isFirst;
  }
});
function ofSecondClass() {
  const Second = evaluateClass();
  const object = new Second();
  object.isLast = true;
  return object;
}
waitForLoop();
list[0] = ofSecondClass();
console.log(testsClass.join());

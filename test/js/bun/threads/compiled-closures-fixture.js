// Closures get properties while other threads call them. The callers read none, or the analysis would call every store Shared.
// Prints the name of the case if it has passed. Argument: the case.
const current = { closure: x => x, isDone: false };
const carrier = new Map();

function call() {
  while (!current.isDone) {
    const closure = current.closure;
    for (let i = 0; i < 4; i++) {
      if (!(closure(1) > 0)) throw new Error("wrong result");
    }
  }
}

// A closure that the build sees being changed is not slim, so they go through a Map.
function changeWhileCalled(change) {
  const callers = [new Thread(call), new Thread(call), new Thread(call)];
  for (let i = 0, end = performance.now() + 1000; i & 255 || performance.now() < end; i++) {
    const closure = i & 1 ? x => x + i : x => x * i + 1;
    current.closure = closure;
    carrier.set(1, closure);
    for (const [, found] of carrier) change(found, i);
  }
  current.isDone = true;
  for (const caller of callers) caller.join();
}

const name = process.argv[2];
if (name === "firstPropertyIsStored") {
  changeWhileCalled((closure, i) => {
    closure.mark = i;
  });
} else if (name === "storageGrows") {
  changeWhileCalled((closure, i) => {
    closure.a = closure.b = closure.c = closure.d = closure.e = closure.f = i;
    closure[0] = i;
    delete closure.a;
  });
} else if (name === "propertiesAreListed") {
  changeWhileCalled(closure => Object.getOwnPropertyNames(closure));
} else {
  throw new Error("no such case");
}
console.log(name);

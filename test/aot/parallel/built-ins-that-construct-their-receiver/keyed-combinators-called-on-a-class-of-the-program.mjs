// Promise.allKeyed and Promise.allSettledKeyed make their promise with the receiver of the call: a class of the program with its own resolve and then, a function that is no class of promises, and a value that is no constructor.
const out = [];
const log = text => out.push(String(text));
let made = 0;
class Derived extends Promise {
  constructor(executor) {
    made++;
    super(executor);
  }
  static get [Symbol.species]() {
    return Promise;
  }
}
class Counting extends Promise {
  static resolve(value) {
    log("resolve " + (typeof value === "object" ? "object" : value));
    return super.resolve(value);
  }
  then(onFulfilled, onRejected) {
    log("then");
    return super.then(onFulfilled, onRejected);
  }
}
function Capability(executor) {
  log("Capability called");
  executor(
    value => log("kept " + JSON.stringify(value) + " " + Object.getPrototypeOf(value)),
    reason => log("refused " + reason),
  );
}
Capability.resolve = value => ({ then: onFulfilled => onFulfilled(value) });
const describe = result =>
  (Object.getPrototypeOf(result) === null ? "bare" : "object") +
  Reflect.ownKeys(result)
    .map(key => " " + String(key) + "=" + (typeof result[key] === "object" ? JSON.stringify(result[key]) : result[key]))
    .join("");

for (const name of ["allKeyed", "allSettledKeyed"]) {
  let sum = 0;
  for (let k = 0; k < 30; k++) {
    const promise = Derived[name]({ a: Derived.resolve(k), b: k, c: Promise.resolve(1) });
    const result = await promise;
    sum += name === "allKeyed" ? result.a + result.b + result.c : result.a.value + result.b.value + result.c.value;
    if (k === 29) log(name + " derived " + (promise instanceof Derived) + " " + describe(result));
  }
  log(name + " sum " + sum + " " + (made > 0));
  log(name + " counting " + describe(await Counting[name]({ x: 1, y: Counting.resolve(2) })));
  log(
    name +
      " call " +
      (await Promise[name]
        .call(Derived, { z: Promise.reject(new Error("no")) })
        .then(describe, error => "rejected " + error.message)),
  );
  Promise[name].call(Capability, { k: 1, [Symbol.for("s")]: 2 });
  await 0;
  await 0;
  for (const receiver of [undefined, null, 1, {}, () => {}, Object]) {
    try {
      log(
        name +
          " on " +
          typeof receiver +
          " gives " +
          Reflect.apply(Promise[name], receiver, [{ a: 1 }]).constructor.name,
      );
    } catch (error) {
      log(
        name +
          " on " +
          (receiver === null ? "null" : typeof receiver) +
          " throws " +
          error.constructor.name +
          ": " +
          error.message,
      );
    }
  }
  log(name + " bound " + describe(await Promise[name].bind(Promise)({ q: Promise.resolve("v") })));
  const { [name]: loose } = Promise;
  try {
    await loose({ a: 1 });
    log(name + " loose fulfilled");
  } catch (error) {
    log(name + " loose " + error.constructor.name + ": " + error.message);
  }
}
console.log(out.join("\n"));

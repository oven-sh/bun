// The resolving functions of a thenable belong to the realm of its "then".
import vm from "node:vm";

const context = vm.createContext({});
const inside = code => vm.runInContext(code, context);
inside(`
  var lines = [];
  var realmOf = x => (x instanceof Object ? "context" : "other");
  var note = (f, g) => void lines.push(realmOf(f) + "," + realmOf(g));
  var then = (f, g) => (note(f, g), f(1));
  var describe = f => [
    Object.getPrototypeOf(f) === Function.prototype,
    f.constructor === Function,
    JSON.stringify(Object.getOwnPropertyDescriptors(f)),
    Function.prototype.toString.call(f).replace(/\\s+/g, " "),
    Object.isExtensible(f),
  ];
  var revoked = target => {
    const { proxy, revoke } = Proxy.revocable(target, {});
    return (revoke(), proxy);
  };
`);
const [flush, realmOf, around] = ["() => lines.splice(0).join(' ')", "realmOf", "then => ({ then })"].map(inside);
const second = vm.runInNewContext("note => (f, g) => (note(f, g), f(f instanceof Function))");
const bound = () => Function.prototype.bind.call(inside("then"), null);
const patched = vm.runInNewContext(`
  const { then } = Promise.prototype;
  Promise.prototype.then = function (f, g) { return then.call(this, () => f(f instanceof Function && g instanceof Function)); };
  () => Promise.resolve();
`);

const thenables = [
  ["plain", inside("() => ({ then })")],
  ["getter", inside("() => ({ get then() { return (lines.push('get'), then); } })")],
  ["bound", inside("() => ({ then: then.bind() })")],
  ["proxied", inside("() => ({ then: new Proxy(then, { apply: (f, _, a) => (lines.push(realmOf(a)), f(...a)) }) })")],
  ["built-in", inside("() => ({ then: Array.prototype.push, set 0(f) { then(f, f); } })")],
  ["nested", inside("() => ({ then: f => f({ get then() { return (lines.push('get'), then); } }) })")],
  ["late", inside("() => ({ then: (f, g) => Promise.resolve().then(() => then(f, g)) })")],
  ["twice", inside("() => ({ then(f, g) { lines.push(typeof f({ then }), typeof g(2), typeof f(3)); throw 4; } })")],
  ["rejects", inside("() => ({ then: (f, g) => (note(f, g), g(2), f(3)) })")],
  ["throws", inside("() => ({ then() { null.x; } })")],
  ["revoked value", inside("() => ({ then: f => f(revoked({})) })")],
  ["promise", inside("() => Promise.resolve(1)")],
  ["own then", inside("() => Object.assign(Promise.resolve(2), { then })")],
  ["subclass", inside("() => (class extends Promise { then(f, g) { then(f, g); } }).resolve()")],
  ["patched", patched],
  ["borrowed", () => ({ then: inside("then") })],
  ["bound outside", () => ({ then: bound() })],
  ["bound by both", () => inside("f => ({ then: then.bind.call(f) })")(bound())],
  ["of the program", () => around((f, g) => inside("then")(f, g))],
  ["proxy of the program's", () => inside("f => ({ then: new Proxy(f, {}) })")((f, g) => inside("then")(f, g))],
  ["of a second context", () => around(second(inside("note")))],
];
async function* yielding(x) {
  yield x;
}
async function* returning(x) {
  return x;
}
async function* delegating(x) {
  yield* [x];
}
async function first(items) {
  for await (const x of items) return x;
}
const uses = [
  ["await", async t => await t],
  ["return", async t => t],
  ["resolve", t => new Promise(resolve => resolve(t))],
  ["Promise.resolve", t => Promise.resolve(t)],
  ["try", t => Promise.try(() => t)],
  ["then", t => Promise.resolve().then(() => t)],
  ["catch", t => Promise.reject(0).catch(() => t)],
  ["finally", t => Promise.resolve(0).finally(() => t)],
  ["race", t => Promise.race([t])],
  ["all", t => Promise.all([t]).then(list => list[0])],
  ["allSettled", t => Promise.allSettled([t]).then(list => list[0].status)],
  ["any", t => Promise.any([t]).catch(error => error.errors.length)],
  ["yield", t => first(yielding(t))],
  ["yield*", t => first(delegating(t))],
  [
    "generator's return",
    t =>
      returning(t)
        .next()
        .then(step => step.value),
  ],
  [
    "return()",
    t =>
      yielding(0)
        .return(t)
        .then(step => step.value),
  ],
  ["for await", t => first([t])],
];

/** Prints the outcome, and after how many jobs it came. */
async function report(name, promise) {
  let [jobs, outcome] = [0, "pending"];
  promise.then(
    value => (outcome = `${value} after ${jobs}`),
    error =>
      (outcome = `throws ${typeof error === "object" ? realmOf(error) + " " + error.name : error} after ${jobs}`),
  );
  for (; jobs < 20; jobs++) await 0;
  console.log(`${name}: ${outcome}; ${flush()}`);
}
async function main() {
  for (const [kind, make] of thenables) for (const [how, use] of uses) await report(`${kind}, ${how}`, use(make()));
  for (const body of [
    "f([f, g].map(describe).join())",
    "f(then.caller === null && realmOf(then.arguments))",
    "try { new f(); } catch (error) { g(error); }",
    "try { f.caller; } catch (error) { g(error); }",
    "f({ get then() { g(1); f(2); throw 3; } })",
    `const realms = new Set(["context"]);
     (function dive() {
       try { dive(); } catch (error) { realms.add(realmOf(error)); f(1); }
     })();
     lines.push(...realms)`,
  ])
    await report(body.slice(0, 20), Promise.resolve(inside(`({ then: function then(f, g) { ${body} } })`)));
  const plain = inside("() => ({ then })");
  await Array.fromAsync([plain()], plain);
  await new ReadableStream({ start: plain, cancel: plain }).cancel();
  await new WritableStream({ start: plain, write: plain }).getWriter().write();
  console.log(flush());
  const follow = inside("p => Promise.prototype.then.call(p, x => (lines.push(x), { then }), x => -x)");
  for (const prototype of [null, inside("Promise.prototype")])
    for (const make of [() => Promise.resolve(2), () => Promise.reject(3), async () => await 4]) {
      const promise = Object.setPrototypeOf(make(), prototype);
      console.log("another prototype", await follow(promise), flush());
    }
  const circular = inside("({ then(f) { f(this.promise); } })");
  await report("itself", (circular.promise = Promise.resolve(circular)));
}
main();

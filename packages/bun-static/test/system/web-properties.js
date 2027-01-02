// The properties that a script in the engine and the program give to an object that both have.
import { log, needEngine } from "./common.js";

needEngine();
const script = code => new Function("x", "f", `/* bun:jsc */ return (${code})(x, f)`);
const pause = () => new Promise(resolve => setTimeout(resolve, 1));
const makers = [
  () => new Request("http://a/"),
  () => new Response("text"),
  () => new Headers({ a: "b" }),
  () => new Blob(["text"]),
  () => new FormData(),
  () => new ReadableStream(),
  () => new WritableStream(),
];
const entries = o => Object.keys(o).map(key => `${key}=${o[key] === o ? "itself" : JSON.stringify(o[key])}`);
const entriesThere = script(
  "x => Object.keys(x).map(key => key + '=' + (x[key] === x ? 'itself' : JSON.stringify(x[key])))",
);
const show = (label, o) => log(label, entries(o), [...entriesThere(o)]);

for (const make of makers) {
  const o = make();
  script("x => (x.user = { name: 'a' }, x.itself = x)")(o);
  log(o.user.name, "user" in o, Object.hasOwn(o, "user"), o.itself === o);
  show("added", o);
  script("x => x.user = 1")(o);
  show("replaced there", o);
  o.user++;
  show("replaced here", o);
  script("x => delete x.user")(o);
  show("deleted", o);
  script("(x, f) => (x.early = 1, f())")(o, () => log("during the call", o.early));
  await script("async x => (await Bun.sleep(1), x.late = 2)")(o);
  log("after a promise", o.late);
  await new Promise(resolve => script("(x, f) => setTimeout(() => (x.later = 3, f()))")(o, resolve));
  log("before a callback", o.later);
  script("x => void queueMicrotask(() => x.silent = 4)")(o);
  await pause();
  log("in a job", o.silent);

  const read = script("x => key => [key in x, x[key]] + ''")(o);
  o.kept = 5;
  log(read("kept"), delete o.kept, read("kept"));

  script("x => Object.defineProperty(x, 'twice', { get() { return 2 * this.late }, configurable: true })")(o);
  script("x => Object.defineProperty(x, 'late', { value: 6, writable: true })")(o);
  script("x => Object.defineProperty(x, Symbol.for('fixed'), { value: 7 })")(o);
  log(o.twice, read("twice"), o[Symbol.for("fixed")]);
  show("defined", o);

  const add = script("(x, n) => x['p' + n] = n");
  let sum = 0;
  for (let n = 0; n < 150; n++) (add(o, n), (sum += o[`p${n}`]));
  log(sum);
}

// Each of many has its own, after collections too.
const many = Array.from({ length: 1000 }, makers[0]);
const marks = many.map(script("(x, n) => () => x.n = n"));
Bun.gc(true);
for (let n = 0; n < 1000; n += 3) marks[n]();
Bun.gc(true);
log(many.every((request, n) => request.n === (n % 3 ? undefined : n)));

// Bun copies the body of a request that has no properties, and takes the stream of any other.
for (const change of ["0", "x.a = 1"]) {
  const request = new Request("http://a/", { method: "POST", body: "text" });
  log(await script(`x => (${change}, new Request(x).text())`)(request), request.bodyUsed);
}

const dictionary = Object.assign(new Response(), { hidden: 1 });
const add = script("(x, key) => x[key] = 1");
for (let n = 0; n < 1000; n++) add(dictionary, `key ${n}`);
script("x => Object.defineProperty(x, 'hidden', { enumerable: false })")(dictionary);
log(Object.keys(dictionary).length, dictionary.hidden);
Object.defineProperty(dictionary, "key 0", { value: 1, enumerable: false });
log(script("x => Object.keys(x).length")(dictionary));

// Text that the engine runs adds properties to its copies of these objects, in a program with one realm.
const inEngine = text => (0, eval)(`/* bun:jsc */ ${text}`);
const add = inEngine("(o, key, value) => void (o[key] = value)");
const remove = inEngine("(o, key) => delete o[key]");
const read = inEngine("(o, key) => o[key]");
const addLater = inEngine("async (o, f) => { await new Promise(setImmediate); o.late = 1; f(o); }");

for (const o of [
  new URL("http://localhost/"),
  new URLSearchParams("a=1"),
  new Uint8Array(3),
  Buffer.from("a"),
  new ArrayBuffer(3),
  new Date(0),
  /a/,
  Promise.resolve(),
]) {
  const value = { n: process.argv.length };
  add(o, "extra", value);
  console.log(o.constructor.name, o.extra === value);
  o.extra = 2;
  console.log(read(o, "extra"));
  delete o.extra;
  console.log(read(o, "extra"), "extra" in o);
  o.own = 3;
  add(o, "own", 4);
  console.log(o.own, remove(o, "own"), "own" in o);
  await addLater(o, x => console.log(x === o, x.late));
}

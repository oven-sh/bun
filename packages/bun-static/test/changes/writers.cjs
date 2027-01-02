// Other code closes a copy, reads what a timer has been given, and takes back what it has added to a class.
const { Transform } = require("node:stream");
const { Gzip } = require("node:zlib");
const run = require(process.argv[2]);

for (const how of ["preventExtensions", "seal", "freeze"]) {
  const close = run(`x => void Object.${how}(x)`);
  for (const make of [() => new Date(0), () => /a/g, () => new URL("a:b"), async () => {}, () => new Uint8Array(0)])
    for (const o of [make(), Object.assign(make(), { ours: 1 })]) {
      close(o);
      console.log(how, Object.isExtensible(o), Object.isSealed(o), Object.isFrozen(o), Reflect.set(o, "ours", 2));
    }
}

const count = run("x => [x.count++, 'gone' in x, x.hasRef()].join()");
for (const start of [setTimeout, setImmediate]) {
  const timer = Object.assign(
    start(() => console.log("fired", timer.count)),
    { count: 1, gone: 1 },
  );
  console.log(count(timer), (timer.count *= 10), delete timer.gone, count(timer), timer.count);
  run("x => void Object.freeze(x)")(timer);
}

run("x => void (x.added = 1)")(Transform.prototype);
console.log(Gzip.prototype.added);
run("x => void delete x.added")(Transform.prototype);
console.log(Gzip.prototype.added);

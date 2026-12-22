// An untyped package and a program of it (others): hierarchies over built-ins: arrays that know their kind, maps with defaults, errors with causes, promises, typed arrays, functions that are classes
const lib = require("./index.js");
function say() {
  console.log(Array.prototype.join.call(arguments, " "));
}
(async () => {
  const r = new lib.Ring(4);
  for (let i = 0; i < 9; i++)
    say(
      i,
      r.add(i * 1.5).mean,
      r.filled,
      [...r].join(),
      r.map(x => x * 2).constructor.name,
      r.subarray(1, 3).length,
      r.length,
    );
  const c = new lib.Counter(3);
  for (let i = 0; i < 5; i++)
    say(
      i,
      c(i),
      c.twice(i),
      c.info,
      typeof c,
      c instanceof Function,
      c instanceof lib.Counter,
      c.call(null, 1),
      c.bind(null, 2)(),
      c.constructor.name,
    );
  const x = new lib.Mixed(7),
    y = lib.Mixed.from({ a: "A", b: 2 });
  for (let i = 0; i < 5; i++) {
    if (i === 2)
      lib.Plain.prototype.who = function () {
        return "changed " + this.a;
      };
    say(
      i,
      x.who(),
      y.who(),
      y.save(),
      x.time,
      lib.Timed(Object).isTimed(x),
      Object.getOwnPropertyNames(y).join(),
      y instanceof lib.Plain,
      lib.Mixed.name,
    );
  }
  const seen = [];
  const p = lib.Chain.resolve(1);
  const q = await p
    .tap(v => seen.push(v))
    .then(v => v + 1)
    .tap(v => seen.push(v))
    .finally(() => seen.push("f"));
  say(
    q,
    seen.join(),
    p instanceof lib.Chain,
    p.then() instanceof lib.Chain,
    lib.Chain.made > 5,
    await lib.Chain.all([p, 2, Promise.resolve(3)]),
    (await lib.Chain.allSettled([lib.Chain.reject(new Error("no"))]))[0].reason.message,
  );
})();

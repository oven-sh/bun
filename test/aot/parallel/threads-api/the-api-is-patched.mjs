// The program replaces a method of Lock and the global Condition, and adds to Thread.
// Env: BUN_OPTIONS=--useJSThreads
const hold = Lock.prototype.hold;
Lock.prototype.hold = function (f) {
  return "held " + hold.call(this, f);
};
Object.assign(globalThis, { Condition: Map });
Thread.extra = 3;
console.log(
  new Lock().hold(() => 2),
  new Condition().size,
  Thread.extra,
);

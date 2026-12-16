// The program replaces a method of Lock, and adds to Thread.
// Env: BUN_OPTIONS=--useJSThreads
const hold = Lock.prototype.hold;
Lock.prototype.hold = function (f) {
  return "held " + hold.call(this, f);
};
Thread.extra = 3;
console.log(
  new Lock().hold(() => 2),
  Thread.current.id,
  Thread.extra,
);

// Whatever happens to a member of a prototype or of the global object, a reader gets a value that it has had.
// Env: BUN_JSC_useJSThreads=1
class Declared {
  member() {
    return 1;
  }
}
function Assigned() {}
Assigned.prototype.member = function () {
  return 1;
};
const literal = { member: () => 1 };
const extended = { other: 0 };
const dictionary = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["k" + i, "wrong"]));
class Statics {
  static member() {
    return 1;
  }
}
class Heir extends Statics {}

const holders = [Declared.prototype, Assigned.prototype, literal, extended, dictionary, Statics, globalThis];
const receivers = [
  new Declared(),
  new Assigned(),
  ...[literal, extended, dictionary].map(p => Object.create(p)),
  Heir,
  globalThis,
];
const control = { stop: false, readers: 0, turns: 0 };

function check(found) {
  if (found !== undefined && found() !== 1) throw new Error("not a member");
}
function read(key) {
  Atomics.add(control, "readers", 1);
  const declared = new Declared();
  while (!control.stop) {
    for (const receiver of receivers) {
      check(receiver.member);
      check(receiver[key]);
      if ((receiver.member?.() ?? 1) !== 1) throw new Error("not a member");
    }
    control.turns++;
    check(declared.member);
    check(globalThis.member);
    if (!["function", "undefined"].includes(typeof member)) throw new Error("not a member");
  }
  return "ok";
}

function letReadersFillCaches() {
  const until = control.turns + 20;
  for (let spins = 0; spins < 300000 && control.turns < until; spins++);
}

const threads = [new Thread(read, "member"), new Thread(read, "member")];
while (control.readers < threads.length);
for (let round = 0; round < 8; round++) {
  for (const holder of holders) {
    holder.member = () => 1;
    holder["more" + round] = "wrong";
    letReadersFillCaches();
    Object.defineProperty(holder, "member", { get: () => () => 1, configurable: true });
    letReadersFillCaches();
    Object.defineProperty(holder, "member", { value: () => 1, writable: true });
    letReadersFillCaches();
    delete holder.member;
    holder["in its place" + round] = "wrong";
    holder.member = () => 1;
  }
}
control.stop = true;
console.log(threads.map(thread => thread.join()).join());

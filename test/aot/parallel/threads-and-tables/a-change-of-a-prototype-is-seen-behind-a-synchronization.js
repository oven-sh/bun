// One thread warms its caches, the other changes a prototype, and the first looks again right behind the synchronization.
// Env: BUN_JSC_useJSThreads=1
const channels = {
  "Atomics on a property"() {
    const box = { turn: 0 };
    return { give: turn => Atomics.store(box, "turn", turn), has: turn => Atomics.load(box, "turn") === turn };
  },
  "Atomics on a view"() {
    const view = new Int32Array(new SharedArrayBuffer(4));
    return { give: turn => Atomics.store(view, 0, turn), has: turn => Atomics.add(view, 0, 0) === turn };
  },
  Lock() {
    const lock = new Lock();
    let current = 0;
    return { give: turn => lock.hold(() => (current = turn)), has: turn => lock.hold(() => current === turn) };
  },
};

const prototypes = {
  class() {
    class Top {}
    class Middle extends Top {}
    return [Top.prototype, Middle.prototype, new Middle()];
  },
  literal() {
    const top = { first: 1 };
    const middle = Object.setPrototypeOf({ second: 2 }, top);
    return [top, middle, Object.create(middle)];
  },
  parsed() {
    const top = JSON.parse('{"a":1,"b":2}');
    const middle = Object.create(top);
    return [top, middle, Object.create(middle)];
  },
};

const changes = [
  top => (top.member = "added"),
  top => (top.member = "replaced"),
  (top, middle) => (middle.member = "hidden"),
  (top, middle) => Object.defineProperty(middle, "member", { get: () => "getter" }),
  (top, middle) => Object.defineProperty(middle, "member", { get: () => "other getter" }),
  (top, middle) => Object.defineProperty(middle, "member", { value: "value again" }),
  (top, middle) => delete middle.member,
  (top, middle) => Object.setPrototypeOf(middle, { member: "other parent" }),
  (top, middle) => Object.setPrototypeOf(middle, null),
];

const look = (object, key) => `${object.member}/${object[key]}/${"member" in object}`;

for (const [way, makeChannel] of Object.entries(channels)) {
  for (const [kind, make] of Object.entries(prototypes)) {
    const [top, middle, object] = make();
    const { give, has } = makeChannel();
    const reader = new Thread(key => {
      const seen = [];
      for (let step = 0; step < changes.length; step++) {
        for (let i = 0; i < 200; i++) look(object, key);
        give(2 * step + 1);
        while (!has(2 * step + 2));
        seen.push(look(object, key));
      }
      return seen;
    }, "member");
    changes.forEach((change, step) => {
      while (!has(2 * step + 1));
      change(top, middle);
      give(2 * step + 2);
    });
    console.log(way, kind, reader.join().join(", "));
  }
}

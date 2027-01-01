const [kind, handlerName, action, change] = process.argv.slice(2);

class Point {
  x = "old";
  y = "old";
}

const makers = {
  "a field of an instance": () => [new Point(), "x"],
  "a field of a literal": () => [{ x: "old", y: "old" }, "x"],
  "an element of a prototype"() {
    const object = { x: "old", y: "old" };
    object[0] = "old";
    globalThis.heir = Object.create(object);
    return [object, "0"];
  },
};

function race(round) {
  const [object, key] = makers[kind]();
  const hasTrap = handlerName === "a Proxy with a trap";
  // To list these takes a while.
  if (round & 1) for (let i = 0; i < 2000; i++) object["p" + i] = i;

  const step = new Int32Array(new SharedArrayBuffer(4));
  const thread = new Thread(() => {
    const descriptor = { get: () => "new" };
    object.y = object.x;
    Atomics.store(step, 0, 1);
    while (Atomics.load(step, 0) === 1);
    // A change that stops the other threads has to ask for that first.
    if (round & 1) while (Object.isExtensible(object));
    const isAccepted =
      change === "delete" ? Reflect.deleteProperty(object, key) : Reflect.defineProperty(object, key, descriptor);
    return { isAccepted, hasBegun: !Object.isExtensible(object) };
  });
  function get(_, trap) {
    if (trap !== "defineProperty") return;
    Atomics.store(step, 0, 2);
    thread.join();
  }
  const proxy = new Proxy(object, handlerName === "an object" ? {} : new Proxy({}, hasTrap ? { get } : {}));
  while (!Atomics.load(step, 0));
  if (!hasTrap) Atomics.store(step, 0, 2);
  for (let spins = round * 4; spins--;) Atomics.load(step, 0);
  if (action === "freeze") Object.freeze(proxy);
  else Object.seal(proxy);

  const { isAccepted, hasBegun } = thread.join();
  const expected = !isAccepted ? "old" : change === "delete" ? "absent" : "new";
  const actual = key in object ? object[key] : "absent";
  if (actual !== expected) throw new Error(`expected ${expected}, got ${actual}`);
  if (!(action === "freeze" ? Object.isFrozen(object) : Object.isSealed(object))) throw new Error("left something out");
  return isAccepted && hasBegun;
}

let meetings = 0;
for (let round = 0; meetings < 50 && performance.now() < (meetings > 2 ? 1_000 : meetings ? 10_000 : 60_000); round++)
  meetings += race(round % 300);
console.log(meetings ? "done" : "the threads never met");

// Not part of freeze-compiled-fixture.js: a program that expects these changes does not stop its threads for them.
class Point {
  x = "old";
  y = "old";
}

function freezeWith(object, key, meanwhile) {
  function getOwnPropertyDescriptor(_, name) {
    const descriptor = Reflect.getOwnPropertyDescriptor(object, name);
    if (name === key) meanwhile();
    return descriptor;
  }
  try {
    Object.freeze(new Proxy(object, { getOwnPropertyDescriptor }));
  } catch (error) {
    return error.name;
  }
  return Object.isFrozen(object) ? stateOf(object, key) : "not frozen";
}

function stateOf(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor ? `${"get" in descriptor} ${object[key]}` : "absent";
}

const extraKey = "extra" + process.argv.length;
const get = () => "old";
const properties = {
  "a field of an instance": () => [new Point(), "x"],
  "a field of a literal": () => [{ x: "old", y: "old" }, "x"],
  "an element of a prototype"() {
    const object = { x: "old", y: "old" };
    object[0] = "old";
    globalThis.heir = Object.create(object);
    return [object, "0"];
  },
  "an accessor of a literal": () => [
    {
      get x() {
        return "old";
      },
    },
    "x",
  ],
  "a field that has become an accessor": () => [Object.defineProperty(new Point(), "x", { get }), "x"],
  "a property that is no field": () => [Object.assign(new Point(), { [extraKey]: "old" }), extraKey],
};
const changes = {
  delete: (object, key) => delete object[key],
  accessor: (object, key) =>
    Object.defineProperty(object, key, { get: () => "new", enumerable: true, configurable: true }),
  value: (object, key) => Object.defineProperty(object, key, { value: "new", writable: true }),
  "another type, then delete": (object, key) => (Reflect.set(object, key, 1.5), delete object[key]),
  seal: object => Object.seal(object),
  freeze: object => Object.freeze(object),
};
// The later rounds find the caches filled.
for (let round = 0; round < 5; round++) {
  for (const [name, make] of Object.entries(properties)) {
    for (const [how, change] of Object.entries(changes)) {
      const [object, key] = make();
      let expected;
      const actual = freezeWith(
        object,
        key,
        () => (expected = new Thread(() => (change(object, key), stateOf(object, key))).join()),
      );
      if (actual !== expected) throw new Error(`${name}, ${how}: expected ${expected}, got ${actual}`);
    }
    const [object, key] = make();
    const actual = freezeWith(
      object,
      key,
      () => (new Thread(() => [Object.create(object), { ...object }]).join(), delete object[key]),
    );
    if (actual !== "TypeError") throw new Error(`${name}, a reader: got ${actual}`);
  }
}
console.log("done");

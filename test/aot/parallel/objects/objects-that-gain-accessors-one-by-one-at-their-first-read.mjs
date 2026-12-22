// Objects that gain accessors one by one, at their first read through a Proxy above them, read by name and by key while they grow, shrink and change.
function makeGrowing(base) {
  const log = [];
  Object.defineProperties(base, {
    forget: {
      value(name) {
        delete base[name];
      },
    },
    count: { value: () => log.length },
  });
  const middle = { kind: "middle" };
  Object.setPrototypeOf(
    middle,
    new Proxy(
      {},
      {
        get(target, name) {
          if (typeof name !== "string" || !name.startsWith("setting")) return Reflect.get(target, name);
          log.push(name);
          let reads = 0;
          Object.defineProperty(base, name, {
            get() {
              return name.length + ++reads / 1000;
            },
            configurable: true,
          });
          return base[name];
        },
      },
    ),
  );
  Object.setPrototypeOf(base, middle);
  return base;
}
class Holder {
  own = 1;
  other = "x";
}
const objects = {
  literal: makeGrowing({}),
  record: makeGrowing({ first: 1, second: "two" }),
  instance: makeGrowing(new Holder()),
  bare: makeGrowing(Object.create(null)),
};
function six(object) {
  return (
    object.setting1 +
    object.setting22 +
    object.setting333 +
    (object.setting4 || 0) +
    (object.setting5 || 0) +
    (object.setting6 || 0)
  );
}
function byKey(object, names) {
  let sum = 0;
  names.some(name => {
    sum += object[name];
    return false;
  });
  return sum;
}
const names = ["setting1", "setting22", "setting7", "setting8"];
for (const [label, object] of Object.entries(objects)) {
  let sum = 0,
    next = 100;
  for (let turn = 0; turn < 6000; turn++) {
    sum += six(object);
    if (turn % 3 === 0) sum += byKey(object, names);
    if (turn % 40 === 0) sum += object["setting" + next++];
    if (turn % 900 === 899) {
      object.forget("setting22");
      sum += object.setting22;
    }
    if (turn === 3000) Object.defineProperty(object, "setting333", { value: 7, configurable: true, writable: true });
    if (turn === 3500) object.setting333 = 8;
    if (turn === 4000) Object.defineProperty(object, "setting333", { get: () => 9, configurable: true });
    if (turn === 4500) delete object.setting1;
    if (turn === 5000)
      Object.defineProperty(object, "setting1", {
        get() {
          return this === object ? 3 : 4;
        },
        configurable: true,
      });
  }
  console.log(
    label,
    sum.toFixed(3),
    object.count(),
    Object.getOwnPropertyNames(object).length,
    Object.keys(object).join(),
    object.kind,
    object.setting1,
    "setting1" in object,
    object.missing,
  );
}
// Structures that come and go at one place do not count as growth.
let total = 0;
for (let turn = 0; turn < 4000; turn++) {
  const made = {};
  for (let at = 0; at < turn % 5; at++) Object.defineProperty(made, "name" + at, { get: () => at, configurable: true });
  Object.defineProperty(made, "name", { get: () => turn & 7, configurable: true });
  for (let at = 0; at < 3; at++) {
    Object.defineProperty(made, "later" + at, { get: () => at, configurable: true });
    total += made.name;
  }
}
console.log(total);

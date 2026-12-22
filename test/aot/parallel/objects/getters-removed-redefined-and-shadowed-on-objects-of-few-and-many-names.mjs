// Getters laid one by one on objects of few and of many names: removed with another laid in their slot, redefined, made values, frozen, and laid over a prototype's getter, while the same places read them.
const lay = (object, name, get) => Object.defineProperty(object, name, { get, configurable: true });
class Holder {
  field = 1;
  other = "x";
}
class Above {
  get fromClass() {
    return "class";
  }
}
class Below extends Above {
  field = 1;
}
const makers = {
  literal: () => ({}),
  record: () => ({ field: 1, other: "x" }),
  instance: () => new Holder(),
  derived: () => new Below(),
  bare: () => Object.create(null),
};
function underProxy(object, log) {
  const middle = Object.create(null);
  Object.setPrototypeOf(
    middle,
    new Proxy(Object.getPrototypeOf(object) ?? Object.create(null), {
      get(target, name, receiver) {
        if (typeof name === "string" && name.startsWith("lazy")) {
          log.push(name);
          lay(object, name, () => name);
          return object[name];
        }
        return Reflect.get(target, name, receiver);
      },
    }),
  );
  Object.setPrototypeOf(object, middle);
}
// Each place reads one name of every object.
const readA = object => object.a,
  readB = object => object.b,
  readC = object => object.c,
  readLazy = object => object.lazyOne,
  readShown = object => object.shown,
  readClass = object => object.fromClass,
  readByKey = (object, name) => object[name];
function readAll(object) {
  return [
    readA(object),
    readB(object),
    readC(object),
    readLazy(object),
    readShown(object),
    readClass(object),
    readByKey(object, "a"),
    readByKey(object, "b"),
  ]
    .map(String)
    .join();
}
function heat(object, turns = 400) {
  let last,
    changes = 0;
  for (let turn = 0; turn < turns; turn++) {
    const now = readAll(object);
    if (now !== last) changes++;
    last = now;
  }
  return last + (changes === 1 ? "" : " changed " + changes);
}
const steps = {
  "as laid": () => {},
  "another getter": object => lay(object, "a", () => "a again"),
  "removed": object => {
    delete object.a;
  },
  "another name in its slot": object => lay(object, "d", () => "d"),
  "laid again behind": object => lay(object, "a", () => "a behind"),
  "two removed, laid the other way": object => {
    delete object.a;
    delete object.b;
    lay(object, "b", () => "b in the slot of a");
    lay(object, "a", () => "a in the slot of b");
  },
  "a value": object => Object.defineProperty(object, "c", { value: "c value", writable: true, configurable: true }),
  "the value changed": object => {
    object.c = "c changed";
  },
  "a getter again": object => lay(object, "c", () => "c getter"),
  "the receiver": object =>
    Object.defineProperty(object, "c", {
      get() {
        return this === object ? "itself" : "another";
      },
      configurable: true,
    }),
  "no getter": object => Object.defineProperty(object, "b", { get: undefined, set() {}, configurable: true }),
  "enumerable": object => Object.defineProperty(object, "a", { enumerable: true }),
  "shown over the prototype": object => lay(object, "fromClass", () => "own"),
  "shown on the prototype, then over it": object => {
    const above = Object.getPrototypeOf(object);
    if (above && above !== Object.prototype) {
      lay(above, "shown", () => "above");
      heat(object);
      lay(object, "shown", () => "own shown");
      heat(object);
      delete object.shown;
    }
  },
  "more names": object => {
    for (let at = 0; at < 40; at++) lay(object, "more" + at, () => at);
  },
  "one removed, one laid, in turn": object => {
    for (let at = 0; at < 30; at++) {
      delete object["more" + at];
      lay(object, "late" + at, () => "late");
      readAll(object);
    }
  },
  "removed and laid with reads between": object => {
    for (let at = 0; at < 20; at++) {
      delete object.a;
      readAll(object);
      lay(object, "turn" + at, () => "wrong");
      readAll(object);
      lay(object, "a", () => "a of turn " + at);
      heat(object, 80);
    }
  },
  "not extensible": object => Object.preventExtensions(object),
  "frozen": object => Object.freeze(object),
};
for (const [label, make] of Object.entries(makers))
  for (const names of [4, 60, 126, 200])
    for (const proxied of [false, true]) {
      const object = make(),
        log = [];
      if (proxied) underProxy(object, log);
      lay(object, "a", () => "a");
      lay(object, "b", () => "b");
      for (let at = 0; at < names; at++) {
        lay(object, "name" + at, () => at);
        if (at % 10 === 0) readAll(object);
      }
      lay(object, "c", () => "c");
      for (const [step, change] of Object.entries(steps)) {
        try {
          change(object);
        } catch (error) {
          console.log(error.constructor.name);
        }
        console.log(label, names, proxied ? "under a Proxy" : "", step + ":", heat(object));
      }
      console.log(Object.getOwnPropertyNames(object).length, Object.keys(object).join(), log.join());
    }

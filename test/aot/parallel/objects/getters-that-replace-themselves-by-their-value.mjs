// Getters that replace themselves by their value: on literals, instances and prototypes, by defineProperty, by a definition under a computed key, and by delete and store.
const lines = [];
const describe = (object, name) => {
  const held = Object.getOwnPropertyDescriptor(object, name);
  return held
    ? `${name}=${held.get ? "get" : ""}${held.set ? "set" : ""}${"value" in held ? held.value : ""}${held.enumerable ? "e" : ""}${held.configurable ? "c" : ""}${held.writable ? "w" : ""}`
    : `${name}:none`;
};
const show = (label, object) =>
  console.log(
    label,
    Object.getOwnPropertyNames(object)
      .map(name => describe(object, name))
      .join(),
    JSON.stringify(object),
    Object.keys(object).join(),
  );
const flags = { writable: true, enumerable: true, configurable: true };
const makers = {
  plain: at => ({
    a: at,
    get lazy() {
      const value = this.a + 1;
      Object.defineProperty(this, "lazy", { value });
      return value;
    },
    b: 2,
  }),
  full: at => ({
    a: at,
    get lazy() {
      const value = this.a + 1;
      Object.defineProperty(this, "lazy", { value, writable: true, enumerable: true, configurable: true });
      return value;
    },
    b: 2,
  }),
  first: at => ({
    get lazy() {
      const value = this.a + 1;
      Object.defineProperty(this, "lazy", { value, writable: true, enumerable: true, configurable: true });
      return value;
    },
    a: at,
  }),
  hidden: at => ({
    a: at,
    get lazy() {
      const value = this.a + 1;
      Object.defineProperty(this, "lazy", { value, enumerable: false });
      return value;
    },
  }),
  pair: at => ({
    a: at,
    get lazy() {
      const value = this.a + 1;
      Object.defineProperty(this, "lazy", { value, ...flags });
      return value;
    },
    set lazy(value) {
      Object.defineProperty(this, "lazy", { value, ...flags });
    },
  }),
  removed: at => ({
    a: at,
    get lazy() {
      delete this.lazy;
      return (this.lazy = this.a + 1);
    },
  }),
  text: at => ({
    a: at,
    get lazy() {
      Object.defineProperty(this, "lazy", {
        value: "text " + this.a,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      return this.lazy.length + this.a;
    },
  }),
  byKey: at => lay({ a: at, b: 2 }, "lazy", object => object.a + 1),
  named: at => lay({ a: at, lazy: 0 }, "lazy", object => object.a + 1),
  twice: at =>
    lay(
      lay({ a: at }, "lazy", object => object.a + 1),
      "other",
      object => object.a + 2,
    ),
  instance: at => new Own(at),
  derived: at => new Below(at),
  above: at => new Above(at),
};
function lay(object, name, compute) {
  Object.defineProperty(object, name, {
    get() {
      const value = compute(object);
      Object.defineProperty(object, name, { value, writable: true, enumerable: true, configurable: true });
      return value;
    },
    set(value) {
      Object.defineProperty(object, name, { value });
    },
    configurable: true,
    enumerable: true,
  });
  return object;
}
class Own {
  constructor(at) {
    this.a = at;
    lay(this, "lazy", object => object.a + 1);
  }
}
class Below extends Own {
  extra = 1;
  get sum() {
    const value = this.a + this.lazy;
    Object.defineProperty(this, "sum", { value, ...flags });
    return value;
  }
}
class Above {
  constructor(at) {
    this.a = at;
  }
  get lazy() {
    const value = this.a + 1;
    Object.defineProperty(this, "lazy", { value, writable: true, enumerable: true, configurable: true });
    return value;
  }
  set lazy(value) {
    Object.defineProperty(this, "lazy", { value, ...flags });
  }
}
for (const [label, make] of Object.entries(makers)) {
  let total = 0;
  const kept = [];
  for (let at = 0; at < 300; at++) {
    const object = make(at);
    if (at % 7 === 0) {
      try {
        object.lazy = at;
      } catch (error) {
        total += error.constructor.name.length;
      }
    }
    total += object.lazy + object.lazy;
    if (at % 5 === 0) kept.push(object);
  }
  for (let turn = 0; turn < 3; turn++)
    for (const object of kept) {
      total += Number.isFinite(+object.lazy) ? +object.lazy : object.lazy.length;
      if (turn === 1) {
        try {
          object.lazy = total & 15;
        } catch {
          total++;
        }
      }
      if (turn === 2) {
        try {
          delete object.lazy;
        } catch {
          total += 2;
        }
      }
    }
  console.log(label, total);
  for (const at of [0, 3, 9]) show(label + " kept", kept[at]);
  show(label + " fresh", make(5));
  const fresh = make(6);
  fresh.lazy;
  fresh.sum;
  show(label + " read", fresh);
  show(label + " copy", { ...fresh });
}
// What was redefined keeps its other attributes, and what may not be redefined stays.
const target = {
  a: 1,
  get lazy() {
    return 1;
  },
};
Object.defineProperty(target, "lazy", { enumerable: false });
show("only hidden", target);
Object.defineProperty(target, "lazy", { get: undefined });
show("no getter", target);
Object.defineProperty(target, "lazy", { set() {} });
show("setter", target);
Object.defineProperty(target, "lazy", { writable: true });
show("writable", target);
Object.defineProperty(target, "lazy", { value: 3 });
show("value", target);
Object.defineProperty(target, "lazy", { value: 4, configurable: false });
show("fixed", target);
try {
  Object.defineProperty(target, "lazy", {
    get() {
      return 1;
    },
  });
} catch (error) {
  console.log(error.constructor.name);
}
for (const [label, close] of [
  ["sealed", Object.seal],
  ["frozen", Object.freeze],
  ["closed", Object.preventExtensions],
]) {
  const object = close(makers.full(1)),
    other = close(makers.byKey(1));
  for (const each of [object, other]) {
    try {
      console.log(label, each.lazy, each.lazy);
    } catch (error) {
      console.log(label, error.constructor.name);
    }
    console.log(label, describe(each, "lazy"));
  }
}
class Fields {
  ["la" + "zy"] = (show("before", this), 1);
  constructor() {
    lay(this, "other", () => 2);
  }
}
class Again extends Fields {
  other = 5;
  lazy = 6;
}
show("fields over getters", new Again());
const prototype = makers.full(7),
  below = Object.create(prototype);
console.log(below.lazy, describe(prototype, "lazy"), describe(below, "lazy"), below.lazy, prototype.lazy, below.lazy);

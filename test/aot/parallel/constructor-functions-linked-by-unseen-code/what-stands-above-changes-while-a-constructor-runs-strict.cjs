// A constructor function stores several fields, and code that runs between the stores changes the object or what stands above it.
"use strict";
const heard = [];

function describe(object) {
  if (object === null || typeof object !== "object") return String(object);
  const own = Object.keys(object).map(name => {
    const { value } = Object.getOwnPropertyDescriptor(object, name);
    return `${name}=${typeof value === "function" ? value.name : value}`;
  });
  return `[${own.join(" ")}]${Object.isExtensible(object) ? "" : " not extensible"}${Object.isFrozen(object) ? " frozen" : ""}`;
}

function attempt(label, make) {
  let made;
  try {
    made = describe(make());
  } catch (error) {
    made = error instanceof TypeError ? "TypeError" : String(error);
  }
  console.log(label, made, heard.splice(0).join(" "));
}

function inherit(constructor, parent) {
  constructor.prototype.constructor = constructor;
  constructor.prototype["$is" + constructor.name] = constructor;
  if (parent !== null) Object.setPrototypeOf(constructor.prototype, parent.prototype);
}

function inheritMany(parent, constructors) {
  for (let i = 0; i < constructors.length; i++) inherit(constructors[i], parent);
}

let interrupt = null;
function runInterrupt(object) {
  if (interrupt === null) return;
  const run = interrupt;
  interrupt = null;
  run(object);
}

const classes = {};
exports.load = function () {
  (function program() {
    const A = {
      Parent: function Parent() {},
      Called: function Called(first, second, third, fourth) {
        this.first = first;
        this.second = second;
        runInterrupt(this);
        this.third = third;
        this.fourth = fourth;
      },
      Counted: function Counted(first, second, third, fourth) {
        this.first = first;
        this.second = +second;
        this.third = third;
        this.fourth = -fourth;
        this.fifth = first;
        this.sixth = third;
      },
      Read: function Read(source, second) {
        var _ = this;
        _.first = source.first;
        _.second = second;
        _.third = source.third;
        _.fourth = second;
      },
      Counter: function Counter(first, second) {
        this.first = first;
        this.total = this.first + `${second}`;
        this.second = second;
        this.third = second;
      },
    };
    inheritMany(null, [A.Parent]);
    inheritMany(A.Parent, [A.Called, A.Counted, A.Read, A.Counter]);
    classes.A = A;
    classes.makeCalled = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Called(turn, turn + 1, turn + 2, turn + 3);
      return made;
    };
    classes.makeCounted = function (second, fourth) {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Counted(turn, second, turn + 2, fourth);
      return made;
    };
    classes.makeRead = function (source) {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Read(source, turn);
      return made;
    };
    classes.makeCounter = function (second) {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Counter(turn, second);
      return made;
    };
  })();
};
exports.load();

const changes = {
  "a setter": (object, name) =>
    Object.defineProperty(Object.getPrototypeOf(object), name, {
      configurable: true,
      set(value) {
        heard.push(`${name}=${value}`);
      },
    }),
  "a setter above": (object, name) =>
    Object.defineProperty(classes.A.Parent.prototype, name, {
      configurable: true,
      set(value) {
        heard.push(`above ${name}=${value}`);
      },
    }),
  "a read-only property": (object, name) =>
    Object.defineProperty(Object.getPrototypeOf(object), name, { configurable: true, value: "above" }),
  "an accessor without a setter": (object, name) =>
    Object.defineProperty(Object.getPrototypeOf(object), name, { configurable: true, get: () => "above" }),
  "a plain property": (object, name) => void (Object.getPrototypeOf(object)[name] = "above"),
};
const changesOfObject = {
  "not extensible": object => Object.preventExtensions(object),
  "sealed": object => Object.seal(object),
  "frozen": object => Object.freeze(object),
  "another prototype": object =>
    Object.setPrototypeOf(object, {
      set third(value) {
        heard.push(`third=${value}`);
      },
      set fourth(value) {
        heard.push(`fourth=${value}`);
      },
    }),
  "no prototype": object => Object.setPrototypeOf(object, null),
  "an own setter": object =>
    Object.defineProperty(object, "third", {
      configurable: true,
      enumerable: true,
      set(value) {
        heard.push(`own third=${value}`);
      },
    }),
  "an own read-only property": object => Object.defineProperty(object, "fourth", { enumerable: true, value: "own" }),
};

function restore() {
  for (const name in classes.A) {
    const prototype = classes.A[name].prototype;
    for (const key of ["first", "second", "third", "fourth", "fifth", "sixth", "total"]) delete prototype[key];
  }
}

for (const name in changes) {
  for (const key of ["third", "fourth"]) {
    attempt(`Called: ${name} ${key} before`, classes.makeCalled);
    interrupt = object => changes[name](object, key);
    attempt(`Called: ${name} ${key}`, classes.makeCalled);
    restore();
  }
  for (const key of ["second", "third", "fourth", "fifth", "sixth"]) {
    for (const place of [1, 3]) {
      let turns = 0;
      const number = {
        valueOf() {
          if (++turns === 4) changes[name](Object.create(classes.A.Counted.prototype), key);
          return turns;
        },
      };
      attempt(`Counted: ${name} ${key} at ${place}`, () =>
        place === 1 ? classes.makeCounted(number, 1) : classes.makeCounted(1, number),
      );
      restore();
    }
  }
  for (const key of ["first", "second", "third", "fourth"]) {
    let turns = 0;
    const source = {
      get first() {
        if (++turns === 4) changes[name](Object.create(classes.A.Read.prototype), key);
        return turns;
      },
      get third() {
        return turns;
      },
    };
    attempt(`Read: ${name} ${key}`, () => classes.makeRead(source));
    restore();
  }
  for (const key of ["total", "second", "third"]) {
    let turns = 0;
    const text = {
      toString() {
        if (++turns === 4) changes[name](Object.create(classes.A.Counter.prototype), key);
        return `text${turns}`;
      },
    };
    attempt(`Counter: ${name} ${key}`, () => classes.makeCounter(text));
    restore();
  }
}
for (const name in changesOfObject) {
  interrupt = changesOfObject[name];
  attempt(`Called: ${name}`, () => new classes.A.Called(1, 2, 3, 4));
  interrupt = changesOfObject[name];
  attempt(`Called in a loop: ${name}`, classes.makeCalled);
}
// A setter that adds the next one.
const prototypeOfCounted = classes.A.Counted.prototype;
Object.defineProperty(prototypeOfCounted, "first", {
  configurable: true,
  set(value) {
    heard.push(`first=${value}`);
    Object.defineProperty(prototypeOfCounted, "third", {
      configurable: true,
      set(value) {
        heard.push(`third=${value}`);
        Object.freeze(this);
      },
    });
  },
});
attempt("Counted: a setter that adds another", () => classes.makeCounted(1, 2));
restore();
attempt("Counted: afterwards", () => classes.makeCounted(1, 2));

// Constructor functions that are constructed for other functions, extended by classes and called on objects that they did not make.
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

const classes = {};
exports.load = function () {
  (function program() {
    const A = {
      Parent: function Parent(first, second) {
        this.first = first;
        this.second = second;
      },
      Pair: function Pair(first, second) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.third = null;
      },
      Child: function Child(first, second) {
        A.Parent.call(this, first, second);
        this.third = first;
        this.fourth = second;
      },
      Other: function Other(first, second) {
        this.second = first;
        this.first = second;
      },
    };
    inheritMany(null, [A.Parent]);
    inheritMany(A.Parent, [A.Pair, A.Child, A.Other]);
    classes.A = A;
    classes.make = function () {
      const made = [];
      for (let turn = 0; turn < 5; turn++)
        made.push(new A.Parent(turn, 1), new A.Pair(turn, 2), new A.Child(turn, 3), new A.Other(turn, 4));
      return made.slice(-4).map(describe).join(" ");
    };
    classes.makeParent = (first, second) => new A.Parent(first, second);
  })();
};
exports.load();
const { A } = classes;
function setterOf(name) {
  return {
    configurable: true,
    set(value) {
      heard.push(`${name}=${value}`);
    },
  };
}
function constructSeveral(target, newTarget) {
  let made;
  for (let turn = 0; turn < 5; turn++) made = Reflect.construct(target, [turn, turn + 1], newTarget);
  return made;
}
attempt("before", classes.make);

const unrelated = function unrelated() {};
Object.defineProperty(unrelated.prototype, "second", setterOf("second"));
const locked = function locked() {};
locked.prototype = Object.freeze({ second: "above", third: "above" });
const bound = A.Pair.bind(null);
const proxy = new Proxy(A.Pair, {
  get: (target, name, receiver) =>
    name === "prototype"
      ? {
          set first(value) {
            heard.push(`first=${value}`);
          },
        }
      : Reflect.get(target, name, receiver),
});
const withoutPrototype = function () {};
withoutPrototype.prototype = null;
class Below extends A.Pair {
  own = 1;
  set second(value) {
    heard.push(`below second=${value}`);
  }
}
class BelowChild extends A.Child {
  constructor(first, second) {
    super(first, second);
    this.fifth = 5;
  }
  get fourth() {
    return 4;
  }
}
class Further extends Below {
  set third(value) {
    heard.push(`further third=${value}`);
  }
}
const targets = {
  unrelated,
  locked,
  bound,
  proxy,
  withoutPrototype,
  Below,
  BelowChild,
  Further,
  Array,
  Object,
  Map,
  Pair: A.Pair,
  Child: A.Child,
  Other: A.Other,
};
for (const name in targets) {
  for (const own of ["Parent", "Pair", "Child", "Other"])
    attempt(`${own} for ${name}`, () => constructSeveral(A[own], targets[name]));
}
attempt("new Below", () => new Below(1, 2));
attempt("new BelowChild", () => new BelowChild(1, 2));
attempt("new Further", () => new Further(1, 2));
attempt("new bound", () => new bound(1, 2));
attempt("new proxy", () => new proxy(1, 2));

// The same functions, called on other objects.
const subjects = {
  "a plain object": () => ({}),
  "an object with the names": () => ({ second: 2, first: 1 }),
  "a frozen object": () => Object.freeze({ first: 1 }),
  "a sealed object": () => Object.seal({ first: 1, second: 2 }),
  "an object with a setter": () => Object.defineProperty({}, "second", setterOf("own second")),
  "an object below a setter": () => Object.create(Object.defineProperty({}, "first", setterOf("first"))),
  "a finished pair": () => new A.Pair(7, 8),
  "a finished pair that is frozen": () => Object.freeze(new A.Pair(7, 8)),
  "a finished parent that is not extensible": () => Object.preventExtensions(new A.Parent(7, 8)),
  "a bare pair": () => Object.create(A.Pair.prototype),
  "a list": () => [],
  "the prototype of pairs": () => A.Pair.prototype,
};
for (const name in subjects) {
  for (const own of ["Parent", "Pair", "Child", "Other"]) {
    attempt(`${own} on ${name}`, () => {
      const subject = subjects[name]();
      A[own].call(subject, 1, 2);
      return subject;
    });
  }
}
// The last one laid the names on the prototype of pairs, as plain properties.
attempt("afterwards", classes.make);
Object.defineProperty(A.Parent.prototype, "second", setterOf("second"));
attempt("a setter above all", classes.make);
attempt("a setter above all, in an arrow function", () => classes.makeParent(1, 2));
delete A.Parent.prototype.second;
attempt("no setter above all", classes.make);
Object.setPrototypeOf(
  A.Parent.prototype,
  A.Other.prototype.constructor === A.Other ? Object.defineProperty({}, "first", setterOf("top first")) : null,
);
attempt("another object above all", classes.make);
Object.setPrototypeOf(A.Parent.prototype, null);
attempt("nothing above all", classes.make);

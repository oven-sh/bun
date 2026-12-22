// A class in JavaScript with private fields, private methods, public fields and arrow-function fields: what `new` gives each object, in which order, and what happens when a member cannot be added.
// Only the jsc shell can count. Elsewhere the program checks the answers alone.
// What the shell has counted so far: a line "<calls>\toperation:<name>" for each operation of the run time that compiled code has called.
// Env: JSC_aotCountsPath=/dev/null
// COUNT: operation:operationAOTPrivateDefine <= 100
// COUNT: operation:operationAOTDidCreateFieldAt <= 10
const countsSoFar = () => (typeof aotRuntimeCounters === "function" ? aotRuntimeCounters() : "");
// The calls in such a text, whatever they were for, but for the operations named.
function callsIn(counts, ...besides) {
  let sum = 0;
  for (const line of counts.split("\n")) {
    const [calls, name] = line.split("\toperation:");
    if (name !== undefined && !besides.includes(name)) sum += Number(calls);
  }
  return sum;
}
// These make the text that is printed, list the names for it and keep it in a set; a cell or a closure where the allocator has none at hand is the work of the run time, and a site is told what its samples found whenever they are enough.
const owed = [
  "operationAOTArrayJoin",
  "operationAOTConcat",
  "operationAOTConcatThree",
  "operationAOTConcatenatePair",
  "operationAOTIntToString",
  "operationAOTStackStringBuilderAppend",
  "operationAOTStackStringBuilderFinish",
  "operationAOTStringConstant",
  "operationAOTToString",
  "operationAOTValueAdd",
  "operationAOTOwnPropertyKeys",
  "operationAOTSetAdd",
  "operationAOTAllocateSlow",
  "operationAOTNewClosureSlow",
  "operationAOTFillSiteAnswers",
];
const collect = typeof gc === "function" ? gc : () => Bun.gc(true);
const attempt = f => {
  try {
    return f();
  } catch (error) {
    return error.constructor.name;
  }
};
const thrownBy = f => {
  try {
    f();
    return "nothing";
  } catch (error) {
    return error.constructor.name;
  }
};

class Locker {
  opened = false;
  #place;
  #weight = 40;
  #owner;
  note;
  #guest;
  tags = {};
  #seal;
  #keys;
  constructor(owner, given) {
    if (given) {
      this.tags = given.tags;
      this.#place = given.place;
    }
    this.#owner = owner;
  }
  get #state() {
    return this.#seal ? "sealed" : "bare";
  }
  set #state(wax) {
    this.#seal = wax;
  }
  #told(what, how) {
    return how + ": " + what + " of " + this.#owner + " at " + this.#place + ", " + this.#weight;
  }
  state = () => this.#state;
  sealed = wax => {
    this.#state = wax;
    return this.#state;
  };
  shown = what => this.#told(what, "shown");
  listed = things => this.#told(JSON.stringify(things), "listed");
  weighs = weight => {
    this.#weight = weight;
    return this;
  };
  static has(object) {
    return [#owner in object, #told in object, #state in object, #place in object].join();
  }
  static storeIntoMethod(object) {
    object.#told = 1;
  }
}
const describe = l =>
  Object.keys(l).join() +
  " | " +
  JSON.stringify(l) +
  " | " +
  l.shown("a") +
  " | " +
  l.weighs(51).listed({ b: 1 }) +
  " | " +
  l.state() +
  " " +
  l.sealed(1) +
  " | " +
  Locker.has(l);
const tags = { name: "tags" };
const make = i => new Locker("owner" + (i & 1), i & 2 ? { tags, place: "row" } : undefined);
const seen = new Set();
const atNone = countsSoFar();
for (let i = 0; i < 60; i++) seen.add(describe(make(i)));
const at60 = countsSoFar();
for (let i = 60; i < 600; i++) seen.add(describe(make(i)));
const at600 = countsSoFar();
const asksFor60 = callsIn(at60, ...owed) - callsIn(atNone, ...owed);
const asksFor600 = callsIn(at600, ...owed) - callsIn(atNone, ...owed);
const before = countsSoFar();
for (let i = 0; i < 1000; i++) seen.add(describe(make(i)));
const calls = callsIn(countsSoFar(), ...owed) - callsIn(before, ...owed);
console.log([...seen].sort().join("\n"));
// Only what is wrong is said: plain Bun and an executable count nothing, and the shell must print what they print.
if (asksFor600 !== asksFor60)
  console.log("the run time was asked " + asksFor60 + " times for 60 objects and " + asksFor600 + " times for 600");
if (calls >= 100) console.log("1,000 objects were made with " + calls + " calls of the run time");
collect();
console.log(describe(make(3)));
console.log(
  JSON.stringify(Object.getOwnPropertyDescriptors(make(0)), (key, value) =>
    typeof value === "function" ? "function " + value.name : value,
  ),
);
console.log(
  Reflect.ownKeys(make(0)).length,
  make(0).shown !== make(0).shown,
  thrownBy(() => Locker.storeIntoMethod(make(0))),
  thrownBy(() => Locker.storeIntoMethod({})),
  Locker.has({}),
);

// The object comes from somewhere else: a base class that returns what it is handed.
class Returns {
  constructor(object) {
    return object;
  }
}
class Stamp extends Returns {
  #first = "first";
  visible = "visible";
  #second = "second";
  #method() {
    return "method";
  }
  static read(object) {
    return attempt(() => object.#first + " " + object.#second + " " + object.#method());
  }
  static has(object) {
    return [#first in object, #second in object, #method in object].join();
  }
}
for (let round = 0; round < 3; round++) {
  const plain = { own: 1 };
  console.log(
    Stamp.read(new Stamp(plain)),
    Object.keys(plain).join(),
    attempt(() => new Stamp(plain)),
    Stamp.has(plain),
  );
  const frozen = Object.freeze({ own: 1 });
  console.log(
    attempt(() => new Stamp(frozen)),
    Stamp.has(frozen),
    Object.keys(frozen).join(),
  );
  const sealed = Object.preventExtensions({ visible: "there" });
  console.log(
    attempt(() => Stamp.read(new Stamp(sealed))),
    Stamp.has(sealed),
    sealed.visible,
  );
  const log = [];
  const proxy = new Proxy(
    {},
    {
      defineProperty(target, key, descriptor) {
        log.push("define " + String(key));
        return Reflect.defineProperty(target, key, descriptor);
      },
      has(target, key) {
        log.push("has " + String(key));
        return key in target;
      },
    },
  );
  console.log(Stamp.read(new Stamp(proxy)), Stamp.has(proxy), log.join());
  const array = [1, 2];
  console.log(Stamp.read(new Stamp(array)), JSON.stringify(array), array.visible);
  const func = function () {};
  console.log(Stamp.read(new Stamp(func)), func.visible, Stamp.has(func));
  const inherits = Object.create({
    set visible(value) {
      log.push("setter");
    },
    get visible() {
      return "inherited";
    },
  });
  console.log(Stamp.read(new Stamp(inherits)), inherits.visible, Object.keys(inherits).join(), log.includes("setter"));
  const readOnly = Object.create(Object.freeze({ visible: "frozen above" }));
  console.log(Stamp.read(new Stamp(readOnly)), readOnly.visible);
  const dictionary = {};
  for (let i = 0; i < 200; i++) dictionary["k" + i] = i;
  for (let i = 0; i < 190; i++) delete dictionary["k" + i];
  console.log(Stamp.read(new Stamp(dictionary)), Object.keys(dictionary).length);
  const half = new Returns({});
  class First extends Returns {
    #first = 1;
    static has(object) {
      return #first in object;
    }
  }
  console.log(First.has(new First(half)), Stamp.has(half), Stamp.read(new Stamp(half)));
}

// An initializer that looks at the object sees what has been added so far, and nothing more.
class Watched {
  #a = 1;
  b = Object.keys(this).join() + (#a in this) + (#c in this) + this.#m();
  #c = 3;
  d = Object.keys(this).join() + (#c in this) + (#e in this);
  #e = (() => {
    if (Watched.fails) throw new Error("the initializer of #e fails");
    return 5;
  })();
  f = () => this.#a + this.#c + this.#e;
  #m() {
    return "m";
  }
  static fails = false;
  static state(object) {
    return [#a in object, #c in object, #e in object, #m in object].join() + " " + Object.keys(object).join();
  }
}
console.log(new Watched().b, new Watched().d, new Watched().f());
class WatchedOn extends Returns {
  #a = 1;
  b = 2;
  #c = (() => {
    if (WatchedOn.fails) throw new Error("the initializer of #c fails");
    return 3;
  })();
  d = 4;
  static fails = false;
  static state(object) {
    return [#a in object, #c in object].join() + " " + Object.keys(object).join();
  }
}
for (let i = 0; i < 20; i++) new WatchedOn({});
WatchedOn.fails = true;
const partly = {};
console.log(
  attempt(() => new WatchedOn(partly)),
  WatchedOn.state(partly),
);
WatchedOn.fails = false;
console.log(
  attempt(() => new WatchedOn(partly)),
  WatchedOn.state(partly),
);

// A class that is evaluated more than once has names of its own each time.
const classes = [];
for (let i = 0; i < 3; i++) {
  classes.push(
    class {
      #x = i;
      #y = i * 2;
      z = i * 3;
      #sum() {
        return this.#x + this.#y + this.z;
      }
      sum = () => this.#sum();
      static has(object) {
        return #x in object && #sum in object;
      }
    },
  );
}
console.log(
  classes.map(C => classes.map(D => C.has(new D())).join()).join(" "),
  classes.map(C => new C().sum()).join(),
);

// Subclasses, each with members of its own, and several classes through one base constructor.
class Base {
  #base = "base";
  shared = "shared";
  #get() {
    return this.#base;
  }
  base = () => this.#get();
}
class Left extends Base {
  #left = "left";
  l = 1;
  left = () => this.#left + this.base();
}
class Right extends Base {
  r = 2;
  #right = "right";
  right = () => this.#right + this.base();
}
class Bare extends Base {}
const made = new Set();
for (let i = 0; i < 300; i++) {
  const object = i % 3 === 0 ? new Left() : i % 3 === 1 ? new Right() : new Bare();
  made.add(
    object.constructor.name + " " + Object.keys(object).join() + " " + (object.left ?? object.right ?? object.base)(),
  );
}
console.log([...made].sort().join(" | "));
console.log(
  Reflect.construct(Base, [], Left) instanceof Left,
  Object.keys(Reflect.construct(Base, [], Left)).join(),
  Object.keys(Reflect.construct(Left, [], Object)).join(),
);

// More private methods than fit beside each other in a small object.
class Many {
  #a() {
    return 1;
  }
  #b() {
    return 2;
  }
  #c() {
    return 3;
  }
  #d() {
    return 4;
  }
  #e() {
    return 5;
  }
  #f() {
    return 6;
  }
  #g() {
    return 7;
  }
  #h() {
    return 8;
  }
  #i() {
    return 9;
  }
  #field = 10;
  sum() {
    return (
      this.#a() +
      this.#b() +
      this.#c() +
      this.#d() +
      this.#e() +
      this.#f() +
      this.#g() +
      this.#h() +
      this.#i() +
      this.#field
    );
  }
}
let total = 0;
for (let i = 0; i < 200; i++) total += new Many().sum();
console.log(total);

// The prototype changes under a class whose objects have been made many times.
Object.defineProperty(Locker.prototype, "opened", {
  set(value) {
    throw new Error("a definition calls no setter");
  },
  configurable: true,
});
console.log(describe(make(3)));
Object.setPrototypeOf(Locker.prototype, {
  get note() {
    return "inherited";
  },
});
console.log(describe(make(2)), make(2).note);
collect();
console.log(describe(make(1)));

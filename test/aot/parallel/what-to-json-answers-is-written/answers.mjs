// Objects with a toJSON as the root of JSON.stringify, in lists and inside one another: what it is handed, how often and in which order it is called, what it answers (every kind of value, itself, an object around it, one with a toJSON of its own), with replacers and gaps. What is printed is what plain Bun prints.
const unseen = x => [x][JSON.parse("0")];
const log = [];
let calls = [];
const show = value => (typeof value === "string" ? JSON.stringify(value) : String(value));
const ask = (name, make, ...rest) => {
  for (let turn = 0; turn < 4; turn++) {
    calls = [];
    let answer;
    try {
      answer = JSON.stringify(make(), ...rest);
    } catch (error) {
      answer = error.name + ": " + error.message;
    }
    log.push(name + turn + " " + show(answer) + (calls.length ? " [" + calls.join() + "]" : ""));
  }
};
class Plain {
  constructor(x) {
    this.x = x;
  }
}
class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  toJSON(key) {
    calls.push("P" + typeof key + key);
    return { x: this.x, y: this.y, at: key };
  }
}
class Text {
  constructor(t) {
    this.t = t;
  }
  toJSON() {
    calls.push("T");
    return this.t;
  }
}
class Itself {
  constructor() {
    this.a = 1;
    this.n = { b: 2 };
  }
  toJSON() {
    calls.push("I");
    return this;
  }
}
class Around {
  constructor(v) {
    this.v = v;
  }
  toJSON() {
    calls.push("A");
    return { inner: this.v, list: [this.v, 1], own: { deep: this.v } };
  }
}
class Own {
  toJSON() {
    calls.push("O");
    return {
      toJSON() {
        calls.push("never at the root");
        return 1;
      },
      z: 2,
    };
  }
}
class Below extends Point {
  toJSON(key) {
    return { kind: "below", ...super.toJSON(key) };
  }
}
class Getter {
  get toJSON() {
    calls.push("get");
    return () => {
      calls.push("call");
      return { got: true };
    };
  }
}
class Throws {
  toJSON() {
    calls.push("X");
    throw new RangeError("from toJSON");
  }
}
const values = [
  undefined,
  null,
  true,
  false,
  0,
  -0,
  1.5,
  1e21,
  1e-7,
  4294967296,
  NaN,
  -Infinity,
  10n,
  "",
  "plain",
  'q"\\\n\u0007',
  "é",
  "世界",
  "\ud800",
  Symbol("s"),
  () => 1,
  new Date(0),
  new Date(NaN),
  new Date(86400000 * 365.25),
  [],
  {},
  [1, [2]],
  new Map([[1, 2]]),
  Object(5),
  Object("s"),
  Object(false),
  Object(3n),
  /r/g,
  JSON.rawJSON("12345678901234567890"),
].map(unseen);
for (const [place, value] of values.entries()) {
  ask("value" + place, () => new Text(value));
  ask("list" + place, () => [new Text(value), new Text(value)]);
  ask("held" + place, () => ({ a: new Text(value), b: 1, c: { d: new Text(value) } }));
  ask("field" + place, () => [new Plain(value), { p: new Plain(value), q: value }, new Around(value)]);
}
const shapes = {
  point: () => new Point(1, 2),
  points: () => [1, 2, 3].map(i => new Point(i, "p" + i)),
  keyed: () => ({ a: new Point(1, 2), b: { c: [new Point(3, 4)] } }),
  below: () => new Below(1, null),
  itself: () => new Itself(),
  itselves: () => [new Itself(), { i: new Itself() }],
  around: () => new Around(new Point(1, 2)),
  arounds: () => [new Around(new Around(1)), new Around(new Date(5))],
  own: () => new Own(),
  owns: () => [new Own()],
  getter: () => new Getter(),
  getters: () => [new Getter(), { g: new Getter() }],
  throws: () => new Throws(),
  thrower: () => [1, new Throws()],
  field: () => ({
    v: 1,
    toJSON() {
      calls.push("F");
      return { v: this.v, w: "w" };
    },
  }),
  arrow: () => ({ toJSON: key => key + "!" }),
  none: () => ({ toJSON: 5, k: new Plain(1) }),
  absent: () => ({ toJSON: undefined, k: [new Point(0, 0)] }),
  made: () =>
    Object.create(
      {
        toJSON() {
          return { made: this.m };
        },
      },
      { m: { value: 3 } },
    ),
  bare: () =>
    Object.assign(Object.create(null), {
      toJSON() {
        return "bare";
      },
    }),
  proxy: () =>
    new Proxy(new Point(7, 8), {
      get(target, key) {
        calls.push("trap" + String(key));
        return Reflect.get(target, key);
      },
    }),
  proxied: () => new Text(new Proxy({ a: 1 }, {})),
  cycle: () => {
    const p = { name: "p" };
    p.child = { toJSON: () => ({ up: p }) };
    return p;
  },
  cut: () => {
    const p = { name: "p" };
    p.child = {
      toJSON() {
        p.child = 1;
        return p;
      },
    };
    return p;
  },
  rope: () => new Plain("a".repeat(unseen(40)) + unseen("é") + "b"),
  ropes: () => [new Text("a".repeat(unseen(40)) + unseen("世") + "b"), new Plain(unseen("x") + unseen("y".repeat(30)))],
  list: () =>
    Object.assign([1, 2], {
      toJSON() {
        return { list: this.length };
      },
    }),
  map: () =>
    Object.assign(new Map(), {
      toJSON() {
        return [...this];
      },
    }),
  function: () => Object.assign(() => 1, { toJSON: () => "function" }),
  functions: () => [Object.assign(() => 1, { toJSON: () => "function" })],
  date: () => Object.assign(new Date(0), { toJSON: () => "own date" }),
  dates: () => [new Date(0), { when: new Date(1e12) }, new (class extends Date {})(5)],
  added: () => {
    const p = new Plain(1);
    p["add" + unseen("ed")] = new Text("t");
    return [p, p];
  },
  many: () => Array.from({ length: 60 }, (_, i) => new Point(i, "row " + i)),
  wide: () => Array.from({ length: 60 }, (_, i) => new Text(new Plain("世" + i))),
  deep: () => {
    let v = new Point(0, 0);
    for (let i = 0; i < 30; i++) v = i % 3 ? new Around(1) && { v } : new Text({ v });
    return v;
  },
};
const gap = {
  toString() {
    calls.push("gap");
    return "-";
  },
  valueOf() {
    calls.push("value");
    return 1;
  },
};
for (const [name, make] of Object.entries(shapes)) {
  ask(name, make);
  ask(name + " gap", make, null, 2);
  ask(name + " text", make, undefined, "\t");
  ask(name + " object", make, null, Object.assign(new String("x"), gap));
  ask(name + " names", make, ["x", "v", "k", "a", "inner"]);
  ask(name + " replacer", make, (key, value) => (calls.push("r" + key), value));
  ask(name + " undefined", make, () => undefined);
}
Object.defineProperty(Plain.prototype, "toJSON", {
  value() {
    calls.push("late");
    return { late: this.x };
  },
  configurable: true,
  writable: true,
});
ask("late", () => [new Plain(1), { p: new Plain(2) }]);
ask("late root", () => new Plain(3));
delete Plain.prototype.toJSON;
ask("gone", () => [new Plain(1), new Plain(unseen("x"))]);
console.log(log.length);
console.log(log.join("\n"));

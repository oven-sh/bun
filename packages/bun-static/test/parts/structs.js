// Each class is used one way while a profile is recorded. With an argument, the program then breaks what that has seen.
const breaks = process.argv.length > 2;
function trial(name, make, use, ...changes) {
  const old = make(1);
  const run = o => {
    try {
      return JSON.stringify([use(o), o]);
    } catch (e) {
      return e.name;
    }
  };
  let text;
  for (let n = 0; n < 1500; n++) text = run(make(n));
  console.log(name, text);
  for (const change of breaks ? changes : []) {
    const o = make(2);
    console.log(" ", run(change(o) ?? o), run(old), run(make(3)));
  }
}
const grow = (o, count) => {
  for (const key of ["p", "q", "r", "s", "t", "u"].slice(0, count)) o[key] = [key];
};

class Point {
  x = 0;
  list = [];
  constructor(x) {
    this.x = x;
    this.y = [x];
    this.z = "z" + x;
  }
  sum(n) {
    return this.x + this.y[0] + n;
  }
  get twice() {
    return 2 * this.x;
  }
}
trial(
  "instances",
  n => new Point(n),
  o => [(o.x += 1), o.z, o.missing, "missing" in o, o.twice, o.sum(1), o.sum(o.x), o instanceof Point],
  o => void (o.sum = () => "own"),
  o => void (o.missing = 1),
  o => void delete o.z,
  o => void delete o.x,
  o => grow(o, 6),
  o => void (grow(o, 2), delete o.q, delete o.p, (o.x = 50)),
  o => Object.freeze(o),
  o => Object.preventExtensions(o),
  o => Object.defineProperty(o, "z", { get: () => "getter" }),
  o => Object.setPrototypeOf(o, { sum: () => "other", missing: 2 }),
  o => Object.setPrototypeOf(o, null),
  o => ({ ...o }),
  o => ({ ...{}, ...o, sum: () => 0 }),
  ({ ...rest }) => rest,
  o => Object.assign({}, o),
  o => structuredClone(o),
  o => Object.create(o),
  o => new Proxy(o, {}),
  o =>
    new (class extends Point {
      sum() {
        return "below";
      }
    })(4),
  o =>
    Reflect.construct(
      Point,
      [5],
      class {
        set y(value) {}
      },
    ),
  o => 1.5,
  o => "text",
  o => void (Point.prototype.unrelated = 1),
  o => void (Point.prototype.sum = () => "replaced"),
  o => void (Point.prototype.sum = () => "again"),
);

class Base {
  a = 1;
  name() {
    return "base";
  }
}
class Middle extends Base {
  b = [2];
}
class Leaf extends Middle {
  #c = 3;
  get c() {
    return this.#c + super.name();
  }
}
trial(
  "shadowed",
  () => new Leaf(),
  o => [o.a, o.b, o.c, o.name()],
  () => void (Middle.prototype.name = () => "middle"),
);

class Lacking {
  a = 1;
}
trial(
  "added",
  () => new Lacking(),
  o => [o.b, "b" in o],
  () => void (Lacking.prototype.b = 2),
);

class Moved extends Base {}
trial(
  "reparented",
  () => new Moved(),
  o => o.name(),
  () => void Object.setPrototypeOf(Moved.prototype, { name: () => "new" }),
);

class Gauge {
  get level() {
    return 1;
  }
}
trial(
  "getter",
  () => new Gauge(),
  o => o.level,
  () => void Object.defineProperty(Gauge.prototype, "level", { get: () => 2 }),
);

function Pair(n) {
  this.first = n;
  this.second = {};
  this.third = null;
}
trial(
  "setter",
  n => new Pair(n),
  o => [o.first, o.second, o.third],
  o => Pair.call(o, 7),
  () =>
    void Object.defineProperty(Pair.prototype, "second", {
      set() {
        this.seen = Object.keys(this);
      },
    }),
  () => void (Pair.prototype = { third: 1 }),
);

// The change comes while an instance is in use, and may be in a frame.
class Busy {
  step() {
    return 1;
  }
}
function inUse(action) {
  const o = new Busy();
  return [o.step(), action(), o.step?.()];
}
let action = () => 0;
trial(
  "in use",
  () => 0,
  () => inUse(action),
  () => void (action = () => delete Busy.prototype.step),
);

const classWith = k =>
  class Scaled {
    n = 2;
    scale() {
      return k * this.n;
    }
  };
const Scaled = classWith(3);
trial(
  "closures",
  () => new Scaled(),
  o => [o.scale(), o.scale.length],
  () => new (classWith(4))(),
  () => void (Scaled.prototype.scale = classWith(5).prototype.scale),
);

class Endless {
  depth = 0;
  get last() {
    return this.depth-- ? this.last : 0;
  }
}
trial(
  "recursion",
  () => Object.assign(new Endless(), { depth: 3 }),
  o => o.last,
  o => void (o.depth = 0.5),
  () => void (Endless.prototype.__proto__ = null),
);

class Holder {
  left = 0;
  right = 0;
}
class Given extends class {
  constructor(o) {
    return o;
  }
} {
  left = 1;
  right = 2;
}
trial(
  "literals",
  n => ({ left: n, right: [n] }),
  o => [(o.left += 1), o.right, o.missing],
  o => void (grow(o, 6), [..."utsrqp"].forEach(key => delete o[key]), (o.left = 9)),
  o => Object.setPrototypeOf(o, { missing: 1 }),
  o => ({ __proto__: { missing: 2 }, ...o }),
  o => ({ __proto__: { missing: 3 }, left: 1, right: 2 }),
  o => Object.assign(Object.create({ missing: 4 }), o),
  o => new Given(Object.create({ missing: 5 })),
  o => new Holder(),
  o => ({ ...o }),
);

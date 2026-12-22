// A setter or a getter of the namespace constructs an object before the prototype is stored.
const seen = [],
  lines = [];
function log(...words) {
  console.log(...words);
}
var NS = new Proxy(
  {},
  {
    set(t, k, v) {
      t[k] = v;
      if (k === "V")
        try {
          seen.push(new v(9));
        } catch (e) {
          log("in trap", e.constructor.name);
        }
      return true;
    },
  },
);
function look() {
  try {
    seen.push(new NS.V(6));
  } catch (e) {
    log("looked", e.constructor.name);
  }
}
try {
  NS.V = function (x) {
    this.x = x;
    this.y = 2;
  };

  NS.V.prototype = {
    knead: function (x) {
      this.y = 1;
      this.x = x;
    },
    sum: function () {
      return this.x + this.y;
    },
    twice: function (a) {
      return a * 2;
    },
  };
} catch (error) {
  log("ended", error.constructor.name);
}
const keep = [];
function make(x) {
  return new NS.V(x);
}
function named(a) {
  return NS.V.prototype.twice(a);
}
function run(count) {
  let total = 0,
    words = "";
  for (let i = 0; i < count; i++) {
    const a = new NS.V(i);
    const b = make(i + 0.5);
    keep[i & 3] = b;
    const s = a.sum();
    if (typeof s === "number") total += s + b.sum();
    else words += s;
    const t = NS.V.prototype.twice(i);
    if (typeof t === "number") total += t;
    total += named(i) === t ? 1 : 0;
  }
  return total + words.slice(0, 40);
}
const show = made => {
  try {
    return (
      Object.keys(made).join() +
      ":" +
      made.x +
      ":" +
      (typeof made.sum === "function" ? made.sum() : made.sum) +
      ":" +
      made.kind
    );
  } catch (e) {
    return e.constructor.name;
  }
};
const all = () => {
  try {
    log(run(20));
  } catch (error) {
    log("run", error.constructor.name, error.message.slice(0, 20));
  }
  try {
    log(named(4));
  } catch (error) {
    log("named", error.constructor.name);
  }
  log(seen.map(show).join(" "), keep.map(show).join(" "), typeof early === "object" ? early.map(show).join() : "");
};
all();
try {
} catch (error) {
  log("behind", error.constructor.name);
}
all();
for (const made of seen) log(Object.getPrototypeOf(made) === (NS && NS.V && NS.V.prototype));

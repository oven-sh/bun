const attempt = (what, work) => {
  let said;
  try {
    said = String(work());
  } catch (error) {
    said = error.name;
  }
  console.log(what + ": " + said);
};

class Moment {
  constructor(value) {
    this.date = value;
  }
  clone() {
    return make(this.date, this);
  }
  later(days) {
    return make(new Date(this.date.getTime() + days * 864e5), this);
  }
  text() {
    return this.date.toISOString().slice(0, 10);
  }
}
function make(value) {
  if (value instanceof Moment) return value.clone();
  return new Moment(value instanceof Date ? value : new Date(value));
}
function unchecked(value) {
  return value.clone();
}
for (const value of [1e12, new Date(1e12), make(1e12)]) {
  attempt("made", () => make(value).later(3).clone().text());
  attempt("unchecked", () => unchecked(value).text());
}

function lists(value) {
  return [
    typeof value.ownWord,
    typeof value.laidLater,
    typeof value.assigned,
    typeof value.underComputedName,
    typeof value.ofSubclass,
    "laidLater" in value,
  ].join();
}
const instances = {
  date: () => new Date(0),
  map: () => new Map([[1, 2]]),
  set: () => new Set([1]),
  expression: () => new RegExp("a"),
  view: () => new Uint8Array(2),
  promise: () => new Promise(() => {}),
};
for (const name in instances) attempt(name, () => lists(instances[name]()));

function callLaidLater(value) {
  return value.laidLater();
}
const early = new Date(0),
  map = new Map();
attempt("before", () => callLaidLater(early));
attempt("before on a map", () => callLaidLater(map));
Date.prototype.laidLater = function () {
  return "of dates " + this.getTime();
};
attempt("after", () => callLaidLater(early));
attempt("after on a map", () => callLaidLater(map));

const own = new Date(1);
own.ownWord = function () {
  return "own " + this.getTime();
};
attempt("own", () => own.ownWord());
attempt("not own", () => early.ownWord());
const assigned = Object.assign(new Date(2), {
  assigned() {
    return "assigned " + this.getTime();
  },
});
attempt("assigned", () => assigned.assigned());
const computed = new Map([[1, 1]]);
for (const name of ["underComputed" + "Name"])
  computed[name] = function () {
    return "computed " + this.size;
  };
attempt("computed", () => computed.underComputedName());
class Day extends Date {
  ofSubclass() {
    return "subclass " + this.getTime();
  }
}
const days = [new Date(3), new Day(4)];
for (const day of days) attempt("subclass", () => day.ofSubclass());
const made = Reflect.construct(Date, [5], Day);
attempt("constructed", () => made.ofSubclass());
const linked = Object.setPrototypeOf(new Date(6), {
  ofSubclass() {
    return "linked";
  },
});
attempt("linked", () => linked.ofSubclass());
Object.defineProperty(Map.prototype, "answer", {
  configurable: true,
  get() {
    return () => "answer " + this.size;
  },
});
attempt("getter", () =>
  new Map([
    [1, 1],
    [2, 2],
  ]).answer(),
);
for (const name in instances) attempt(name + " again", () => lists(instances[name]()));
const match = /(?<year>\d+)-(\d+)/.exec("2020-11");
attempt("match", () => match.groups.year + match.index + match.input);
const failed = new Error("no", { cause: () => "cause" });
attempt("cause", () => failed.cause());
attempt("code", () => failed.code());

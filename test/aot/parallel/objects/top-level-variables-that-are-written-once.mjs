const said = [];
const attempt = f => {
  try {
    return String(f());
  } catch (error) {
    return error.constructor.name;
  }
};

said.push(
  attempt(() => early()),
  attempt(() => late()),
  attempt(() => through()),
);
var KEY = Symbol("key"),
  LIMIT = 7;
var MODE = "fast";
function early() {
  return KEY;
}
function late() {
  return typeof LIMIT + MODE;
}
function through() {
  return again();
}
function again() {
  return LATER?.description;
}
var LATER = Symbol("later");
said.push(attempt(through), attempt(early));

var asArrow = () => (HELD === undefined ? "none" : HELD.description);
said.push(asArrow());
var HELD = Symbol("held");
said.push(asArrow());

var FOUND = Symbol("found"),
  SIZE = Symbol("size");
class Box {
  constructor(n) {
    this[FOUND] = n;
    this[SIZE] = n + 1;
  }
  [LATER]() {
    return this[FOUND] * 2;
  }
  static [FOUND] = "static";
  sum() {
    return this[FOUND] + this[SIZE] + this[LATER]();
  }
}
let sum = 0;
for (let i = 0; i < 300; i++) sum += new Box(i % 9).sum();
said.push(sum, Box[FOUND]);

var counted = 1;
counted++;
var named = named || "itself";
for (var turn = 0; turn < 3; turn++) counted += turn;
var twice = 1;
var twice = twice + 1;
said.push(counted, named, turn, twice);

if (said.length > 100) {
  var inner = 1;
}
said.push(typeof inner);

var made = [
  () => after,
  class {
    read() {
      return after;
    }
  },
];
said.push(
  attempt(made[0]),
  attempt(() => new made[1]().read()),
);
var after = "after";
said.push(made[0](), new made[1]().read());

hoisted();
function hoisted() {
  said.push(typeof TABLE);
  fill();
}
function fill() {
  said.push(TABLE?.a ?? "no table");
}
var TABLE = { a: 1 };
fill();

var recursive = function (n) {
  return n ? recursive(n - 1) + STEP : 0;
};
said.push(String(recursive(2)));
var STEP = 2;
said.push(recursive(2));

{
  const args = [1];
  args.push(2);
  function local() {
    let late2 = 1;
    late2++;
    return late2;
  }
  said.push(args.length, local());
}
var args = Symbol("args"),
  late2 = "top";
said.push(args.description, late2);

said.push(attempt(() => new Moved().look()));
var early2 = attempt(() => new Moved().own());
class Moved {
  look() {
    return typeof BEHIND;
  }
  own() {
    return typeof early2;
  }
}
var BEHIND = Symbol("behind");
said.push(early2, new Moved().look());

class Reader {
  kind = KIND;
  static made = 0;
  read() {
    return [SHOWN?.description, parse(this)];
  }
}
var Writer = class {
  write() {
    return SHOWN?.description;
  }
  get [String(typeof SHOWN)]() {
    return 1;
  }
};
class Early {
  static early = new Early().look();
  look() {
    return typeof AFTER;
  }
}
class Plain {
  look() {
    return AFTER + this.more;
  }
  more = AFTER;
}
class Below extends Plain {}
var parse = function (reader) {
  return reader.kind;
};
var SHOWN = Symbol("shown"),
  KIND = "kind";
var AFTER = "after";
said.push(
  new Reader().read().join(),
  new Writer().write(),
  Object.keys(Object.getOwnPropertyDescriptors(Writer.prototype)).join(),
  Early.early,
  new Below().look(),
);

export function seen() {
  return SEEN;
}
export var SEEN = "seen";
said.push(seen());
export var shown;
var shown = String("shown");
export var one = 1,
  two;
var two = 2;
export var { three } = {};
var three = 3;
said.push(shown, one + two + three);

said.push(
  attempt(() => defined({}, { a: 1 })),
  attempt(() => readBeforehand()),
);
var { defineProperty: define, keys } = Object,
  marked = "marked";
function defined(target, all) {
  for (var name in all) define(target, name, { get: () => all[name], enumerable: true });
  return keys(target).join() + marked;
}
said.push(attempt(() => defined({}, { b: 2, c: 3 })));
function readBeforehand() {
  return String(beforehand) + typeof beside;
}
var { beforehand, beside } = { beforehand: 1, beside: 2 };
said.push(readBeforehand());
var { isArray: asks, of: lists } = Array,
  stands = "beside";
function askOfLists(value) {
  return String(asks(value)) + asks(lists(value)) + stands;
}
said.push(askOfLists(1));
var source = {
  get first() {
    return typeof second;
  },
  second: 2,
};
var { first, second } = source;
said.push(first, second);
var { length: stored } = "four",
  { changed } = { changed: 1 };
changed++;
said.push(stored, changed);
var { none = "default", ...others } = { other: 1 };
said.push(none, Object.keys(others).join());
var { shared } = { shared: 1 };
var { shared } = { shared: 2 };
said.push((() => shared)());
export var { exported } = { exported: "exported" };
said.push((() => exported)());
console.log(said.join(" | "));

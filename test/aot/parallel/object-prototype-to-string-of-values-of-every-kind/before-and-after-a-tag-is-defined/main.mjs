const toString = Object.prototype.toString;
const tag = value => toString.call(value);
class Plain {
  constructor(x) {
    this.x = x;
  }
}
class Tagged {
  get [Symbol.toStringTag]() {
    return "T" + this.x;
  }
  constructor(x) {
    this.x = x;
  }
}
class Laid {
  constructor(x) {
    this.x = x;
  }
}
const proxied = new Proxy([], {}),
  withTag = { [Symbol.toStringTag]: "Own" };
const values = [
  undefined,
  null,
  true,
  1,
  1.5,
  "a",
  Symbol("s"),
  2n,
  [],
  {},
  () => 1,
  /a/,
  new Date(0),
  new Error("e"),
  new Map(),
  new Plain(1),
  new Tagged(1),
  new Tagged(2),
  new Laid(1),
  proxied,
  withTag,
  Object.create(null),
  (function () {
    return arguments;
  })(),
  new Boolean(false),
  Object(1n),
  Math,
  JSON,
  new Uint8Array(1),
  Promise.resolve(1),
];
const show = what => console.log(what, values.map(tag).join(" "));
show("first");
show("second");
Laid.prototype[Symbol.toStringTag] = "LaidLater";
show("laid on a prototype");
values[9][Symbol.toStringTag] = "LaidOnOne";
console.log(tag({}), tag(values[9]));
withTag[Symbol.toStringTag] = "Changed";
console.log(tag(withTag));
withTag[Symbol.toStringTag] = 5;
console.log(tag(withTag));
delete withTag[Symbol.toStringTag];
console.log(tag(withTag));
const heir = Object.create(new Plain(1));
console.log(tag(heir), tag(heir));
Object.getPrototypeOf(heir)[Symbol.toStringTag] = "FromAbove";
console.log(tag(heir), tag(new Plain(1)));
Object.defineProperty(Laid.prototype, Symbol.toStringTag, {
  get() {
    throw new TypeError("getter");
  },
});
for (let turn = 0; turn < 2; turn++) {
  try {
    console.log(tag(new Laid(1)));
  } catch (error) {
    console.log(error.message);
  }
}
let count = 0;
const counted = {
  get [Symbol.toStringTag]() {
    return "c" + count++;
  },
};
console.log(tag(counted), tag(counted), tag(counted));
for (let i = 0; i < 3; i++) console.log(tag("a" + "b".repeat(i)), tag(new Tagged("long".repeat(i))));

// The value that a getter of a class leaves on the instance under its own name lies in a field: until then the getter answers, and what is laid there keeps its attributes.
const lines = [];
const say = (...words) => console.log(...words.map(String));
const describe = (object, name) => {
  const held = Object.getOwnPropertyDescriptor(object, name);
  return held
    ? `${"value" in held ? held.value : "accessor"}${held.enumerable ? "e" : ""}${held.configurable ? "c" : ""}${held.writable ? "w" : ""}`
    : "none";
};
let calls = 0;
class Fixed {
  constructor(at) {
    this.at = at;
  }
  get total() {
    calls++;
    const value = this.at * 2;
    Object.defineProperty(this, "total", { value });
    return value;
  }
}
class Open {
  constructor(at) {
    this.at = at;
  }
  get total() {
    calls++;
    const value = this.at * 3;
    Object.defineProperty(this, "total", { value, writable: true, enumerable: true, configurable: true });
    return value;
  }
  set total(value) {
    this.at = value;
  }
}
class Sometimes {
  constructor(at) {
    this.at = at;
    this.ready = false;
  }
  get total() {
    calls++;
    if (!this.ready) return -1;
    Object.defineProperty(this, "total", { value: "text " + this.at, configurable: true });
    return this.total;
  }
}
class Below extends Fixed {
  own = 1;
  get other() {
    calls++;
    Object.defineProperty(this, "other", { value: this.own + super.total, enumerable: true });
    return this.other;
  }
}
class Over extends Fixed {
  get total() {
    calls++;
    return this.at + 1000;
  }
}
class Twin {
  constructor(at) {
    this.at = at;
  }
  get total() {
    calls++;
    return this.at;
  }
}
const classes = { Fixed, Open, Sometimes, Below, Over, Twin };
function sum(objects) {
  let total = 0;
  for (let turn = 0; turn < 3; turn++)
    for (const object of objects) total += typeof object.total === "number" ? object.total : object.total.length;
  return total;
}
for (const [name, made] of Object.entries(classes)) {
  calls = 0;
  const objects = Array.from({ length: 50 }, (unused, at) => new made(at));
  say(
    name,
    "before",
    "total" in objects[1],
    Object.hasOwn(objects[1], "total"),
    describe(objects[1], "total"),
    Object.keys(objects[1]),
    JSON.stringify(objects[1]),
  );
  for (const at of [3, 5]) {
    try {
      objects[at].total = 77;
    } catch (error) {
      say(name, error.constructor.name);
    }
  }
  say(name, sum(objects), calls);
  for (const object of objects) object.ready = true;
  say(name, sum(objects), sum(objects), calls);
  for (const at of [1, 3, 5])
    say(
      name,
      describe(objects[at], "total"),
      Object.getOwnPropertyNames(objects[at]),
      Object.keys(objects[at]),
      JSON.stringify(objects[at]),
      JSON.stringify({ ...objects[at] }),
    );
  for (const at of [1, 2]) {
    try {
      objects[at].total = 8;
      say(name, "stored", objects[at].total);
    } catch (error) {
      say(name, "store", error.constructor.name);
    }
  }
  for (const at of [1, 2]) {
    try {
      say(name, "deleted", delete objects[at].total, objects[at].total, describe(objects[at], "total"));
    } catch (error) {
      say(name, "delete", error.constructor.name);
    }
  }
  if (made === Below)
    for (const object of objects.slice(0, 4)) say(object.other, object.other, describe(object, "other"));
  const plain = { __proto__: objects[7] };
  say(name, "below", plain.total, describe(plain, "total"));
  const frozen = Object.freeze(new made(9));
  try {
    say(name, "frozen", frozen.total);
  } catch (error) {
    say(name, "frozen", error.constructor.name);
  }
  const sealed = Object.preventExtensions(new made(9));
  sealed.ready;
  try {
    say(name, "closed", sealed.total);
  } catch (error) {
    say(name, "closed", error.constructor.name);
  }
}
function mixed(objects) {
  let text = "";
  for (let turn = 0; turn < 40; turn++) text += objects[turn % objects.length].total;
  return text;
}
say(mixed([new Fixed(1), new Twin(2), new Open(3), new Over(4), { total: 5 }, new Below(6)]));
const late = [1, 2, 3].map(at => new Fixed(at));
late[0].total;
Object.defineProperty(Fixed.prototype, "total", {
  get() {
    return "replaced";
  },
  configurable: true,
});
say(
  late.map(object => object.total),
  late.map(object => object.total),
);
delete Fixed.prototype.total;
say(
  late.map(object => object.total),
  new Below(4).total,
);
Object.setPrototypeOf(late[1], Twin.prototype);
say(late.map(object => object.total));

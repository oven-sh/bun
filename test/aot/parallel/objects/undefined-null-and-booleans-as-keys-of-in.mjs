// Keys of `in` that are undefined, null or booleans name the properties "undefined", "null", "true" and "false".
const log = [];
class Named {
  undefined = 1;
  get null() {
    return 2;
  }
}
class Below extends Named {
  true = 3;
}
const list = [1, 2, 3];
list.true = "named";
const objects = {
  empty: {},
  record: { a: 1, undefined: 2, false: 3 },
  deleted: (() => {
    const made = { null: 1, true: 2, b: 3 };
    delete made.null;
    return made;
  })(),
  grown: (() => {
    const made = {};
    for (let at = 0; at < 200; at++) made["name" + at] = at;
    made[undefined] = 1;
    made[true] = 2;
    return made;
  })(),
  bare: Object.assign(Object.create(null), { null: 1 }),
  inherits: Object.create({ true: 1, undefined: 2 }),
  instance: new Named(),
  derived: new Below(),
  list,
  bytes: new Uint8Array(4),
  function: Object.assign(() => 1, { null: 1 }),
  proxy: new Proxy(
    { undefined: 1 },
    {
      has(target, name) {
        log.push(typeof name + " " + String(name));
        return Reflect.has(target, name);
      },
    },
  ),
  belowProxy: Object.create(
    new Proxy(
      {},
      {
        has(target, name) {
          log.push("below " + String(name));
          return name === "false";
        },
      },
    ),
  ),
  error: new Error("made"),
  map: new Map([[undefined, 1]]),
};
const keys = [undefined, null, true, false, "undefined", 0, 1.5, -1, NaN, 3000, "a", Symbol.iterator];
const isIn = (object, key) => key in object;
const isOwn = (object, key) => Object.hasOwn(object, key);
for (const [label, object] of Object.entries(objects)) {
  let last = "";
  for (let turn = 0; turn < 60; turn++) {
    const now = keys.map(key => +isIn(object, key)).join("") + " " + keys.map(key => +isOwn(object, key)).join("");
    if (now !== last) console.log(label, turn, now);
    last = now;
  }
  let found = 0;
  for (let turn = 0; turn < 300; turn++) {
    const key = keys[turn & 3];
    if (key in object) found++;
  }
  console.log(label, found, log.length, log.splice(0).slice(0, 6).join());
}
const record = objects.record;
record.null = 1;
console.log(isIn(record, null), isIn(record, true));
delete record.undefined;
console.log(isIn(record, undefined), isIn(record, null));
for (const base of [undefined, null, 1, "text", Symbol("s"), 2n])
  for (const key of keys.slice(0, 4)) {
    try {
      console.log(isIn(base, key));
    } catch (error) {
      console.log(error.constructor.name);
    }
  }

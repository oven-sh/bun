// Objects used as tables that get a property named in the source after properties named at run time. Their keys are listed many times while they change, and compared with the keys of a copy.
const lines = [];
const text = n => "name" + n;
const list = object =>
  JSON.stringify([
    Object.keys(object),
    Object.values(object),
    Object.entries(object),
    Object.getOwnPropertyNames(object),
    Object.entries(object).flat(),
    object,
  ]) +
  (() => {
    let names = "";
    for (const name in object) names += name + ",";
    return names;
  })();
function table(count, start = {}) {
  for (let n = 0; n < count; n++) start[text(n)] = n;
  start.total = count;
  return start;
}
class Counts {
  total = 0;
  count = 1;
}
const makers = [
  count => table(count),
  count => table(count, { first: 1 }),
  count => table(count, new Counts()),
  count => table(count, Object.create(null)),
  count => table(count, JSON.parse('{"a":1}')),
  count => {
    const made = table(count);
    made.later = 1;
    made[text(count)] = 2;
    made.last = 3;
    return made;
  },
  count => table(count, { 5: "five" }),
];
for (const make of makers) {
  for (const count of [1, 2, 3, 70, 200]) {
    const object = make(count);
    let before = list(object);
    for (let turn = 0; turn < 4; turn++) if (list(object) !== before) lines.push("changed");
    lines.push(before.length + " " + before.slice(-60));
    delete object[text(0)];
    lines.push(list(object).length, list(object).length);
    object[text(0)] = "again";
    lines.push(list(object).slice(-50));
    delete object.total;
    object.total = "behind";
    lines.push(list(object).slice(-50), list(object).slice(-50));
    Object.defineProperty(object, text(1), { enumerable: false, value: 1, configurable: true });
    lines.push(list(object).slice(-50));
    Object.defineProperty(object, "total", {
      get() {
        return this.first ?? "got";
      },
      enumerable: true,
      configurable: true,
    });
    lines.push(list(object).slice(-50), list(object).slice(-50));
    object[Symbol.for("s")] = 1;
    lines.push(list(object).length);
    Object.freeze(object);
    lines.push(list(object).length, list(object).slice(-40));
  }
}
let sum = 0;
const often = table(3);
for (let turn = 0; turn < 2000; turn++) for (const [key, value] of Object.entries(often)) sum += value + key.length;
const pairs = Object.entries(often);
pairs[0].push("more");
pairs[0][1] = "other";
pairs[1].length = 1;
pairs[2][5] = 1;
lines.push(
  sum,
  JSON.stringify(pairs),
  JSON.stringify(Object.entries(often)),
  pairs.every(Array.isArray),
  pairs[0].concat(1).length,
);
console.log(lines.join("\n"));

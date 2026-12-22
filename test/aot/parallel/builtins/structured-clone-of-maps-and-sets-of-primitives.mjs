// A Map, a Set or an object is copied whole only if all that it holds may be in both: no NaN with its sign set, no rope and no part of a longer string.
const ofBits = bits => new Float64Array(new BigUint64Array([bits]).buffer);
const bitsOf = number => new BigUint64Array(new Float64Array([number]).buffer)[0].toString(16);
const negativeNaNs = ofBits(0xfff8000000000000n);
const zeros = [0, 0];
const divide = (a, b) => a / b;
const join = (a, b) => a + b;

const long = "0123456789abcdef".repeat(200);
const longWide = "\u0141\u00f3d\u017a".repeat(300);
const values = {
  "NaN": () => NaN,
  "NaN with its sign set": () => negativeNaNs[0],
  "minus NaN": () => -divide(zeros[0], zeros[1]),
  "zero by zero": () => divide(zeros[0], zeros[1]),
  "minus zero": () => -0,
  "infinity": () => -Infinity,
  "fraction": () => 1.5,
  "int32": () => 7,
  "empty string": () => "",
  "character": () => "x",
  "short string": () => "abc",
  "long string": () => long,
  "long wide string": () => longWide,
  "short part": () => long.slice(3, 6),
  "long part": () => long.slice(5, 2000),
  "wide part": () => longWide.substring(1, 900),
  "short rope": () => join("left", String(zeros[0])),
  "long rope": () => join(long, "right"),
  "wide rope": () => join(join(longWide, "a"), long),
  "BigInt": () => 5n,
  "long BigInt": () => -(1n << 300n),
  "undefined": () => undefined,
  "null": () => null,
  "true": () => true,
};

// A key that is -0 is 0.
const same = (a, b, isKey) => (isKey ? a === b || (a !== a && b !== b) : Object.is(a, b));
let failures = 0;
const check = (name, holds) => {
  if (!holds) (failures++, console.log("WRONG", name));
};
const checkNumber = (name, number) => {
  if (number !== number) check(name + " has the bits of NaN", bitsOf(number) === "7ff8000000000000");
};

const checkMap = (name, pairs) => {
  const map = new Map(pairs());
  const clone = structuredClone(map);
  const expected = [...new Map(pairs())];
  const entries = [...clone];
  check(name + " is another", clone !== map && clone instanceof Map);
  check(name + " size", clone.size === expected.length && entries.length === expected.length);
  for (let i = 0; i < expected.length; i++) {
    check(name + " key " + i, same(entries[i][0], expected[i][0], true));
    check(name + " value " + i, same(entries[i][1], expected[i][1], false));
    check(name + " finds " + i, clone.has(expected[i][0]) && same(clone.get(expected[i][0]), expected[i][1], false));
    checkNumber(name + " key " + i, entries[i][0]);
    checkNumber(name + " value " + i, entries[i][1]);
  }
  clone.set("only in the clone", 1).delete(expected[0][0]);
  check(
    name + " is as it was",
    map.size === expected.length && map.has(expected[0][0]) && !map.has("only in the clone"),
  );
};
const checkSet = (name, members) => {
  const set = new Set(members());
  const clone = structuredClone(set);
  const expected = [...new Set(members())];
  const found = [...clone];
  check(name + " is another", clone !== set && clone instanceof Set);
  check(name + " size", clone.size === expected.length && found.length === expected.length);
  for (let i = 0; i < expected.length; i++) {
    check(name + " member " + i, same(found[i], expected[i], true) && clone.has(expected[i]));
    checkNumber(name + " member " + i, found[i]);
  }
  clone.add("only in the clone").delete(expected[0]);
  check(name + " is as it was", set.size === expected.length && set.has(expected[0]) && !set.has("only in the clone"));
};
const checkObject = (name, make) => {
  for (let turn = 0; turn < 3; turn++) {
    const clone = structuredClone({ first: 1, value: make(), last: "z" });
    check(name + " in an object", clone.first === 1 && same(clone.value, make(), false) && clone.last === "z");
    checkNumber(name + " in an object", clone.value);
  }
};

const names = Object.keys(values);
for (const name of names) {
  const make = values[name];
  checkMap("Map of " + name, () => [[make(), make()]]);
  checkMap("Map to " + name, () => [
    ["key", make()],
    [1, 2],
  ]);
  checkMap("Map from " + name, () => [
    [1, 2],
    [make(), "value"],
  ]);
  checkSet("Set of " + name, () => [make()]);
  checkSet("Set with " + name, () => ["first", make(), 3]);
  checkObject(name, make);
}
checkMap("Map of all", () => names.map(name => [values[name](), values[name]()]));
checkSet("Set of all", () => names.map(name => values[name]()));
const nested = structuredClone(
  new Map([
    ["inner", new Map([[NaN, negativeNaNs[0]]])],
    ["set", new Set([negativeNaNs[0], join(long, "!")])],
  ]),
);
check("nested Map", nested.get("inner").has(NaN) && bitsOf(nested.get("inner").get(NaN)) === "7ff8000000000000");
check("nested Set", nested.get("set").has(NaN) && nested.get("set").has(long + "!"));
console.log("failures", failures);

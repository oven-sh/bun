declare function memoryUsageStatistics(): { objectTypeCounts: Record<string, number> };
const strings = (): number => memoryUsageStatistics().objectTypeCounts.string || 0;
const kept: unknown[] = [];
const before = strings();
const many = (await import("./many.ts")) as Record<string, unknown>;
kept.push(many);
console.log(strings() - before < 500 ? "created: no string for each name" : "created: a string for each name");
const keys = [
  "name0000",
  "name0001",
  "name0749",
  "name0750",
  "name1498",
  "name1499",
  "name1500",
  "name",
  "name07",
  "name07500",
  "nam",
  "o",
  "",
  "Name0000",
  "name0000\u00e9",
  "\u65e5",
];
for (const key of keys)
  console.log(
    JSON.stringify(key),
    key in many,
    many[key],
    Object.prototype.hasOwnProperty.call(many, key),
    Reflect.getOwnPropertyDescriptor(many, key)?.enumerable,
  );
console.log(strings() - before < 500 ? "looked up: no string for each name" : "looked up: a string for each name");
const listed = Object.keys(many);
console.log(
  listed.length,
  listed[0],
  listed[749],
  listed[1499],
  listed.every((key, index) => many[key] === index),
);
for (const key of keys) console.log(JSON.stringify(key), key in many, many[key]);
const odd = (await import("./odd.ts")) as Record<string, unknown>;
const oddKeys = [
  "",
  "a",
  "a b",
  "ab",
  "abc",
  "b",
  "\u00e9",
  "\u00e8",
  "\u65e5\u672c",
  "\u65e5",
  "\ud835\udcb3",
  "\ud835",
  "Z",
  "z",
  "default",
  "then",
];
for (const key of oddKeys) console.log(JSON.stringify(key), key in odd, odd[key]);
console.log(JSON.stringify(Object.keys(odd)), JSON.stringify(Reflect.ownKeys(odd).map(String)));
for (const key of oddKeys) console.log(JSON.stringify(key), key in odd, odd[key]);
console.log(
  Reflect.deleteProperty(odd, "a"),
  Reflect.deleteProperty(odd, "missing"),
  Reflect.set(odd, "a", 1),
  Reflect.defineProperty(odd, "a", { value: 2 }),
  Reflect.defineProperty(odd, "a", { value: 3 }),
);

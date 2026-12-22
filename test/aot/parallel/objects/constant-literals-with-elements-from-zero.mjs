// Literals of constants whose keys are 0, 1, 2 and so on, and literals that only look like it.
const part = v =>
  typeof v === "object" && v
    ? "{" + show(v) + "}"
    : Object.is(v, -0)
      ? "-0"
      : typeof v === "string"
        ? JSON.stringify(v)
        : String(v);
function show(o) {
  return Reflect.ownKeys(o)
    .map(k => String(k) + ":" + part(o[k]))
    .join();
}
const makers = [
  () => ({ 0: 1 }),
  () => ({ 0: 1, 1: 2 }),
  () => ({ 0: -0, 1: NaN, 2: 1.5, 3: null, 4: undefined, 5: true, 6: 2147483648 }),
  () => ({ 0: "a", 1: "b", 2: "c" }),
  () => ({ 0: "a", 1: 1 }),
  () => ({ 1: 1, 0: 0 }),
  () => ({ 1: 1, 2: 2 }),
  () => ({ 0: 0, 2: 2 }),
  () => ({ 0: 0, 1: 1, 3: 3 }),
  () => ({ x: 1, 0: 0, 1: 1 }),
  () => ({ 0: 0, x: "t", 1: 1, y: 2.5 }),
  () => ({ 0: { 0: 1 }, 1: { 0: 2, 1: 3 } }),
  () => ({ 0: [1, 2], 1: "t" }),
  () => ({ 0: 1, "01": 2, 1: 3 }),
  () => ({ 0: 1n, 1: 2 }),
  () => ({
    0: 0,
    1: 1,
    2: 2,
    3: 3,
    4: 4,
    5: 5,
    6: 6,
    7: 7,
    8: 8,
    9: 9,
    10: 10,
    11: 11,
    12: 12,
    13: 13,
    14: 14,
    15: 15,
    16: 16,
    17: 17,
    18: 18,
    19: 19,
  }),
  () => ({ "0": "zero", "1": "one", "-1": "minus" }),
  () => ({ 0: 1, 4294967295: 2 }),
  () => ({ 0: 1, 1: 2, length: 2 }),
  () => ({ 0: 1, __proto__: null }),
  () => [{ 0: 5, 1: 6 }, { 0: "p" }],
  () => ({ in: { 0: 1, 1: 2, 2: 3 }, 0: { 0: "q" } }),
];
const lines = [];
for (let k = 0; k < 400; k++)
  for (let i = 0; i < makers.length; i++) {
    const o = makers[i](),
      p = makers[i](),
      before = show(p);
    o[0] = k;
    o[20] = "far";
    delete o[1];
    o.late = 1;
    if (show(p) !== before) throw new Error("shared " + i);
    for (const key in p) p[key] = key + k;
    if (k < 2 || k === 399)
      lines.push(
        i +
          " " +
          before +
          " | " +
          show(o) +
          " | " +
          show(p) +
          " | " +
          Object.keys(makers[i]()).join() +
          " " +
          JSON.stringify(makers[i](), (q, v) => (typeof v === "bigint" ? v + "n" : v)),
      );
  }
function names(code) {
  const table = { 0: "none", 1: "one", 2: "two", 3: "three" };
  return table[code] ?? "many";
}
let n = 0;
for (let k = 0; k < 5000; k++) {
  const c = { 0: 0, 1: 0, 2: 0 };
  for (let i = 0; i < 6; i++) c[i % 3] += i;
  n += c[0] * 4 + c[1] * 2 + c[2] + names(k & 7).length;
}
lines.push(n);
const held = [];
for (let k = 0; k < 4000; k++) {
  held.push({ 0: "text", 1: k & 1 ? "odd" : "even", 2: 7 });
  held.push({ 0: "constant", 1: "strings" });
  if (k % 1000 === 999) Bun.gc(true);
}
lines.push(held.length + show(held[0]) + show(held.at(-1)) + held.reduce((s, o) => s + o[0].length + o[1].length, 0));
console.log(lines.join("\n"));

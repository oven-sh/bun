// Text that a function made at run time appends to nothing, and nothing appended to text.
const make = [Function][process.argv.length > 99 ? 1 : 0];
const add = make("a", "b", "return a + b");
const write = make(
  "rows",
  "let json = ''; for (const row of rows) { if (json !== '') json += ','; json += row; } return json + '';",
);
const rope = text => text + "-" + text.length;
const values = [
  "",
  "a",
  "abc",
  rope("rope"),
  rope("é"),
  "日本",
  rope("日本"),
  0,
  7,
  -1,
  1.5,
  100000,
  true,
  false,
  null,
  undefined,
  3n,
  [],
  [1, 2],
  {},
  new String(""),
  new String("s"),
];
for (let turn = 0; turn < 3; turn++) {
  for (const a of values) {
    const line = [];
    for (const b of values) {
      let sum;
      try {
        sum = add(a, b);
      } catch (error) {
        sum = error.name;
      }
      line.push(typeof sum + ":" + String(sum) + ":" + String(sum).length);
    }
    console.log(line.join(" | "));
  }
  console.log(write([]), write([""]), write(["", "x", ""]), write(["x", 1, rope("y"), "日本"]));
}
const parts = [];
for (let i = 0; i < 200; i++) parts.push(add(add("", rope("é" + i)), i % 3 ? "" : "x"));
console.log(parts.join(""));
try {
  add("", Symbol("s"));
} catch (error) {
  console.log(error.name);
}

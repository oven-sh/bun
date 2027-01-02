// The text of a PostgreSQL array parameter. sql.array() writes it when it is called and never connects.
import { SQL } from "bun";
import { bench, group, run } from "../runner.mjs";

const sql = new SQL("postgres://bench@127.0.0.1:1/bench");
const object = i => ({ id: i, name: `user_${i}`, path: "C:\\x" });

// name: [element, type]
const inputs = {
  "int": [i => i * 7919],
  "float": [i => (i + 1) / 7],
  "bigint": [i => BigInt(i) << 40n],
  "boolean": [i => i % 2 === 0],
  "int, text or NULL": [i => [i, `user_${i}`, null][i % 3]],
  "NULL": [() => null],
  "text, 7 chars": [i => `user_${i}`],
  "text, 36 chars": [i => `a0eebc99-9c0b-4ef8-bb6d-6bb9bd38${1000 + i}`],
  "text, 200 chars": [i => `user_${i}`.padEnd(200, "x")],
  'text with one " or \\': [i => (i % 2 ? `a"b${i}` : `c\\d${i}`)],
  'text, every second char " or \\': [i => `"\\a${i % 10}`.repeat(50)],
  "text, not Latin-1": [i => `ユーザー${i}`],
  'text, not Latin-1, with " and \\': [i => `ユ"ザ\\${i}`],
  "Date": [i => new Date(i * 86400000)],
  "Buffer, 16 bytes": [i => Buffer.alloc(16, i)],
  "object": [object],
  "object as JSONB": [object, "JSONB"],
  "number as JSONB": [i => i * 7919, "JSONB"],
  "text as JSONB": [i => `user_${i}`, "JSONB"],
  "nested": [i => [i, `user_${i}`]],
  "Int32Array": [i => i * 7919, undefined, Int32Array],
  "Float64Array": [i => (i + 1) / 7, undefined, Float64Array],
};

// The client sends the text as one flat string. A literal that nothing reads can stay a rope, which costs less than what is sent.
let sink = 0;
const read = literal => (sink += literal.charCodeAt(0));

for (const [name, [element, type, View = Array]] of Object.entries(inputs)) {
  group(name, () => {
    for (const length of [1, 10, 1000, 32000]) {
      const values = View.from({ length }, (_, i) => element(i));
      bench(`sql.array(${name} x ${length})`, () => read(sql.array(values, type).serializedValues));
    }
  });
}

// The groups above write the same array in every call, so the text of each number comes from the engine's cache of
// number strings. A query for other ids in each request does not have that.
for (const [name, element] of [
  ["int", i => i * 7919],
  ["float", i => (i + 1) / 7],
]) {
  group(`${name}, other values in each call`, () => {
    for (const length of [10, 1000]) {
      const arrays = Array.from({ length: 256 }, (_, k) => Array.from({ length }, (_, i) => element(k * length + i)));
      let next = 0;
      bench(`sql.array(${name} x ${length}), 256 arrays in turn`, () =>
        read(sql.array(arrays[next++ & 255]).serializedValues),
      );
    }
  });
}

group("one element", () => {
  const large = { list: Array.from({ length: 10000 }, (_, i) => object(i)) };
  bench("sql.array([])", () => read(sql.array([]).serializedValues));
  bench(`sql.array(one object of ${JSON.stringify(large).length} chars)`, () =>
    read(sql.array([large]).serializedValues),
  );
});

await run();

// The text of a PostgreSQL array parameter. sql.array() writes it when it is called and never connects.
import { SQL } from "bun";
import { bench, group, run } from "../runner.mjs";

const sql = new SQL("postgres://bench@127.0.0.1:1/bench");
const repeat = (length, element) => Array.from({ length }, (_, i) => element(i));

const inputs = {
  "int": i => i * 7919,
  "float": i => i / 7,
  "bigint": i => BigInt(i) << 40n,
  "text": i => `user_${i}`,
  "text, 200 chars": i => `user_${i}`.padEnd(200, "x"),
  'text with " and \\': i => (i % 2 ? `a"b${i}` : `c\\d${i}`),
  "text, not Latin-1": i => `ユーザー${i}`,
  'text, not Latin-1, with " and \\': i => `ユ"ザ\\${i}`,
  "Date": i => new Date(i * 86400000),
  "Buffer, 16 bytes": i => Buffer.alloc(16, i),
  "Buffer, 1 KB": i => Buffer.alloc(1024, i),
  "object": i => ({ id: i, name: `user_${i}`, path: "C:\\x" }),
};

for (const [name, element] of Object.entries(inputs)) {
  group(name, () => {
    for (const length of [1, 10, 1000]) {
      const values = repeat(length, element);
      // The client sends the text, so the cost counts only when the rope is flat.
      bench(`sql.array(${name} x ${length})`, () => sql.array(values).serializedValues.charCodeAt(0));
    }
  });
}

group("jsonb", () => {
  for (const length of [10, 1000]) {
    const values = repeat(length, inputs.object);
    bench(`sql.array(object x ${length}, "JSONB")`, () => sql.array(values, "JSONB").serializedValues.charCodeAt(0));
  }
});

await run();

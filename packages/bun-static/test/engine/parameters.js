import { Database } from "bun:sqlite";

for (const strict of [false, true]) {
  const db = new Database(":memory:", { strict });
  for (const [text, values] of [
    ["select $1 a", { $1: "by its prefix" }],
    ["select $1 a", { 1: "by its number" }],
    ["select $1 a", { 1: undefined, $1: "hidden" }],
    ["select $1 a", { 0: "another" }],
    ["select ?2 b, ?1 a", { "?1": "first", "?2": "second" }],
    ["select ? a, $b b", { b: 2 }],
    ["select ? a, ? b", [1, 2]],
  ])
    try {
      console.log(JSON.stringify(db.query(text).get(values)));
    } catch (error) {
      console.log(error.message);
    }
}

import { test } from "bun:test";
let job = 0;
const at = {};
const all = [
  import("./helper.mjs").then(() => {
    at.module = job;
  }),
  import("./helper.cjs").then(() => {
    at.file = job;
  }),
  import("./above.mjs").then(() => {
    at.above = job;
  }),
];
for (; job < 60; job++) await Promise.resolve();
console.log("a: jobs until each has come:", JSON.stringify(at));
await Promise.all(all);
job = 0;
const again = {};
import("./helper.mjs").then(() => {
  again.module = job;
});
import("./helper.cjs").then(() => {
  again.file = job;
});
for (; job < 60; job++) await Promise.resolve();
console.log("a: once more:", JSON.stringify(again));
test("end", () => {});

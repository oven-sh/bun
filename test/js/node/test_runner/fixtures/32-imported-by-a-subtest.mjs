import { test } from "node:test";

await test("imported", t => {
  console.log(`> ${t.fullName}`);
});

import { afterEach, test } from "bun:test";
const names = ["title", "hrtime"];
afterEach(() => {
  for (const name of names) Reflect.deleteProperty(process, name);
});
test("the first", () => {
  console.log(typeof process.title, typeof process.hrtime);
});
test("the second", () => {
  console.log(typeof process.title, typeof process.hrtime);
});

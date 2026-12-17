import { test } from "bun:test";
test("deletes one", () => {
  Reflect.deleteProperty(process, "uptime");
  console.log("deleted:", typeof process.uptime, typeof process.cwd);
});
test("deletes one that is not there", () => {
  Reflect.deleteProperty(process, "nothing");
});

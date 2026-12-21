import { test } from "bun:test";
import { fileURLToPath } from "node:url";
test("t", () => {
const take = it => it;
const url = take(process).getBuiltinModule(["node", "url"].join(":"));
console.log(fileURLToPath("file:///a"), url.parse("http://h/p").pathname);
});

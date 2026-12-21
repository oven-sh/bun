import { test } from "bun:test";
import { fileURLToPath } from "node:url";
import { ask } from "./lib.mjs";
test("t", () => {
const url = ask(process, "node:url");
console.log(fileURLToPath("file:///a"), url.parse("http://h/p").pathname);
});

import { test } from "bun:test";
import * as data from "data-tools";
import here from "./src/data.json";

test("a package requires the file, then asks for it with the own type by a path of the run: one object", async () => {
  const file = import.meta.dir + "/src/data.json";
  const required = data.required(file);
  const typed = await data.asJson(file);
  typed.a = 2;
  console.log("a", required === here, typed === here, here.a);
});

test("the test file requires the file, then a package asks for it with the own type by a path of the run: one object", async () => {
  const file = import.meta.dir + "/src/other.json";
  const required = require("./src/other.json");
  const typed = await data.asJson(file);
  console.log("b", required === typed, (await data.untyped(file)) === required);
});

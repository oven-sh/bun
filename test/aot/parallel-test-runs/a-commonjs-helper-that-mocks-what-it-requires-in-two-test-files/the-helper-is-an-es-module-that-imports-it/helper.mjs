import { mock } from "bun:test";
import { name } from "./words.ts";
mock.module("./words.ts", () => ({ name: "mocked" }));
console.log("helper has", name);

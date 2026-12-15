import { test } from "bun:test";
import imported from "./e.json";

test("require() with the own type under a made name asks for the file that the statement has", () => {
  const name = import.meta.dir + "/e" + String.fromCharCode(46) + "json";
  const required = require(name, { type: "json" });
  console.log("e", required === imported, Object.prototype.toString.call(required), Object.keys(required).join());
});

import { test } from "bun:test";

test("a file that requires the settings stores on the value that the file has", () => {
  const settings = require("./settings.json");
  settings.tags.push("second");
  console.log("a", settings.tags.join());
});

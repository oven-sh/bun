// require() has made the value of the file. An import under the file's own type and one without a type get that object.
const required = require("./settings.json");
(async () => {
  const typed = (await import("./settings.json", { with: { type: "json" } })).default;
  const untyped = (await import("./settings.json")).default;
  typed.mode = "second";
  console.log(required === typed, required === untyped, required.mode);
})();

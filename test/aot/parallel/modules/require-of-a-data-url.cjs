// `require()` of a data: URL reads the `type` option, whether the build knows the URL or not. Without that option it loads scripts and nothing else.
const named = "data:text/plain,named";
const type = process.argv.length > 99 ? "json" : "text";

function show(what, load) {
  try {
    console.log(what, JSON.stringify(load()));
  } catch (error) {
    console.log(what, error.code);
  }
}

show("text", () => require("data:text/plain,written", { type: "text" }));
show("text of a constant", () => require(named, { type: "text" }));
show("text of one of two", () => require(type === "json" ? "data:,one" : "data:,two", { type: "text" }));
show("text of a computed URL", () => require("data:text/plain," + process.argv.length, { type: "text" }));
show("a computed type", () => require("data:text/plain,late", { type }));
show("module.require", () => module.require("data:text/plain,own", { type: "text" }));
show("JSON", () => require('data:application/json,{"n":1}', { type: "json" }));
show("JSON in text", () => require('data:text/plain,{"n":2}', { type: "json" }));
show("TOML", () => require("data:text/plain,n=3", { type: "toml" }));
show("JSON without a type", () => require('data:application/json,{"n":4}'));
show("text without a type", () => require("data:text/plain,other"));
show("JavaScript", () => require("data:text/javascript,module.exports = 5"));
show("TypeScript", () => require("data:text/typescript,module.exports = 6"));

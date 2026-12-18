// The build finds a file for some of the names that a call chooses from. It answers for those, and require() itself for the others.
const isFile = process.argv.length < 99;

function show(what, read) {
  try {
    console.log(what, JSON.stringify(read()), read() === read());
  } catch (error) {
    console.log(what, "threw");
  }
}

show("JSON as text or nothing", () => require(isFile ? "./data.json" : "./absent.json", { type: "text" }));
show("nothing or JSON as text", () => require(isFile ? "./absent.json" : "./data.json", { type: "text" }));
show("TOML as text or a data: URL", () => require(isFile ? "./table.toml" : "data:,table", { type: "text" }));
show("a data: URL or TOML as text", () => require(isFile ? "data:,table" : "./table.toml", { type: "text" }));
show("one of three", () =>
  require(isFile ? "./data.json" : process.argv.length > 200 ? "./absent.cjs" : "data:,third", { type: "text" }),
);
show("call()", () => require.call(module, isFile ? "./data.json" : "data:,call", { type: "text" }));
show("call() with a data: URL", () => require.call(module, isFile ? "data:,call" : "./data.json", { type: "text" }));
show("the module", () => require("./data.json"));

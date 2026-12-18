// The build knows the file but not the type, which a caller hands over or a variable holds. The executable has the data file under each type.
function show(what, read) {
  try {
    const value = read();
    console.log(what, JSON.stringify(value), read() === value);
  } catch (error) {
    console.log(what, "threw");
  }
}

const loadData = type => require("./data.json", { type });
const loadTable = type => require("./table.toml", { type });
show("JSON as text", () => loadData("text"));
show("TOML as text", () => loadTable("text"));
show("JSON as TOML", () => require("./not-toml.json", { type: String("toml") }));

const options = { type: "json5" };
show("text as JSON5", () => require("./notes.txt", options));
const rest = { type: "text" };
show("options with a spread", () => require("./spread.json", { ...rest }));
const make = type => ({ type });
show("options from a call", () => require("./made.json", make("text")));
show("module.require()", () => module.require("./method.json", make("text")));
show("a getter", () => {
  let reads = 0;
  const value = require("./listed.json", {
    get type() {
      reads++;
      return undefined;
    },
  });
  return [value, reads > 0];
});

const loadPlain = given => require("./plain.cjs", given);
show("code, no options", () => loadPlain());
show("code, options without a type", () => loadPlain({}));
const loadList = given => require("./listed.json", given);
show("data, no options", () => loadList());
show("data, no type", () => loadList({ other: 1 }));
show("data, a type that is undefined", () => loadList({ type: undefined }));

// The first load of a file decides for the later ones.
const isText = process.argv.length < 99;
const text = isText ? "text" : "json";
console.log("plain first", require("./read-first.json").e, require("./read-first.json", { type: text }).e);
console.log("text first", require("./text-first.json", { type: text }).f, require("./text-first.json").f);

// The build knows what is in each file. Under another type it isn't there.
const held = require("./held.yaml", { type: text });
const read = () => held.k;
console.log("held", held.k, typeof held.default, read());
const { g, h } = require("./taken.json", { type: text });
console.log("taken", g, h);

const isFirst = process.argv.length < 99;
const choose = given => require(isFirst ? "./first.cjs" : "./second.cjs", given);
show("one of two, no options", () => choose());
show("one of two, no type", () => choose({}));

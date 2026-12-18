// A function gets the name of a file and the type to require it with. The executable holds the file under each type that it may be asked for.
const load = (name, type) => require(name, { type });

function show(what, read) {
  try {
    const value = read();
    console.log(what, JSON.stringify(value), read() === value);
  } catch (error) {
    console.log(what, "threw");
  }
}

show("text", () => load("./notes.txt", "text"));
show("JSON", () => load("./data.json", "json"));
show("JSON as text", () => load("./other.json", "text"));
show("TOML", () => load("./table.toml", "toml"));
show("code as text", () => load("./code.cjs", "text"));
show("an ES module as text", () => load("./module.ts", "text"));
show("text as JSON", () => load("./words.txt", "json"));
console.log("ran", globalThis.ran ?? 0);

const isFile = process.argv.length < 99;
show("a file or a data: URL", () => require(isFile ? "./either.txt" : "data:,either", { type: "text" }));
show("a data: URL or a file", () => require(isFile ? "data:,url" : "./either.txt", { type: "text" }));
show("a file or nothing", () => require(isFile ? "./present.txt" : "./absent.txt", { type: "text" }));
show("nothing or a file", () => require(isFile ? "./absent.txt" : "./present.txt", { type: "text" }));

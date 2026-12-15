// require() under a path whose name is parsed out of a text comes first: the import of that path gets the object that require() has made, and what is stored on it shows through both.
import path from "node:path";
const folder = path.join(import.meta.dir, "data");
for (const name of [JSON.parse('"a.json"'), JSON.parse('"b.toml"')]) {
  const file = path.join(folder, name);
  const first = require(file);
  first.touched = 1;
  const second = (await import(file)).default;
  console.log(name, first === second, second.touched ?? "none", second.is, require(file) === first);
}

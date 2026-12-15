// The loader keeps one entry for every import type but "json". require() of a path asks first for what holds the value of the file: the import under the file's own type answers in front of the text.
import json from "./data.json" with { type: "json" };
import text from "./data.json" with { type: "text" };
import { read } from "./reader.cjs";
console.log(typeof json, typeof text);
for (const name of ["./data.json", "./data.json", "./absent.json"]) {
  try {
    console.log(name, read(name));
  } catch (error) {
    console.log(name, error.code);
  }
}
